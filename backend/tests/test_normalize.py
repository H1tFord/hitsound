"""Tests for normalization of SoundCloud API objects."""

from __future__ import annotations

from urllib.parse import quote

from app.normalize import (
    normalize_playlist,
    normalize_track,
    normalize_user,
    normalize_user_brief,
    parse_tags,
    upgrade_artwork,
)
from conftest import make_playlist, make_track, make_user


def test_upgrade_artwork() -> None:
    assert (
        upgrade_artwork("https://i1.sndcdn.com/artworks-abc-large.jpg")
        == "https://i1.sndcdn.com/artworks-abc-t500x500.jpg"
    )
    assert (
        upgrade_artwork("https://i1.sndcdn.com/avatars-7-t300x300.jpg", "t500x500")
        == "https://i1.sndcdn.com/avatars-7-t500x500.jpg"
    )
    assert upgrade_artwork("https://example.com/cover.png") == "https://example.com/cover.png"
    assert upgrade_artwork(None) is None
    assert upgrade_artwork("") is None


def test_parse_tags() -> None:
    assert parse_tags('phonk "hip hop" remix phonk') == ["phonk", "hip hop", "remix"]
    assert parse_tags('"drum and bass" "viral"') == ["drum and bass", "viral"]
    assert parse_tags("") == []
    assert parse_tags(None) == []


def test_normalize_track_full() -> None:
    raw = make_track(101)
    track = normalize_track(raw)
    assert track is not None
    assert track.id == "101"
    assert track.kind == "track"
    assert track.title == "Track 101"
    assert track.permalink_url == "https://soundcloud.com/artist-7/track-101"
    assert track.stream_url == (
        "/api/download?url=" + quote("https://soundcloud.com/artist-7/track-101", safe="")
    )
    assert track.duration_ms == 185_000  # prefers full_duration
    assert track.genre == "Phonk"
    assert track.tags == ["phonk", "hip hop"]
    assert track.artwork_url == "https://i1.sndcdn.com/artworks-101-t500x500.jpg"
    assert track.user.id == "7"
    assert track.user.username == "Artist 7"
    assert track.user.avatar_url == "https://i1.sndcdn.com/avatars-7-t300x300.jpg"
    assert track.artist == "Artist 7"
    assert track.playback_count == 1101
    assert track.likes_count == 151
    assert track.reposts_count == 5
    assert track.comment_count == 2
    assert track.downloadable is True
    assert track.streamable is True
    assert track.policy == "ALLOW"
    assert track.rank is None


def test_normalize_track_fallbacks_and_blocked_policies() -> None:
    raw = make_track(
        102,
        full_duration=None,
        duration=123_456,
        artwork_url=None,
        tag_list=None,
        genre=None,
        policy="block",
        streamable=False,
    )
    track = normalize_track(raw, rank=3)
    assert track is not None
    assert track.duration_ms == 123_456
    # Falls back to the artist avatar when the track has no artwork.
    assert track.artwork_url == "https://i1.sndcdn.com/avatars-7-t300x300.jpg"
    assert track.tags == []
    assert track.genre is None
    assert track.policy == "BLOCK"
    assert track.streamable is False
    assert track.rank == 3

    snip = normalize_track(make_track(103, policy="SNIP"))
    assert snip is not None and snip.streamable is False

    # No transcodings means SoundCloud refuses to stream the track in this region.
    no_stream = normalize_track(make_track(104, policy="ALLOW", media={"transcodings": []}))
    assert no_stream is not None and no_stream.streamable is False

    # A raw object without a media dict keeps relying on policy/streamable.
    no_media = normalize_track(make_track(105, media={}))
    assert no_media is not None and no_media.streamable is True


def test_normalize_track_invalid() -> None:
    assert normalize_track(None) is None
    assert normalize_track({}) is None
    assert normalize_track(make_track(101, kind="playlist")) is None
    raw = make_track(101)
    raw.pop("permalink_url")
    assert normalize_track(raw) is None


def test_normalize_user() -> None:
    raw = make_user(8, verified=False, badges={"verified": True, "pro": False})
    user = normalize_user(raw)
    assert user.id == "8"
    assert user.username == "Artist 8"
    assert user.full_name == "Full Artist 8"
    assert user.avatar_url == "https://i1.sndcdn.com/avatars-8-t300x300.jpg"
    assert user.followers_count == 1200
    assert user.followings_count == 34
    assert user.track_count == 5
    assert user.playlist_count == 2
    assert user.likes_count == 99
    assert user.verified is True
    assert user.country_code == "DE"

    plain = normalize_user({"id": 9, "username": "Plain", "followers_count": "bad"})
    assert plain.verified is False
    assert plain.followers_count == 0
    assert plain.permalink_url is None


def test_normalize_user_brief() -> None:
    brief = normalize_user_brief(None, fallback_id=5)
    assert brief.id == "5"
    assert brief.username == "Unknown artist"
    assert brief.avatar_url is None


def test_normalize_playlist() -> None:
    raw = make_playlist(501)
    playlist = normalize_playlist(raw, tracks=[])
    assert playlist is not None
    assert playlist.id == "501"
    assert playlist.title == "Playlist 501"
    assert playlist.permalink_url == "https://soundcloud.com/artist-7/sets/playlist-501"
    assert playlist.artwork_url == "https://i1.sndcdn.com/artworks-501-t500x500.jpg"
    assert playlist.track_count == 2
    assert playlist.user is not None and playlist.user.username == "Artist 7"
    assert playlist.tracks == []
    assert playlist.duration_ms == 400_000

    # When track_count is missing/zero it is derived from the resolved tracks.
    raw_empty = make_playlist(502, track_count=0)
    track = normalize_track(make_track(101))
    playlist2 = normalize_playlist(raw_empty, tracks=[track])
    assert playlist2 is not None and playlist2.track_count == 1

    search_playlist = normalize_playlist(raw)
    assert search_playlist is not None and search_playlist.tracks is None

    raw.pop("permalink_url")
    assert normalize_playlist(raw) is None
