"""Endpoint tests for charts, search, resolve, meta and CORS behavior."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlencode

import httpx

from conftest import TEST_CLIENT_ID, make_playlist, make_test_client, make_track, make_user


class FakeAPI:
    """In-memory fake of the SoundCloud api-v2 endpoints used by the backend."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.resolve_by_url: dict[str, dict[str, Any]] = {}
        self.tracks_by_id: dict[str, dict[str, Any]] = {}
        self.system_playlists: dict[str, dict[str, Any]] = {}
        self.playlists: dict[str, dict[str, Any]] = {}
        self.selections: list[dict[str, Any]] = []
        self.chart_items: list[dict[str, Any]] = []
        self.charts_payload: dict[str, Any] | None = None
        self.search: dict[tuple[str, str, int | None], dict[str, Any]] = {}
        self.user_tracks: dict[str, list[dict[str, Any]]] = {}
        self.user_page_size: int | None = None
        self.status_overrides: dict[str, httpx.Response] = {}

    def add_tracks(self, *tracks: dict[str, Any]) -> None:
        for track in tracks:
            self.tracks_by_id[str(track["id"])] = track

    def calls_to(self, path: str) -> list[httpx.Request]:
        return [request for request in self.calls if request.url.path == path]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        path = request.url.path
        params = request.url.params

        if path in self.status_overrides:
            return self.status_overrides[path]

        if path == "/resolve":
            data = self.resolve_by_url.get(params.get("url", ""))
            if data is None:
                return httpx.Response(404, json={})
            return httpx.Response(200, json=data)

        if path == "/tracks":
            ids = [item for item in params.get("ids", "").split(",") if item]
            return httpx.Response(
                200, json=[self.tracks_by_id[i] for i in ids if i in self.tracks_by_id]
            )

        if path == "/charts":
            if self.charts_payload is not None:
                return httpx.Response(200, json=self.charts_payload)
            return httpx.Response(
                200,
                json={
                    "genre": "soundcloud:genres:all-music",
                    "kind": "trending",
                    "last_updated": "2026-12-15T10:00:00Z",
                    "collection": self.chart_items,
                    "query_urn": None,
                    "next_href": None,
                },
            )

        if path == "/charts/selections":
            return httpx.Response(200, json={"collection": self.selections})

        if path.startswith("/system-playlists/"):
            urn = unquote(path[len("/system-playlists/") :])
            data = self.system_playlists.get(urn)
            if data is None:
                return httpx.Response(404, json={})
            return httpx.Response(200, json=data)

        if path.startswith("/playlists/"):
            playlist_id = path[len("/playlists/") :]
            data = self.playlists.get(playlist_id)
            if data is None:
                return httpx.Response(404, json={})
            return httpx.Response(200, json=data)

        if path.startswith("/search/"):
            resource_type = path[len("/search/") :]
            query = params.get("q", "")
            offset = int(params.get("offset", 0))
            data = self.search.get((resource_type, query, offset))
            if data is None:
                data = self.search.get((resource_type, query, None))
            if data is None:
                data = {"collection": [], "total_results": 0, "next_href": None}
            return httpx.Response(200, json=data)

        match = re.fullmatch(r"/users/(\d+)/tracks", path)
        if match:
            uid = match.group(1)
            all_tracks = self.user_tracks.get(uid)
            if all_tracks is None:
                return httpx.Response(404, json={})
            offset = int(params.get("offset", 0))
            limit = int(params.get("limit", 50))
            size = self.user_page_size or limit
            page = all_tracks[offset : offset + size]
            next_offset = offset + size
            next_href = None
            if next_offset < len(all_tracks):
                next_href = (
                    f"https://api-v2.soundcloud.com/users/{uid}/tracks?"
                    + urlencode(
                        {
                            "offset": next_offset,
                            "limit": limit,
                            "linked_partitioning": 1,
                        }
                    )
                )
            return httpx.Response(
                200,
                json={"collection": page, "next_href": next_href, "query_urn": None},
            )

        return httpx.Response(404, json={})


# --------------------------------------------------------------------------- meta


