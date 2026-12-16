"""SoundCloud URL validation and canonicalization.

Only SoundCloud links are accepted anywhere in the backend, which also protects
the download endpoint from being used as an open proxy (SSRF).
"""

from __future__ import annotations

import re
from urllib.parse import parse_qs, quote, unquote, urlencode, urlsplit

from .errors import AppError

SHORT_LINK_HOST = "on.soundcloud.com"

API_HOSTS = {"api.soundcloud.com", "api-v2.soundcloud.com"}
SITE_HOSTS = {"soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"}
EMBED_HOSTS = {"w.soundcloud.com", "player.soundcloud.com", "p.soundcloud.com"}

# First path segments that are site sections rather than user permalinks.
RESERVED_FIRST_SEGMENTS = {
    "discover", "charts", "search", "stream", "upload", "you", "messages",
    "notifications", "settings", "pages", "terms-of-use", "imprint", "jobs",
    "tags", "stations", "feed", "people", "popular", "signin", "login",
    "logout", "mobile", "apps", "creators", "go", "artists", "premium", "pro",
    "connect", "home", "trending", "for-artists", "community-guidelines",
}

# soundcloud.com/<user>/<tab> points to a profile, not to a track.
USER_TABS = {
    "tracks", "albums", "sets", "reposts", "likes", "followers", "following",
    "comments", "popular-tracks", "spotlight", "playlists", "insights",
}

_SECRET_RE = re.compile(r"^s-[A-Za-z0-9]{4,}$")
_SHORT_CODE_RE = re.compile(r"^[A-Za-z0-9_-]{2,}$")
_SCHEME_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.\-]*://")
_API_RESOURCE_RE = re.compile(
    r"^/(tracks|users|playlists)/(?:soundcloud:(?:tracks|users|playlists):)?(\d+)/?$"
)


def is_short_url(url: str) -> bool:
    try:
        return (urlsplit(url).hostname or "").lower() == SHORT_LINK_HOST
    except ValueError:
        return False


def _invalid(message: str = "Only SoundCloud track, playlist or profile links are supported.") -> AppError:
    return AppError(400, "invalid_url", message)


def normalize_sc_url(value: str) -> str:
    """Return a canonical SoundCloud URL or raise ``AppError(400, "invalid_url")``.

    Supported inputs:
      * soundcloud.com / www.soundcloud.com / m.soundcloud.com links (track,
        playlist, album, user profile, profile tabs);
      * on.soundcloud.com short share links (returned canonicalized; the async
        client expands them before calling /resolve);
      * api.soundcloud.com and api-v2.soundcloud.com resource links;
      * w.soundcloud.com / player.soundcloud.com embed links with a ``url`` query.

    Tracking query parameters (?si=, ?utm_*) are removed. Secret tokens
    (``/s-XXXX`` in the path or ``?secret_token=`` for API links) are kept.
    """

    text = (value or "").strip()
    if not text:
        raise _invalid("A SoundCloud link is required.")

    # Unwrap embed player links first: they carry the real link in ?url=...
    for _ in range(3):
        if text.startswith("//"):
            text = "https:" + text
        elif not _SCHEME_RE.match(text):
            text = "https://" + text
        try:
            parsed = urlsplit(text)
            host = (parsed.hostname or "").lower().rstrip(".")
            port = parsed.port
        except ValueError as exc:
            raise _invalid("Malformed URL.") from exc
        if parsed.scheme.lower() not in ("http", "https"):
            raise _invalid("Only http(s) SoundCloud links are supported.")
        if port not in (None, 80, 443):
            raise _invalid("Non-standard ports are not supported.")
        if host in EMBED_HOSTS:
            inner = (parse_qs(parsed.query).get("url") or [""])[0]
            if not inner:
                raise _invalid("Embed link does not contain a 'url' parameter.")
            text = inner
            continue
        break

    if host == SHORT_LINK_HOST:
        code = unquote(parsed.path.strip("/").split("/")[0]) if parsed.path.strip("/") else ""
        if not code or not _SHORT_CODE_RE.match(code):
            raise _invalid("SoundCloud short link is incomplete.")
        return f"https://{SHORT_LINK_HOST}/{quote(code, safe='-_')}"

    if host in API_HOSTS:
        path = unquote(parsed.path)
        match = _API_RESOURCE_RE.match(path)
        if not match:
            raise _invalid("API link must point to a track, playlist or user.")
        kind, resource_id = match.groups()
        result = f"https://api.soundcloud.com/{kind}/{resource_id}"
        secret_token = (parse_qs(parsed.query).get("secret_token") or [""])[0]
        if secret_token and _SECRET_RE.match(secret_token):
            result += "?" + urlencode({"secret_token": secret_token})
        return result

    if host not in SITE_HOSTS:
        raise _invalid()

    segments = [unquote(segment) for segment in parsed.path.split("/") if segment]
    if not segments:
        raise _invalid("The SoundCloud home page is not a track, playlist or profile link.")
    if segments[0].lower() in RESERVED_FIRST_SEGMENTS:
        raise _invalid("This SoundCloud page is not a track, playlist or profile link.")

    if len(segments) == 1:
        canonical = segments[:1]
    else:
        second = segments[1].lower()
        if second == "sets":
            if len(segments) >= 3:
                canonical = segments[:3]
                if len(segments) >= 4 and _SECRET_RE.match(segments[3]):
                    canonical = segments[:4]
            else:
                canonical = segments[:1]  # /<user>/sets is a profile tab
        elif second in USER_TABS:
            canonical = segments[:1]
        else:
            canonical = segments[:2]
            if len(segments) >= 3 and _SECRET_RE.match(segments[2]):
                canonical = segments[:3]

    path = "/".join(quote(segment, safe="-_.~") for segment in canonical)
    result = f"https://soundcloud.com/{path}"
    secret_token = (parse_qs(parsed.query).get("secret_token") or [""])[0]
    if secret_token and _SECRET_RE.match(secret_token):
        result += "?" + urlencode({"secret_token": secret_token})
    return result
