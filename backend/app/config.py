"""Environment-driven configuration for the backend."""

from __future__ import annotations

import os
import tempfile
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path


def _env_str(name: str, default: str | None = None) -> str | None:
    value = os.getenv(name)
    if value is None:
        return default
    value = value.strip()
    return value or default


def _env_int(name: str, default: int, minimum: int = 0) -> int:
    raw = _env_str(name)
    if raw is None:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        return default


def _env_float(name: str, default: float, minimum: float = 1.0) -> float:
    raw = _env_str(name)
    if raw is None:
        return default
    try:
        return max(minimum, float(raw))
    except ValueError:
        return default


def _parse_origins(raw: str | None) -> tuple[str, ...]:
    if not raw:
        return ("*",)
    origins = tuple(item.strip().rstrip("/") for item in raw.split(",") if item.strip())
    return origins or ("*",)


def _default_cache_dir() -> Path:
    return Path(tempfile.gettempdir()) / "sc-pwa-audio-cache"


@dataclass(frozen=True)
class Settings:
    """Runtime settings. Everything can be overridden through env variables."""

    # Optional pinned SoundCloud web client_id. When empty it is auto-discovered.
    client_id: str | None = None

    cors_origins: tuple[str, ...] = ("*",)

    # API endpoints (overridable mainly for tests / local proxies).
    api_base_url: str = "https://api-v2.soundcloud.com"
    site_url: str = "https://soundcloud.com"
    mobile_site_url: str = "https://m.soundcloud.com"

    request_timeout_seconds: float = 20.0

    # Catalog caches.
    chart_cache_ttl_seconds: int = 300
    user_tracks_max: int = 500

    # Audio cache (HLS downloads are cached on disk and served with Range support).
    cache_dir: Path = field(default_factory=_default_cache_dir)
    audio_cache_ttl_seconds: int = 6 * 60 * 60
    audio_cache_max_bytes: int = 256 * 1024 * 1024
    max_audio_file_bytes: int = 250 * 1024 * 1024

    @classmethod
    def from_env(cls) -> "Settings":
        cache_dir = Path(_env_str("AUDIO_CACHE_DIR") or str(_default_cache_dir()))
        return cls(
            client_id=_env_str("SOUNDCLOUD_CLIENT_ID"),
            cors_origins=_parse_origins(os.getenv("CORS_ORIGINS")),
            request_timeout_seconds=_env_float("SOUNDCLOUD_REQUEST_TIMEOUT", 20.0, 2.0),
            chart_cache_ttl_seconds=_env_int("CHART_CACHE_TTL_SECONDS", 300, 0),
            user_tracks_max=_env_int("SOUNDCLOUD_USER_TRACKS_MAX", 500, 1),
            cache_dir=cache_dir,
            audio_cache_ttl_seconds=_env_int("AUDIO_CACHE_TTL_SECONDS", 6 * 60 * 60, 0),
            audio_cache_max_bytes=_env_int("AUDIO_CACHE_MAX_MB", 256, 16) * 1024 * 1024,
            max_audio_file_bytes=_env_int("MAX_AUDIO_FILE_MB", 250, 1) * 1024 * 1024,
        )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings.from_env()
