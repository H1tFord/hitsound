"""Tests for SoundCloudClient (client_id harvesting, retries, short links)."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

import httpx
import pytest

from app.client import SoundCloudClient, extract_client_id_from_html
from app.config import Settings
from app.errors import AppError

STALE_CID = "staleclientid1234567890abcde"
FRESH_CID = "freshclientid1234567890abcde"
DESKTOP_CID = "desktopclientid1234567890ab"
SCRIPT_CID = "scriptclientid1234567890abcd"


@asynccontextmanager
async def make_sc(
    tmp_path: Path,
    handler,
    *,
    client_id: str | None = None,
) -> AsyncIterator[SoundCloudClient]:
    settings = Settings(
        client_id=client_id,
        cache_dir=tmp_path / "cache",
        request_timeout_seconds=5.0,
    )
    api_http = httpx.AsyncClient(
        transport=httpx.MockTransport(handler),
        base_url="https://api-v2.soundcloud.com",
    )
    web_http = httpx.AsyncClient(
        transport=httpx.MockTransport(handler),
        follow_redirects=True,
    )
    client = SoundCloudClient(settings, api_client=api_http, web_client=web_http)
    try:
        yield client
    finally:
        await api_http.aclose()
        await web_http.aclose()


def _mobile_html_with_id(client_id: str) -> str:
    return (
        '<html><head><script id="__NEXT_DATA__" type="application/json">'
        '{"runtimeConfig":{"clientId":"' + client_id + '"}}'
        "</script></head></html>"
    )


def _desktop_html_with_id(client_id: str) -> str:
    return (
        "<html><body><script>window.__sc_hydration = "
        '[{"hydratable":"apiClient","data":{"id":"' + client_id + '"}}];'
        "</script></body></html>"
    )


async def test_refreshes_client_id_after_401_and_retries(tmp_path: Path) -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.host == "m.soundcloud.com":
            return httpx.Response(200, text=_mobile_html_with_id(FRESH_CID))
        assert request.url.host == "api-v2.soundcloud.com"
        if request.url.params.get("client_id") == FRESH_CID:
            return httpx.Response(200, json={"collection": [], "ok": True})
        return httpx.Response(401, json={"error": "invalid client_id"})

    async with make_sc(tmp_path, handler, client_id=STALE_CID) as client:
        data = await client.get_json("/charts", {"kind": "trending"})
        assert data["ok"] is True
        assert client.has_client_id is True
        assert client._client_id == FRESH_CID

        api_calls = [r for r in requests if r.url.host == "api-v2.soundcloud.com"]
        assert len(api_calls) == 2
        assert api_calls[0].url.params["client_id"] == STALE_CID
        assert api_calls[1].url.params["client_id"] == FRESH_CID
        web_calls = [r for r in requests if r.url.host == "m.soundcloud.com"]
        assert len(web_calls) == 1
        # The pinned stale value was dropped; desktop fallback was not needed.
        assert not any(r.url.host == "soundcloud.com" for r in requests)


async def test_discovers_client_id_from_mobile_script_bundle(tmp_path: Path) -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.host == "m.soundcloud.com" and request.url.path == "/assets/app.js":
            return httpx.Response(200, text=f'var a={{client_id:"{SCRIPT_CID}"}};')
        if request.url.host == "m.soundcloud.com":
            return httpx.Response(200, text='<script src="/assets/app.js"></script>')
        return httpx.Response(500, text="should not be reached")

    async with make_sc(tmp_path, handler) as client:
        cid = await client.get_client_id()
        assert cid == SCRIPT_CID
        # Cached on subsequent calls (no extra web requests).
        assert await client.get_client_id() == SCRIPT_CID
        assert len([r for r in requests if r.url.host == "m.soundcloud.com"]) == 2
        assert not any(r.url.host == "soundcloud.com" for r in requests)


async def test_falls_back_to_desktop_page_when_mobile_fails(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "m.soundcloud.com":
            raise httpx.ConnectTimeout("blocked", request=request)
        if request.url.host == "soundcloud.com":
            return httpx.Response(200, text=_desktop_html_with_id(DESKTOP_CID))
        raise AssertionError(f"unexpected request {request.url}")

    async with make_sc(tmp_path, handler) as client:
        assert await client.get_client_id() == DESKTOP_CID
        assert client.has_client_id is True


async def test_discovery_failure_raises_503(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, text="unavailable")

    async with make_sc(tmp_path, handler) as client:
        with pytest.raises(AppError) as excinfo:
            await client.get_client_id()
        assert excinfo.value.status_code == 503
        assert excinfo.value.code == "client_id_unavailable"
        assert client.has_client_id is False


async def test_short_link_expanded_via_redirect_location(tmp_path: Path) -> None:
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.host == "on.soundcloud.com":
            return httpx.Response(
                302,
                headers={"location": "https://soundcloud.com/artist-7/track-101?si=tracking"},
            )
        raise AssertionError(f"unexpected request {request.url}")

    async with make_sc(tmp_path, handler) as client:
        result = await client.normalize_url("https://on.soundcloud.com/abc123?utm_source=x")
        assert result == "https://soundcloud.com/artist-7/track-101"
        assert len(calls) == 1


async def test_short_link_expanded_via_html_canonical(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "on.soundcloud.com":
            return httpx.Response(
                200,
                text=(
                    '<html><head><link rel="canonical" '
                    'href="https://soundcloud.com/artist-7/sets/my-set?si=abc"></head></html>'
                ),
            )
        raise AssertionError(f"unexpected request {request.url}")

    async with make_sc(tmp_path, handler) as client:
        result = await client.normalize_url("https://on.soundcloud.com/abc123")
        assert result == "https://soundcloud.com/artist-7/sets/my-set"


async def test_short_link_expansion_failure(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, text="gone")

    async with make_sc(tmp_path, handler) as client:
        with pytest.raises(AppError) as excinfo:
            await client.normalize_url("https://on.soundcloud.com/missing")
        assert excinfo.value.status_code == 400
        assert excinfo.value.code == "invalid_url"


async def test_get_stream_url_passes_auth_and_client_id(tmp_path: Path) -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["path"] = request.url.path
        seen["params"] = dict(request.url.params)
        return httpx.Response(200, json={"url": "https://playback.example/track.m3u8"})

    async with make_sc(tmp_path, handler, client_id=FRESH_CID) as client:
        url = await client.get_stream_url(
            "https://api-v2.soundcloud.com/media/soundcloud:tracks:101/abc/stream/hls?secret_token=s-abc",
            "track-auth-token",
        )
        assert url == "https://playback.example/track.m3u8"
        assert seen["path"] == "/media/soundcloud:tracks:101/abc/stream/hls"
        assert seen["params"]["client_id"] == FRESH_CID
        assert seen["params"]["track_authorization"] == "track-auth-token"
        assert seen["params"]["secret_token"] == "s-abc"


def test_client_id_extraction_smoke() -> None:
    # Sanity check that the helper used by the mobile test fixture is valid.
    assert extract_client_id_from_html(_mobile_html_with_id(FRESH_CID)) == FRESH_CID
