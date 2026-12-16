"""FastAPI application for the HitSound backend."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import FileResponse

from . import __version__
from .client import SoundCloudClient
from .config import Settings, get_settings
from .downloader import AudioDownloader
from .errors import AppError
from .models import (
    ChartKind,
    ChartsResponse,
    HealthResponse,
    ResolvedPlaylist,
    ResolvedTrack,
    ResolvedUser,
    ResolveResponse,
    RootResponse,
    SearchResponse,
    SearchType,
)
from .service import SoundCloudService

logger = logging.getLogger("soundcloud_pwa")

EXPOSED_HEADERS = [
    "Accept-Ranges",
    "Cache-Control",
    "Content-Disposition",
    "Content-Length",
    "Content-Range",
    "ETag",
    "Last-Modified",
    "Retry-After",
]

CORS_MAX_AGE_SECONDS = 24 * 60 * 60


def _error_payload(code: str, message: str, details: Any = None) -> dict[str, Any]:
    error: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        error["details"] = details
    return {"error": error}


def create_app(
    settings: Settings | None = None,
    *,
    client: SoundCloudClient | None = None,
    downloader: AudioDownloader | None = None,
) -> FastAPI:
    """Application factory (tests inject mocked client/downloader here)."""

    resolved_settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        owns_client = client is None
        sc_client = client or SoundCloudClient(resolved_settings)
        sc_service = SoundCloudService(sc_client, resolved_settings)
        audio_downloader = downloader or AudioDownloader(sc_client, sc_service, resolved_settings)

        application.state.settings = resolved_settings
        application.state.client = sc_client
        application.state.service = sc_service
        application.state.downloader = audio_downloader
        try:
            yield
        finally:
            if owns_client:
                await sc_client.aclose()

    application = FastAPI(
        title="HitSound Backend",
        description=(
            "Free SoundCloud catalog + audio proxy API for HitSound: charts, search, link "
            "resolution and HLS-backed track downloads with HTTP Range support."
        ),
        version=__version__,
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(resolved_settings.cors_origins),
        allow_credentials=False,
        allow_methods=["GET", "HEAD", "OPTIONS"],
        allow_headers=["*"],
        expose_headers=EXPOSED_HEADERS,
        max_age=CORS_MAX_AGE_SECONDS,
    )

    # ------------------------------------------------------------------ error handlers

    @application.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=_error_payload(exc.code, exc.message),
            headers=exc.headers,
        )

    @application.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        details: list[dict[str, str]] = []
        for item in exc.errors()[:5]:
            loc = ".".join(
                str(part)
                for part in item.get("loc", ())
                if part not in ("query", "path", "body")
            )
            details.append(
                {
                    "field": loc or "request",
                    "message": str(item.get("msg", "Invalid value")),
                    "type": str(item.get("type", "value_error")),
                }
            )
        first = details[0] if details else {"field": "request", "message": "Invalid request."}
        message = (
            f"{first['field']}: {first['message']}"
            if first["field"] != "request"
            else first["message"]
        )
        return JSONResponse(
            status_code=422,
            content=_error_payload("validation_error", message, details),
        )

    @application.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        if exc.status_code == 404:
            code, message = "not_found", "Not found."
        elif exc.status_code == 405:
            code, message = "method_not_allowed", "Method not allowed."
        else:
            code = "http_error"
            message = str(exc.detail) if exc.detail else "Request failed."
        return JSONResponse(
            status_code=exc.status_code,
            content=_error_payload(code, message),
            headers=getattr(exc, "headers", None),
        )

    @application.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        headers: dict[str, str] = {}
        origin = request.headers.get("origin")
        origins = resolved_settings.cors_origins
        if origin and ("*" in origins or origin in origins):
            headers["Access-Control-Allow-Origin"] = "*" if "*" in origins else origin
            headers["Vary"] = "Origin"
        return JSONResponse(
            status_code=500,
            content=_error_payload("internal_error", "Internal server error."),
            headers=headers,
        )

    # ------------------------------------------------------------------ meta endpoints

    @application.get("/", response_model=RootResponse, tags=["meta"])
    async def root() -> RootResponse:
        return RootResponse(
            name="HitSound Backend",
            version=__version__,
            docs="/docs",
            endpoints={
                "health": "/health",
                "charts": "/api/charts?genre=all-music&kind=trending&limit=30",
                "search": "/api/search?q=phonk&type=tracks&limit=20&offset=0",
                "resolve": "/api/resolve?url=https://soundcloud.com/...",
                "download": "/api/download?url=https://soundcloud.com/...",
            },
        )

    @application.get("/health", response_model=HealthResponse, tags=["meta"])
    @application.get("/api/health", response_model=HealthResponse, include_in_schema=False)
    async def health(request: Request) -> HealthResponse:
        sc_client: SoundCloudClient = request.app.state.client
        return HealthResponse(
            status="ok",
            version=__version__,
            client_id_cached=sc_client.has_client_id,
        )

    # ------------------------------------------------------------------ catalog endpoints

    @application.get(
        "/api/charts",
        response_model=ChartsResponse,
        tags=["catalog"],
        summary="Charts by genre",
    )
    async def charts(
        request: Request,
        genre: str = Query(
            "all-music",
            max_length=64,
            description=(
                "UI genre: all-music (All), phonk, hip-hop-rap, electronic, pop, remix. "
                "Common aliases (all, hip-hop, edm) are accepted too."
            ),
        ),
        kind: ChartKind = Query(
            "trending",
            description="'trending' (live trending / Trending by genre) or 'top' (official Top 50 where available).",
        ),
        limit: int = Query(30, ge=1, le=50, description="Number of tracks to return (1-50)."),
    ) -> ChartsResponse:
        service: SoundCloudService = request.app.state.service
        return await service.charts(genre=genre, kind=kind, limit=limit)

    @application.get(
        "/api/search",
        response_model=SearchResponse,
        tags=["catalog"],
        summary="Search tracks, playlists or artists",
    )
    async def search(
        request: Request,
        q: str = Query(..., min_length=1, max_length=200, description="Search query."),
        type: SearchType = Query(
            "tracks", description="Resource type: tracks, playlists or users."
        ),
        limit: int = Query(20, ge=1, le=50, description="Page size (1-50)."),
        offset: int = Query(0, ge=0, description="Result offset (SoundCloud search stops at 300)."),
    ) -> SearchResponse:
        service: SoundCloudService = request.app.state.service
        return await service.search(q=q, resource_type=type, limit=limit, offset=offset)

    @application.get(
        "/api/resolve",
        response_model=ResolveResponse,
        tags=["catalog"],
        summary="Resolve any SoundCloud track, playlist or profile link",
    )
    async def resolve(
        request: Request,
        url: str = Query(
            ...,
            min_length=1,
            max_length=2048,
            description=(
                "SoundCloud URL: track, playlist/album, profile (all of its uploads), "
                "or an on.soundcloud.com short share link."
            ),
        ),
    ) -> ResolvedTrack | ResolvedPlaylist | ResolvedUser:
        service: SoundCloudService = request.app.state.service
        return await service.resolve(url)

    # ------------------------------------------------------------------ media endpoint

    @application.head("/api/download", include_in_schema=False)
    @application.get(
        "/api/download",
        response_class=FileResponse,
        tags=["media"],
        summary="Stream track audio (MP3/M4A, HTTP Range supported)",
        responses={
            200: {
                "description": "Complete audio file (M4A/AAC or MP3) with Accept-Ranges support.",
                "content": {"audio/mp4": {}, "audio/mpeg": {}},
            },
            206: {
                "description": "Partial audio content for a Range request.",
                "content": {"audio/mp4": {}, "audio/mpeg": {}},
            },
        },
    )
    async def download(
        request: Request,
        url: str = Query(
            ...,
            min_length=1,
            max_length=2048,
            description="SoundCloud track URL (the track's stream_url already points here).",
        ),
    ) -> FileResponse:
        audio_downloader: AudioDownloader = request.app.state.downloader
        return await audio_downloader.download(url, head=request.method == "HEAD")

    return application


app = create_app()