def test_health_root_and_error_envelopes(tmp_path: Path) -> None:
    api = FakeAPI()
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/health")
        assert r.status_code == 200
        assert r.json() == {"status": "ok", "version": "1.0.0", "client_id_cached": True}

        r = tc.get("/api/health")
        assert r.status_code == 200 and r.json()["status"] == "ok"

        r = tc.get("/")
        assert r.status_code == 200
        body = r.json()
        assert body["name"] == "HitSound Backend"
        assert body["docs"] == "/docs"
        assert set(body["endpoints"]) == {"health", "charts", "search", "resolve", "download"}

        r = tc.get("/api/does-not-exist")
        assert r.status_code == 404
        assert r.json() == {"error": {"code": "not_found", "message": "Not found."}}

        r = tc.post("/api/charts")
        assert r.status_code == 405
        assert r.json()["error"]["code"] == "method_not_allowed"

        r = tc.get("/openapi.json")
        assert r.status_code == 200
        assert "/api/charts" in r.json()["paths"]


# --------------------------------------------------------------------------- charts


def test_charts_all_music_trending_filters_and_ranks(tmp_path: Path) -> None:
    api = FakeAPI()
    blocked = make_track(3, policy="BLOCK", media={"transcodings": []})
    unstreamable = make_track(4, streamable=False)
    api.add_tracks(make_track(1), make_track(2), blocked, unstreamable)
    api.chart_items = [
        {"track": make_track(1), "score": 10.0},
        {"track": blocked, "score": 9.0},
        {"track": make_track(2), "score": 8.0},
        {"track": unstreamable, "score": 7.0},
        {"track": make_track(1), "score": 6.0},  # duplicate id
    ]
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/charts")
        assert r.status_code == 200
        body = r.json()
        assert body["genre"] == "all-music"
        assert body["genre_label"] == "All"
        assert body["kind"] == "trending"
        assert body["source"] == "trending_chart"
        assert body["source_title"] == "SoundCloud Trending"
        assert body["updated_at"] == "2026-12-15T10:00:00Z"
        assert body["limit"] == 30
        assert body["total"] == 2
        assert [t["id"] for t in body["tracks"]] == ["1", "2"]
        assert [t["rank"] for t in body["tracks"]] == [1, 2]
        assert body["tracks"][0]["stream_url"].startswith("/api/download?url=https%3A%2F%2F")
        assert body["tracks"][0]["artist"] == "Artist 7"
        assert body["genres"] == [
            {"id": "all-music", "label": "All"},
            {"id": "phonk", "label": "Phonk"},
            {"id": "hip-hop-rap", "label": "Hip-Hop & Rap"},
            {"id": "electronic", "label": "Electronic"},
            {"id": "pop", "label": "Pop"},
            {"id": "remix", "label": "Remix"},
        ]

        chart_calls = api.calls_to("/charts")
        assert len(chart_calls) == 1
        params = chart_calls[0].url.params
        assert params["kind"] == "trending"
        assert params["genre"] == "soundcloud:genres:all-music"
        assert params["limit"] == "50"
        assert params["offset"] == "0"
        assert params["client_id"] == TEST_CLIENT_ID

        # limit + genre alias ("hip-hop" -> hip-hop-rap) still resolve fine.
        r = tc.get("/api/charts", params={"genre": "all", "limit": 1})
        assert r.status_code == 200
        assert r.json()["total"] == 1
        assert [t["id"] for t in r.json()["tracks"]] == ["1"]

        r = tc.get("/api/charts", params={"genre": "nope"})
        assert r.status_code == 400
        error = r.json()["error"]
        assert error["code"] == "unsupported_genre"
        assert "all-music" in error["message"] and "remix" in error["message"]

        r = tc.get("/api/charts", params={"kind": "nope"})
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "validation_error"

        r = tc.get("/api/charts", params={"limit": 0})
        assert r.status_code == 422
        r = tc.get("/api/charts", params={"limit": 51})
        assert r.status_code == 422


