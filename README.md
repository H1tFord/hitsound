# HitSound

**HitSound** — бесплатный неофициальный веб-клиент (PWA) для прослушивания и скачивания музыки из SoundCloud: чарты по жанрам, поиск треков/плейлистов/артистов, разбор ссылок SoundCloud, очередь загрузок и офлайн-медиатека в IndexedDB.

## Живые ссылки

- **Приложение (PWA, работает без VPN):** <https://h1tford.github.io/>
- **Зеркало Cloudflare Pages:** <https://hitsound.pages.dev/> (в России `pages.dev` может блокироваться мобильными/домашними провайдерами — используйте GitHub Pages или VPN)
- **Backend API (Render, Frankfurt):** <https://soundcloud-pwa-backend.onrender.com/>
  - проверка: <https://soundcloud-pwa-backend.onrender.com/health>
  - Swagger: <https://soundcloud-pwa-backend.onrender.com/docs>
  - бесплатный инстанс Render засыпает без трафика, первый запрос после простоя может занять 30–60 секунд

## Структура

- `backend/` — FastAPI: `/api/charts`, `/api/search`, `/api/resolve`, `/api/download` (yt-dlp, приоритет `http_mp3` → чистый HLS, защита от превью/DRM с `422 full_version_unavailable`, кеш аудио, Range/HEAD).
- `frontend/` — React 19 + Vite 8 + Tailwind CSS 4, PWA (`vite-plugin-pwa`, Service Worker, manifest HitSound, установка по `beforeinstallprompt`), офлайн-хранилище IndexedDB.
- `render.yaml` — Blueprint для бесплатного Docker Web Service на Render.
- Подробности: [`backend/README.md`](backend/README.md) и [`frontend/README.md`](frontend/README.md).

## Локальный запуск

```powershell
# backend
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# frontend
cd frontend
npm install
npm run dev
```

Для production-сборки frontend укажите `VITE_API_URL=https://soundcloud-pwa-backend.onrender.com` (без `/` в конце) и выполните `npm run build`.

## Деплой

- **Backend:** Render Web Service (Docker, `plan: free`, `region: frankfurt`, `healthCheckPath: /health`, `dockerfilePath: ./backend/Dockerfile`, `dockerContext: ./backend`).
- **Frontend:** Cloudflare Pages (`hitsound.pages.dev`, ветка `main`, каталог `dist`) и зеркало GitHub Pages (`https://h1tford.github.io/`, собранный `dist` в корне репозитория `h1tford.github.io`).

> HitSound не связан с SoundCloud и не обходит Paywall, DRM или гео-ограничения.
