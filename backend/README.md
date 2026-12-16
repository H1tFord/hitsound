# HitSound — Backend (Этап 1)

Бесплатный backend для веб-клиента **HitSound**: графики по жанрам, поиск треков/плейлистов/артистов, разбор любых ссылок SoundCloud и проксирование аудио с поддержкой HTTP Range для плеера и офлайн-сохранения.

Стек: **Python 3.11+**, **FastAPI**, **httpx**, **yt-dlp**, **mutagen**, **uvicorn**. Готов к бесплатному деплою через **Docker** на **Render.com** или **Hugging Face Spaces**. Frontend HitSound (Vite + React, PWA с Service Worker и IndexedDB) находится в `../frontend` — этапы 2–4.

> Актуально на декабрь 2026: анонимные стримы SoundCloud часто отдаются через HLS (AAC/M4A), а часть треков — только как 30-секундные превью или 8-секундные обрезки. `/api/download` скачивает аудио через `yt-dlp`, предпочитая прямой прогрессивный MP3 (`http_mp3`), затем чистый HLS AAC/MP3 (`hls_aac` / `hls_mp3`), игнорируя превью (`*_preview`), `SNIP` и DRM/AES-потоки. Перед записью в кеш проверяется длительность: если метаданные трека длиннее 30 с, а скачанный файл короче 15 с, файл не кешируется и возвращается `422 full_version_unavailable` с сообщением «Полная версия трека недоступна без VPN или подписки SoundCloud Go+». Публичный `client_id` SoundCloud берётся автоматически с `m.soundcloud.com` / `soundcloud.com` и обновляется при 401/403.

---

## Что реализовано

| Endpoint | Назначение |
|---|---|
| `GET /health`, `GET /api/health` | Проверка статуса сервиса (используется health-check на Render/Docker) |
| `GET /api/charts` | Графики по жанрам: All, Phonk, Hip-Hop & Rap, Electronic, Pop, Remix; `kind=trending` (по умолчанию) или `kind=top` (Top 50, где есть официальный чарт) |
| `GET /api/search` | Поиск `tracks`, `playlists`, `users` с пагинацией |
| `GET /api/resolve` | Любая ссылка SoundCloud: трек, плейлист/альбом, профиль (все загрузки), короткая ссылка `on.soundcloud.com`, ссылки из embed/API |
| `GET /api/download` (и `HEAD`) | Аудио трека (M4A/AAC или MP3) с `Range`, `Accept-Ranges`, `ETag`, `Content-Disposition`, CORS и дисковым кешем |
| `GET /` | Краткая информация и список endpoints |
| `GET /docs`, `GET /openapi.json` | Swagger UI и OpenAPI-схема |

Дополнительно:

