"""Pydantic response models — the public JSON contract for the frontend."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field

SearchType = Literal["tracks", "playlists", "users"]
ChartKind = Literal["trending", "top"]
ChartSource = Literal["trending_chart", "trending_genre", "top50", "search"]


class UserBrief(BaseModel):
    id: str
    kind: Literal["user"] = "user"
    username: str = "Unknown artist"
    permalink_url: str | None = None
    avatar_url: str | None = None


class User(UserBrief):
    full_name: str | None = None
    description: str | None = None
    city: str | None = None
    country_code: str | None = None
    followers_count: int = 0
    followings_count: int = 0
    track_count: int = 0
    playlist_count: int = 0
    likes_count: int = 0
    verified: bool = False
    created_at: str | None = None


class Track(BaseModel):
    id: str
    kind: Literal["track"] = "track"
    title: str
    permalink_url: str
    # Backend-relative URL that streams/serves the audio:
    # "/api/download?url=<encoded track permalink>".
    stream_url: str
    duration_ms: int = 0
    genre: str | None = None
    tags: list[str] = Field(default_factory=list)
    description: str | None = None
    created_at: str | None = None
    artwork_url: str | None = None
    waveform_url: str | None = None
    user: UserBrief
    # Convenience display name (same as user.username); handy for flat lists.
    artist: str = "Unknown artist"
    playback_count: int = 0
    likes_count: int = 0
    reposts_count: int = 0
    comment_count: int = 0
    downloadable: bool = False
    # True only when the track can be played in full from this server's region.
    # Geo-blocked tracks and Go+ 30-second previews are marked False.
    streamable: bool = True
    policy: str | None = None
    # 1-based chart position; only set for chart responses.
    rank: int | None = None


class Playlist(BaseModel):
    id: str
    kind: Literal["playlist"] = "playlist"
    title: str
    permalink_url: str
    description: str | None = None
    artwork_url: str | None = None
    duration_ms: int = 0
    track_count: int = 0
    likes_count: int = 0
    reposts_count: int = 0
    genre: str | None = None
    created_at: str | None = None
    last_modified: str | None = None
    is_album: bool = False
    user: UserBrief | None = None
    # Present only in /api/resolve; search results omit it to stay compact.
    tracks: list[Track] | None = None


class GenreOption(BaseModel):
    id: str
    label: str


class ChartsResponse(BaseModel):
    genre: str
    genre_label: str
    kind: ChartKind
    source: ChartSource
    source_title: str
    updated_at: str | None = None
    limit: int
    total: int
    tracks: list[Track]
    genres: list[GenreOption]


class SearchResponse(BaseModel):
    query: str
    type: SearchType
    total: int | None = None
    limit: int
    offset: int
    has_more: bool
    tracks: list[Track] | None = None
    playlists: list[Playlist] | None = None
    users: list[User] | None = None


class ResolvedTrack(BaseModel):
    kind: Literal["track"] = "track"
    track: Track


class ResolvedPlaylist(BaseModel):
    kind: Literal["playlist"] = "playlist"
    playlist: Playlist


class ResolvedUser(BaseModel):
    kind: Literal["user"] = "user"
    user: User
    tracks: list[Track]
    # False when the profile has more uploads than SOUNDCLOUD_USER_TRACKS_MAX.
    tracks_complete: bool = True


ResolveResponse = Annotated[
    ResolvedTrack | ResolvedPlaylist | ResolvedUser,
    Field(discriminator="kind"),
]


class RootResponse(BaseModel):
    name: str
    version: str
    docs: str
    endpoints: dict[str, str]


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    version: str
    client_id_cached: bool
