"""Async SoundCloud API v2 client with automatic client_id harvesting.

SoundCloud's public web app authenticates anonymous requests with a 32-char
``client_id`` that rotates every few weeks. We harvest it from:

1. https://m.soundcloud.com/ — the Next.js bootstrap embeds ``"clientId":"..."``;
2. https://soundcloud.com/ — ``window.__sc_hydration`` exposes it in the
   ``apiClient`` entry, with JS asset bundles as a fallback.

The id is cached in memory and refreshed automatically after a 401/403.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

import httpx

from .config import Settings
from .errors import AppError
from .urls import is_short_url, normalize_sc_url

logger = logging.getLogger("soundcloud_pwa.client")

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

API_HEADERS = {
    "User-Agent": BROWSER_USER_AGENT,
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Accept-Language": "en-US,en;q=0.9",
    "Origin": "https://soundcloud.com",
    "Referer": "https://soundcloud.com/",
}

PAGE_HEADERS = {
    "User-Agent": BROWSER_USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

_VALID_CLIENT_ID_RE = re.compile(r"^[A-Za-z0-9]{20,64}$")
_CLIENT_ID_JS_RE = re.compile(
    r"""(?:client_id|clientId)["']?\s*[:=]\s*["']([A-Za-z0-9]{20,64})["']"""
)
_HYDRATION_RE = re.compile(r"window\.__sc_hydration\s*=\s*(\[.*?\]);\s*</script>", re.S)
_NEXT_DATA_RE = re.compile(
    r"""<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>(.*?)</script>""", re.S | re.I
)
_SCRIPT_SRC_RE = re.compile(r"""<script[^>]+\bsrc=["']([^"']+)["']""", re.I)
_CANONICAL_RE = re.compile(
    r"""<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']""", re.I
)
_OG_URL_RES = (
    re.compile(
        r"""<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']""", re.I
    ),
    re.compile(
        r"""<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:url["']""", re.I
    ),
)
_JS_REDIRECT_RE = re.compile(r"""window\.location\.replace\(\s*["']([^"']+)["']""")
_MAX_SCRIPTS_TO_SCAN = 10
_SCRIPT_TIMEOUT = httpx.Timeout(8.0, connect=5.0)
_SHORT_LINK_TIMEOUT = httpx.Timeout(12.0, connect=6.0)


def _valid_client_id(value: Any) -> str | None:
    if isinstance(value, str):
        value = value.strip()
        if _VALID_CLIENT_ID_RE.match(value):
            return value
    return None


def _walk_json_for_client_id(node: Any, depth: int = 0) -> str | None:
    if depth > 8:
        return None
    if isinstance(node, dict):
        for key in ("clientId", "client_id"):
            found = _valid_client_id(node.get(key))
            if found:
                return found
        for value in node.values():
            found = _walk_json_for_client_id(value, depth + 1)
            if found:
                return found
    elif isinstance(node, list):
        for value in node:
            found = _walk_json_for_client_id(value, depth + 1)
            if found:
                return found
    return None


def extract_client_id_from_html(html: str) -> str | None:
    """Extract a SoundCloud client_id from a page's hydration/Next.js payload."""

    if not isinstance(html, str) or not html:
        return None

    # Desktop pages: window.__sc_hydration = [{hydratable: "apiClient", data: {id: ...}}]
    match = _HYDRATION_RE.search(html)
    if match:
        try:
            hydration = json.loads(match.group(1))
        except (ValueError, TypeError):
            hydration = None
        if isinstance(hydration, list):
            for entry in hydration:
                if isinstance(entry, dict) and entry.get("hydratable") == "apiClient":
                    data = entry.get("data") if isinstance(entry.get("data"), dict) else {}
                    for key in ("id", "client_id", "clientId"):
                        found = _valid_client_id(data.get(key))
                        if found:
                            return found
            found = _walk_json_for_client_id(hydration)
            if found:
                return found

    # Mobile pages: Next.js __NEXT_DATA__ contains runtimeConfig.clientId.
    match = _NEXT_DATA_RE.search(html)
    if match:
        try:
            next_data = json.loads(match.group(1))
        except (ValueError, TypeError):
            next_data = None
        found = _walk_json_for_client_id(next_data)
        if found:
            return found

    # Inline bootstrap / escaped JSON fallback.
    match = _CLIENT_ID_JS_RE.search(html)
    if match:
        return _valid_client_id(match.group(1))
    return None


