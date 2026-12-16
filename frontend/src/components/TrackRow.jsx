import {
  Check,
  Clock,
  Download,
  Headphones,
  Heart,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { CoverArt } from './CoverArt';
import { Spinner } from './states';
import { useDownload } from '../context/downloadContext';
import { usePlayer } from '../context/playerContext';
import {
  artworkVariant,
  formatCount,
  formatDurationMs,
  getTrackAvailability,
} from '../lib/format';

function getDownloadView(job, playable, availabilityLabel, isSaved) {
  if (!playable) {
    return {
      label: availabilityLabel || 'Недоступен',
      tone: 'disabled',
      icon: Lock,
      title: availabilityLabel || 'Трек недоступен',
    };
  }
  if (isSaved && (!job || job.status === 'done')) {
    return {
      label: 'Скачано',
      tone: 'success',
      icon: Check,
      title: 'Скачано в офлайн — нажмите, чтобы сохранить файл ещё раз',
    };
  }
  if (!job) {
    return {
      label: 'Скачать',
      tone: 'default',
      icon: Download,
      title: 'Скачать трек',
    };
  }
  switch (job.status) {
    case 'queued':
      return {
        label: 'В очереди',
        tone: 'muted',
        icon: Clock,
        title: 'Трек в очереди — открыть загрузки',
      };
    case 'downloading':
      return {
        label: job.progress >= 0 ? `${Math.round(job.progress * 100)}%` : 'Загрузка…',
        tone: 'accent',
        icon: null,
        title: 'Идёт скачивание — открыть загрузки',
      };
    case 'done':
      return {
        label: 'Скачано',
        tone: 'success',
        icon: Check,
        title: 'Скачано — нажмите, чтобы скачать ещё раз',
      };
    case 'error':
      return {
        label: 'Повторить',
        tone: 'danger',
        icon: RotateCcw,
        title: 'Ошибка скачивания — повторить',
      };
    case 'paused':
      return {
        label: 'Продолжить',
        tone: 'warning',
        icon: RotateCcw,
        title: 'Скачивание приостановлено — продолжить',
      };
    default:
      return { label: 'Скачать', tone: 'default', icon: Download, title: 'Скачать трек' };
  }
}

const TONE_CLASSES = {
  default:
    'border-white/10 bg-white/[0.03] text-neutral-200 hover:border-accent/50 hover:bg-accent/10 hover:text-white',
  accent: 'border-accent/35 bg-accent/10 text-orange-200 hover:bg-accent/15',
  success:
    'border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400/40 hover:bg-emerald-500/15',
  danger: 'border-red-500/25 bg-red-500/10 text-red-300 hover:bg-red-500/15',
  warning: 'border-amber-500/25 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15',
  muted: 'border-white/10 bg-white/[0.03] text-neutral-400 hover:bg-white/[0.06]',
  disabled: 'border-white/[0.06] bg-white/[0.02] text-neutral-600',
};

export function TrackRow({ track, position = null, queue, onDelete = null }) {
  const {
    currentTrack,
    isPlaying,
    isLoading,
    playTrack,
  } = usePlayer();
  const {
    jobByTrackId,
    enqueueTracks,
    retryJob,
    setQueueOpen,
    savedTrackIds,
    savedTrackById,
    exportSavedTrack,
  } = useDownload();

  const availability = getTrackAvailability(track);
  const playable = availability.playable;
  const job = jobByTrackId.get(track.id);
  const isSaved = savedTrackIds.has(track.id);
  const savedEntry = savedTrackById.get(track.id);
  const offlineArtworkUrl = track.offlineArtworkUrl || savedEntry?.offlineArtworkUrl || null;
  const download = getDownloadView(job, playable, availability.label, isSaved);
  const DownloadIcon = download.icon;

  const isCurrent = currentTrack?.id === track.id;
  const isPlayingThis = isCurrent && isPlaying;
  const isLoadingThis = isCurrent && isLoading;
  const artist = track.artist || track.user?.username || 'Неизвестный исполнитель';
  const durationLabel = track.duration_ms > 0 ? formatDurationMs(track.duration_ms) : '—';

  const handlePlay = () => {
    if (!playable) return;
    playTrack(track, queue || [track]);
  };

  const handleDownload = () => {
    if (!playable) return;
    if (isSaved && (!job || job.status === 'done')) {
      // Already stored in IndexedDB: save the cached Blob as a file, no network needed.
      void exportSavedTrack(track);
      return;
    }
    if (job?.status === 'downloading' || job?.status === 'queued') {
      setQueueOpen(true);
      return;
    }
    if (job?.status === 'error' || job?.status === 'paused') {
      retryJob(job.key);
      return;
    }
    enqueueTracks([track]);
  };

  const rankClass =
    position === 1
      ? 'text-accent'
      : position === 2
        ? 'text-orange-300'
        : position === 3
          ? 'text-amber-200/80'
          : 'text-neutral-600';

  return (
    <article
      className={`group flex items-center gap-2.5 rounded-2xl border px-2 py-2 transition-colors sm:gap-4 sm:rounded-[18px] sm:px-3 sm:py-2.5 ${
        isCurrent
          ? 'border-accent/25 bg-accent/[0.06]'
          : 'border-transparent hover:border-white/[0.05] hover:bg-white/[0.035]'
      }`}
    >
      {position !== null && (
        <div
          className={`hidden w-6 shrink-0 text-center text-sm font-extrabold tabular-nums sm:block ${rankClass}`}
          aria-label={`Позиция ${position}`}
        >
          {position}
        </div>
      )}

      <button
        type="button"
        onClick={handlePlay}
        disabled={!playable}
        aria-label={
          !playable
            ? `${track.title} — ${availability.label}`
            : isPlayingThis
              ? `Пауза: ${track.title}`
              : `Слушать: ${track.title}`
        }
        className={`group/cover relative shrink-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
          playable ? '' : 'cursor-not-allowed'
        }`}
      >
        <CoverArt
          src={offlineArtworkUrl || artworkVariant(track.artwork_url, 'large')}
          fallbackSrc={offlineArtworkUrl || track.artwork_url}
          alt={`Обложка: ${track.title}`}
          className={`h-14 w-14 sm:h-16 sm:w-16 ${playable ? '' : 'opacity-50 grayscale'}`}
          rounded="rounded-xl"
        />
        {playable && (
          <span
            className={`absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 transition-opacity ${
              isCurrent
                ? 'opacity-100 bg-black/30'
                : 'opacity-0 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100'
            }`}
            aria-hidden="true"
          >
            {isLoadingThis ? (
              <Spinner className="h-5 w-5 text-white" />
            ) : isPlayingThis ? (
              <Pause className="h-5 w-5 text-white" fill="currentColor" />
            ) : (
              <Play className="ml-0.5 h-5 w-5 text-white" fill="currentColor" />
            )}
          </span>
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h3
            className={`truncate text-sm font-semibold leading-5 sm:text-[15px] sm:leading-6 ${
              playable ? 'text-white' : 'text-neutral-400'
            }`}
            title={track.title}
          >
            {track.title || 'Без названия'}
          </h3>
          {isCurrent && (
            <span
              className={`eq-bars shrink-0 ${isPlayingThis && !isLoadingThis ? '' : 'is-paused'}`}
              aria-hidden="true"
            >
              <span />
              <span />
              <span />
            </span>
          )}
          {!playable && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-neutral-400">
              <Lock className="h-2.5 w-2.5" aria-hidden="true" />
              {availability.label}
            </span>
          )}
        </div>
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-neutral-400 sm:text-[13px]">
          <span className="truncate">{artist}</span>
          {track.genre && playable && (
            <>
              <span className="hidden shrink-0 text-neutral-700 xl:inline">•</span>
              <span className="hidden max-w-28 shrink-0 truncate text-neutral-500 xl:inline">
                {track.genre}
              </span>
            </>
          )}
        </p>
      </div>

      <div className="hidden w-36 shrink-0 items-center justify-end gap-3.5 text-xs tabular-nums text-neutral-500 lg:flex">
        <span
          className="inline-flex items-center gap-1.5"
          title={`Прослушиваний: ${formatCount(track.playback_count)}`}
        >
          <Headphones className="h-3.5 w-3.5 text-neutral-600" aria-hidden="true" />
          {formatCount(track.playback_count)}
        </span>
        <span
          className="inline-flex items-center gap-1.5"
          title={`Лайков: ${formatCount(track.likes_count)}`}
        >
          <Heart className="h-3.5 w-3.5 text-neutral-600" aria-hidden="true" />
          {formatCount(track.likes_count)}
        </span>
      </div>

      <span className="w-8 shrink-0 text-right text-[11px] tabular-nums text-neutral-500 sm:w-11 sm:text-xs">
        {durationLabel}
      </span>

      <button
        type="button"
        onClick={handlePlay}
        disabled={!playable}
        aria-label={
          !playable
            ? `${track.title} — ${availability.label}`
            : isPlayingThis
              ? `Пауза: ${track.title}`
              : `Слушать: ${track.title}`
        }
        title={
          !playable
            ? availability.label
            : isPlayingThis
              ? 'Пауза'
              : 'Слушать'
        }
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 sm:h-10 sm:w-10 ${
          !playable
            ? 'cursor-not-allowed border-white/[0.06] bg-white/[0.02] text-neutral-600'
            : isCurrent
              ? 'border-accent bg-accent text-white shadow-glow hover:bg-accent-hover'
              : 'border-white/10 bg-white/[0.04] text-white hover:border-accent hover:bg-accent'
        }`}
      >
        {isLoadingThis ? (
          <Spinner className="h-4 w-4" />
        ) : isPlayingThis ? (
          <Pause className="h-4 w-4" fill="currentColor" aria-hidden="true" />
        ) : (
          <Play className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden="true" />
        )}
      </button>

      <button
        type="button"
        onClick={handleDownload}
        disabled={!playable}
        aria-label={`${download.label}: ${track.title}`}
        title={download.title}
        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center gap-1.5 rounded-full border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 sm:w-auto sm:px-3.5 ${
          TONE_CLASSES[download.tone]
        }`}
      >
        {download.tone === 'accent' ? (
          <Spinner className="h-3.5 w-3.5" />
        ) : (
          DownloadIcon && <DownloadIcon className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
        )}
        <span className="hidden sm:inline">{download.label}</span>
      </button>

      {onDelete && (
        <button
          type="button"
          onClick={() => onDelete(track)}
          aria-label={`Удалить из офлайна: ${track.title || 'трек'}`}
          title="Удалить с устройства"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/[0.07] bg-white/[0.02] text-neutral-500 transition-colors hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/50"
        >
          <Trash2 className="h-3.5 w-3.5" strokeWidth={2.1} aria-hidden="true" />
        </button>
      )}
    </article>
  );
}
