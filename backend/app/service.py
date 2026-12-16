"""High-level SoundCloud catalog service: charts, search, resolve, hydration."""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from typing import Any
from urllib.parse import quote

from .client import SoundCloudClient
from .config import Settings
from .errors import AppError
from .models import (
    ChartsResponse,
    ChartKind,
    ChartSource,
    GenreOption,
    Playlist,
    ResolvedPlaylist,
    ResolvedTrack,
    ResolvedUser,
    SearchResponse,
    SearchType,
    Track,
    User,
)
from .normalize import (
    normalize_playlist,
    normalize_track,
    normalize_user,
)

logger = logging.getLogger("soundcloud_pwa.service")

# UI genre tabs (order is used by the frontend).
GENRE_OPTIONS: tuple[GenreOption, ...] = (
    GenreOption(id="all-music", label="All"),
    GenreOption(id="phonk", label="Phonk"),
    GenreOption(id="hip-hop-rap", label="Hip-Hop & Rap"),
    GenreOption(id="electronic", label="Electronic"),
    GenreOption(id="pop", label="Pop"),
    GenreOption(id="remix", label="Remix"),
)

# SoundCloud removed the per-genre /charts API and kind=top. In 2026 the live
# anonymous chart is /charts?kind=trending&genre=all-music; the other official
# sources are the "Trending by genre" system playlists and the "Music Charts"
# Top 50 playlists. Phonk and Remix have no official chart genre, so they are
# built from SoundCloud search results ranked by plays/likes.
_GENRE_CONFIG: dict[str, dict[str, str | None]] = {
    "all-music": {
        "label": "All",
        "trending_genre": "all-genres",
        "top50": "all-music-genres",
        "search_query": "music",
    },
    "phonk": {
        "label": "Phonk",
        "trending_genre": None,
        "top50": None,
        "search_query": "phonk",
    },
    "hip-hop-rap": {
        "label": "Hip-Hop & Rap",
        "trending_genre": "hip-hop",
        "top50": "hip-hop",
        "search_query": "hip hop",
    },
    "electronic": {
        "label": "Electronic",
        "trending_genre": "electronic",
        "top50": "electronic",
        "search_query": "electronic",
    },
    "pop": {
        "label": "Pop",
        "trending_genre": "pop",
        "top50": "pop",
        "search_query": "pop",
    },
    "remix": {
        "label": "Remix",
        "trending_genre": None,
        "top50": None,
        "search_query": "remix",
    },
}

_GENRE_ALIASES: dict[str, str] = {
    "all": "all-music",
    "all-music": "all-music",
    "allmusic": "all-music",
    "all-genres": "all-music",
    "phonk": "phonk",
    "hip-hop-rap": "hip-hop-rap",
    "hip-hop": "hip-hop-rap",
    "hiphop": "hip-hop-rap",
    "hip hop": "hip-hop-rap",
    "hip hop & rap": "hip-hop-rap",
    "rap": "hip-hop-rap",
    "electronic": "electronic",
    "edm": "electronic",
    "dance-edm": "electronic",
    "dance & edm": "electronic",
    "pop": "pop",
    "remix": "remix",
    "remixes": "remix",
}

_UNPLAYABLE_POLICIES = {"BLOCK", "SNIP"}
_SEARCH_DEPTH_LIMIT = 300
_BATCH_SIZE = 50
_HYDRATION_CONCURRENCY = 4


def genre_options() -> list[GenreOption]:
    return [option.model_copy() for option in GENRE_OPTIONS]


def resolve_genre_id(raw_genre: str | None) -> str:
    key = (raw_genre or "").strip().lower().replace("_", "-")
    genre_id = _GENRE_ALIASES.get(key)
    if not genre_id:
        supported = ", ".join(option.id for option in GENRE_OPTIONS)
        raise AppError(
            400,
            "unsupported_genre",
            f"Unsupported genre '{raw_genre}'. Supported genres: {supported}.",
        )
    return genre_id


def _policy_upper(raw: dict[str, Any]) -> str | None:
    policy = raw.get("policy")
    return policy.upper() if isinstance(policy, str) else None