def extract_client_id_from_js(js: str) -> str | None:
    if not isinstance(js, str) or not js:
        return None
    match = _CLIENT_ID_JS_RE.search(js)
    return _valid_client_id(match.group(1)) if match else None


def _prioritized_script_urls(html: str, base_url: str) -> list[str]:
    urls: list[str] = []
    seen: set[str] = set()
    for raw in _SCRIPT_SRC_RE.findall(html or ""):
        absolute = urljoin(base_url, raw.strip())
        if not absolute.startswith(("http://", "https://")):
            continue
        if absolute in seen:
            continue
        seen.add(absolute)
        urls.append(absolute)

    # SoundCloud's web bundles (a-v2.sndcdn.com/assets/*.js) keep the id in
    # the last scripts of the page; check those first in reverse document order.
    assets = [u for u in urls if "a-v2.sndcdn.com/assets/" in u][::-1]
    others = [u for u in urls if u not in assets][::-1]
    return (assets + others)[:_MAX_SCRIPTS_TO_SCAN]


def _parse_retry_after(value: str | None) -> float | None:
    if not value:
        return None
    try:
        return max(0.0, float(value.strip()))
    except ValueError:
        return None


class SoundCloudClient:
    """Transport-level client for SoundCloud API v2 + client_id management."""

    def __init__(
        self,
        settings: Settings,
        *,
        api_client: httpx.AsyncClient | None = None,
        web_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings
        self._owns_api = api_client is None
        self._owns_web = web_client is None
        self.api = api_client or httpx.AsyncClient(
            timeout=httpx.Timeout(settings.request_timeout_seconds, connect=10.0),
            follow_redirects=True,
        )
        self.web = web_client or httpx.AsyncClient(
            timeout=httpx.Timeout(settings.request_timeout_seconds, connect=10.0),
            follow_redirects=True,
        )
        self._client_id: str | None = _valid_client_id(settings.client_id)
        self._client_id_lock = asyncio.Lock()

    @property
    def has_client_id(self) -> bool:
        return bool(self._client_id)

    async def aclose(self) -> None:
        if self._owns_api:
            await self.api.aclose()
        if self._owns_web:
            await self.web.aclose()

    # ------------------------------------------------------------------ client_id

    async def get_client_id(self, *, force: bool = False, rejected: str | None = None) -> str:
        """Return a cached client_id, harvesting a new one when needed."""

        if not force and self._client_id:
            return self._client_id
        async with self._client_id_lock:
            if not force and self._client_id:
                return self._client_id
            if force and rejected is not None and self._client_id and self._client_id != rejected:
                # Another coroutine already refreshed while we were waiting.
                return self._client_id
            self._client_id = None
            client_id = await self._discover_client_id()
            self._client_id = client_id
            logger.info("SoundCloud client_id discovered and cached.")
            return client_id

    async def _discover_client_id(self) -> str:
        sources = (
            ("mobile", self.settings.mobile_site_url),
            ("desktop", self.settings.site_url),
        )
        for name, page_url in sources:
            try:
                response = await self.web.get(
                    page_url,
                    headers=PAGE_HEADERS,
                    follow_redirects=True,
                    timeout=httpx.Timeout(min(self.settings.request_timeout_seconds, 15.0), connect=8.0),
                )
            except httpx.HTTPError as exc:
                logger.warning("client_id discovery: %s page request failed: %s", name, type(exc).__name__)
                continue
            if response.status_code != 200:
                logger.warning("client_id discovery: %s page returned HTTP %s", name, response.status_code)
                continue

            html = response.text
            client_id = extract_client_id_from_html(html)
            if client_id:
                return client_id

            scripts = _prioritized_script_urls(html, str(response.url))
            client_id = await self._scan_scripts_for_client_id(scripts)
            if client_id:
                return client_id
            logger.warning("client_id discovery: no client id in %s page or its scripts", name)

        raise AppError(
            503,
            "client_id_unavailable",
            "Could not obtain a SoundCloud client_id. Set SOUNDCLOUD_CLIENT_ID "
            "in the environment or try again later.",
        )

    async def _scan_scripts_for_client_id(self, scripts: list[str]) -> str | None:
        if not scripts:
            return None
        semaphore = asyncio.Semaphore(4)

        async def fetch(url: str) -> str:
            async with semaphore:
                try:
                    response = await self.web.get(
                        url,
                        headers={"Accept": "*/*", "Referer": self.settings.site_url + "/"},
                        timeout=_SCRIPT_TIMEOUT,
                        follow_redirects=True,
                    )
                except httpx.HTTPError:
                    return ""
                if response.status_code != 200:
                    return ""
                return response.text

        texts = await asyncio.gather(*(fetch(url) for url in scripts))
        for text in texts:
            found = extract_client_id_from_js(text)
            if found:
                return found
        return None

    # ------------------------------------------------------------------ URLs

    async def normalize_url(self, raw_url: str) -> str:
        """Validate/normalize a SoundCloud URL and expand short share links."""

        url = normalize_sc_url(raw_url)
        if is_short_url(url):
            return await self._expand_short_url(url)
        return url

    async def _expand_short_url(self, url: str) -> str:
        """Expand on.soundcloud.com short links (api-v2 /resolve rejects them)."""

        try:
            response = await self.web.get(
                url,
                headers=PAGE_HEADERS,
                follow_redirects=False,
                timeout=_SHORT_LINK_TIMEOUT,
            )
            if 300 <= response.status_code < 400:
                location = response.headers.get("location")
                if location:
                    try:
                        candidate = normalize_sc_url(urljoin(url, location))
                    except AppError:
                        candidate = None
                    if candidate and not is_short_url(candidate):
                        return candidate

            response = await self.web.get(
                url,
                headers=PAGE_HEADERS,
                follow_redirects=True,
                timeout=_SHORT_LINK_TIMEOUT,
            )
        except httpx.HTTPError as exc:
            raise AppError(
                400, "invalid_url", "Could not expand the SoundCloud short link."
            ) from exc

        final_url = str(response.url)
        if not is_short_url(final_url):
            try:
                return normalize_sc_url(final_url)
            except AppError:
                pass

        if response.status_code == 200:
            html = response.text
            patterns = [_CANONICAL_RE, *_OG_URL_RES, _JS_REDIRECT_RE]
            for pattern in patterns:
                match = pattern.search(html)
                if not match:
                    continue
                try:
                    candidate = normalize_sc_url(urljoin(final_url, match.group(1)))
                except AppError:
                    continue
                if not is_short_url(candidate):
                    return candidate

        raise AppError(400, "invalid_url", "Could not expand the SoundCloud short link.")

    # ------------------------------------------------------------------ API transport

    def _api_url(self, path_or_url: str) -> str:
        if path_or_url.startswith(("http://", "https://")):
            parts = urlsplit(path_or_url)
            query = [
                (key, value)
                for key, value in parse_qsl(parts.query, keep_blank_values=True)
                if key != "client_id"
            ]
            return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), ""))
        return self.settings.api_base_url.rstrip("/") + path_or_url

    async def _api_get(
        self,
        path_or_url: str,
        params: dict[str, Any] | None = None,
        *,
        follow_redirects: bool | None = None,
    ) -> httpx.Response:
        """GET an API URL with client_id, transient retries and 401 refresh."""

        url = self._api_url(path_or_url)
        refreshed = False
        transient_attempts = 0

        while True:
            client_id = await self.get_client_id()
            query: dict[str, Any] = dict(params or {})
            query["client_id"] = client_id
            # httpx replaces a URL's existing query string when ``params=`` is
            # passed, so merge existing query params (pagination cursors,
            # secret_token, track_authorization, ...) into the final URL manually.
            parts = urlsplit(url)
            merged_query = [
                (key, value)
                for key, value in parse_qsl(parts.query, keep_blank_values=True)
                if key != "client_id" and key not in query
            ]
            merged_query.extend(
                (key, value) for key, value in query.items() if value is not None
            )
            full_url = urlunsplit(
                (
                    parts.scheme,
                    parts.netloc,
                    parts.path,
                    urlencode(merged_query),
                    "",
                )
            )
            request_kwargs: dict[str, Any] = {"headers": API_HEADERS}
            if follow_redirects is not None:
                request_kwargs["follow_redirects"] = follow_redirects

            try:
                response = await self.api.get(full_url, **request_kwargs)
            except httpx.TimeoutException as exc:
                if transient_attempts < 2:
                    transient_attempts += 1
                    await asyncio.sleep(0.35 * transient_attempts)
                    continue
                raise AppError(
                    504, "upstream_timeout", "SoundCloud did not respond in time."
                ) from exc
            except httpx.HTTPError as exc:
                if transient_attempts < 2:
                    transient_attempts += 1
                    await asyncio.sleep(0.35 * transient_attempts)
                    continue
                raise AppError(
                    502, "upstream_unavailable", "Could not connect to SoundCloud."
                ) from exc

            if response.status_code in (401, 403) and not refreshed:
                refreshed = True
                await self.get_client_id(force=True, rejected=client_id)
                continue

            if response.status_code == 429:
                if transient_attempts < 2:
                    transient_attempts += 1
                    retry_after = _parse_retry_after(response.headers.get("Retry-After"))
                    await asyncio.sleep(min(retry_after or 1.0 * transient_attempts, 3.0))
                    continue
                raise AppError(
                    503,
                    "rate_limited",
                    "SoundCloud rate limit reached. Please try again in a minute.",
                    headers={"Retry-After": "60"},
                )

            if response.status_code >= 500:
                if transient_attempts < 2:
                    transient_attempts += 1
                    await asyncio.sleep(0.35 * transient_attempts)
                    continue
                raise AppError(
                    502,
                    "upstream_error",
                    f"SoundCloud API is temporarily unavailable (HTTP {response.status_code}).",
                )

            return response

    async def get_json(
        self,
        path_or_url: str,
        params: dict[str, Any] | None = None,
    ) -> Any:
        """GET JSON from API v2, translating upstream failures into AppError."""

        response = await self._api_get(path_or_url, params)
        status = response.status_code
        if status == 404:
            raise AppError(
                404,
                "not_found",
                "SoundCloud resource not found (it may be private or deleted).",
            )
        if status == 400:
            raise AppError(400, "upstream_bad_request", "SoundCloud rejected the request.")
        if status in (401, 403):
            raise AppError(
                502,
                "upstream_blocked",
                "SoundCloud denied the request. Please try again later.",
            )
        if status >= 400:
            raise AppError(
                502, "upstream_error", f"SoundCloud API error (HTTP {status})."
            )
        try:
            return response.json()
        except ValueError as exc:
            raise AppError(
                502,
                "upstream_invalid_response",
                "SoundCloud returned an unexpected response.",
            ) from exc

    async def resolve(self, normalized_url: str) -> dict[str, Any]:
        """Raw /resolve call for an already normalized SoundCloud URL."""

        try:
            data = await self.get_json("/resolve", {"url": normalized_url})
        except AppError as exc:
            if exc.code == "not_found":
                raise AppError(
                    404,
                    "not_found",
                    "Track, playlist or profile not found on SoundCloud "
                    "(it may be private, deleted or the link is wrong).",
                ) from exc
            raise
        if not isinstance(data, dict):
            raise AppError(
                502, "upstream_invalid_response", "SoundCloud returned an unexpected response."
            )
        return data

    async def get_stream_url(
        self,
        transcoding_url: str,
        track_authorization: str | None = None,
    ) -> str | None:
        """Resolve a media transcoding to its signed CDN URL (or None if refused)."""

        params: dict[str, Any] = {}
        if track_authorization:
            params["track_authorization"] = track_authorization
        response = await self._api_get(transcoding_url, params, follow_redirects=False)
        if 300 <= response.status_code < 400:
            location = response.headers.get("location")
            if location:
                candidate = urljoin(transcoding_url, location)
                if candidate.startswith(("http://", "https://")):
                    return candidate
            return None
        if response.status_code != 200:
            return None
        try:
            body = response.json()
        except ValueError:
            return None
        candidate = body.get("url") if isinstance(body, dict) else None
        if isinstance(candidate, str) and candidate.startswith(("http://", "https://")):
            return candidate
        return None
