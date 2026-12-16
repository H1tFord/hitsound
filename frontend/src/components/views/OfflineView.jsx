import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Database,
  Download,
  DownloadCloud,
  HardDriveDownload,
  ListMusic,
  Music2,
  Play,
  Search,
  Trash2,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { CoverArt } from '../CoverArt';
import { EmptyState, ErrorState, Spinner } from '../states';
import { TrackList } from '../TrackList';
import { useDownload } from '../../context/downloadContext';
import { usePlayer } from '../../context/playerContext';
import { usePwaInstall } from '../../context/pwaInstallContext';
import { getErrorMessage } from '../../lib/errors';
import {
  artworkVariant,
  formatBytes,
  formatDate,
  getTrackAvailability,
  tracksWord,
} from '../../lib/format';

function SectionHeading({ title, count, note }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-extrabold tracking-tight text-white">{title}</h2>
        <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] font-bold tabular-nums text-neutral-400">
          {count}
        </span>
      </div>
      {note && <span className="text-xs text-neutral-500">{note}</span>}
    </div>
  );
}

function InlineEmpty({ children }) {
  return (
    <div className="rounded-2xl border border-dashed border-white/[0.08] bg-white/[0.015] px-4 py-5 text-sm leading-relaxed text-neutral-500">
      {children}
    </div>
  );
}

function SavedPlaylistCard({ playlist, savedTrackById, savedIds, onPlay, onDelete }) {
  const tracks = Array.isArray(playlist.tracks) ? playlist.tracks : [];
  const total = tracks.length;
  const savedCount = tracks.filter((track) => savedIds.has(track.id)).length;
  const pct = total > 0 ? Math.min(100, Math.round((savedCount / total) * 100)) : 0;
  const allSaved = total > 0 && savedCount >= total;

  const offlineTracks = [];
  const seen = new Set();
  for (const track of tracks) {
    if (!track?.id || seen.has(track.id)) continue;
    const saved = savedTrackById.get(track.id);
    if (saved) {
      seen.add(track.id);
      offlineTracks.push(saved);
    }
  }
  const firstPlayable = offlineTracks.find((track) => getTrackAvailability(track).playable) || null;

  const isArtistCollection = playlist.kind === 'user';
  const KindIcon = isArtistCollection ? Users : ListMusic;
  const kindLabel = isArtistCollection ? 'Артист' : 'Плейлист';
  const addedLabel = formatDate(playlist.addedAt);

  return (
    <article className="flex flex-col rounded-2xl border border-white/[0.07] bg-panel p-4">
      <div className="flex gap-3.5">
        <CoverArt
          src={playlist.offlineArtworkUrl || artworkVariant(playlist.artwork_url, 'large')}
          fallbackSrc={playlist.offlineArtworkUrl || playlist.artwork_url}
          alt={`Обложка: ${playlist.title || 'плейлист'}`}
          icon={KindIcon}
          className="h-16 w-16 rounded-xl"
        />
        <div className="min-w-0 flex-1">
          <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
            <KindIcon className="h-3 w-3" aria-hidden="true" />
            {kindLabel}
          </span>
          <h3
            className="mt-1.5 truncate text-[15px] font-bold text-white"
            title={playlist.title || 'Плейлист'}
          >
            {playlist.title || 'Плейлист'}
          </h3>
          <p className="mt-0.5 truncate text-xs text-neutral-400">
            {playlist.author || 'SoundCloud'}
          </p>
          <p className="mt-1 text-[11px] text-neutral-500">
            {total} {tracksWord(total)}
          </p>
        </div>
      </div>

      <div className="mt-3.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span
            className={
              allSaved
                ? 'inline-flex items-center gap-1 text-emerald-400/90'
                : 'text-neutral-400'
            }
          >
            {allSaved && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
            {allSaved ? 'Все треки сохранены' : `Сохранено ${savedCount} из ${total}`}
          </span>
          <span className="tabular-nums text-neutral-500">{pct}%</span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${
              allSaved ? 'bg-emerald-500' : 'bg-accent'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-white/[0.05] pt-3">
        <span className="min-w-0 flex-1 truncate text-[11px] text-neutral-500">
          {addedLabel ? `Добавлено ${addedLabel}` : `${savedCount} ${tracksWord(savedCount)} офлайн`}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onDelete(playlist)}
            aria-label={`Удалить плейлист из офлайна: ${playlist.title || 'плейлист'}`}
            title="Удалить плейлист из офлайн-медиатеки"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.02] px-3 text-xs font-semibold text-neutral-400 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/50"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={2.1} aria-hidden="true" />
            Удалить
          </button>
          <button
            type="button"
            onClick={() => firstPlayable && onPlay(firstPlayable, offlineTracks)}
            disabled={!firstPlayable}
            title={
              firstPlayable
                ? 'Слушать сохранённые треки без интернета'
                : 'В плейлисте пока нет сохранённых треков'
            }
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3.5 text-xs font-bold text-white shadow-glow transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:bg-white/[0.05] disabled:text-neutral-500 disabled:shadow-none"
          >
            <Play className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true" />
            Слушать
          </button>
        </div>
      </div>
    </article>
  );
}