def test_charts_trending_genre_hydrates_and_skips_blocked_stub(tmp_path: Path) -> None:
    api = FakeAPI()
    api.system_playlists["soundcloud:system-playlists:trending-by-genre:hip-hop"] = {
        "title": "Trending Hip Hop",
        "last_updated": "2026-12-15T09:00:00Z",
        "tracks": [
            {"id": 11, "kind": "track", "policy": "ALLOW"},
            {"id": 12, "kind": "track", "policy": "BLOCK"},
            {"id": 13, "kind": "track", "policy": "ALLOW"},
        ],
    }
    api.add_tracks(
        make_track(11),
        make_track(12, policy="BLOCK", media={"transcodings": []}),
        make_track(13),
    )
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/charts", params={"genre": "rap", "limit": 10})
        assert r.status_code == 200
        body = r.json()
        assert body["genre"] == "hip-hop-rap"
        assert body["genre_label"] == "Hip-Hop & Rap"
        assert body["source"] == "trending_genre"
        assert body["source_title"] == "Trending Hip Hop"
        assert body["updated_at"] == "2026-12-15T09:00:00Z"
        assert [t["id"] for t in body["tracks"]] == ["11", "13"]
        assert [t["rank"] for t in body["tracks"]] == [1, 2]

        system_calls = [
            req for req in api.calls if req.url.path.startswith("/system-playlists/")
        ]
        assert len(system_calls) == 1
        assert unquote(system_calls[0].url.path).endswith("trending-by-genre:hip-hop")
        track_calls = api.calls_to("/tracks")
        assert len(track_calls) == 1
        # Stub 12 was already marked BLOCK and never hydrated.
        assert track_calls[0].url.params["ids"] == "11,13"


def test_charts_hydration_batches_more_than_fifty_stubs(tmp_path: Path) -> None:
    api = FakeAPI()
    stubs = [{"id": 1000 + i, "kind": "track", "policy": "ALLOW"} for i in range(55)]
    api.system_playlists["soundcloud:system-playlists:trending-by-genre:electronic"] = {
        "title": "Trending Electronic",
        "tracks": stubs,
    }
    api.add_tracks(*[make_track(1000 + i) for i in range(55)])
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/charts", params={"genre": "electronic", "limit": 50})
        assert r.status_code == 200
        body = r.json()
        assert body["source"] == "trending_genre"
        assert body["total"] == 50
        assert [t["id"] for t in body["tracks"]] == [str(1000 + i) for i in range(50)]
        assert body["tracks"][0]["rank"] == 1
        assert body["tracks"][-1]["rank"] == 50

        track_calls = api.calls_to("/tracks")
        assert len(track_calls) == 2
        batch_sizes = sorted(len(call.url.params["ids"].split(",")) for call in track_calls)
        assert batch_sizes == [5, 50]
        all_ids = {
            track_id
            for call in track_calls
            for track_id in call.url.params["ids"].split(",")
        }
        assert len(all_ids) == 55


def test_charts_phonk_and_remix_use_popularity_ranked_search(tmp_path: Path) -> None:
    api = FakeAPI()
    api.add_tracks(
        make_track(21, playback_count=100),
        make_track(22, playback_count=900),
        make_track(23, playback_count=500),
        make_track(24, playback_count=99999, policy="BLOCK", media={"transcodings": []}),
    )
    api.search[("tracks", "phonk", 0)] = {
        "collection": [
            make_track(21, playback_count=100),
            make_track(24, playback_count=99999, policy="BLOCK", media={"transcodings": []}),
            make_track(22, playback_count=900),
            make_track(23, playback_count=500),
        ],
        "total_results": 4,
        "next_href": "https://api-v2.soundcloud.com/search/tracks?q=phonk&offset=50",
    }
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/charts", params={"genre": "phonk"})
        assert r.status_code == 200
        body = r.json()
        assert body["genre"] == "phonk"
        assert body["genre_label"] == "Phonk"
        assert body["source"] == "search"
        assert body["source_title"] == "Popular: phonk"
        assert [t["id"] for t in body["tracks"]] == ["22", "23", "21"]
        assert [t["rank"] for t in body["tracks"]] == [1, 2, 3]

        search_calls = api.calls_to("/search/tracks")
        assert [int(call.url.params["offset"]) for call in search_calls] == [0, 50]

        # Phonk has no official Top 50; kind=top uses the same ranked search.
        r = tc.get("/api/charts", params={"genre": "phonk", "kind": "top", "limit": 2})
        assert r.status_code == 200
        top_body = r.json()
        assert top_body["kind"] == "top"
        assert top_body["source"] == "search"
        assert [t["id"] for t in top_body["tracks"]] == ["22", "23"]


