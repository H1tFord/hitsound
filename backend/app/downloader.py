"""Audio fetching + bounded disk cache for ``/api/download``.

In 2026 SoundCloud's anonymous API commonly exposes HLS transcodings (and
sometimes preview/truncated streams), so the download endpoint uses yt-dlp
(which understands the HLS playlist and the current API quirks) inside a worker
thread, prefers progressive MP3 / clean unencrypted HLS, validates the
selected format and the downloaded duration, stores the resulting audio file
in a bounded cache directory, and serves it through Starlette's ``FileResponse``
(which implements HTTP Range requests, ETag/Last-Modified and HEAD).

A cache hit is served without calling the SoundCloud API at all, which keeps
playback working while the server's upstream is slow or temporarily blocked.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yt_dlp
from mutagen import File as MutagenFile
from starlette.responses import FileResponse
from yt_dlp.utils import DownloadError

from .client import SoundCloudClient
from .config import Settings
from .errors import AppError
from .models import Track
from .service import SoundCloudService

logger = logging.getLogger("soundcloud_pwa.downloader")

BROWSER_CACHE_SECONDS = 24 * 60 * 60
_DOWNLOAD_TIMEOUT_SECONDS = 600.0

# SoundCloud sometimes serves 30-second Go+ previews (or 8-second broken snips)
# instead of the full track. Only trust direct progressive MP3 (``http_mp3``)
# and unencrypted HLS AAC/MP3 (``hls_aac`` / ``hls_mp3``); previews carry a
# ``_preview`` suffix and encrypted/DRM HLS gets an ``hls-aes`` prefix.
_YTDLP_FORMAT = (
    "(bestaudio[format_id*=http_mp3][format_id!*=preview])"
    "/(bestaudio[format_id*=hls_aac][format_id!*=preview][format_id!*=aes])"
    "/(bestaudio[format_id*=hls_mp3][format_id!*=preview][format_id!*=aes])"
)
_PREVIEW_GUARD_METADATA_SECONDS = 30.0
_PREVIEW_GUARD_MIN_DOWNLOADED_SECONDS = 15.0
FULL_VERSION_UNAVAILABLE_MESSAGE = (
    "Полная версия трека недоступна без VPN или подписки SoundCloud Go+"
)
_FFPROBE_TIMEOUT_SECONDS = 10.0

_MEDIA_TYPES: dict[str, str] = {
    "m4a": "audio/mp4",
    "mp4": "audio/mp4",
    "aac": "audio/aac",
    "mp3": "audio/mpeg",
    "opus": "audio/ogg",
    "ogg": "audio/ogg",
    "oga": "audio/ogg",
    "wav": "audio/wav",
    "flac": "audio/flac",
}

_EXT_RE = re.compile(r"^[a-z0-9]{1,5}$")
_BAD_FILENAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f\x7f]+')
_SPACE_RE = re.compile(r"\s+")
_UNPLAYABLE_POLICIES = {"BLOCK", "SNIP"}


@dataclass(frozen=True)
class CacheEntry:
    path: Path
    ext: str
    media_type: str
    filename: str


class _ExtractionError(Exception):
    """Internal error for a failed yt-dlp download (mapped to AppError later)."""

    def __init__(self, message: str, kind: str = "generic") -> None:
        super().__init__(message)
        self.kind = kind


class _YtDlpLogger:
    """Keep yt-dlp quiet; retain warnings/errors for diagnostics."""

    def __init__(self) -> None:
        self.messages: list[str] = []

    def debug(self, message: str) -> None:  # noqa: D102 - yt-dlp callback
        return None

    def info(self, message: str) -> None:  # pragma: no cover - defensive
        return None

    def warning(self, message: str) -> None:
        if len(self.messages) < 20:
            self.messages.append(str(message))

    def error(self, message: str) -> None:
        if len(self.messages) < 20:
            self.messages.append(str(message))


def _classify_error(message: str) -> str:
    lower = (message or "").lower()
    geo_markers = (
        "geo restriction",
        "not available from your location",
        "blocked it in your country",
        "not available in your country",
        "geo-blocked",
        "geo restricted",
        "due to geo",
    )
    if any(marker in lower for marker in geo_markers):
        return "geo"
    network_markers = (
        "unable to download webpage",
        "unable to download json metadata",
        "timed out",
        "timeout",
        "connection",
        "network",
        "winerror",
        "remote end closed",
        "unable to connect",
        "temporary failure",
        "name resolution",
    )
    if any(marker in lower for marker in network_markers):
        return "network"
    unavailable_markers = (
        "video unavailable",
        "track is not available",
        "this video is not available",
        "404",
        "not found",
        "has been removed",
        "deleted",
    )
    if any(marker in lower for marker in unavailable_markers):
        return "unavailable"
    preview_markers = (
        "requested format is not available",
        "only available as a preview",
        "preview only",
        "drm protected",
        "drm",
    )
    if any(marker in lower for marker in preview_markers):
        return "preview"
    return "generic"


def _is_disallowed_format_id(format_id: Any) -> bool:
    """True for preview (``*_preview``) and encrypted/DRM (``hls-aes_*``) formats."""

    value = format_id.strip().lower() if isinstance(format_id, str) else ""
    if not value:
        return False
    return "preview" in value or "aes" in value or "encrypted" in value or "drm" in value


def _probe_duration_with_mutagen(path: Path) -> float | None:
    try:
        audio = MutagenFile(str(path))
    except Exception:
        return None
    info = getattr(audio, "info", None) if audio is not None else None
    length = getattr(info, "length", None) if info is not None else None
    if isinstance(length, (int, float)) and length > 0:
        return float(length)
    return None


def _probe_duration_with_ffprobe(path: Path) -> float | None:
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return None
    try:
        completed = subprocess.run(
            [
                ffprobe,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(path),
            ],
            capture_output=True,
            text=True,
            timeout=_FFPROBE_TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if completed.returncode != 0:
        return None
    try:
        duration = float((completed.stdout or "").strip().splitlines()[0])
    except (ValueError, IndexError):
        return None
    return duration if duration > 0 else None


def _probe_audio_duration(path: Path) -> float | None:
    """Best-effort duration (seconds) of a downloaded audio file."""

    duration = _probe_duration_with_mutagen(path)
    if duration is not None:
        return duration
    return _probe_duration_with_ffprobe(path)


def _media_type_for_ext(ext: str) -> str:
    return _MEDIA_TYPES.get(ext, "application/octet-stream")


def _safe_filename(title: str | None, artist: str | None, ext: str) -> str:
    parts = [part.strip() for part in (artist, title) if isinstance(part, str) and part.strip()]
    base = " - ".join(parts) or "track"
    base = _BAD_FILENAME_RE.sub("_", base)
    base = _SPACE_RE.sub(" ", base).strip(" .")
    if len(base) > 120:
        base = base[:120].rstrip(" .")
    return f"{base or 'track'}.{ext}"


def _clean_ext(raw_ext: Any, fallback_path: Path | None = None) -> str:
    ext = raw_ext.strip().lower().lstrip(".") if isinstance(raw_ext, str) else ""
    if not ext and fallback_path is not None:
        ext = fallback_path.suffix.lower().lstrip(".")
    if not _EXT_RE.match(ext or ""):
        ext = "m4a"
    return ext


class AudioDownloader:
    """Resolve, download, cache and serve SoundCloud track audio."""

    def __init__(
        self,
        client: SoundCloudClient,
        service: SoundCloudService,
        settings: Settings,
    ) -> None:
        self.client = client
        self.service = service
        self.settings = settings
        self.audio_dir = settings.cache_dir / "audio"
        self.tmp_dir = settings.cache_dir / "tmp"
        self.ytdlp_cache_dir = settings.cache_dir / "yt-dlp"
        self._locks: dict[str, asyncio.Lock] = {}
        self._locks_guard = asyncio.Lock()
        self._evict_lock = asyncio.Lock()
        self.audio_dir.mkdir(parents=True, exist_ok=True)
        self.tmp_dir.mkdir(parents=True, exist_ok=True)
        self.ytdlp_cache_dir.mkdir(parents=True, exist_ok=True)

    # ------------------------------------------------------------------ public API

    async def download(self, raw_url: str, *, head: bool = False) -> FileResponse:
        normalized_url = await self.client.normalize_url(raw_url)
        digest = self._digest(normalized_url)

        entry = await self._lookup_cache(digest)
        if entry is None:
            lock = await self._lock_for(digest)
            async with lock:
                entry = await self._lookup_cache(digest)
                if entry is None:
                    entry = await self._download_and_cache(normalized_url, digest)
        return self._file_response(entry)

    # ------------------------------------------------------------------ helpers

    @staticmethod
    def _digest(normalized_url: str) -> str:
        return hashlib.sha256(normalized_url.encode("utf-8")).hexdigest()[:24]

    async def _lock_for(self, digest: str) -> asyncio.Lock:
        async with self._locks_guard:
            lock = self._locks.get(digest)
            if lock is None:
                lock = asyncio.Lock()
                self._locks[digest] = lock
            return lock

    @staticmethod
    def _ensure_playable(raw: dict[str, Any]) -> None:
        policy = raw.get("policy")
        policy = policy.upper() if isinstance(policy, str) else None

        media = raw.get("media")
        has_empty_transcodings = (
            isinstance(media, dict)
            and isinstance(media.get("transcodings"), list)
            and len(media["transcodings"]) == 0
        )

        if policy == "SNIP":
            raise AppError(
                403,
                "preview_only",
                "This track is only available as a 30-second preview or requires Go+.",
            )
        if policy in _UNPLAYABLE_POLICIES or raw.get("streamable") is False or has_empty_transcodings:
            raise AppError(
                451,
                "track_unavailable",
                "This track is not streamable (geo-blocked, private or unavailable "
                "in the server's region).",
            )

    def _file_response(self, entry: CacheEntry) -> FileResponse:
        headers = {"Cache-Control": f"public, max-age={BROWSER_CACHE_SECONDS}"}
        return FileResponse(
            path=str(entry.path),
            media_type=entry.media_type,
            filename=entry.filename,
            content_disposition_type="inline",
            headers=headers,
        )

    # ------------------------------------------------------------------ cache lookup

    def _lookup_cache_sync(self, digest: str) -> CacheEntry | None:
        ttl = int(self.settings.audio_cache_ttl_seconds)
        if ttl <= 0:
            return None

        audio_dir = self.audio_dir
        now = time.time()
        meta_path = audio_dir / f"{digest}.json"
        meta: dict[str, Any] = {}
        if meta_path.is_file():
            try:
                loaded = json.loads(meta_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    meta = loaded
            except (OSError, ValueError):
                meta = {}

        file_name = meta.get("file")
        candidate: Path | None = None
        if isinstance(file_name, str) and file_name and Path(file_name).name == file_name:
            path = audio_dir / file_name
            if path.is_file():
                candidate = path
        if candidate is None:
            # Fallback: locate by digest prefix if the sidecar is missing/corrupt.
            for path in sorted(audio_dir.glob(f"{digest}*")):
                if path.is_file() and path.suffix.lower() != ".json" and not path.name.endswith((".part", ".tmp")):
                    candidate = path
                    break
        if candidate is None:
            return None

        try:
            stat = candidate.stat()
        except OSError:
            return None
        if stat.st_size <= 0:
            return None
        if now - stat.st_mtime > ttl:
            return None

        # Mark as recently used for LRU eviction (best-effort; may fail on Windows
        # if the file is currently open for streaming, which is harmless).
        try:
            os.utime(candidate, None)
        except OSError:
            pass

        ext = _clean_ext(meta.get("ext"), candidate)
        media_type = meta.get("media_type")
        if not isinstance(media_type, str) or not media_type:
            media_type = _media_type_for_ext(ext)
        filename = meta.get("filename")
        if not isinstance(filename, str) or not filename:
            filename = f"{digest}.{ext}"
        return CacheEntry(path=candidate, ext=ext, media_type=media_type, filename=filename)

    async def _lookup_cache(self, digest: str) -> CacheEntry | None:
        return await asyncio.to_thread(self._lookup_cache_sync, digest)

    # ------------------------------------------------------------------ download

    async def _download_and_cache(self, normalized_url: str, digest: str) -> CacheEntry:
        _resolved_url, raw, track = await self.service.get_track_for_download(normalized_url)
        self._ensure_playable(raw)

        client_id = await self.client.get_client_id()
        tmp_dir = self.tmp_dir / f"{digest}-{uuid.uuid4().hex[:12]}"
        await asyncio.to_thread(tmp_dir.mkdir, parents=True, exist_ok=True)
        try:
            try:
                result = await asyncio.wait_for(
                    asyncio.to_thread(self._download_sync, normalized_url, tmp_dir, client_id),
                    timeout=_DOWNLOAD_TIMEOUT_SECONDS,
                )
            except asyncio.TimeoutError as exc:
                raise AppError(
                    504,
                    "download_timeout",
                    "Downloading audio from SoundCloud timed out. Please try again.",
                ) from exc
            except _ExtractionError as exc:
                logger.warning("yt-dlp failed for %s (%s): %s", normalized_url, exc.kind, exc)
                self._raise_for_extraction_error(exc)

            downloaded_path: Path = result["path"]
            try:
                size = downloaded_path.stat().st_size
            except OSError as exc:
                raise AppError(502, "download_failed", "Downloaded audio file is missing.") from exc
            if size <= 0:
                raise AppError(502, "download_failed", "SoundCloud returned an empty audio file.")
            if size > self.settings.max_audio_file_bytes:
                raise AppError(
                    413,
                    "file_too_large",
                    "This track exceeds the server's maximum download size.",
                )

            format_id = result.get("format_id")
            if _is_disallowed_format_id(format_id):
                logger.warning(
                    "Rejected preview/DRM format %r for %s", format_id, normalized_url
                )
                raise AppError(
                    422,
                    "full_version_unavailable",
                    FULL_VERSION_UNAVAILABLE_MESSAGE,
                )

            metadata_duration = (track.duration_ms or 0) / 1000.0
            downloaded_duration = await asyncio.to_thread(
                _probe_audio_duration, downloaded_path
            )
            if (
                metadata_duration > _PREVIEW_GUARD_METADATA_SECONDS
                and downloaded_duration is not None
                and downloaded_duration < _PREVIEW_GUARD_MIN_DOWNLOADED_SECONDS
            ):
                logger.warning(
                    "Downloaded audio for %s is too short (%.1fs vs %.1fs metadata); "
                    "refusing to cache a preview/truncated file.",
                    normalized_url,
                    downloaded_duration,
                    metadata_duration,
                )
                raise AppError(
                    422,
                    "full_version_unavailable",
                    FULL_VERSION_UNAVAILABLE_MESSAGE,
                )

            ext = _clean_ext(result.get("ext"), downloaded_path)
            title = track.title or result.get("title")
            artist = track.user.username if track.user else result.get("artist")
            filename = _safe_filename(title, artist, ext)
            meta: dict[str, Any] = {
                "file": f"{digest}.{ext}",
                "ext": ext,
                "media_type": _media_type_for_ext(ext),
                "filename": filename,
                "size": size,
                "created_at": time.time(),
                "track_id": track.id,
                "title": title,
                "artist": artist,
            }
            if downloaded_duration is not None:
                meta["duration"] = round(downloaded_duration, 3)
            if isinstance(format_id, str) and format_id:
                meta["format_id"] = format_id
            final_path = await asyncio.to_thread(
                self._finalize_sync, downloaded_path, digest, ext, meta
            )
            await self._evict_cache(exclude={final_path, self.audio_dir / f"{digest}.json"})
            return CacheEntry(
                path=final_path,
                ext=ext,
                media_type=meta["media_type"],
                filename=filename,
            )
        finally:
            await asyncio.to_thread(shutil.rmtree, tmp_dir, True)

    def _raise_for_extraction_error(self, exc: _ExtractionError) -> None:
        if exc.kind == "geo":
            raise AppError(
                451,
                "geo_blocked",
                "This track is blocked in the server's region and cannot be downloaded.",
            ) from exc
        if exc.kind == "network":
            raise AppError(
                502,
                "upstream_unavailable",
                "Could not reach SoundCloud's audio servers. Please try again later.",
            ) from exc
        if exc.kind == "unavailable":
            raise AppError(
                404,
                "audio_unavailable",
                "This track's audio is not available (it may be private, removed or region-restricted).",
            ) from exc
        if exc.kind == "preview":
            raise AppError(
                422,
                "full_version_unavailable",
                FULL_VERSION_UNAVAILABLE_MESSAGE,
            ) from exc
        raise AppError(
            502,
            "download_failed",
            "Could not download audio from SoundCloud. Please try again later.",
        ) from exc

    # ------------------------------------------------------------------ yt-dlp (worker thread)

    def _download_sync(self, url: str, tmp_dir: Path, client_id: str) -> dict[str, Any]:
        self.ytdlp_cache_dir.mkdir(parents=True, exist_ok=True)
        ydl_logger = _YtDlpLogger()
        options: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "format": _YTDLP_FORMAT,
            "outtmpl": str(tmp_dir / "%(id)s.%(ext)s"),
            "restrictfilenames": True,
            "overwrites": True,
            "socket_timeout": 20,
            "retries": 3,
            "fragment_retries": 3,
            "extractor_retries": 1,
            "concurrent_fragment_downloads": 4,
            "cachedir": str(self.ytdlp_cache_dir),
            "logger": ydl_logger,
        }
        if os.name == "nt":
            # Avoid console windows popping up when running under a Windows service.
            options["windowsfilenames"] = True

        try:
            with yt_dlp.YoutubeDL(options) as ydl:
                try:
                    # Seed the cached client_id so yt-dlp does not scrape soundcloud.com
                    # (which can be blocked/TLS-reset in some networks).
                    ydl.cache.store("soundcloud", "client_id", client_id)
                except Exception as cache_exc:  # pragma: no cover - cache is best effort
                    logger.debug("Could not seed yt-dlp client_id cache: %s", cache_exc)
                info = ydl.extract_info(url, download=True, ie_key="Soundcloud")
                prepared: str | None = None
                if isinstance(info, dict):
                    try:
                        prepared = ydl.prepare_filename(info)
                    except Exception:  # pragma: no cover - defensive
                        prepared = None
        except DownloadError as exc:
            message = str(exc)
            detail = " | ".join(ydl_logger.messages[-3:]) if ydl_logger.messages else ""
            if detail and detail not in message:
                message = f"{message} ({detail})"
            raise _ExtractionError(message, _classify_error(message)) from exc
        except _ExtractionError:
            raise
        except Exception as exc:
            message = f"{type(exc).__name__}: {exc}"
            raise _ExtractionError(message, _classify_error(message)) from exc

        if not isinstance(info, dict):
            raise _ExtractionError("SoundCloud returned no track metadata.", "unavailable")

        selected_format_id = info.get("format_id")
        if _is_disallowed_format_id(selected_format_id):
            raise _ExtractionError(
                f"Selected format {selected_format_id!r} is a preview or DRM stream.",
                "preview",
            )

        downloaded = self._find_downloaded_file(info, tmp_dir, prepared)
        if downloaded is None:
            raise _ExtractionError("yt-dlp finished without producing an audio file.")

        ext = _clean_ext(info.get("ext"), downloaded)
        return {
            "path": downloaded,
            "ext": ext,
            "title": info.get("title"),
            "artist": info.get("uploader") or info.get("creator") or info.get("artist"),
            "format_id": selected_format_id,
        }

    @staticmethod
    def _find_downloaded_file(
        info: dict[str, Any], tmp_dir: Path, prepared: str | None = None
    ) -> Path | None:
        candidates: list[Path] = []
        for item in info.get("requested_downloads") or []:
            if not isinstance(item, dict):
                continue
            for key in ("filepath", "_filename"):
                value = item.get(key)
                if isinstance(value, str) and value:
                    candidates.append(Path(value))
        if prepared:
            candidates.append(Path(prepared))
        for candidate in candidates:
            try:
                if candidate.is_file() and candidate.stat().st_size > 0:
                    return candidate
            except OSError:
                continue

        # Final fallback: scan the per-request temp directory for the largest
        # completed media file.
        best: tuple[int, Path] | None = None
        try:
            entries = list(tmp_dir.iterdir())
        except OSError:
            entries = []
        for candidate in entries:
            if not candidate.is_file():
                continue
            if candidate.name.endswith((".part", ".ytdl", ".tmp", ".json")):
                continue
            try:
                size = candidate.stat().st_size
            except OSError:
                continue
            if size > 0 and (best is None or size > best[0]):
                best = (size, candidate)
        return best[1] if best else None

    # ------------------------------------------------------------------ finalize + eviction

    def _finalize_sync(self, downloaded_path: Path, digest: str, ext: str, meta: dict[str, Any]) -> Path:
        self.audio_dir.mkdir(parents=True, exist_ok=True)
        final_path = self.audio_dir / f"{digest}.{ext}"
        chosen: Path
        try:
            os.replace(downloaded_path, final_path)
            chosen = final_path
        except OSError:
            # On Windows replacing a file that is currently being streamed fails
            # with PermissionError; fall back to a unique name for this refresh.
            chosen = self.audio_dir / f"{digest}-{uuid.uuid4().hex[:8]}.{ext}"
            shutil.move(str(downloaded_path), str(chosen))

        meta = dict(meta)
        meta["file"] = chosen.name
        meta["size"] = chosen.stat().st_size
        meta_path = self.audio_dir / f"{digest}.json"
        try:
            tmp_meta = meta_path.with_name(f"{meta_path.name}.{uuid.uuid4().hex[:6]}.tmp")
            tmp_meta.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp_meta, meta_path)
        except OSError:
            try:
                meta_path.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
            except OSError as exc:  # pragma: no cover - disk error
                logger.warning("Could not write audio cache sidecar: %s", exc)

        # Remove stale renditions for the same URL (old extension or refresh).
        for pattern in (f"{digest}.*", f"{digest}-*"):
            for stale in self.audio_dir.glob(pattern):
                if stale == chosen or stale.suffix.lower() == ".json" or not stale.is_file():
                    continue
                try:
                    stale.unlink()
                except OSError:
                    pass
        return chosen

    async def _evict_cache(self, exclude: set[Path] | None = None) -> None:
        async with self._evict_lock:
            await asyncio.to_thread(self._evict_sync, exclude or set())

    def _evict_sync(self, exclude: set[Path]) -> None:
        try:
            entries = [p for p in self.audio_dir.iterdir() if p.is_file()]
        except OSError:
            return
        now = time.time()
        ttl = int(self.settings.audio_cache_ttl_seconds)
        max_bytes = max(1, int(self.settings.audio_cache_max_bytes))
        kept: list[tuple[float, int, Path]] = []
        total = 0

        for path in entries:
            name = path.name
            if name.endswith((".json", ".part", ".tmp")):
                continue
            try:
                stat = path.stat()
            except OSError:
                continue
            if path in exclude:
                total += stat.st_size
                kept.append((stat.st_mtime, stat.st_size, path))
                continue
            if ttl <= 0 or now - stat.st_mtime > ttl:
                try:
                    path.unlink()
                except OSError:
                    pass
                continue
            total += stat.st_size
            kept.append((stat.st_mtime, stat.st_size, path))

        if total <= max_bytes:
            return
        for mtime, size, path in sorted(kept, key=lambda item: item[0]):
            if total <= max_bytes:
                break
            if path in exclude:
                continue
            if now - mtime < 120:
                # Do not evict files that may be actively streaming right now.
                continue
            try:
                path.unlink()
            except OSError:
                continue
            total -= size
