"""Tests for environment-driven configuration."""

from __future__ import annotations

from pathlib import Path

from app.config import Settings


def test_settings_from_env(monkeypatch, tmp_path: Path) -> None:
    cache_dir = tmp_path / "custom-cache"
    monkeypatch.setenv("SOUNDCLOUD_CLIENT_ID", "  envclientid1234567890abcdef  ")
    monkeypatch.setenv("CORS_ORIGINS", " https://a.vercel.app/ , https://b.example ")
    monkeypatch.setenv("SOUNDCLOUD_REQUEST_TIMEOUT", "12.5")
    monkeypatch.setenv("CHART_CACHE_TTL_SECONDS", "60")
    monkeypatch.setenv("SOUNDCLOUD_USER_TRACKS_MAX", "120")
    monkeypatch.setenv("AUDIO_CACHE_DIR", str(cache_dir))
    monkeypatch.setenv("AUDIO_CACHE_TTL_SECONDS", "1800")
    monkeypatch.setenv("AUDIO_CACHE_MAX_MB", "64")
    monkeypatch.setenv("MAX_AUDIO_FILE_MB", "40")

    settings = Settings.from_env()
    assert settings.client_id == "envclientid1234567890abcdef"
    assert settings.cors_origins == ("https://a.vercel.app", "https://b.example")
    assert settings.request_timeout_seconds == 12.5
    assert settings.chart_cache_ttl_seconds == 60
    assert settings.user_tracks_max == 120
    assert settings.cache_dir == cache_dir
    assert settings.audio_cache_ttl_seconds == 1800
    assert settings.audio_cache_max_bytes == 64 * 1024 * 1024
    assert settings.max_audio_file_bytes == 40 * 1024 * 1024


def test_settings_defaults_and_invalid_values(monkeypatch) -> None:
    for name in (
        "SOUNDCLOUD_CLIENT_ID",
        "CORS_ORIGINS",
        "SOUNDCLOUD_REQUEST_TIMEOUT",
        "CHART_CACHE_TTL_SECONDS",
        "SOUNDCLOUD_USER_TRACKS_MAX",
        "AUDIO_CACHE_TTL_SECONDS",
        "AUDIO_CACHE_MAX_MB",
        "MAX_AUDIO_FILE_MB",
    ):
        monkeypatch.delenv(name, raising=False)

    monkeypatch.setenv("CHART_CACHE_TTL_SECONDS", "not-a-number")
    monkeypatch.setenv("AUDIO_CACHE_MAX_MB", "-5")
    monkeypatch.setenv("SOUNDCLOUD_REQUEST_TIMEOUT", "0.1")
    monkeypatch.setenv("CORS_ORIGINS", " , ")

    settings = Settings.from_env()
    assert settings.client_id is None
    assert settings.cors_origins == ("*",)
    assert settings.request_timeout_seconds == 2.0  # clamped to minimum
    assert settings.chart_cache_ttl_seconds == 300  # invalid -> default
    assert settings.audio_cache_max_bytes == 16 * 1024 * 1024  # min 16 MB