def test_charts_top50_prefers_us_shelf_and_hydrates_playlist(tmp_path: Path) -> None:
    api = FakeAPI()
    us_id = 1714689219
    uk_id = 999999
    api.selections = [
        {
            "urn": "soundcloud:selections:music-charts-uk",
            "items": {
                "collection": [
                    {"id": uk_id, "kind": "playlist", "permalink": "hip-hop", "title": "Hip Hop"}
                ]
            },
        },
        {
            "urn": "soundcloud:selections:music-charts-us",
            "items": {
                "collection": [
                    {"id": us_id, "kind": "playlist", "permalink": "hip-hop", "title": "Hip Hop"}
                ]
            },
        },
    ]
    api.add_tracks(make_track(201), make_track(202))
    api.playlists[str(us_id)] = {
        "id": us_id,
        "title": "Top 50 Hip Hop",
        "last_modified": "2026-12-14T12:00:00Z",
        "tracks": [make_track(201), make_track(202)],
    }
    api.playlists[str(uk_id)] = {
        "id": uk_id,
        "title": "Wrong UK shelf",
        "tracks": [],
    }
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/charts", params={"genre": "hip-hop-rap", "kind": "top"})
        assert r.status_code == 200
        body = r.json()
        assert body["kind"] == "top"
        assert body["source"] == "top50"
        assert body["source_title"] == "Top 50 US · Top 50 Hip Hop"
        assert body["updated_at"] == "2026-12-14T12:00:00Z"
        assert [t["id"] for t in body["tracks"]] == ["201", "202"]
        assert [t["rank"] for t in body["tracks"]] == [1, 2]

        assert len(api.calls_to("/charts/selections")) == 1
        assert len(api.calls_to(f"/playlists/{us_id}")) == 1
        assert not api.calls_to(f"/playlists/{uk_id}")


def test_charts_all_music_falls_back_to_trending_system_playlist(tmp_path: Path) -> None:
    api = FakeAPI()
    api.status_overrides["/charts"] = httpx.Response(404, json={})
    api.system_playlists["soundcloud:system-playlists:trending-by-genre:all-genres"] = {
        "title": "Trending All Genres",
        "last_updated": "2026-12-15T08:00:00Z",
        "tracks": [{"id": 301, "kind": "track", "policy": "ALLOW"}],
    }
    api.add_tracks(make_track(301))
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/charts", params={"genre": "all-music"})
        assert r.status_code == 200
        body = r.json()
        assert body["source"] == "trending_genre"
        assert body["source_title"] == "Trending All Genres"
        assert [t["id"] for t in body["tracks"]] == ["301"]


# --------------------------------------------------------------------------- search


