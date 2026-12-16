import { useEffect } from 'react';
import {
  DownloadCloud,
  Info,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { CoverArt } from './CoverArt';
import { EmptyState } from './states';
import { useDownload } from '../context/downloadContext';
import { artworkVariant, formatBytes } from '../lib/format';

const STATUS_META = {
  queued: {
    label: 'В очереди',
    chip: 'border-white/10 bg-white/[0.04] text-neutral-400',
  },
  downloading: {
    label: 'Скачивание',
    chip: 'border-accent/25 bg-accent/10 text-orange-300',
  },
  done: {
    label: 'Готово',
    chip: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
  },
  error: {
    label: 'Ошибка',
    chip: 'border-red-500/25 bg-red-500/10 text-red-300',
  },
  paused: {
    label: 'Пауза',
    chip: 'border-amber-500/25 bg-amber-500/10 text-amber-200',
  },
};

function QueueJobRow({ job, onRetry, onRemove, offlineArtworkUrl = null }) {
  const meta = STATUS_META[job.status] || STATUS_META.queued;
  const track = job.track || {};
  const artist = track.artist || track.user?.username || 'Неизвестный исполнитель';
  const progressPct = job.progress >= 0 ? Math.round(job.progress * 100) : 0;
  const showProgress = job.status === 'downloading' || job.status === 'queued' || job.status === 'paused';

  return (
    <div className="flex items-start gap-3 rounded-2xl px-2 py-3 transition-colors hover:bg-white/[0.025] sm:px-3">
      <CoverArt
        src={offlineArtworkUrl || artworkVariant(track.artwork_url, 'large')}
        fallbackSrc={offlineArtworkUrl || track.artwork_url}
        alt={`Обложка: ${track.title || 'трек'}`}
        className="h-12 w-12 rounded-xl"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white" title={track.title || 'Без названия'}>
              {track.title || 'Без названия'}
            </p>
            <p className="truncate text-xs text-neutral-500">{artist}</p>
          </div>
          <span
            className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${meta.chip}`}
          >
            {meta.label}
          </span>
        </div>

        {showProgress && (
          <div className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            {job.status === 'downloading' && job.progress >= 0 && (
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-200"
                style={{ width: `${progressPct}%` }}
              />
            )}
            {job.status === 'downloading' && job.progress < 0 && (
              <div className="indeterminate-bar h-full rounded-full bg-accent" />
            )}
          </div>
        )}

        {job.status === 'downloading' && (
          <p className="mt-1.5 text-[11px] tabular-nums text-neutral-500">
            {job.progress >= 0
              ? `${progressPct}%${
                  job.total > 0
                    ? ` · ${formatBytes(job.received)} из ${formatBytes(job.total)}`
                    : ''
                }`
              : 'Сервер готовит аудио из SoundCloud…'}
          </p>
        )}

        {job.status === 'paused' && (
          <p className="mt-1.5 text-[11px] text-amber-300/80">
            Приостановлено — нажмите «Продолжить».
          </p>
        )}

        {job.status === 'queued' && (
          <p className="mt-1.5 text-[11px] text-neutral-600">Ожидает своей очереди</p>
        )}

        {job.status === 'done' && (
          <p className="mt-1.5 truncate text-[11px] text-emerald-400/85" title={job.filename}>
            Сохранено в офлайн{job.size > 0 ? ` · ${formatBytes(job.size)}` : ''}
          </p>
        )}

        {job.status === 'error' && (
          <p className="mt-1.5 text-xs leading-relaxed text-red-400">
            {job.error || 'Не удалось скачать трек.'}
          </p>
        )}
      </div>

      <div className="flex shrink-0 flex-col gap-1">
        {(job.status === 'error' || job.status === 'paused') && (
          <button
            type="button"
            onClick={() => onRetry(job.key)}
            aria-label={job.status === 'paused' ? 'Продолжить скачивание' : 'Повторить скачивание'}
            title={job.status === 'paused' ? 'Продолжить' : 'Повторить'}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-neutral-300 transition hover:border-accent/40 hover:bg-accent hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
        {job.status !== 'downloading' && (
          <button
            type="button"
            onClick={() => onRemove(job.key)}
            aria-label={`Убрать из списка: ${track.title || 'трек'}`}
            title="Убрать из списка"
            className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-500 transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

export function DownloadQueuePanel() {
  const {
    jobs,
    queueOpen,
    setQueueOpen,
    pauseQueue,
    resumeQueue,
    retryJob,
    removeJob,
    clearDone,
    stats,
    savedTrackById,
  } = useDownload();

  useEffect(() => {
    if (!queueOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setQueueOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [queueOpen, setQueueOpen]);

  if (!queueOpen) return null;

  const overallPct =
    stats.total > 0 ? Math.round((stats.finishedCount / stats.total) * 100) : 0;

  let summaryTitle = 'Очередь пуста';
  if (stats.downloading > 0) summaryTitle = 'Идёт скачивание';
  else if (stats.queued > 0) summaryTitle = 'Подготовка очереди…';
  else if (stats.paused > 0) summaryTitle = 'Очередь на паузе';
  else if (stats.error > 0) summaryTitle = 'Есть ошибки загрузок';
  else if (stats.done > 0) summaryTitle = 'Все загрузки завершены';

  return (
    <div
      className="fixed inset-0 z-[80] flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Очередь загрузок"
    >
      <button
        type="button"
        aria-label="Закрыть очередь загрузок"
        tabIndex={-1}
        onClick={() => setQueueOpen(false)}
        className="animate-fade-in absolute inset-0 h-full w-full cursor-default bg-black/70 backdrop-blur-sm"
      />

      <aside className="animate-slide-in-right relative flex h-full w-full flex-col border-l border-white/10 bg-[#131313] shadow-2xl sm:max-w-md">
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] px-5 pb-4 pt-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-accent">
              <DownloadCloud className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              Загрузки
            </div>
            <h2 className="mt-1 text-xl font-extrabold tracking-tight text-white">
              Очередь скачивания
            </h2>
            <p className="mt-1 text-xs text-neutral-500">
              Треки сохраняются в офлайн-медиатеку и в папку загрузок браузера.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setQueueOpen(false)}
            aria-label="Закрыть"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-neutral-300 transition hover:bg-white/[0.09] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        {jobs.length > 0 && (
          <div className="border-b border-white/[0.06] px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 truncate text-sm font-bold text-white">{summaryTitle}</p>
              <span className="shrink-0 text-xs tabular-nums text-neutral-400">
                {stats.done} / {stats.total} готово
              </span>
            </div>
            {stats.activeJob && (
              <p className="mt-1 truncate text-xs text-neutral-500">
                {stats.activeJob.track?.title || 'Без названия'}
              </p>
            )}
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-300"
                style={{ width: `${overallPct}%` }}
              />
            </div>
            {(stats.error > 0 || stats.paused > 0) && (
              <p className="mt-2 text-[11px] text-neutral-500">
                {stats.error > 0 && <span className="text-red-400">Ошибок: {stats.error}</span>}
                {stats.error > 0 && stats.paused > 0 && ' · '}
                {stats.paused > 0 && <span className="text-amber-300/80">На паузе: {stats.paused}</span>}
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {stats.activeCount > 0 && (
                <button
                  type="button"
                  onClick={pauseQueue}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3.5 text-xs font-bold text-white transition hover:border-white/20 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <Pause className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true" />
                  Пауза
                </button>
              )}
              {stats.paused > 0 && (
                <button
                  type="button"
                  onClick={resumeQueue}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-3.5 text-xs font-bold text-white shadow-glow transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <Play className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true" />
                  Продолжить
                </button>
              )}
              {stats.finishedCount > 0 && (
                <button
                  type="button"
                  onClick={clearDone}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-neutral-400 transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Убрать завершённые
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain px-2 py-3 sm:px-3">
          {jobs.length === 0 ? (
            <div className="px-2 py-6">
              <EmptyState
                icon={DownloadCloud}
                title="Очередь пуста"
                description="Нажмите «Скачать» у трека или «Скачать весь плейлист» — задачи появятся здесь."
              />
            </div>
          ) : (
            <div className="space-y-0.5">
              {jobs.map((job) => (
                <QueueJobRow
                  key={job.key}
                  job={job}
                  onRetry={retryJob}
                  onRemove={removeJob}
                  offlineArtworkUrl={savedTrackById.get(job.track?.id)?.offlineArtworkUrl || null}
                />
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-white/[0.06] px-5 py-4">
          <div className="flex items-start gap-2.5 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3 text-[11px] leading-relaxed text-neutral-500">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
            <p>
              Треки скачиваются по очереди и сразу сохраняются в IndexedDB вместе с обложками —
              после загрузки их можно слушать без интернета во вкладке «Офлайн». Если браузер
              спросит разрешение на несколько загрузок, разрешите их.
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}
