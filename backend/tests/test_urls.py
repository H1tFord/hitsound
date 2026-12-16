"""Tests for SoundCloud URL normalization and client_id extraction."""

from __future__ import annotations

import pytest

from app.client import extract_client_id_from_html, extract_client_id_from_js
from app.errors import AppError
from app.urls import is_short_url, normalize_sc_url


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (
            "https://soundcloud.com/artist-7/track-101",
            "https://soundcloud.com/artist-7/track-101",
        ),
        (
            "https://soundcloud.com/artist-7/track-101?si=abc123&utm_source=share&utm_medium=copy",
            "https://soundcloud.com/artist-7/track-101",
        ),
        (
            "https://m.soundcloud.com/artist-7/track-101?si=abc",
            "https://soundcloud.com/artist-7/track-101",
        ),
        (
            "http://www.soundcloud.com/artist-7/track-101/",
            "https://soundcloud.com/artist-7/track-101",
        ),
        (
            "soundcloud.com/artist-7/track-101?si=abc",
            "https://soundcloud.com/artist-7/track-101",
        ),
        (
            "//soundcloud.com/artist-7/track-101",
            "https://soundcloud.com/artist-7/track-101",
        ),
        (
            "https://soundcloud.com/artist-7/sets/my-playlist?si=xyz",
            "https://soundcloud.com/artist-7/sets/my-playlist",
        ),
        (
            "https://soundcloud.com/artist-7/secret-song/s-AbCdEf?si=xyz",
            "https://soundcloud.com/artist-7/secret-song/s-AbCdEf",
        ),
        (
            "https://soundcloud.com/artist-7/sets/secret-set/s-AbCdEf?si=xyz",
            "https://soundcloud.com/artist-7/sets/secret-set/s-AbCdEf",
        ),
        (
            "https://soundcloud.com/artist-7?secret_token=s-AbCdEf",
            "https://soundcloud.com/artist-7?secret_token=s-AbCdEf",
        ),
        ("https://soundcloud.com/artist-7/tracks", "https://soundcloud.com/artist-7"),
        ("https://soundcloud.com/artist-7/sets", "https://soundcloud.com/artist-7"),
        ("https://soundcloud.com/artist-7/albums", "https://soundcloud.com/artist-7"),
        ("https://soundcloud.com/artist-7/likes", "https://soundcloud.com/artist-7"),
        ("https://soundcloud.com/artist-7/", "https://soundcloud.com/artist-7"),
        (
            "https://m.soundcloud.com/artist-7/sets/my-playlist?si=abc",
            "https://soundcloud.com/artist-7/sets/my-playlist",
        ),
        (
            "https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fartist-7%2Ftrack-101%3Fsi%3Dabc",
            "https://soundcloud.com/artist-7/track-101",
        ),
        (
            "https://api-v2.soundcloud.com/tracks/101?secret_token=s-AbCdEf",
            "https://api.soundcloud.com/tracks/101?secret_token=s-AbCdEf",
        ),
        (
            "https://api.soundcloud.com/playlists/soundcloud:playlists:501",
            "https://api.soundcloud.com/playlists/501",
        ),
        (
            "https://api-v2.soundcloud.com/users/7",
            "https://api.soundcloud.com/users/7",
        ),
        (
            "https://on.soundcloud.com/abc123?utm_source=share",
            "https://on.soundcloud.com/abc123",
        ),
    ],
)
def test_normalize_valid_urls(raw: str, expected: str) -> None:
    assert normalize_sc_url(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "   ",
        "https://example.com/artist-7/track-101",
        "https://soundcloud.com.evil.com/artist-7/track-101",
        "https://soundcloud.com@evil.com/artist-7/track-101",
        "https://soundcloud.com/",
        "https://soundcloud.com/discover",
        "https://soundcloud.com/charts/top",
        "https://soundcloud.com/search?q=phonk",
        "https://soundcloud.com:8443/artist-7/track-101",
        "ftp://soundcloud.com/artist-7/track-101",
        "javascript:alert(1)",
        "https://w.soundcloud.com/player/?visual=true",
        "https://api-v2.soundcloud.com/search/tracks?q=phonk",
        "https://on.soundcloud.com/",
        "https://user:pass@example.com/soundcloud.com/artist-7",
    ],
)
def test_normalize_rejects_invalid_urls(raw: str) -> None:
    with pytest.raises(AppError) as excinfo:
        normalize_sc_url(raw)
    assert excinfo.value.status_code == 400
    assert excinfo.value.code == "invalid_url"


def test_short_url_detection() -> None:
    assert is_short_url("https://on.soundcloud.com/abc123")
    assert not is_short_url("https://soundcloud.com/abc/def")


def test_extract_client_id_from_desktop_hydration() -> None:
    cid = "DesktopClientId1234567890abcd"
    html = (
        "<html><body><script>window.__sc_hydration = "
        '[{"hydratable":"apiClient","data":{"id":"' + cid + '"}}];'
        "</script></body></html>"
    )
    assert extract_client_id_from_html(html) == cid


def test_extract_client_id_from_hydration_value_object() -> None:
    cid = "HydrationClientId1234567890ab"
    html = (
        "<script>window.__sc_hydration = "
        '[{"hydratable":"apiClient","data":{"id":123,"client_id":"' + cid + '"}}];'
        "</script>"
    )
    assert extract_client_id_from_html(html) == cid


def test_extract_client_id_from_next_data() -> None:
    cid = "MobileClientId1234567890abcdef"
    html = (
        '<html><head><script id="__NEXT_DATA__" type="application/json">'
        '{"props":{"pageProps":{}},"runtimeConfig":{"clientId":"' + cid + '"}}'
        "</script></head></html>"
    )
    assert extract_client_id_from_html(html) == cid


def test_extract_client_id_from_inline_js_fallback() -> None:
    cid = "InlineClientId1234567890abcd"
    html = f'<script>window.__sc = {{"clientId":"{cid}"}};</script>'
    assert extract_client_id_from_html(html) == cid


def test_extract_client_id_rejects_short_or_missing_values() -> None:
    assert extract_client_id_from_html("<html><body>nothing here</body></html>") is None
    assert extract_client_id_from_html('{"clientId":"too-short"}') is None
    assert extract_client_id_from_html('{"clientId":"has spaces 1234567890123456"}') is None
    assert extract_client_id_from_js('client_id:"BundleClientId1234567890abc",') == (
        "BundleClientId1234567890abc"
    )
    assert extract_client_id_from_js("") is None