def test_search_tracks_pagination_depth_limit_and_validation(tmp_path: Path) -> None:
    api = FakeAPI()
    api.search[("tracks", "phonk", 0)] = {
        "collection": [
            make_track(101),
            make_track(102, policy="BLOCK", streamable=False, media={"transcodings": []}),
        ],
        "total_results": 100,
        "next_href": "https://api-v2.soundcloud.com/search/tracks?q=phonk&offset=2",
    }
    api.search[("tracks", "phonk", 2)] = {
        "collection": [make_track(103)],
        "total_results": 100,
        "next_href": None,
    }
    api.search[("tracks", "phonk", 299)] = {
        "collection": [make_track(104)],
        "total_results": 1000,
        "next_href": "https://api-v2.soundcloud.com/search/tracks?q=phonk&offset=300",
    }
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/search", params={"q": "phonk", "type": "tracks", "limit": 2})
        assert r.status_code == 200
        body = r.json()
        assert body["query"] == "phonk"
        assert body["type"] == "tracks"
        assert body["total"] == 100
        assert body["limit"] == 2
        assert body["offset"] == 0
        assert body["has_more"] is True
        assert [t["id"] for t in body["tracks"]] == ["101", "102"]
        assert body["tracks"][1]["streamable"] is False
        assert body["tracks"][1]["policy"] == "BLOCK"
        assert body["playlists"] is None and body["users"] is None

        first_call = api.calls_to("/search/tracks")[0]
        assert dict(first_call.url.params) == {
            "q": "phonk",
            "limit": "2",
            "offset": "0",
            "client_id": TEST_CLIENT_ID,
        }

        r = tc.get("/api/search", params={"q": "phonk", "type": "tracks", "limit": 2, "offset": 2})
        assert r.status_code == 200
        second = r.json()
        assert [t["id"] for t in second["tracks"]] == ["103"]
        assert second["offset"] == 2
        # total still says 100 and next_href is absent, but results remain.
        assert second["has_more"] is True

        r = tc.get("/api/search", params={"q": "phonk", "type": "tracks", "limit": 2, "offset": 299})
        assert r.status_code == 200
        last = r.json()
        assert last["has_more"] is False  # SoundCloud depth ceiling reached (299 + 1 >= 300)

        calls_before = len(api.calls)
        r = tc.get("/api/search", params={"q": "deep", "type": "tracks", "offset": 300})
        assert r.status_code == 200
        assert r.json()["tracks"] == []
        assert r.json()["has_more"] is False
        assert len(api.calls) == calls_before  # no upstream call past the depth limit

        # Validation and empty-query behavior.
        r = tc.get("/api/search")
        assert r.status_code == 422
        err = r.json()["error"]
        assert err["code"] == "validation_error"
        assert err["details"][0]["field"] == "q"

        r = tc.get("/api/search", params={"q": "   "})
        assert r.status_code == 400
        assert r.json()["error"]["code"] == "invalid_query"

        r = tc.get("/api/search", params={"q": ""})
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "validation_error"

        r = tc.get("/api/search", params={"q": "phonk", "type": "artists"})
        assert r.status_code == 422
        assert r.json()["error"]["details"][0]["field"] == "type"

        for params in (
            {"q": "phonk", "limit": 0},
            {"q": "phonk", "limit": 51},
            {"q": "phonk", "offset": -1},
        ):
            r = tc.get("/api/search", params=params)
            assert r.status_code == 422
            assert r.json()["error"]["code"] == "validation_error"


def test_search_playlists_and_users(tmp_path: Path) -> None:
    api = FakeAPI()
    api.search[("playlists", "chill", 0)] = {
        "collection": [make_playlist(501)],
        "total_results": 1,
        "next_href": None,
    }
    api.search[("users", "artist", 0)] = {
        "collection": [make_user(8)],
        "total_results": 1,
        "next_href": None,
    }
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/search", params={"q": "chill", "type": "playlists"})
        assert r.status_code == 200
        body = r.json()
        assert body["type"] == "playlists"
        assert body["total"] == 1 and body["has_more"] is False
        assert body["tracks"] is None and body["users"] is None
        playlist = body["playlists"][0]
        assert playlist["id"] == "501"
        assert playlist["title"] == "Playlist 501"
        assert playlist["track_count"] == 2
        assert playlist["artwork_url"].endswith("-t500x500.jpg")
        assert playlist["user"]["username"] == "Artist 7"
        assert playlist["tracks"] is None  # compact search result

        r = tc.get("/api/search", params={"q": "artist", "type": "users"})
        assert r.status_code == 200
        body = r.json()
        assert body["type"] == "users"
        assert body["tracks"] is None and body["playlists"] is None
        user = body["users"][0]
        assert user["id"] == "8"
        assert user["username"] == "Artist 8"
        assert user["verified"] is True
        assert user["followers_count"] == 1200
        assert user["avatar_url"] == "https://i1.sndcdn.com/avatars-8-t300x300.jpg"


# --------------------------------------------------------------------------- resolve


