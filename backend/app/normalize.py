"""Convert raw SoundCloud API objects into stable frontend-friendly models."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import quote

from .models import Playlist, Track, User, UserBrief

_ARTWORK_SIZE_RE = re.compile(
    r"-(?:large|t300x300|t500x500|small|tiny|mini|badge|t67x67|crop|original)"
    r"(\.[A-Za-z0-9]+)(?:\?.*)?$"
)
_TAG_RE = re.compile(r'"([^"]+)"|(\S+)')
_UNPLAYABLE_POLICIES = {"BLOCK", "SNIP"}


def upgrade_artwork(url: Any, size: str = "t500x500") -> str | None:
    """Ask the SoundCloud image CDN for a bigger rendition of an artwork/avatar."""

    if not isinstance(url, str) or not url.strip():
        return None
    url = url.strip()
    upgraded, count = _ARTWORK_SIZE_RE.subn(rf"-{size}\1", url, count=1)
    return upgraded if count else url


def _as_int(value: Any) -> int:
    try:
        return max(0, int(float(value)))
    except (TypeError, ValueError):
        return 0


def _opt_text(value: Any) -> str | None:
    if isinstance(value, str) and value.strip():
        return value
    return None


def parse_tags(raw_tag_list: Any) -> list[str]:
    if not isinstance(raw_tag_list, str) or not raw_tag_list.strip():
        return []
    tags: list[str] = []
    seen: set[str] = set()
    for quoted, plain in _TAG_RE.findall(raw_tag_list):
        tag = (quoted or plain).strip()
        if tag and tag not in seen:
            seen.add(tag)
            tags.append(tag)
    return tags


def normalize_user_brief(raw: Any, *, fallback_id: Any = None) -> UserBrief:
    if not isinstance(raw, dict):
        raw = {}
    user_id = raw.get("id", fallback_id)
    username = (
        raw.get("username")
        or raw.get("permalink")
        or raw.get("full_name")
        or "Unknown artist"
    )
    return UserBrief(
        id=str(user_id) if user_id is not None else "",
        username=str(username),
        permalink_url=_opt_text(raw.get("permalink_url")),
        avatar_url=upgrade_artwork(raw.get("avatar_url"), "t300x300"),
    )


def normalize_user(raw: dict[str, Any]) -> User:
    brief = normalize_user_brief(raw)
    badges = raw.get("badges") if isinstance(raw.get("badges"), dict) else {}
    return User(
        **brief.model_dump(),
        full_name=_opt_text(raw.get("full_name")),
        description=_opt_text(raw.get("description")),
        city=_opt_text(raw.get("city")),
        country_code=_opt_text(raw.get("country_code")),
        followers_count=_as_int(raw.get("followers_count")),
        followings_count=_as_int(raw.get("followings_count")),
        track_count=_as_int(raw.get("track_count")),
        playlist_count=_as_int(raw.get("playlist_count")),
        likes_count=_as_int(raw.get("likes_count")),
        verified=bool(badges.get("verified") or raw.get("verified")),
        created_at=_opt_text(raw.get("created_at")),
    )


def normalize_track(raw: Any, *, rank: int | None = None) -> Track | None:
    if not isinstance(raw, dict) or raw.get("kind", "track") != "track":
        return None
    track_id = raw.get("id")
    permalink_url = _opt_text(raw.get("permalink_url"))
    if track_id is None or permalink_url is None:
        return None

    user_raw = raw.get("user") if isinstance(raw.get("user"), dict) else None
    user = normalize_user_brief(user_raw, fallback_id=raw.get("user_id"))
    title = _opt_text(raw.get("title")) or "Untitled"
    artwork = upgrade_artwork(raw.get("artwork_url"), "t500x500") or user.avatar_url
    policy_raw = raw.get("policy")
    policy = policy_raw.upper() if isinstance(policy_raw, str) else None
    media = raw.get("media")
    empty_transcodings = (
        isinstance(media, dict)
        and isinstance(media.get("transcodings"), list)
        and len(media["transcodings"]) == 0
    )
    streamable = bool(
        policy not in _UNPLAYABLE_POLICIES
        and raw.get("streamable", True) is not False
        and not empty_transcodings
    )
    duration = raw.get("full_duration")
    if not isinstance(duration, (int, float)) or duration <= 0:
        duration = raw.get("duration")

    return Track(
        id=str(track_id),
        title=title,
        permalink_url=permalink_url,
        stream_url="/api/download?url=" + quote(permalink_url, safe=""),
        duration_ms=_as_int(duration),
        genre=_opt_text(raw.get("genre")),
        tags=parse_tags(raw.get("tag_list")),
        description=_opt_text(raw.get("description")),
        created_at=_opt_text(raw.get("created_at")),
        artwork_url=artwork,
        waveform_url=_opt_text(raw.get("waveform_url")),
        user=user,
        artist=user.username,
        playback_count=_as_int(raw.get("playback_count")),
        likes_count=_as_int(raw.get("likes_count")),
        reposts_count=_as_int(raw.get("reposts_count")),
        comment_count=_as_int(raw.get("comment_count")),
        downloadable=bool(raw.get("downloadable", False)),
        streamable=streamable,
        policy=policy,
        rank=rank,
    )


def normalize_playlist(raw: dict[str, Any], *, tracks: list[Track] | None = None) -> Playlist | None:
    playlist_id = raw.get("id")
    permalink_url = _opt_text(raw.get("permalink_url"))
    if playlist_id is None or permalink_url is None:
        return None

    user = normalize_user_brief(raw.get("user"), fallback_id=raw.get("user_id")) if isinstance(raw.get("user"), dict) else None
    artwork = upgrade_artwork(raw.get("artwork_url"), "t500x500") or (user.avatar_url if user else None)
    track_count = _as_int(raw.get("track_count"))
    if tracks is not None and track_count == 0:
        track_count = len(tracks)

    return Playlist(
        id=str(playlist_id),
        title=_opt_text(raw.get("title")) or "Untitled playlist",
        permalink_url=permalink_url,
        description=_opt_text(raw.get("description")),
        artwork_url=artwork,
        duration_ms=_as_int(raw.get("duration")),
        track_count=track_count,
        likes_count=_as_int(raw.get("likes_count")),
        reposts_count=_as_int(raw.get("reposts_count")),
        genre=_opt_text(raw.get("genre")),
        created_at=_opt_text(raw.get("created_at")),
        last_modified=_opt_text(raw.get("last_modified")),
        is_album=bool(raw.get("is_album", False)),
        user=user,
        tracks=tracks,
    )
