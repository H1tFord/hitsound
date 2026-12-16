"""Shared pytest fixtures and SoundCloud mock helpers."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Callable, Iterator

import httpx
from fastapi.testclient import TestClient

from app.client import SoundCloudClient
from app.config import Settings
from app.main import create_app

TEST_CLIENT_ID = "testclientid1234567890abcdef"

ApiHandler = Callable[[httpx.Request], httpx.Response]
WebHandler = Callable[[httpx.Request], httpx.Response]


def make_user(user_id: int = 7, **overrides: Any) -> dict[str, Any]:
    user: dict[str, Any] = {
        "id": user_id,
        "kind": "user",
        "username": f"Artist {user_id}",
        "full_name": f"Full Artist {user_id}",
        "permalink": f"artist-{user_id}",
        "permalink_url": f"https://soundcloud.com/artist-{user_id}",
        "avatar_url": f"https://i1.sndcdn.com/avatars-{user_id}-large.jpg",
        "description": "Artist bio",
        "city": "Berlin",
        "country_code": "DE",
        "followers_count": 1200,
        "followings_count": 34,
        "track_count": 5,
        "playlist_count": 2,
        "likes_count": 99,
        "verified": True,
        "created_at": "2020-01-02T03:04:05Z",
    }
    user.update(overrides)
    return user


def make_track(track_id: int = 101, **overrides: Any) -> dict[str, Any]:
    user = overrides.pop("user", None)
    if user is None:
        user = make_user(7)
    track: dict[str, Any] = {
        "id": track_id,
        "kind": "track",
        "title": f"Track {track_id}",
        "permalink_url": f"https://soundcloud.com/artist-7/track-{track_id}",
        "duration": 180_000,
        "full_duration": 185_000,
        "genre": "Phonk",
        "tag_list": 'phonk "hip hop" phonk',
        "description": "Track description",
        "created_at": "2026-01-02T03:04:05Z",
        "artwork_url": f"https://i1.sndcdn.com/artworks-{track_id}-large.jpg",
        "waveform_url": f"https://wave.sndcdn.com/track-{track_id}_m.json",
        "user": user,
        "playback_count": 1000 + track_id,
        "likes_count": 50 + track_id,
        "reposts_count": 5,
        "comment_count": 2,
        "downloadable": True,
        "streamable": True,
        "policy": "ALLOW",
        "media": {
            "transcodings": [
                {
                    "url": (
                        "https://api-v2.soundcloud.com/media/"
                        f"soundcloud:tracks:{track_id}/abcdef/stream/hls"
                    ),
                    "preset": "aac_160k",
                    "duration": 185_000,
                    "snipped": False,
                    "format": {
                        "protocol": "hls",
                        "mime_type": 'audio/mp4; codecs="mp4a.40.2"',
                    },
                }
            ]
        },
    }
    track.update(overrides)
    return track


def make_playlist(playlist_id: int = 501, **overrides: Any) -> dict[str, Any]:
    user = overrides.pop("user", None)
    if user is None:
        user = make_user(7)
    playlist: dict[str, Any] = {
        "id": playlist_id,
        "kind": "playlist",
        "title": f"Playlist {playlist_id}",
        "permalink_url": f"https://soundcloud.com/artist-7/sets/playlist-{playlist_id}",
        "description": "Playlist description",
        "artwork_url": f"https://i1.sndcdn.com/artworks-{playlist_id}-large.jpg",
        "duration": 400_000,
        "track_count": 2,
        "likes_count": 12,
        "reposts_count": 3,
        "genre": "Phonk",
        "created_at": "2026-02-03T04:05:06Z",
        "last_modified": "2026-02-04T04:05:06Z",
        "is_album": False,
        "user": user,
        "tracks": [],
    }
    playlist.update(overrides)
    return playlist


def make_settings(tmp_path: Path, **overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "client_id": TEST_CLIENT_ID,
        "cache_dir": tmp_path / "cache",
        "chart_cache_ttl_seconds": 0,
        "request_timeout_seconds": 5.0,
        "user_tracks_max": 500,
        "audio_cache_ttl_seconds": 3600,
        "audio_cache_max_bytes": 64 * 1024 * 1024,
        "max_audio_file_bytes": 10 * 1024 * 1024,
    }
    values.update(overrides)
    return Settings(**values)


def no_route(request: httpx.Request) -> httpx.Response:
    raise AssertionError(f"Unexpected upstream request: {request.method} {request.url}")


class MockUpstream:
    """Routes api-v2 requests and web requests to separate handlers."""

    def __init__(self, api_handler: ApiHandler = no_route, web_handler: WebHandler | None = None) -> None:
        self.api_handler = api_handler
        self.web_handler = web_handler or (lambda request: httpx.Response(404, text="not found"))
        self.requests: list[httpx.Request] = []

    def api_requests(self, path: str | None = None) -> list[httpx.Request]:
        result = [r for r in self.requests if r.url.host == "api-v2.soundcloud.com"]
        if path is not None:
            result = [r for r in result if r.url.path == path]
        return result

    def web_requests(self, path: str | None = None) -> list[httpx.Request]:
        result = [r for r in self.requests if r.url.host != "api-v2.soundcloud.com"]
        if path is not None:
            result = [r for r in result if r.url.path == path]
        return result

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.url.host == "api-v2.soundcloud.com":
            return self.api_handler(request)
        return self.web_handler(request)


@contextmanager
def make_test_client(
    tmp_path: Path,
    api_handler: ApiHandler = no_route,
    web_handler: WebHandler | None = None,
    **settings_overrides: Any,
) -> Iterator[tuple[TestClient, MockUpstream, Settings, Any]]:
    """Create an isolated app + TestClient with mocked SoundCloud upstream."""

    settings = make_settings(tmp_path, **settings_overrides)
    upstream = MockUpstream(api_handler, web_handler)
    api_http = httpx.AsyncClient(
        transport=httpx.MockTransport(upstream),
        base_url="https://api-v2.soundcloud.com",
    )
    web_http = httpx.AsyncClient(
        transport=httpx.MockTransport(upstream),
        follow_redirects=True,
    )
    sc_client = SoundCloudClient(settings, api_client=api_http, web_client=web_http)
    app = create_app(settings, client=sc_client)
    try:
        with TestClient(app) as tc:
            yield tc, upstream, settings, app
    finally:
        asyncio.run(api_http.aclose())
        asyncio.run(web_http.aclose())