- Автоматическое получение и обновление `client_id` SoundCloud (+ переопределение через `SOUNDCLOUD_CLIENT_ID`).
- Единый формат ошибок `{"error": {"code": "...", "message": "..."}}`, коды 400/403/404/413/422/451/502/503/504.
- CORS для frontend на Vercel (`allow_origins="*"` по умолчанию или список origin'ов через `CORS_ORIGINS`), с `Access-Control-Expose-Headers` для `Accept-Ranges`, `Content-Range`, `Content-Disposition`, `Content-Length`, `ETag`, `Last-Modified`, `Cache-Control`, `Retry-After`.
- Кеш графиков в памяти (TTL), дисковый кеш аудио с ограничением размера/TTL и атомарной записью, single-flight загрузка одного трека, очистка временных файлов.
- Docker-образ с `ffmpeg`, non-root пользователем, `HEALTHCHECK` и портом `${PORT:-7860}`.

---

## Структура

```text
backend/
  app/
    main.py        # FastAPI-приложение, роуты, CORS, обработчики ошибок
    client.py      # SoundCloud API v2: client_id harvesting, retries, short links, stream URL
    service.py     # графики, поиск, resolve, гидратация плейлистов, пагинация профиля
    downloader.py  # /api/download: yt-dlp (в потоке), выбор формата и проверка длительности, дисковый кеш, Range/HEAD, eviction
    normalize.py   # преобразование сырых объектов SoundCloud в модели ответа
    models.py      # Pydantic-модели публичного JSON-контракта
    urls.py        # валидация/канонизация ссылок SoundCloud (защита от SSRF)
    config.py      # настройки из переменных окружения
    errors.py      # AppError
  tests/           # 100 тестов: unit + endpoint-тесты с моками SoundCloud API и yt-dlp
  requirements.txt
  requirements-dev.txt
  Dockerfile
  .dockerignore
  .env.example
  pytest.ini
  README.md
render.yaml        # Blueprint для Render (в корне проекта: dockerContext/dockerfilePath → backend/)
```

---

## Локальный запуск (Windows PowerShell)

Требования: Python 3.11+ (проверено на 3.12.10). `ffmpeg` для локального запуска не обязателен (в Docker ставится автоматически), но рекомендуется: `winget install Gyan.FFmpeg`.

```powershell
cd "C:\Users\alior\Documents\Проект по умолчанию\backend"
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
# для запуска тестов:
python -m pip install -r requirements-dev.txt

uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Если PowerShell блокирует активацию окружения:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
# либо без активации:
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Открыть Swagger UI: <http://127.0.0.1:8000/docs>.

**Про сеть при локальном запуске.** Backend должен иметь доступ к `api-v2.soundcloud.com`, `m.soundcloud.com` / `soundcloud.com` и к CDN воспроизведения `playback.media-streaming.soundcloud.cloud`. Если провайдер блокирует SoundCloud, включите VPN на машине, где запущен backend (одного VPN в браузере недостаточно, т.к. аудио тянет backend). На сервере Render/HF доступ обычно есть, но часть треков может быть geo-blocked для региона сервера — такие треки помечаются `streamable: false` / отклоняются с кодом 451.

### Быстрая проверка через `curl.exe`

```powershell
$base = "http://127.0.0.1:8000"

curl.exe -sS "$base/health"

# Графики (жанры: all-music, phonk, hip-hop-rap, electronic, pop, remix)
curl.exe -sS "$base/api/charts?genre=all-music&limit=5"
curl.exe -sS "$base/api/charts?genre=hip-hop-rap&limit=5"
curl.exe -sS "$base/api/charts?genre=phonk&limit=5"
curl.exe -sS "$base/api/charts?genre=remix&limit=5&kind=top"

# Поиск
curl.exe -sS "$base/api/search?q=phonk&type=tracks&limit=5&offset=0"
curl.exe -sS "$base/api/search?q=phonk&type=playlists&limit=5"
curl.exe -sS "$base/api/search?q=playaphonk&type=users&limit=5"

# Resolve: трек / профиль (все треки) / плейлист
curl.exe -sS -G "$base/api/resolve" --data-urlencode "url=https://soundcloud.com/muhammad-sakim/meu-ponto-fraco-kvuski"
curl.exe -sS -G "$base/api/resolve" --data-urlencode "url=https://soundcloud.com/playaphonk"
curl.exe -sS -G "$base/api/resolve" --data-urlencode "url=https://soundcloud.com/daithan-841369678/sets/phonk-2025"
```

Скачивание аудио (подставьте ссылку на трек; её же возвращает поле `permalink_url`):

```powershell
$track = "https://soundcloud.com/muhammad-sakim/meu-ponto-fraco-kvuski"

# Заголовки + файл
curl.exe -sS -G "$base/api/download" --data-urlencode "url=$track" -D headers.txt -o track.m4a
Get-Content headers.txt

# Проверка Range (206 Partial Content)
curl.exe -sS -G "$base/api/download" --data-urlencode "url=$track" -H "Range: bytes=0-1023" -D - -o part.bin

# HEAD
curl.exe -sS -I -G "$base/api/download" --data-urlencode "url=$track"
```

Ожидаемые заголовки аудио-ответа: `Content-Type: audio/mp4` (или `audio/mpeg`), `Accept-Ranges: bytes`, `Content-Disposition: inline; filename*=utf-8''...`, `Cache-Control: public, max-age=86400`, `ETag`, `Last-Modified`, CORS-заголовки.

---

## API

Все ошибки возвращаются в едином формате:

```json
{
  "error": {
    "code": "not_found",
    "message": "Track, playlist or profile not found on SoundCloud (...)"
  }
}
```

Для ошибок валидации (`422`) добавляется `error.details` — список `{field, message, type}`.

### `GET /health` (и `GET /api/health`)

```json
{"status": "ok", "version": "1.0.0", "client_id_cached": true}
```

`client_id_cached` показывает, получен ли уже `client_id` SoundCloud в этом процессе.

### `GET /api/charts`

| Параметр | Тип | По умолчанию | Описание |
|---|---|---|---|
| `genre` | string | `all-music` | UI-жанр: `all-music` (All), `phonk`, `hip-hop-rap`, `electronic`, `pop`, `remix`. Алиасы: `all`, `allmusic`, `hip-hop`, `hiphop`, `rap`, `edm`, `dance-edm`, `remixes` |
| `kind` | string | `trending` | `trending` или `top` (официальный Top 50, где доступен) |
| `limit` | int | `30` | 1–50 |

Как формируются графики (в API SoundCloud 2026 нет отдельного `/charts` по жанрам, поэтому используется цепочка источников):

| UI-жанр | `genre` | `kind=trending` | `kind=top` |
|---|---|---|---|
| All | `all-music` | официальный live-чарт `/charts?kind=trending&genre=soundcloud:genres:all-music`; при сбое — системный плейлист `trending-by-genre:all-genres` | Top 50 US «All music genres» |
| Phonk | `phonk` | поиск SoundCloud, сортировка по `playback_count`/`likes_count` | поиск SoundCloud (официального Top 50 нет) |
| Hip-Hop & Rap | `hip-hop-rap` | системный плейлист `trending-by-genre:hip-hop` (гидратация через `/tracks?ids=`) | Top 50 US «Hip Hop» |
| Electronic | `electronic` | системный плейлист `trending-by-genre:electronic` | Top 50 US «Electronic» |
| Pop | `pop` | системный плейлист `trending-by-genre:pop` | Top 50 US «Pop» |
| Remix | `remix` | поиск SoundCloud, сортировка по популярности | поиск SoundCloud |

При сбое основного источника срабатывает fallback: live-чарт → системный плейлист → Top 50 → поиск. Неиграбельные треки (`policy: BLOCK/SNIP`, `streamable: false`, пустые `transcodings`) в графики не попадают; позиции `rank` идут подряд с 1.

Пример ответа:

```json
{
  "genre": "phonk",
  "genre_label": "Phonk",
  "kind": "trending",
  "source": "search",
  "source_title": "Popular: phonk",
  "updated_at": null,
  "limit": 30,
  "total": 30,
  "tracks": [
    {
      "id": "1512164455",
      "kind": "track",
      "title": "BRAZILIAN DANÇA PHONK w/ 6YNTHMANE",
      "permalink_url": "https://soundcloud.com/...",
      "stream_url": "/api/download?url=https%3A%2F%2Fsoundcloud.com%2F...",
      "duration_ms": 141000,
      "genre": "Phonk",
      "tags": ["phonk"],
      "artwork_url": "https://i1.sndcdn.com/...-t500x500.jpg",
      "user": {"id": "...", "kind": "user", "username": "...", "permalink_url": "...", "avatar_url": "..."},
      "artist": "...",
      "playback_count": 16226766,
      "likes_count": 500000,
      "reposts_count": 1000,
      "comment_count": 200,
      "downloadable": false,
      "streamable": true,
      "policy": "ALLOW",
      "rank": 1
    }
  ],
  "genres": [
    {"id": "all-music", "label": "All"},
    {"id": "phonk", "label": "Phonk"},
    {"id": "hip-hop-rap", "label": "Hip-Hop & Rap"},
    {"id": "electronic", "label": "Electronic"},
    {"id": "pop", "label": "Pop"},
    {"id": "remix", "label": "Remix"}
  ]
}
```

### `GET /api/search`

| Параметр | Тип | По умолчанию | Описание |
|---|---|---|---|
| `q` | string | обязателен | Поисковый запрос (1–200 символов) |
| `type` | string | `tracks` | `tracks` \| `playlists` \| `users` |
| `limit` | int | `20` | 1–50 |
| `offset` | int | `0` | Смещение. SoundCloud не отдаёт поиск с offset ≥ 300 — сервер сам возвращает пустую страницу с `has_more: false` |

Ответ:

```json
{
  "query": "phonk",
  "type": "tracks",
  "total": 612895,
  "limit": 20,
  "offset": 0,
  "has_more": true,
  "tracks": [...],
  "playlists": null,
  "users": null
}
```

- `type=tracks` → заполнен `tracks`, остальные два поля `null`.
- `type=playlists` → заполнен `playlists` (компактно, **без** вложенных `tracks`), `total`/`has_more` работают так же.
- `type=users` → заполнен `users` (артисты/профили).
- `total` может быть `null`, если SoundCloud не сообщил общее число.

### `GET /api/resolve`

| Параметр | Тип | Описание |
|---|---|---|
| `url` | string | Ссылка SoundCloud (обязательна) |

Поддерживаются:

- `https://soundcloud.com/<artist>/<track>`, `https://m.soundcloud.com/...`, `https://www.soundcloud.com/...`;
- плейлисты/альбомы: `https://soundcloud.com/<artist>/sets/<name>`;
- профили: `https://soundcloud.com/<artist>` (табы `/tracks`, `/albums`, `/sets`, `/likes`, `/reposts` и т.п. сводятся к профилю);
- короткие ссылки `https://on.soundcloud.com/...` (раскрываются через redirect/canonical);
- embed-ссылки `w.soundcloud.com/player/?url=...` и ссылки `api.soundcloud.com` / `api-v2.soundcloud.com`;
- приватные ссылки с токеном `/s-XXXXXXXX` или `?secret_token=s-XXXXXXXX` (токен сохраняется);
- трекинг-параметры (`?si=...`, `?utm_*`) отбрасываются. Ссылки не на SoundCloud отклоняются с `400 invalid_url` (защита от SSRF).

Ответ — объект с дискриминатором `kind`:

- `kind: "track"` → `{"kind": "track", "track": {...}}`.
- `kind: "playlist"` → `{"kind": "playlist", "playlist": {..., "tracks": [...]}}`. Заглушки (stub-треки) автоматически дозагружаются через `/tracks?ids=` батчами до 50; порядок треков сохраняется; неиграбельные треки остаются в списке с `streamable: false` и `policy: "BLOCK"`/`"SNIP"`.
- `kind: "user"` → `{"kind": "user", "user": {...}, "tracks": [...], "tracks_complete": true}` — **все загрузки профиля**, постранично через `/users/{id}/tracks` (с дедупликацией). Лимит `SOUNDCLOUD_USER_TRACKS_MAX` (по умолчанию 500): если у профиля больше загрузок, `tracks_complete: false`. Приватные/удалённые/недоступные треки, которые SoundCloud не вернул, просто отсутствуют в `tracks`; если профиль пролистан до конца, `tracks_complete` остаётся `true`.

Ошибки: `400 invalid_url` / `unsupported_resource`, `404 not_found`, `422 validation_error`, `502`/`503`/`504` при проблемах upstream.

### `GET /api/download` (также `HEAD`)

| Параметр | Тип | Описание |
|---|---|---|
| `url` | string | Ссылка **на один трек** SoundCloud (можно `m.`/`www.`/короткую `on.soundcloud.com`) |

Как работает:

1. Ссылка канонизируется; ключ кеша = `sha256(канонический URL)[:24]`. Если файл уже есть в дисковом кеше и не истёк TTL, он отдаётся **без обращения к SoundCloud API**.
2. Иначе трек резолвится через API. Ссылки на плейлист/профиль → `400 not_a_track`. `policy: SNIP` (превью 30 сек / Go+) → `403 preview_only`. `policy: BLOCK`, `streamable: false` или пустые `transcodings` → `451 track_unavailable`.
3. `yt-dlp` в отдельном потоке (не блокирует event loop) выбирает аудио по приоритету: прогрессивный `http_mp3` → чистый HLS AAC (`hls_aac`) → чистый HLS MP3 (`hls_mp3`). Форматы с `_preview`, `snipped`, `hls-aes`/DRM и `opus` в селектор не попадают. `yt-dlp` получает `client_id` из кеша backend'а (без скрейпинга `soundcloud.com`) и скачивает поток во временную папку запроса. Для одного URL работает single-flight lock — параллельные запросы не скачивают трек дважды.
4. Проверяется размер (`MAX_AUDIO_FILE_MB`, иначе `413 file_too_large`), выбранный `format_id` (превью/AES/DRM → `422 full_version_unavailable`) и длительность скачанного файла (через `mutagen`, при отсутствии поддержки формата — `ffprobe`, если он есть в системе). Если метаданные трека длиннее 30 с, а скачанный файл короче 15 с, трек считается превью/обрезкой: файл **не** попадает в кеш, временная папка удаляется, ответ — `422 full_version_unavailable` с сообщением «Полная версия трека недоступна без VPN или подписки SoundCloud Go+». Только после успешной проверки файл атомарно переносится в кеш (`AUDIO_CACHE_DIR/audio`), рядом пишется JSON-sidecar с именем файла, длительностью, `format_id` и метаданными; временная папка удаляется в `finally`.
5. Ответ отдаётся Starlette `FileResponse`: `Content-Type: audio/mp4` (M4A/AAC) или `audio/mpeg` (MP3), `Accept-Ranges: bytes`, поддержка `Range` (206/416), `HEAD`, `ETag`, `Last-Modified`, `Content-Disposition: inline; filename*=utf-8''...`, `Cache-Control: public, max-age=86400`.
6. Кеш ограничен `AUDIO_CACHE_MAX_BYTES` (`AUDIO_CACHE_MAX_MB`): при переполнении удаляются самые старые по времени использования файлы (с защитой от удаления файлов, которые могли начать стримиться только что), истёкшие по TTL — при каждой загрузке.

Важно: в 2026 анонимный SoundCloud обычно отдаёт HLS AAC (`audio/mp4`), поэтому `yt-dlp` сохраняет `.m4a`; если доступен прогрессивный MP3-транскодинг, выбирается он (`.mp3`, `audio/mpeg`). Превью и 8-секундные обрезки больше не сохраняются в кеш как полноценные треки. Первый запрос трека отдаёт файл после полного скачивания (обычно несколько секунд), последующие — мгновенно из кеша/Range.

---

## Модели ответа

**Track**

| Поле | Тип | Комментарий |
|---|---|---|
| `id`, `kind` | string | `kind` всегда `"track"` |
| `title` | string | Название |
| `permalink_url` | string | Каноническая ссылка SoundCloud |
| `stream_url` | string | Относительная ссылка backend'а: `/api/download?url=<encoded permalink_url>` |
| `duration_ms` | int | `full_duration` (или `duration`) в миллисекундах |
| `genre`, `description`, `created_at` | string \| null | Метаданные |
| `tags` | string[] | Разобранный `tag_list` |
| `artwork_url` | string \| null | Апгрейд до `t500x500`; если нет — аватар артиста |
| `waveform_url` | string \| null | URL вейвформы (для будущего UI) |
| `user` | object | Компактный пользователь: `id`, `kind`, `username`, `permalink_url`, `avatar_url` (`t300x300`) |
| `artist` | string | Дублирует `user.username` для плоских списков |
| `playback_count`, `likes_count`, `reposts_count`, `comment_count` | int | Метрики |
| `downloadable` | bool | Флаг SoundCloud |
| `streamable` | bool | `false` для `BLOCK`/`SNIP`, `streamable=false` или пустых `transcodings` |
| `policy` | string \| null | `ALLOW` / `BLOCK` / `SNIP` (в верхнем регистре) |
| `rank` | int \| null | Только в `/api/charts`: позиция с 1 |

**User**

`id`, `kind` (`"user"`), `username`, `permalink_url`, `avatar_url` (`t300x300`), `full_name`, `description`, `city`, `country_code`, `followers_count`, `followings_count`, `track_count`, `playlist_count`, `likes_count`, `verified`, `created_at`.

**Playlist**

`id`, `kind` (`"playlist"`), `title`, `permalink_url`, `description`, `artwork_url` (`t500x500`), `duration_ms`, `track_count`, `likes_count`, `reposts_count`, `genre`, `created_at`, `last_modified`, `is_album`, `user` (компактный или `null`), `tracks` (`null` в поиске; массив `Track` в `/api/resolve`).

---

## Переменные окружения

Все настройки читаются из окружения процесса (файл `.env` автоматически **не** загружается; `.env.example` — шпаргалка). В PowerShell: `$env:CORS_ORIGINS = "https://my-app.vercel.app"`.

| Переменная | По умолчанию | Описание |
|---|---|---|
| `SOUNDCLOUD_CLIENT_ID` | пусто | Опциональный закреплённый `client_id`. Пусто → авто-обнаружение и авто-обновление при 401/403 |
| `CORS_ORIGINS` | `*` | Разрешённые origin'ы через запятую (например `https://my-app.vercel.app,http://localhost:5173`). `*` — любой origin без credentials |
| `SOUNDCLOUD_REQUEST_TIMEOUT` | `20` | Таймаут запросов к API, сек (минимум 2) |
| `CHART_CACHE_TTL_SECONDS` | `300` | Кеш графиков в памяти, сек (`0` — отключить) |
| `SOUNDCLOUD_USER_TRACKS_MAX` | `500` | Максимум треков профиля в `/api/resolve` |
| `AUDIO_CACHE_DIR` | системный temp `/sc-pwa-audio-cache`; в Docker `/tmp/sc-pwa-audio-cache` | Папка дискового кеша аудио (внутри создаются `audio/`, `tmp/`, `yt-dlp/`) |
| `AUDIO_CACHE_TTL_SECONDS` | `21600` (6 ч) | Время жизни файла в кеше (по последнему обращению); `0` — всегда скачивать заново |
| `AUDIO_CACHE_MAX_MB` | `256` | Максимальный размер дискового кеша аудио, МБ (минимум 16) |
| `MAX_AUDIO_FILE_MB` | `250` | Максимальный размер одного трека, МБ |
| `PORT` | `7860` (в Docker) | Порт uvicorn; Render задаёт свой `PORT` автоматически |

---

## Тесты

```powershell
cd "C:\Users\alior\Documents\Проект по умолчанию\backend"
.\.venv\Scripts\python.exe -m pytest -q
# 100 passed
```

Что покрыто:

- канонизация ссылок SoundCloud и защита от SSRF;
- извлечение `client_id` из hydration / `__NEXT_DATA__` / JS-бандлов, обновление после 401, fallback mobile → desktop, 503 при неудаче;
- нормализация треков/пользователей/плейлистов, теги, апгрейд обложек, blocked/snip;
- `/api/charts`: live-чарт, системные плейлисты с гидратацией и батчами >50, Top 50 US, поиск для Phonk/Remix, fallback-цепочка, фильтрация неиграбельных;
- `/api/search`: треки/плейлисты/пользователи, пагинация, лимит глубины 300, валидация;
- `/api/resolve`: трек, плейлист со stub-треками, профиль с пагинацией/дублями/лимитом, короткие ссылки `on.soundcloud.com`, ошибки;
- `/api/download`: кеш, повторные запросы без API, `Range` (206/416), `HEAD`, CORS/expose-headers, ошибки 400/403/404/413/422/451/502, TTL=0, eviction, single-flight, seed `client_id` в yt-dlp, классификация ошибок `yt-dlp`, селектор форматов (прогрессивный `http_mp3` → чистый `hls_aac` → `hls_mp3`, без `_preview`/AES/DRM/opus), отклонение превью-форматов и коротких файлов (метаданные > 30 с, скачано < 15 с → `422 full_version_unavailable`, кеш и tmp остаются пустыми, повторный запрос пробует заново);
- CORS (wildcard и конкретный origin), конфиг из env.

**Живая проверка (2026-12-15, реальный SoundCloud):** авто-обнаружение `client_id` (без `SOUNDCLOUD_CLIENT_ID`), `/health`, `/api/charts` по всем 6 жанрам и `kind=top`, `/api/search` по трекам/плейлистам/пользователям, `/api/resolve` для трека, профиля (`playaphonk`: 85 доступных треков из 94 заявленных, `complete=true`) и большого плейлиста (475 треков, 470 stub-треков гидратированы, 86 помечены `streamable=false`) — все ответы 200 и корректные.

**Что не удалось проверить локально:** реальное скачивание аудио из `/api/download` — CDN `playback.media-streaming.soundcloud.cloud` недоступен из сети разработчика (таймаут, региональная блокировка). Путь скачивания, выбор формата и защита от превью проверены юнит-тестами с моками `yt-dlp` (включая реальный `build_format_selector` yt-dlp на синтетических списках форматов и реальную проверку длительности WAV через `mutagen`); на машине с VPN или на деплое (Render/HF) проверьте `curl.exe` из раздела выше. `mutagen` добавлен в `requirements.txt` и ставится в Docker-образ автоматически; `ffprobe` используется только как fallback для форматов, которые не читает `mutagen`. Docker-образ локально не собирался (Docker не установлен в среде разработки) — Dockerfile стандартный, проверьте сборку командой ниже.

---

## Деплой бесплатно

### Docker (локально / на любом хосте)

```powershell
cd "C:\Users\alior\Documents\Проект по умолчанию\backend"
docker build -t hitsound-backend .
docker run --rm -p 7860:7860 -e PORT=7860 -e CORS_ORIGINS="*" -v hitsound-cache:/tmp/sc-pwa-audio-cache hitsound-backend
```

Проверка: `curl.exe -sS http://127.0.0.1:7860/health`. Образ: `python:3.12-slim`, `ffmpeg`, non-root `appuser`, `HEALTHCHECK`, порт `${PORT:-7860}`.

### Render.com (Free Web Service, Docker)

**Вариант A — Blueprint (в корне репозитория лежит `render.yaml`):**

1. Запушьте проект (папку `backend/` и `render.yaml` в корне) в GitHub/GitLab.
2. Render Dashboard → **Blueprints** → **New Blueprint Instance** → выберите репозиторий.
3. Render прочитает `render.yaml`: `runtime: docker`, `plan: free`, `dockerfilePath: ./backend/Dockerfile`, `dockerContext: ./backend`, `healthCheckPath: /health`, регион `frankfurt` (можно поменять).
4. При необходимости задайте `SOUNDCLOUD_CLIENT_ID` (можно оставить пустым) и `CORS_ORIGINS`. Если планируете деплоить только содержимое папки `backend/` как отдельный репозиторий, скопируйте `render.yaml` в его корень и замените пути на `dockerfilePath: ./Dockerfile`, `dockerContext: .`, либо настройте сервис вручную (вариант B).

**Вариант B — вручную:**

1. **New → Web Service** → подключите репозиторий.
2. Language/Runtime: **Docker**; Root Directory: `backend`; Dockerfile Path: `./Dockerfile`; Instance Type: **Free**; Health Check Path: `/health`.
3. Environment Variables (опционально): `CORS_ORIGINS=https://<ваш-проект>.vercel.app` или `*`, `AUDIO_CACHE_MAX_MB=256`, `SOUNDCLOUD_CLIENT_ID` (если авто-обнаружение не сработает).
4. Deploy. Render сам передаёт `PORT`; URL будет вида `https://soundcloud-pwa-backend.onrender.com`. Проверьте `/health`.

Особенности Free-плана Render: сервис засыпает после ~15 минут простоя (первый запрос после сна — холодный старт 30–60 с); диск эфемерный (аудио-кеш и `client_id` сбрасываются при рестарте/деплое); регион сервера влияет на geo-доступность треков SoundCloud — при проблемах смените регион.

### Hugging Face Spaces (Free, Docker)

1. Создайте **New Space** → SDK: **Docker** → шаблон Blank → аппаратура **CPU basic (Free)**.
2. Загрузите в репозиторий Space содержимое папки `backend/` так, чтобы `Dockerfile`, `requirements.txt` и `app/` лежали в корне Space (не загружайте `.venv/`, `tests/`, `__pycache__/`). Можно через веб-интерфейс или `git push`.
3. Порт: HF Spaces ждёт приложение на `7860` — Dockerfile уже слушает `${PORT:-7860}` (по умолчанию 7860).
4. При необходимости добавьте Variables/secrets в Settings Space: `CORS_ORIGINS=https://<ваш-проект>.vercel.app`, `SOUNDCLOUD_CLIENT_ID`, `AUDIO_CACHE_MAX_MB`.
5. После сборки API доступен по адресу `https://<username>-<space-name>.hf.space`; проверьте `/health` и `/docs`.

Особенности HF Free: диск эфемерный (кеш аудио сбрасывается при перезапуске/пересборке), Space может засыпать при длительном простое; для демо и личного использования бесплатного CPU basic достаточно.

### Frontend HitSound на Vercel (этапы 2–4)

Frontend из `../frontend` — это PWA HitSound (Vite 8 + React 19 + Tailwind 4, `vite-plugin-pwa`, Service Worker и IndexedDB). Укажите в его окружении `VITE_API_URL=https://soundcloud-pwa-backend.onrender.com` (или ваш адрес backend'а; без завершающего `/`), а на backend задайте `CORS_ORIGINS=https://<ваш-проект>.vercel.app` (или оставьте `*`). Разрешены методы `GET`, `HEAD`, `OPTIONS`; заголовки ответа для Range/кеша уже открыты через `Access-Control-Expose-Headers`. Service Worker кэширует только статическую оболочку frontend'а с его origin и не перехватывает запросы к `/api/*`.

---

## Ограничения и важные заметки

- **Неофициальный API.** Backend использует публичный веб-API SoundCloud v2 (`api-v2.soundcloud.com`) без логина. SoundCloud может менять эндпоинты и `client_id`; при поломке обновите `yt-dlp` (`python -m pip install -U yt-dlp`) или задайте свежий `SOUNDCLOUD_CLIENT_ID`.
- **Go+ / превью.** Треки с `policy: SNIP` доступны только 30-секундным превью — `/api/download` возвращает `403 preview_only`, `streamable: false`. Треки с `policy: BLOCK` / без транскодингов → `451 track_unavailable`, `streamable: false` в метаданных. Если SoundCloud в обход метаданных отдаёт превью/8-секундную обрезку или только preview/DRM-формат, `/api/download` возвращает `422 full_version_unavailable` («Полная версия трека недоступна без VPN или подписки SoundCloud Go+») и не кеширует такой файл. Backend не обходит Paywall/DRM/гео-ограничения.
- **Гео-блокировки.** Набор доступных треков зависит от региона, где запущен backend (и от VPN, если запускаете локально). В плейлистах недоступные треки остаются в списке с `streamable: false` — frontend должен их блокировать/помечать; в графиках они отфильтрованы.
- **Формат аудио.** Селектор `yt-dlp` предпочитает прямой прогрессивный MP3 (`http_mp3`), затем чистый HLS AAC (`hls_aac`), затем HLS MP3 (`hls_mp3`). В 2026 SoundCloud для анонимов чаще отдаёт HLS AAC → сохраняется M4A (`audio/mp4`); при наличии прогрессивного MP3 — MP3 (`audio/mpeg`). Имя файла и расширение соответствуют фактическому формату.
- **Задержка первого скачивания.** `/api/download` сначала полностью скачивает трек на сервер (для корректного Range/кеша/офлайн-сохранения), потом отдаёт файл; повторные запросы и Range-перемотка работают мгновенно из кеша.
- **Кеш на бесплатном хостинге эфемерный** — после сна/деплоя аудио скачивается заново. Для тяжёлого использования рассмотрите постоянный диск или внешний кеш на следующих этапах.
- **Правовое использование.** Используйте только для личного прослушивания и соблюдайте Terms of Service SoundCloud и авторские права; не используйте для массовой перезагрузки или распространения контента.

---

## Статус проекта

Все этапы завершены:

1. ✅ **Backend** (этот каталог): FastAPI, charts/search/resolve/download, кеш аудио, тесты, исправление выбора формата и защита от превью (`422 full_version_unavailable`).
2. ✅ **Frontend PWA «HitSound»** (`../frontend`): графики по жанрам, поиск, плеер, resolve ссылок, очередь загрузок, ребрендинг и логотип.
3. ✅ **Офлайн-режим:** IndexedDB-кеш метаданных, обложек, аудио-blob и плейлистов, офлайн-воспроизведение без интернета/VPN.
4. ✅ **PWA:** Service Worker (прекеш оболочки), Web App Manifest, установка на телефон/десктоп кнопкой «Установить HitSound», офлайн-открытие приложения в авиарежиме.
