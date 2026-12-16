"""Tests for /api/download, caching, Range support and yt-dlp integration."""

from __future__ import annotations

import asyncio
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator
from urllib.parse import unquote

import httpx
import pytest
from starlette.responses import FileResponse

import app.downloader as downloader_module
from app.downloader import (
    AudioDownloader,
    _ExtractionError,
    _classify_error,
    _clean_ext,
    _safe_filename,
)
from app.errors import AppError
from app.normalize import normalize_track
from conftest import (
    TEST_CLIENT_ID,
    make_settings,
    make_test_client,
    make_track,
    make_user,
)

AUDIO_BYTES = bytes(range(256)) * 4  # 1024 bytes


class DownloadAPI:
    def __init__(self) -> None:
        self.resolve_by_url: dict[str, dict[str, Any]] = {}
        self.calls: list[httpx.Request] = []
        self.resolve_calls = 0

    def calls_to(self, path: str) -> list[httpx.Request]:
        return [request for request in self.calls if request.url.path == path]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        if request.url.path == "/resolve":
            self.resolve_calls += 1
            data = self.resolve_by_url.get(request.url.params.get("url", ""))
            if data is None:
                return httpx.Response(404, json={})
            return httpx.Response(200, json=data)
        return httpx.Response(404, json={})


def _install_fake_download(
    monkeypatch: pytest.MonkeyPatch,
    audio_bytes: bytes = AUDIO_BYTES,
    calls: list[dict[str, Any]] | None = None,
    delay: float = 0.0,
    result_overrides: dict[str, Any] | None = None,
):
    calls = calls if calls is not None else []

    def fake_download_sync(self, url, tmp_dir, client_id):
        calls.append({"url": url, "tmp_dir": tmp_dir, "client_id": client_id})
        if delay:
            time.sleep(delay)
        path = Path(tmp_dir) / "101.m4a"
        path.write_bytes(audio_bytes)
        result = {
            "path": path,
            "ext": "m4a",
            "title": "Info title",
            "artist": "Info artist",
        }
        if result_overrides:
            result.update(result_overrides)
        return result

    monkeypatch.setattr(AudioDownloader, "_download_sync", fake_download_sync)
    return calls


# --------------------------------------------------------------------------- happy path