function ConfirmDeleteDialog({ target, deleting, error, onCancel, onConfirm }) {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !deleting) onCancel();
    };
    document.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [deleting, onCancel]);

  const isPlaylist = target.type === 'playlist';
  const isArtistCollection = isPlaylist && target.kind === 'user';
  const itemLabel = isArtistCollection ? 'Подборка' : isPlaylist ? 'Плейлист' : 'Трек';

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center p-3 sm:items-center sm:p-6"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="offline-delete-title"
      aria-describedby="offline-delete-desc"
    >
      <button
        type="button"
        aria-label="Отменить удаление"
        tabIndex={-1}
        onClick={() => !deleting && onCancel()}
        className="animate-fade-in absolute inset-0 h-full w-full cursor-default bg-black/70 backdrop-blur-sm"
      />
      <div className="animate-slide-up relative w-full max-w-sm rounded-3xl border border-white/10 bg-[#181818] p-5 shadow-2xl">
        <div className="flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-red-500/10 text-red-400">
            <Trash2 className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2
              id="offline-delete-title"
              className="text-lg font-extrabold tracking-tight text-white"
            >
              {isPlaylist ? 'Удалить плейлист?' : 'Удалить трек?'}
            </h2>
            <p id="offline-delete-desc" className="mt-1.5 text-sm leading-relaxed text-neutral-400">
              {isPlaylist ? (
                <>
                  {itemLabel} «{target.title}» будет удалён{isArtistCollection ? 'а' : ''} из
                  офлайн-медиатеки. Скачанные треки останутся на устройстве.
                </>
              ) : (
                <>
                  Трек «{target.title}» и его обложка будут удалены с устройства. Плейлисты
                  останутся, а прогресс их сохранения пересчитается.
                </>
              )}
            </p>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/[0.07] px-3.5 py-2.5 text-xs leading-relaxed text-red-300"
          >
            {error}
          </p>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            autoFocus
            className="inline-flex h-10 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] px-4 text-sm font-semibold text-neutral-200 transition hover:border-white/20 hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50"
          >
            Отмена
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={deleting}
            className="inline-flex h-10 min-w-28 items-center justify-center gap-2 rounded-full bg-red-500 px-4 text-sm font-bold text-white transition hover:bg-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {deleting ? (
              <Spinner className="h-4 w-4" />
            ) : (
              <Trash2 className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
            )}
            {deleting ? 'Удаление…' : 'Удалить'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function OfflineView({ onNavigate }) {
  const {
    savedTracks,
    savedPlaylists,
    savedTrackById,
    savedTrackIds,
    storageStats,
    hydrated,
    hydrating,
    hydrationError,
    retryHydration,
    removeSavedTrack,
    removeSavedPlaylist,
    jobs,
    stats,
    setQueueOpen,
  } = useDownload();
  const { playTrack } = usePlayer();
  const { canInstall, installing, install } = usePwaInstall();

  const [query, setQuery] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredTracks = useMemo(() => {
    if (!normalizedQuery) return savedTracks;
    return savedTracks.filter((track) => {
      const haystack = [track.title, track.artist, track.user?.username, track.genre]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [normalizedQuery, savedTracks]);

  useEffect(() => {
    if (savedTracks.length === 0 && query) setQuery('');
  }, [savedTracks.length, query]);

  const requestDeleteTrack = useCallback((track) => {
    setDeleteError(null);
    setDeleteTarget({
      type: 'track',
      id: track.id,
      title: track.title || 'Без названия',
    });
  }, []);

  const requestDeletePlaylist = useCallback((playlist) => {
    setDeleteError(null);
    setDeleteTarget({
      type: 'playlist',
      id: playlist.id,
      kind: playlist.kind || 'playlist',
      title: playlist.title || 'Плейлист',
    });
  }, []);

  const closeDeleteDialog = useCallback(() => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeleteError(null);
  }, [deleting]);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      if (deleteTarget.type === 'track') {
        await removeSavedTrack(deleteTarget.id);
      } else {
        await removeSavedPlaylist(deleteTarget.id);
      }
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(getErrorMessage(error) || 'Не удалось удалить элемент. Попробуйте ещё раз.');
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, deleting, removeSavedPlaylist, removeSavedTrack]);

  const loadingLibrary = hydrating && !hydrated;
  const hasLibrary = savedTracks.length > 0 || savedPlaylists.length > 0;

  return (
    <div>
      <header className="mb-6 sm:mb-8">
        <div className="mb-2.5 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-accent">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-accent/15">
            <HardDriveDownload className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
          </span>
          Офлайн-медиатека
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">Офлайн</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-neutral-400 sm:text-[15px]">
          Сохранённые на устройстве треки, обложки и плейлисты — слушайте их без интернета и VPN.
        </p>
      </header>

      {loadingLibrary ? (
        <div
          role="status"
          className="flex flex-col items-center justify-center rounded-3xl border border-white/[0.06] bg-panel px-5 py-16 text-center shadow-panel"
        >
          <Spinner className="h-6 w-6 text-accent" />
          <p className="mt-3 text-sm text-neutral-400">Загружаем офлайн-медиатеку…</p>
        </div>
      ) : hydrationError ? (
        <ErrorState
          title="Не удалось открыть офлайн-медиатеку"
          message={hydrationError}
          onRetry={() => void retryHydration()}
        />
      ) : (
        <>
          <section className="relative overflow-hidden rounded-3xl border border-accent/20 bg-gradient-to-br from-[#1d1714] via-[#151515] to-[#121212] p-5 shadow-panel sm:p-6">
            <div
              className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-accent/10 blur-3xl"
              aria-hidden="true"
            />
            <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-start gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-accent">
                  <WifiOff className="h-[22px] w-[22px]" strokeWidth={2.1} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-extrabold tracking-tight text-white sm:text-xl">
                      Слушайте без интернета и VPN
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-300">
                      <Check className="h-3 w-3" strokeWidth={2.6} aria-hidden="true" />
                      IndexedDB
                    </span>
                  </div>
                  <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-neutral-400">
                    Аудиофайлы, обложки и метаданные хранятся на этом устройстве. Медиатека и
                    плеер работают даже при выключенном backend и в авиарежиме.
                  </p>
                </div>
              </div>

              {(canInstall || jobs.length > 0) && (
                <div className="flex flex-wrap items-center gap-2">
                  {canInstall && (
                    <button
                      type="button"
                      onClick={() => void install()}
                      disabled={installing}
                      className="inline-flex h-11 w-fit shrink-0 items-center gap-2 rounded-full bg-accent px-4 text-sm font-bold text-white shadow-glow transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-wait disabled:opacity-70"
                    >
                      <Download className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                      {installing ? 'Установка…' : 'Установить HitSound'}
                    </button>
                  )}

                  {jobs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setQueueOpen(true)}
                      className="inline-flex h-11 w-fit shrink-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-4 text-sm font-bold text-white transition hover:border-accent/40 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                    >
                      <DownloadCloud className="h-4 w-4 text-orange-300" aria-hidden="true" />
                      Открыть загрузки
                      {stats.activeCount > 0 && (
                        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-bold leading-none text-white">
                          {stats.activeCount > 99 ? '99+' : stats.activeCount}
                        </span>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="relative mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
              <div className="rounded-2xl border border-white/[0.06] bg-black/20 px-3 py-3.5 sm:px-4">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-neutral-500 sm:text-[11px]">
                  <Music2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Треки
                </div>
                <p className="mt-1.5 text-xl font-extrabold tabular-nums text-white sm:text-2xl">
                  {savedTracks.length}
                </p>
              </div>
              <div className="rounded-2xl border border-white/[0.06] bg-black/20 px-3 py-3.5 sm:px-4">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-neutral-500 sm:text-[11px]">
                  <ListMusic className="h-3.5 w-3.5" aria-hidden="true" />
                  Плейлисты
                </div>
                <p className="mt-1.5 text-xl font-extrabold tabular-nums text-white sm:text-2xl">
                  {savedPlaylists.length}
                </p>
              </div>
              <div className="col-span-2 rounded-2xl border border-white/[0.06] bg-black/20 px-3 py-3.5 sm:col-span-1 sm:px-4">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-neutral-500 sm:text-[11px]">
                  <Database className="h-3.5 w-3.5" aria-hidden="true" />
                  Занято на устройстве
                </div>
                <p className="mt-1.5 text-xl font-extrabold tabular-nums text-white sm:text-2xl">
                  {formatBytes(storageStats.totalBytes)}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-neutral-500">
                  Аудио {formatBytes(storageStats.audioBytes)} · обложки{' '}
                  {formatBytes(storageStats.coverBytes)}
                </p>
                {storageStats.quota > 0 && (
                  <p className="mt-0.5 text-[11px] leading-relaxed text-neutral-600">
                    Браузер: {formatBytes(storageStats.usage)} из {formatBytes(storageStats.quota)}
                  </p>
                )}
              </div>
            </div>
          </section>

          {!hasLibrary ? (
            <section className="mt-7">
              <EmptyState
                icon={WifiOff}
                title="Офлайн-медиатека пока пуста"
                description="Скачайте трек во вкладке «Топы» или «Поиск и ссылки», либо вставьте ссылку на плейлист и нажмите «Скачать весь плейлист». Аудио, обложки и метаданные сохранятся в IndexedDB на этом устройстве."
                action={
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigate?.('charts')}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-bold text-white shadow-glow transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                    >
                      Перейти к топам
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate?.('search')}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-4 text-sm font-semibold text-white transition hover:border-accent/45 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                    >
                      Поиск и ссылки
                    </button>
                  </div>
                }
              />
            </section>
          ) : (
            <>
              <section className="mt-7">
                <div className="mb-3 flex flex-col gap-3 px-1 sm:flex-row sm:items-end sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-extrabold tracking-tight text-white">
                        Скачанные треки
                      </h2>
                      <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] font-bold tabular-nums text-neutral-400">
                        {savedTracks.length}
                      </span>
                    </div>
                    {savedTracks.length > 0 && (
                      <p className="mt-1 text-xs text-neutral-500">
                        {formatBytes(storageStats.audioBytes)} аудио · доступны без сети
                      </p>
                    )}
                  </div>

                  {savedTracks.length > 0 && (
                    <div className="relative w-full sm:w-72">
                      <Search
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Поиск по скачанным трекам"
                        aria-label="Поиск по скачанным трекам"
                        className="h-10 w-full rounded-full border border-white/10 bg-white/[0.04] pl-10 pr-10 text-sm text-white placeholder:text-neutral-500 focus:border-accent/50 focus:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                      />
                      {query && (
                        <button
                          type="button"
                          onClick={() => setQuery('')}
                          aria-label="Очистить поиск"
                          title="Очистить"
                          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-neutral-400 transition hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {savedTracks.length === 0 ? (
                  <InlineEmpty>
                    Треков пока нет. Скачайте трек в «Топах» или «Поиске и ссылках» — он появится
                    здесь.
                  </InlineEmpty>
                ) : filteredTracks.length === 0 ? (
                  <div className="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-white/[0.08] bg-white/[0.015] px-4 py-5 text-sm leading-relaxed text-neutral-400 sm:flex-row sm:items-center sm:justify-between">
                    <span>
                      По запросу «{query.trim()}» среди скачанных треков ничего не найдено.
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="inline-flex h-9 shrink-0 items-center rounded-full border border-white/10 bg-white/[0.04] px-4 text-xs font-semibold text-white transition hover:border-accent/45 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                    >
                      Сбросить поиск
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="rounded-3xl border border-white/[0.06] bg-panel p-1.5 shadow-panel sm:p-3">
                      <TrackList
                        tracks={filteredTracks}
                        queue={filteredTracks}
                        showIndex={false}
                        onDelete={requestDeleteTrack}
                      />
                    </div>
                    {normalizedQuery && (
                      <p className="mt-2 px-1 text-[11px] text-neutral-500">
                        Найдено: {filteredTracks.length} из {savedTracks.length}
                      </p>
                    )}
                  </>
                )}
              </section>

              <section className="mt-8">
                <SectionHeading
                  title="Сохранённые плейлисты"
                  count={savedPlaylists.length}
                  note={savedPlaylists.length > 0 ? 'Прогресс сохранения по трекам' : null}
                />
                {savedPlaylists.length > 0 ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {savedPlaylists.map((playlist) => (
                      <SavedPlaylistCard
                        key={playlist.id}
                        playlist={playlist}
                        savedTrackById={savedTrackById}
                        savedIds={savedTrackIds}
                        onPlay={playTrack}
                        onDelete={requestDeletePlaylist}
                      />
                    ))}
                  </div>
                ) : (
                  <InlineEmpty>
                    Плейлистов пока нет. Вставьте ссылку на плейлист или профиль артиста во
                    вкладке «Поиск и ссылки» и нажмите «Скачать весь плейлист».
                  </InlineEmpty>
                )}
              </section>
            </>
          )}
        </>
      )}

      {deleteTarget && (
        <ConfirmDeleteDialog
          target={deleteTarget}
          deleting={deleting}
          error={deleteError}
          onCancel={closeDeleteDialog}
          onConfirm={handleConfirmDelete}
        />
      )}
    </div>
  );
}