def test_resolve_track_normalizes_url(tmp_path: Path) -> None:
    api = FakeAPI()
    canonical = "https://soundcloud.com/artist-7/track-101"
    api.resolve_by_url[canonical] = make_track(101)
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get(
            "/api/resolve",
            params={"url": "https://m.soundcloud.com/artist-7/track-101?si=abc&utm_source=x"},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["kind"] == "track"
        track = body["track"]
        assert track["id"] == "101"
        assert track["title"] == "Track 101"
        assert track["permalink_url"] == canonical
        assert track["streamable"] is True
        assert track["duration_ms"] == 185_000
        assert track["artist"] == "Artist 7"

        resolve_calls = api.calls_to("/resolve")
        assert len(resolve_calls) == 1
        assert resolve_calls[0].url.params["url"] == canonical

        r = tc.get("/api/resolve", params={"url": "https://soundcloud.com/artist-7/missing"})
        assert r.status_code == 404
        err = r.json()["error"]
        assert err["code"] == "not_found"
        assert "not found" in err["message"].lower()

        r = tc.get("/api/resolve", params={"url": "https://example.com/artist-7/track-101"})
        assert r.status_code == 400
        assert r.json()["error"]["code"] == "invalid_url"

        r = tc.get("/api/resolve")
        assert r.status_code == 422
        assert r.json()["error"]["details"][0]["field"] == "url"


def test_resolve_playlist_hydrates_stub_tracks(tmp_path: Path) -> None:
    api = FakeAPI()
    playlist_url = "https://soundcloud.com/artist-7/sets/playlist-501"
    raw_playlist = make_playlist(
        501,
        track_count=3,
        tracks=[
            {"id": 101, "kind": "track", "policy": "ALLOW"},
            make_track(102),
            {"id": 103, "kind": "track", "policy": "ALLOW"},
        ],
    )
    api.resolve_by_url[playlist_url] = raw_playlist
    api.add_tracks(
        make_track(101),
        make_track(102),
        make_track(103, policy="BLOCK", media={"transcodings": []}),
    )
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/resolve", params={"url": playlist_url + "?si=share"})
        assert r.status_code == 200
        body = r.json()
        assert body["kind"] == "playlist"
        playlist = body["playlist"]
        assert playlist["id"] == "501"
        assert playlist["title"] == "Playlist 501"
        assert playlist["track_count"] == 3
        assert [t["id"] for t in playlist["tracks"]] == ["101", "102", "103"]
        assert [t["title"] for t in playlist["tracks"]] == [
            "Track 101",
            "Track 102",
            "Track 103",
        ]
        assert playlist["tracks"][2]["streamable"] is False
        assert playlist["tracks"][2]["policy"] == "BLOCK"

        track_calls = api.calls_to("/tracks")
        assert len(track_calls) == 1
        # Stub + full + stub -> only stub ids are requested; full 102 is reused.
        assert sorted(track_calls[0].url.params["ids"].split(",")) == ["101", "103"]


def test_resolve_profile_paginates_dedupes_and_reports_complete(tmp_path: Path) -> None:
    api = FakeAPI()
    profile_url = "https://soundcloud.com/artist-7"
    api.resolve_by_url[profile_url] = make_user(7, track_count=4)
    api.user_page_size = 2
    api.user_tracks["7"] = [
        make_track(101),
        make_track(102),
        make_track(102),  # duplicate across page boundary
        make_track(103),
        make_track(104),
    ]
    api.add_tracks(make_track(101), make_track(102), make_track(103), make_track(104))
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        # A profile tab link resolves to the profile itself.
        r = tc.get("/api/resolve", params={"url": "https://soundcloud.com/artist-7/tracks"})
        assert r.status_code == 200
        body = r.json()
        assert body["kind"] == "user"
        assert body["user"]["id"] == "7"
        assert body["user"]["username"] == "Artist 7"
        assert body["tracks_complete"] is True
        assert [t["id"] for t in body["tracks"]] == ["101", "102", "103", "104"]
        assert all(t["title"].startswith("Track ") for t in body["tracks"])

        user_calls = api.calls_to("/users/7/tracks")
        assert len(user_calls) == 3
        assert [call.url.params.get("offset") for call in user_calls] == ["0", "2", "4"]
        assert all(call.url.params["client_id"] == TEST_CLIENT_ID for call in user_calls)
        assert len(api.calls_to("/tracks")) == 0  # all profile tracks were already full


def test_resolve_profile_respects_track_cap(tmp_path: Path) -> None:
    api = FakeAPI()
    profile_url = "https://soundcloud.com/artist-7"
    api.resolve_by_url[profile_url] = make_user(7, track_count=10)
    api.user_tracks["7"] = [make_track(500 + i) for i in range(10)]
    with make_test_client(tmp_path, api, user_tracks_max=2) as (tc, upstream, settings, app):
        r = tc.get("/api/resolve", params={"url": profile_url})
        assert r.status_code == 200
        body = r.json()
        assert body["kind"] == "user"
        assert body["tracks_complete"] is False
        assert [t["id"] for t in body["tracks"]] == ["500", "501"]
        assert len(api.calls_to("/users/7/tracks")) == 1


def test_resolve_unsupported_resource_kind(tmp_path: Path) -> None:
    api = FakeAPI()
    api.resolve_by_url["https://soundcloud.com/artist-7"] = {"kind": "comment", "id": 1}
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/resolve", params={"url": "https://soundcloud.com/artist-7"})
        assert r.status_code == 400
        assert r.json()["error"]["code"] == "unsupported_resource"


def test_resolve_short_share_link(tmp_path: Path) -> None:
    api = FakeAPI()
    canonical = "https://soundcloud.com/artist-7/track-101"
    api.resolve_by_url[canonical] = make_track(101)

    def web_handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "on.soundcloud.com":
            return httpx.Response(302, headers={"location": canonical + "?si=short"})
        return httpx.Response(404, text="not found")

    with make_test_client(tmp_path, api, web_handler=web_handler) as (tc, upstream, settings, app):
        r = tc.get("/api/resolve", params={"url": "https://on.soundcloud.com/abc123"})
        assert r.status_code == 200
        assert r.json()["kind"] == "track"
        assert r.json()["track"]["id"] == "101"
        assert len(upstream.web_requests("/abc123")) == 1
        assert api.calls_to("/resolve")[0].url.params["url"] == canonical


# --------------------------------------------------------------------------- CORS


def test_cors_wildcard_and_exposed_headers(tmp_path: Path) -> None:
    api = FakeAPI()
    api.chart_items = [{"track": make_track(1), "score": 1.0}]
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        origin = "https://frontend.vercel.app"
        r = tc.get("/api/charts", headers={"Origin": origin})
        assert r.status_code == 200
        assert r.headers["access-control-allow-origin"] == "*"
        exposed = r.headers["access-control-expose-headers"].lower()
        for header in (
            "accept-ranges",
            "cache-control",
            "content-disposition",
            "content-length",
            "content-range",
            "etag",
            "last-modified",
            "retry-after",
        ):
            assert header in exposed

        # Error envelopes still carry CORS headers.
        r = tc.get("/api/charts?genre=nope", headers={"Origin": origin})
        assert r.status_code == 400
        assert r.headers["access-control-allow-origin"] == "*"

        r = tc.options(
            "/api/charts",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "x-custom-header",
            },
        )
        assert r.status_code == 200
        assert r.headers["access-control-allow-origin"] == "*"
        allow_methods = r.headers["access-control-allow-methods"]
        assert "GET" in allow_methods and "HEAD" in allow_methods
        allow_headers = r.headers["access-control-allow-headers"].lower()
        assert allow_headers in ("*", "x-custom-header")


def test_cors_specific_origin_setting(tmp_path: Path) -> None:
    api = FakeAPI()
    api.chart_items = [{"track": make_track(1), "score": 1.0}]
    with make_test_client(tmp_path, api, cors_origins=("https://allowed.example",)) as (
        tc,
        upstream,
        settings,
        app,
    ):
        r = tc.get("/api/charts", headers={"Origin": "https://allowed.example"})
        assert r.status_code == 200
        assert r.headers["access-control-allow-origin"] == "https://allowed.example"

        r = tc.get("/api/charts", headers={"Origin": "https://evil.example"})
        assert r.status_code == 200
        assert "access-control-allow-origin" not in r.headers

        r = tc.options(
            "/api/charts",
            headers={
                "Origin": "https://evil.example",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert r.status_code == 400