def _is_playable_raw(raw: Any) -> bool:
    if not isinstance(raw, dict) or raw.get("kind", "track") != "track":
        return False
    if _policy_upper(raw) in _UNPLAYABLE_POLICIES:
        return False
    media = raw.get("media")
    if (
        isinstance(media, dict)
        and isinstance(media.get("transcodings"), list)
        and len(media["transcodings"]) == 0
    ):
        return False
    return raw.get("streamable", True) is not False


def _is_full_track(raw: Any) -> bool:
    return (
        isinstance(raw, dict)
        and bool(raw.get("title"))
        and bool(raw.get("permalink_url"))
    )


def _popularity(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


class SoundCloudService:
    """Catalog operations used by the HTTP layer."""

    def __init__(self, client: SoundCloudClient, settings: Settings) -> None:
        self.client = client
        self.settings = settings
        self._cache: dict[tuple[Any, ...], tuple[float, Any]] = {}

    # ------------------------------------------------------------------ cache helpers

    async def _cached(
        self,
        key: tuple[Any, ...],
        ttl_seconds: int,
        loader: Callable[[], Awaitable[Any]],
    ) -> Any:
        if ttl_seconds > 0:
            hit = self._cache.get(key)
            if hit and hit[0] > time.monotonic():
                return hit[1]
        value = await loader()
        if ttl_seconds > 0:
            self._cache[key] = (time.monotonic() + ttl_seconds, value)
        return value

    # ------------------------------------------------------------------ charts

    async def charts(
        self,
        *,
        genre: str = "all-music",
        kind: ChartKind = "trending",
        limit: int = 30,
    ) -> ChartsResponse:
        genre_id = resolve_genre_id(genre)
        if kind not in ("trending", "top"):
            raise AppError(400, "invalid_kind", "Chart kind must be 'trending' or 'top'.")
        limit = max(1, min(int(limit), 50))
        key = ("charts", genre_id, kind, limit)
        return await self._cached(
            key,
            self.settings.chart_cache_ttl_seconds,
            lambda: self._build_charts(genre_id, kind, limit),
        )

    async def _build_charts(self, genre_id: str, kind: ChartKind, limit: int) -> ChartsResponse:
        cfg = _GENRE_CONFIG[genre_id]

        if kind == "top":
            if cfg.get("top50"):
                try:
                    return await self._charts_top50(genre_id, cfg, kind, limit)
                except AppError as exc:
                    logger.warning(
                        "Top 50 chart for '%s' failed (%s); falling back to trending sources.",
                        genre_id,
                        exc.message,
                    )
            else:
                # Phonk / Remix have no official Top 50 playlist.
                return await self._charts_search(genre_id, cfg, kind, limit)

        if genre_id == "all-music":
            try:
                return await self._charts_trending_live(genre_id, cfg, kind, limit)
            except AppError as exc:
                logger.warning(
                    "Live trending chart failed (%s); trying the trending system playlist.",
                    exc.message,
                )

        if cfg.get("trending_genre"):
            try:
                return await self._charts_trending_genre(genre_id, cfg, kind, limit)
            except AppError as exc:
                logger.warning(
                    "Trending-by-genre '%s' failed (%s); trying the Top 50 playlist.",
                    cfg["trending_genre"],
                    exc.message,
                )
                if cfg.get("top50"):
                    try:
                        return await self._charts_top50(genre_id, cfg, kind, limit)
                    except AppError as top_exc:
                        logger.warning(
                            "Top 50 fallback for '%s' failed (%s); using popular search results.",
                            genre_id,
                            top_exc.message,
                        )

        return await self._charts_search(genre_id, cfg, kind, limit)

    def _chart_response(
        self,
        *,
        genre_id: str,
        cfg: dict[str, Any],
        kind: ChartKind,
        source: ChartSource,
        source_title: str,
        updated_at: Any,
        limit: int,
        tracks: list[Track],
    ) -> ChartsResponse:
        return ChartsResponse(
            genre=genre_id,
            genre_label=str(cfg["label"]),
            kind=kind,
            source=source,
            source_title=source_title,
            updated_at=updated_at if isinstance(updated_at, str) and updated_at else None,
            limit=limit,
            total=len(tracks),
            tracks=tracks,
            genres=genre_options(),
        )

    def _chart_tracks(self, raw_tracks: list[Any], limit: int) -> list[Track]:
        """Normalize, filter unplayable/duplicate tracks, and assign 1-based ranks."""

        tracks: list[Track] = []
        seen: set[str] = set()
        for raw in raw_tracks:
            if not _is_playable_raw(raw):
                continue
            track = normalize_track(raw)
            if track is None or track.id in seen:
                continue
            seen.add(track.id)
            tracks.append(track.model_copy(update={"rank": len(tracks) + 1}))
            if len(tracks) >= limit:
                break
        return tracks

    async def _charts_trending_live(
        self, genre_id: str, cfg: dict[str, Any], kind: ChartKind, limit: int
    ) -> ChartsResponse:
        data = await self.client.get_json(
            "/charts",
            {
                "kind": "trending",
                "genre": "soundcloud:genres:all-music",
                "limit": 50,
                "offset": 0,
                "linked_partitioning": 1,
            },
        )
        collection = data.get("collection") if isinstance(data, dict) else None
        raw_tracks: list[Any] = []
        for item in collection or []:
            if isinstance(item, dict) and isinstance(item.get("track"), dict):
                raw_tracks.append(item["track"])
            elif isinstance(item, dict):
                raw_tracks.append(item)
        tracks = self._chart_tracks(raw_tracks, limit)
        if not tracks:
            raise AppError(502, "upstream_error", "SoundCloud returned an empty trending chart.")
        return self._chart_response(
            genre_id=genre_id,
            cfg=cfg,
            kind=kind,
            source="trending_chart",
            source_title="SoundCloud Trending",
            updated_at=data.get("last_updated") if isinstance(data, dict) else None,
            limit=limit,
            tracks=tracks,
        )

    async def _charts_trending_genre(
        self, genre_id: str, cfg: dict[str, Any], kind: ChartKind, limit: int
    ) -> ChartsResponse:
        slug = str(cfg["trending_genre"])
        urn = f"soundcloud:system-playlists:trending-by-genre:{slug}"
        data = await self.client.get_json(f"/system-playlists/{quote(urn, safe=':')}")
        entries = data.get("tracks") if isinstance(data, dict) else None
        # System playlist entries are stubs ({id, kind, policy}); skip entries
        # already marked as blocked before hydrating the rest.
        candidates = [
            entry
            for entry in (entries or [])
            if isinstance(entry, dict)
            and entry.get("kind", "track") == "track"
            and _is_playable_raw(entry)
        ]
        hydrated = await self._hydrate_tracks(candidates)
        tracks = self._chart_tracks(hydrated, limit)
        if not tracks:
            raise AppError(
                502,
                "upstream_error",
                f"SoundCloud returned no playable tracks for trending genre '{slug}'.",
            )
        return self._chart_response(
            genre_id=genre_id,
            cfg=cfg,
            kind=kind,
            source="trending_genre",
            source_title=str(data.get("title") or cfg["label"]),
            updated_at=data.get("last_updated"),
            limit=limit,
            tracks=tracks,
        )

    async def _get_chart_selections(self) -> list[dict[str, Any]]:
        ttl = self.settings.chart_cache_ttl_seconds * 12 if self.settings.chart_cache_ttl_seconds > 0 else 0

        async def load() -> list[dict[str, Any]]:
            data = await self.client.get_json("/charts/selections")
            collection = data.get("collection") if isinstance(data, dict) else None
            return [shelf for shelf in (collection or []) if isinstance(shelf, dict)]

        return await self._cached(("chart_selections",), ttl, load)

    async def _charts_top50(
        self, genre_id: str, cfg: dict[str, Any], kind: ChartKind, limit: int
    ) -> ChartsResponse:
        slug = str(cfg["top50"])
        selections = await self._get_chart_selections()
        # Prefer the US chart shelf when the same genre slug exists in both US/UK.
        shelves = sorted(
            selections,
            key=lambda shelf: 0 if str(shelf.get("urn", "")).endswith("-us") else 1,
        )
        playlist_stub: dict[str, Any] | None = None
        for shelf in shelves:
            items = shelf.get("items") if isinstance(shelf.get("items"), dict) else {}
            for playlist in items.get("collection") or []:
                if (
                    isinstance(playlist, dict)
                    and playlist.get("permalink") == slug
                    and playlist.get("id") is not None
                ):
                    playlist_stub = playlist
                    break
            if playlist_stub:
                break

        if playlist_stub is None:
            raise AppError(
                502,
                "upstream_error",
                f"SoundCloud Top 50 chart '{slug}' is not available right now.",
            )

        raw_playlist = await self.client.get_json(f"/playlists/{playlist_stub['id']}")
        raw_tracks = raw_playlist.get("tracks") if isinstance(raw_playlist, dict) else []
        hydrated = await self._hydrate_tracks(
            [track for track in (raw_tracks or []) if isinstance(track, dict)]
        )
        tracks = self._chart_tracks(hydrated, limit)
        if not tracks:
            raise AppError(502, "upstream_error", "SoundCloud returned an empty Top 50 chart.")
        title = raw_playlist.get("title") if isinstance(raw_playlist, dict) else None
        return self._chart_response(
            genre_id=genre_id,
            cfg=cfg,
            kind=kind,
            source="top50",
            source_title=f"Top 50 US · {title or cfg['label']}",
            updated_at=raw_playlist.get("last_modified") if isinstance(raw_playlist, dict) else None,
            limit=limit,
            tracks=tracks,
        )

    async def _charts_search(
        self, genre_id: str, cfg: dict[str, Any], kind: ChartKind, limit: int
    ) -> ChartsResponse:
        """Popularity-ranked search results (Phonk, Remix and last-resort fallback)."""

        query = str(cfg["search_query"] or genre_id)
        raw_tracks: list[dict[str, Any]] = []
        for offset in (0, 50):
            try:
                data = await self.client.get_json(
                    "/search/tracks", {"q": query, "limit": 50, "offset": offset}
                )
            except AppError as exc:
                if offset == 0:
                    raise
                logger.warning(
                    "Second search page for '%s' failed (%s); using the first page only.",
                    query,
                    exc.message,
                )
                break
            collection = data.get("collection") if isinstance(data, dict) else None
            if not isinstance(collection, list) or not collection:
                break
            raw_tracks.extend(track for track in collection if isinstance(track, dict))

        unique: dict[str, dict[str, Any]] = {}
        for raw in raw_tracks:
            if not _is_playable_raw(raw):
                continue
            track_id = raw.get("id")
            if track_id is None:
                continue
            unique.setdefault(str(track_id), raw)

        ranked = sorted(
            unique.values(),
            key=lambda raw: (
                _popularity(raw.get("playback_count")),
                _popularity(raw.get("likes_count")),
            ),
            reverse=True,
        )
        tracks = self._chart_tracks(ranked, limit)
        if not tracks:
            raise AppError(
                502,
                "upstream_error",
                f"Could not build a chart from SoundCloud search for '{query}'.",
            )
        return self._chart_response(
            genre_id=genre_id,
            cfg=cfg,
            kind=kind,
            source="search",
            source_title=f"Popular: {query}",
            updated_at=None,
            limit=limit,
            tracks=tracks,
        )

    # ------------------------------------------------------------------ track hydration

    async def _hydrate_tracks(self, raw_tracks: list[Any]) -> list[dict[str, Any]]:
        """Replace playlist/system-playlist stubs with full tracks via /tracks?ids=."""

        tracks = [
            track
            for track in raw_tracks
            if isinstance(track, dict) and track.get("kind", "track") == "track"
        ]
        stub_ids: list[str] = []
        seen_ids: set[str] = set()
        for track in tracks:
            if _is_full_track(track) or track.get("id") is None:
                continue
            stub_id = str(track["id"])
            if stub_id.isdigit() and stub_id not in seen_ids:
                seen_ids.add(stub_id)
                stub_ids.append(stub_id)

        by_id: dict[str, dict[str, Any]] = {}
        if stub_ids:
            chunks = [
                stub_ids[index:index + _BATCH_SIZE]
                for index in range(0, len(stub_ids), _BATCH_SIZE)
            ]
            semaphore = asyncio.Semaphore(_HYDRATION_CONCURRENCY)

            async def fetch_chunk(chunk: list[str]) -> list[Any]:
                async with semaphore:
                    batch = await self.client.get_json(
                        "/tracks", {"ids": ",".join(chunk)}
                    )
                    return batch if isinstance(batch, list) else []

            batches = await asyncio.gather(*(fetch_chunk(chunk) for chunk in chunks))
            for batch in batches:
                for track in batch:
                    if isinstance(track, dict) and track.get("id") is not None:
                        by_id[str(track["id"])] = track

        hydrated: list[dict[str, Any]] = []
        for track in tracks:
            full = track if _is_full_track(track) else by_id.get(str(track.get("id")))
            if _is_full_track(full):
                hydrated.append(full)
        return hydrated

    # ------------------------------------------------------------------ search

    async def search(
        self,
        *,
        q: str,
        resource_type: SearchType,
        limit: int = 20,
        offset: int = 0,
    ) -> SearchResponse:
        query = (q or "").strip()
        if not query:
            raise AppError(400, "invalid_query", "Search query must not be empty.")
        if resource_type not in ("tracks", "playlists", "users"):
            raise AppError(400, "invalid_type", "Search type must be tracks, playlists or users.")
        limit = max(1, min(int(limit), 50))
        offset = max(0, int(offset))

        if offset >= _SEARCH_DEPTH_LIMIT:
            # SoundCloud's anonymous search refuses offsets >= 300; return an
            # empty terminal page instead of surfacing an upstream error.
            empty_fields: dict[str, Any] = {
                "query": query,
                "type": resource_type,
                "total": None,
                "limit": limit,
                "offset": offset,
                "has_more": False,
            }
            key = {"tracks": "tracks", "playlists": "playlists", "users": "users"}[resource_type]
            empty_fields[key] = []
            return SearchResponse(**empty_fields)

        data = await self.client.get_json(
            f"/search/{resource_type}",
            {"q": query, "limit": limit, "offset": offset},
        )
        raw_collection = data.get("collection") if isinstance(data, dict) else None
        collection = (
            [item for item in raw_collection if isinstance(item, dict)]
            if isinstance(raw_collection, list)
            else []
        )
        raw_total = data.get("total_results") if isinstance(data, dict) else None
        total = (
            int(raw_total)
            if isinstance(raw_total, (int, float)) and not isinstance(raw_total, bool) and raw_total >= 0
            else None
        )

        returned = len(collection)
        next_href = data.get("next_href") if isinstance(data, dict) else None
        reached_depth_limit = offset + returned >= _SEARCH_DEPTH_LIMIT
        below_total = total is None or offset + returned < total
        has_more = (
            returned > 0
            and not reached_depth_limit
            and below_total
            and (next_href is not None or (total is not None and offset + returned < total))
        )

        fields: dict[str, Any] = {
            "query": query,
            "type": resource_type,
            "total": total,
            "limit": limit,
            "offset": offset,
            "has_more": has_more,
        }
        if resource_type == "tracks":
            fields["tracks"] = [
                track
                for raw in collection
                if (track := normalize_track(raw)) is not None
            ]
        elif resource_type == "playlists":
            fields["playlists"] = [
                playlist
                for raw in collection
                if (playlist := normalize_playlist(raw)) is not None
            ]
        else:
            fields["users"] = [normalize_user(raw) for raw in collection]
        return SearchResponse(**fields)

    # ------------------------------------------------------------------ resolve

    async def resolve(self, raw_url: str) -> ResolvedTrack | ResolvedPlaylist | ResolvedUser:
        normalized_url = await self.client.normalize_url(raw_url)
        raw = await self.client.resolve(normalized_url)
        kind = raw.get("kind")

        if kind == "track":
            track = normalize_track(raw)
            if track is None:
                raise AppError(502, "upstream_invalid_response", "SoundCloud returned an incomplete track.")
            return ResolvedTrack(track=track)

        if kind == "playlist":
            raw_tracks = raw.get("tracks")
            hydrated = await self._hydrate_tracks(
                [track for track in (raw_tracks or []) if isinstance(track, dict)]
            )
            tracks = [
                track
                for item in hydrated
                if (track := normalize_track(item)) is not None
            ]
            playlist = normalize_playlist(raw, tracks=tracks)
            if playlist is None:
                raise AppError(502, "upstream_invalid_response", "SoundCloud returned an incomplete playlist.")
            return ResolvedPlaylist(playlist=playlist)

        if kind == "user":
            return await self._resolve_user(raw)

        raise AppError(
            400,
            "unsupported_resource",
            f"This SoundCloud link points to an unsupported resource ({kind!r}).",
        )

    async def _resolve_user(self, raw: dict[str, Any]) -> ResolvedUser:
        user = normalize_user(raw)
        uid = str(raw.get("id") or user.id)
        if not uid:
            raise AppError(502, "upstream_invalid_response", "SoundCloud returned an incomplete profile.")

        cap = max(1, int(self.settings.user_tracks_max))
        collected: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        next_url: str | None = None
        exhausted = False
        max_pages = max(1, (cap // 50) + 5)

        for page_index in range(max_pages):
            if len(collected) >= cap:
                break
            if page_index == 0:
                data = await self.client.get_json(
                    f"/users/{uid}/tracks",
                    {"limit": 50, "offset": 0, "linked_partitioning": 1},
                )
            else:
                assert next_url is not None
                data = await self.client.get_json(next_url)

            collection = data.get("collection") if isinstance(data, dict) else None
            if not isinstance(collection, list) or not collection:
                exhausted = True
                break

            added = 0
            for item in collection:
                if not isinstance(item, dict) or item.get("kind", "track") != "track":
                    continue
                item_id = str(item.get("id"))
                if item_id in seen_ids:
                    continue
                seen_ids.add(item_id)
                collected.append(item)
                added += 1
                if len(collected) >= cap:
                    break

            next_url = data.get("next_href") if isinstance(data, dict) else None
            if not next_url:
                exhausted = True
                break
            if added == 0:
                # Defensive: never spin forever on a stale cursor.
                break

        hydrated = await self._hydrate_tracks(collected)
        tracks = [
            track
            for item in hydrated
            if (track := normalize_track(item)) is not None
        ]
        raw_total = int(raw.get("track_count") or 0) or user.track_count or 0
        # Complete when the profile was walked to the end before hitting the cap,
        # or when every upload reported by SoundCloud was collected (some may be
        # geo-blocked and filtered out of ``tracks`` by hydration).
        tracks_complete = (exhausted and len(collected) < cap) or (
            raw_total > 0 and len(collected) >= raw_total
        )
        if not tracks_complete and len(tracks) >= cap:
            logger.info(
                "User %s has more than %s uploads; response truncated (tracks_complete=false).",
                uid,
                cap,
            )
        return ResolvedUser(user=user, tracks=tracks, tracks_complete=tracks_complete)

    # ------------------------------------------------------------------ download metadata

    async def get_track_for_download(
        self, raw_url: str
    ) -> tuple[str, dict[str, Any], Track]:
        """Resolve a link for /api/download; only single-track links are valid."""

        normalized_url = await self.client.normalize_url(raw_url)
        raw = await self.client.resolve(normalized_url)
        kind = raw.get("kind")
        if kind != "track":
            raise AppError(
                400,
                "not_a_track",
                "Download URL must point to a single SoundCloud track, not a playlist or profile.",
            )
        track = normalize_track(raw)
        if track is None:
            raise AppError(502, "upstream_invalid_response", "SoundCloud returned an incomplete track.")
        return normalized_url, raw, track