def test_download_streams_caches_range_and_head(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    canonical = "https://soundcloud.com/artist-7/track-101"
    api = DownloadAPI()
    api.resolve_by_url[canonical] = make_track(
        101,
        title="My / Track: №1?",
        user=make_user(7, username="DJ Тест"),
    )
    download_calls = _install_fake_download(monkeypatch)
    origin = "https://frontend.vercel.app"

    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/download", params={"url": canonical}, headers={"Origin": origin})
        assert r.status_code == 200
        assert r.content == AUDIO_BYTES
        assert r.headers["content-type"] == "audio/mp4"
        assert r.headers["accept-ranges"] == "bytes"
        assert r.headers["content-length"] == str(len(AUDIO_BYTES))
        assert r.headers["etag"]
        assert r.headers["last-modified"]
        assert r.headers["cache-control"] == "public, max-age=86400"
        disposition = r.headers["content-disposition"]
        assert disposition.lower().startswith("inline;")
        assert "filename*=utf-8''" in disposition.lower()
        decoded = unquote(disposition)
        assert "DJ Тест" in decoded and "My _ Track_ №1_" in decoded and decoded.endswith(".m4a")
        # CORS headers are present on binary audio responses.
        assert r.headers["access-control-allow-origin"] == "*"
        exposed = r.headers["access-control-expose-headers"].lower()
        for header in ("accept-ranges", "content-disposition", "content-range", "etag"):
            assert header in exposed

        assert len(download_calls) == 1
        assert download_calls[0]["url"] == canonical
        assert download_calls[0]["client_id"] == TEST_CLIENT_ID
        assert api.resolve_calls == 1

        # Second request: served from cache without touching SoundCloud or yt-dlp.
        r = tc.get("/api/download", params={"url": canonical + "?si=share&utm_source=x"})
        assert r.status_code == 200
        assert r.content == AUDIO_BYTES
        assert len(download_calls) == 1
        assert api.resolve_calls == 1

        # m.soundcloud.com variant canonicalizes to the same cache entry.
        r = tc.get(
            "/api/download",
            params={"url": "https://m.soundcloud.com/artist-7/track-101?si=abc"},
        )
        assert r.status_code == 200
        assert r.content == AUDIO_BYTES
        assert len(download_calls) == 1
        assert api.resolve_calls == 1

        # Byte range request -> 206 Partial Content.
        r = tc.get(
            "/api/download",
            params={"url": canonical},
            headers={"Range": "bytes=10-99"},
        )
        assert r.status_code == 206
        assert r.content == AUDIO_BYTES[10:100]
        assert r.headers["content-range"] == f"bytes 10-99/{len(AUDIO_BYTES)}"
        assert r.headers["content-length"] == "90"
        assert r.headers["accept-ranges"] == "bytes"
        assert r.headers["cache-control"] == "public, max-age=86400"

        # Suffix range.
        r = tc.get(
            "/api/download",
            params={"url": canonical},
            headers={"Range": "bytes=-20"},
        )
        assert r.status_code == 206
        assert r.content == AUDIO_BYTES[-20:]
        assert r.headers["content-range"] == f"bytes {len(AUDIO_BYTES) - 20}-{len(AUDIO_BYTES) - 1}/{len(AUDIO_BYTES)}"

        # Unsatisfiable range.
        r = tc.get(
            "/api/download",
            params={"url": canonical},
            headers={"Range": "bytes=999999-"},
        )
        assert r.status_code == 416
        assert r.headers["content-range"] == f"bytes */{len(AUDIO_BYTES)}"

        # HEAD returns headers without a body.
        r = tc.head("/api/download", params={"url": canonical})
        assert r.status_code == 200
        assert r.content == b""
        assert r.headers["content-length"] == str(len(AUDIO_BYTES))
        assert r.headers["accept-ranges"] == "bytes"
        assert r.headers["content-type"] == "audio/mp4"
        assert r.headers["cache-control"].startswith("public")

        # The cache directory actually contains one audio file + sidecar.
        audio_files = [
            p
            for p in (settings.cache_dir / "audio").iterdir()
            if p.suffix != ".json"
        ]
        assert len(audio_files) == 1
        assert (settings.cache_dir / "audio").glob("*.json")
        # Temp download dirs are cleaned up.
        assert list((settings.cache_dir / "tmp").iterdir()) == []


def test_download_mp3_extension_content_type(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    canonical = "https://soundcloud.com/artist-7/track-101"
    api = DownloadAPI()
    api.resolve_by_url[canonical] = make_track(101)

    def fake_sync(self, url, tmp_dir, client_id):
        path = Path(tmp_dir) / "101.mp3"
        path.write_bytes(b"ID3fake-mp3-bytes")
        return {"path": path, "ext": "mp3", "title": "T", "artist": "A"}

    monkeypatch.setattr(AudioDownloader, "_download_sync", fake_sync)
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/download", params={"url": canonical})
        assert r.status_code == 200
        assert r.content == b"ID3fake-mp3-bytes"
        assert r.headers["content-type"] == "audio/mpeg"
        assert unquote(r.headers["content-disposition"]).endswith(".mp3")


def test_download_ttl_zero_redownloads(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    canonical = "https://soundcloud.com/artist-7/track-101"
    api = DownloadAPI()
    api.resolve_by_url[canonical] = make_track(101)
    calls = _install_fake_download(monkeypatch)
    with make_test_client(tmp_path, api, audio_cache_ttl_seconds=0) as (tc, upstream, settings, app):
        assert tc.get("/api/download", params={"url": canonical}).status_code == 200
        assert tc.get("/api/download", params={"url": canonical}).status_code == 200
        assert len(calls) == 2
        assert api.resolve_calls == 2


# --------------------------------------------------------------------------- error paths


def test_download_rejects_unplayable_and_non_track(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    api = DownloadAPI()
    blocked_url = "https://soundcloud.com/artist-7/track-102"
    snip_url = "https://soundcloud.com/artist-7/track-103"
    profile_url = "https://soundcloud.com/artist-7"
    api.resolve_by_url[blocked_url] = make_track(
        102, policy="BLOCK", streamable=False, media={"transcodings": []}
    )
    api.resolve_by_url[snip_url] = make_track(103, policy="SNIP")
    api.resolve_by_url[profile_url] = make_user(7)
    calls = _install_fake_download(monkeypatch)

    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/download", params={"url": blocked_url})
        assert r.status_code == 451
        assert r.json()["error"]["code"] == "track_unavailable"

        r = tc.get("/api/download", params={"url": snip_url})
        assert r.status_code == 403
        assert r.json()["error"]["code"] == "preview_only"

        r = tc.get("/api/download", params={"url": profile_url})
        assert r.status_code == 400
        assert r.json()["error"]["code"] == "not_a_track"

        r = tc.get("/api/download", params={"url": "https://soundcloud.com/artist-7/missing"})
        assert r.status_code == 404
        assert r.json()["error"]["code"] == "not_found"

        r = tc.get("/api/download", params={"url": "https://example.com/not-soundcloud"})
        assert r.status_code == 400
        assert r.json()["error"]["code"] == "invalid_url"

        r = tc.get("/api/download")
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "validation_error"

        assert calls == []
        audio_files = [p for p in (settings.cache_dir / "audio").iterdir() if p.suffix != ".json"]
        assert audio_files == []
        assert list((settings.cache_dir / "tmp").iterdir()) == []


@pytest.mark.parametrize(
    ("kind", "message", "expected_status", "expected_code"),
    [
        (
            "geo",
            "ERROR: This video is not available from your location due to geo restriction",
            451,
            "geo_blocked",
        ),
        (
            "network",
            "ERROR: Unable to download webpage: timed out",
            502,
            "upstream_unavailable",
        ),
        (
            "unavailable",
            "ERROR: Track is not available",
            404,
            "audio_unavailable",
        ),
        (
            "generic",
            "ERROR: something weird happened",
            502,
            "download_failed",
        ),
    ],
)
def test_download_maps_extraction_errors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    kind: str,
    message: str,
    expected_status: int,
    expected_code: str,
) -> None:
    canonical = "https://soundcloud.com/artist-7/track-101"
    api = DownloadAPI()
    api.resolve_by_url[canonical] = make_track(101)

    def failing_sync(self, url, tmp_dir, client_id):
        raise _ExtractionError(message, kind)

    monkeypatch.setattr(AudioDownloader, "_download_sync", failing_sync)
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/download", params={"url": canonical})
        assert r.status_code == expected_status
        assert r.json()["error"]["code"] == expected_code
        # Failed downloads do not leave temp files behind.
        assert list((settings.cache_dir / "tmp").iterdir()) == []
        assert [p for p in (settings.cache_dir / "audio").iterdir() if p.suffix != ".json"] == []


def test_format_selector_prefers_progressive_then_clean_hls_and_skips_snippets() -> None:
    def fmt(format_id: str, protocol: str = "http", abr: int = 128, **extra: Any) -> dict[str, Any]:
        base: dict[str, Any] = {
            "format_id": format_id,
            "url": f"https://example.invalid/{format_id}",
            "ext": "mp3" if "mp3" in format_id else "m4a",
            "acodec": "mp3" if "mp3" in format_id else "mp4a.40.2",
            "vcodec": "none",
            "protocol": protocol,
            "abr": abr,
            "quality": 0,
        }
        base.update(extra)
        return base

    formats = [
        fmt("hls_aac_160k_preview", "m3u8_native", 160, preference=-10),
        fmt("http_mp3_128k_preview", "http", 128, preference=-10),
        fmt("hls-aes_aac_160k", "m3u8_native", 160),
        fmt("hls_mp3_128k", "m3u8_native", 128),
        fmt("hls_aac_160k", "m3u8_native", 160),
        fmt("http_mp3_128k", "http", 128),
        fmt("http_opus_160k", "http", 160),
    ]
    ydl = downloader_module.yt_dlp.YoutubeDL({"quiet": True})
    selector = ydl.build_format_selector(downloader_module._YTDLP_FORMAT)

    def pick(candidates: list[dict[str, Any]]) -> str | None:
        ctx = {"formats": candidates, "incomplete_formats": False, "has_merged_format": False}
        selected = list(selector(ctx))
        return selected[0]["format_id"] if selected else None

    assert pick(formats) == "http_mp3_128k"
    without_progressive = [f for f in formats if "http_mp3" not in f["format_id"]]
    assert pick(without_progressive) == "hls_aac_160k"
    without_aac = [f for f in without_progressive if "hls_aac" not in f["format_id"]]
    assert pick(without_aac) == "hls_mp3_128k"
    only_preview_or_drm = [
        f for f in formats if any(k in f["format_id"] for k in ("preview", "aes", "opus"))
    ]
    assert pick(only_preview_or_drm) is None


def test_download_rejects_short_preview_audio_without_caching(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import io
    import wave

    canonical = "https://soundcloud.com/artist-7/track-101"
    api = DownloadAPI()
    api.resolve_by_url[canonical] = make_track(101, duration=180_000, full_duration=185_000)

    def make_wav(seconds: int) -> bytes:
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(8000)
            wav.writeframes(b"\x00\x00" * (8000 * seconds))
        return buffer.getvalue()

    short_wav = make_wav(5)

    def fake_sync(self, url, tmp_dir, client_id):
        path = Path(tmp_dir) / "101.wav"
        path.write_bytes(short_wav)
        return {
            "path": path,
            "ext": "wav",
            "title": "Track 101",
            "artist": "Artist 7",
            "format_id": "http_mp3_128k",
        }

    monkeypatch.setattr(AudioDownloader, "_download_sync", fake_sync)
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/download", params={"url": canonical})
        assert r.status_code == 422
        error = r.json()["error"]
        assert error["code"] == "full_version_unavailable"
        assert error["message"] == downloader_module.FULL_VERSION_UNAVAILABLE_MESSAGE
        assert error["message"] == (
            "Полная версия трека недоступна без VPN или подписки SoundCloud Go+"
        )
        # Nothing is written to the disk cache or left in tmp.
        assert [p for p in (settings.cache_dir / "audio").iterdir()] == []
        assert list((settings.cache_dir / "tmp").iterdir()) == []
        # A second request retries instead of serving a cached snip.
        r = tc.get("/api/download", params={"url": canonical})
        assert r.status_code == 422

        # For short source tracks (<= 30 s metadata) a short file is legitimate.
        api.resolve_by_url[canonical] = make_track(101, duration=20_000, full_duration=20_000)
        with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
            r = tc.get("/api/download", params={"url": canonical})
            assert r.status_code == 200
            assert r.headers["content-type"] == "audio/wav"


def test_download_rejects_preview_format_id_and_maps_errors(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    canonical = "https://soundcloud.com/artist-7/track-101"
    api = DownloadAPI()
    api.resolve_by_url[canonical] = make_track(101)
    _install_fake_download(
        monkeypatch, result_overrides={"format_id": "hls_aac_160k_preview"}
    )
    with make_test_client(tmp_path, api) as (tc, upstream, settings, app):
        r = tc.get("/api/download", params={"url": canonical})
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "full_version_unavailable"

    assert _classify_error("ERROR: Requested format is not available") == "preview"
    assert _classify_error("ERROR: This video is DRM protected") == "preview"


def test_download_rejects_too_large_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    canonical = "https://soundcloud.com/artist-7/track-101"
    api = DownloadAPI()
    api.resolve_by_url[canonical] = make_track(101)
    _install_fake_download(monkeypatch, audio_bytes=b"x" * 500)
    with make_test_client(tmp_path, api, max_audio_file_bytes=100) as (tc, upstream, settings, app):
        r = tc.get("/api/download", params={"url": canonical})
        assert r.status_code == 413
        assert r.json()["error"]["code"] == "file_too_large"
        assert list((settings.cache_dir / "tmp").iterdir()) == []
        assert [p for p in (settings.cache_dir / "audio").iterdir() if p.suffix != ".json"] == []


# --------------------------------------------------------------------------- helpers / eviction / concurrency


def test_classify_error_messages() -> None:
    assert _classify_error("This video is not available from your location due to geo restriction") == "geo"
    assert _classify_error("SoundCloud blocked it in your country") == "geo"
    assert _classify_error("Unable to download webpage: [WinError 10054] remote end closed") == "network"
    assert _classify_error("Read timed out") == "network"
    assert _classify_error("ERROR: Track is not available") == "unavailable"
    assert _classify_error("HTTP Error 404: Not Found") == "unavailable"
    assert _classify_error("something else entirely") == "generic"


def test_safe_filename_and_ext_helpers() -> None:
    assert _safe_filename("My / Track: №1?", "DJ Тест", "m4a") == "DJ Тест - My _ Track_ №1_.m4a"
    assert _safe_filename(None, None, "mp3") == "track.mp3"
    assert _safe_filename("  a   b  ", "", "m4a") == "a b.m4a"
    assert len(_safe_filename("x" * 300, "y" * 300, "m4a")) <= 124
    assert _clean_ext("M4A") == "m4a"
    assert _clean_ext(".mp3") == "mp3"
    assert _clean_ext(None, Path("file.ogg")) == "ogg"
    assert _clean_ext("../bad ext") == "m4a"


def test_find_downloaded_file_variants(tmp_path: Path) -> None:
    part = tmp_path / "track.m4a.part"
    part.write_bytes(b"x" * 1000)
    assert AudioDownloader._find_downloaded_file({"requested_downloads": []}, tmp_path) is None

    real = tmp_path / "track.m4a"
    real.write_bytes(b"done")
    info = {"requested_downloads": [{"filepath": str(real)}], "ext": "m4a"}
    assert AudioDownloader._find_downloaded_file(info, tmp_path) == real
    assert AudioDownloader._find_downloaded_file({}, tmp_path, str(real)) == real

    # Fallback scan ignores .part files and picks the largest completed file.
    other = tmp_path / "other.webm"
    other.write_bytes(b"y" * 500)
    real.unlink()
    found = AudioDownloader._find_downloaded_file({}, tmp_path)
    assert found == other


def test_eviction_removes_expired_and_old_but_keeps_recent(tmp_path: Path) -> None:
    settings = make_settings(
        tmp_path,
        audio_cache_max_bytes=800,
        audio_cache_ttl_seconds=3600,
    )
    downloader = AudioDownloader(client=None, service=None, settings=settings)  # type: ignore[arg-type]
    audio_dir = settings.cache_dir / "audio"
    now = time.time()

    expired = audio_dir / "expired.m4a"
    expired.write_bytes(b"e" * 100)
    os.utime(expired, (now - 7200, now - 7200))

    old = audio_dir / "old.m4a"
    old.write_bytes(b"o" * 700)
    os.utime(old, (now - 500, now - 500))

    fresh = audio_dir / "fresh.m4a"
    fresh.write_bytes(b"f" * 700)
    os.utime(fresh, (now - 10, now - 10))

    sidecar = audio_dir / "fresh.json"
    sidecar.write_text("{}", encoding="utf-8")

    downloader._evict_sync(set())
    assert not expired.exists()
    assert not old.exists()
    assert fresh.exists()
    assert sidecar.exists()  # metadata files are not counted or removed

    # Excluded files are never evicted, even when over budget and old.
    excluded = audio_dir / "excluded.m4a"
    excluded.write_bytes(b"x" * 900)
    os.utime(excluded, (now - 500, now - 500))
    downloader._evict_sync({excluded})
    assert excluded.exists()
    assert fresh.exists()


def test_download_sync_seeds_ytdlp_and_extracts(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    settings = make_settings(tmp_path)
    downloader = AudioDownloader(client=None, service=None, settings=settings)  # type: ignore[arg-type]
    tmp_dir = tmp_path / "work"
    tmp_dir.mkdir()
    captured: dict[str, Any] = {"stored": [], "extract": [], "options": None, "opened": 0}

    class FakeCache:
        def store(self, section: str, key: str, value: Any) -> None:
            captured["stored"].append((section, key, value))

    class FakeYDL:
        def __init__(self, options: dict[str, Any]) -> None:
            captured["options"] = options
            self.cache = FakeCache()

        def __enter__(self) -> "FakeYDL":
            captured["opened"] += 1
            return self

        def __exit__(self, *exc_info: Any) -> bool:
            return False

        def extract_info(self, url: str, download: bool = True, ie_key: str | None = None):
            captured["extract"].append((url, download, ie_key))
            out = Path(
                captured["options"]["outtmpl"]
                .replace("%(id)s", "101")
                .replace("%(ext)s", "m4a")
            )
            out.write_bytes(b"fake-audio")
            return {
                "id": 101,
                "ext": "m4a",
                "title": "Track 101",
                "uploader": "Artist 7",
                "requested_downloads": [{"filepath": str(out)}],
            }

        def prepare_filename(self, info: dict[str, Any]) -> str:
            return str(tmp_dir / "101.m4a")

    monkeypatch.setattr(downloader_module.yt_dlp, "YoutubeDL", FakeYDL)
    result = downloader._download_sync(
        "https://soundcloud.com/artist-7/track-101", tmp_dir, "seeded-client-id"
    )
    assert result["path"] == tmp_dir / "101.m4a"
    assert result["ext"] == "m4a"
    assert result["title"] == "Track 101"
    assert result["artist"] == "Artist 7"
    assert captured["stored"] == [("soundcloud", "client_id", "seeded-client-id")]
    assert captured["extract"] == [
        ("https://soundcloud.com/artist-7/track-101", True, "Soundcloud")
    ]
    options = captured["options"]
    assert options["quiet"] is True
    assert options["noplaylist"] is True
    assert options["format"] == downloader_module._YTDLP_FORMAT
    assert "http_mp3" in options["format"]
    assert "hls_aac" in options["format"] and "hls_mp3" in options["format"]
    assert "format_id!*=preview" in options["format"]
    assert options["cachedir"] == str(settings.cache_dir / "yt-dlp")
    assert options["outtmpl"].startswith(str(tmp_dir))


@pytest.mark.parametrize(
    ("message", "expected_kind"),
    [
        ("ERROR: This video is not available from your location due to geo restriction", "geo"),
        ("ERROR: Unable to download webpage: connection reset", "network"),
        ("ERROR: something odd", "generic"),
    ],
)
def test_download_sync_maps_ytdlp_download_errors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    message: str,
    expected_kind: str,
) -> None:
    settings = make_settings(tmp_path)
    downloader = AudioDownloader(client=None, service=None, settings=settings)  # type: ignore[arg-type]
    tmp_dir = tmp_path / "work"
    tmp_dir.mkdir()

    class FakeCache:
        def store(self, *args: Any) -> None:
            return None

    class FailingYDL:
        def __init__(self, options: dict[str, Any]) -> None:
            self.cache = FakeCache()

        def __enter__(self) -> "FailingYDL":
            return self

        def __exit__(self, *exc_info: Any) -> bool:
            return False

        def extract_info(self, *args: Any, **kwargs: Any):
            raise downloader_module.DownloadError(message)

    monkeypatch.setattr(downloader_module.yt_dlp, "YoutubeDL", FailingYDL)
    with pytest.raises(_ExtractionError) as excinfo:
        downloader._download_sync("https://soundcloud.com/artist-7/track-101", tmp_dir, "cid")
    assert excinfo.value.kind == expected_kind
    assert message in str(excinfo.value)


@pytest.mark.asyncio
async def test_download_single_flight_deduplicates_concurrent_requests(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    canonical = "https://soundcloud.com/artist-7/track-101"
    raw_track = make_track(101)
    track = normalize_track(raw_track)
    assert track is not None
    settings = make_settings(tmp_path)

    class FakeClient:
        async def normalize_url(self, raw_url: str) -> str:
            return canonical

        async def get_client_id(self) -> str:
            return TEST_CLIENT_ID

    class FakeService:
        def __init__(self) -> None:
            self.calls = 0

        async def get_track_for_download(self, normalized_url: str):
            self.calls += 1
            return normalized_url, raw_track, track

    downloader = AudioDownloader(client=FakeClient(), service=FakeService(), settings=settings)  # type: ignore[arg-type]
    download_calls: list[str] = []

    def fake_download_sync(self, url, tmp_dir, client_id):
        download_calls.append(url)
        time.sleep(0.05)
        path = Path(tmp_dir) / "101.m4a"
        path.write_bytes(b"single-flight-audio")
        return {"path": path, "ext": "m4a", "title": "Track 101", "artist": "Artist 7"}

    monkeypatch.setattr(AudioDownloader, "_download_sync", fake_download_sync)
    responses = await asyncio.gather(
        downloader.download(canonical),
        downloader.download(canonical),
    )
    assert all(isinstance(response, FileResponse) for response in responses)
    assert download_calls == [canonical]
    assert downloader.service.calls == 1  # type: ignore[attr-defined]
    assert responses[0].path == responses[1].path
    assert Path(responses[0].path).read_bytes() == b"single-flight-audio"
    assert list((settings.cache_dir / "tmp").iterdir()) == []
