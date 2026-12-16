import {
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CoverArt } from './CoverArt';
import { Spinner } from './states';
import { useDownload } from '../context/downloadContext';
import { usePlayer } from '../context/playerContext';
import { artworkVariant, formatTime } from '../lib/format';

function ControlButton({ children, label, onClick, disabled }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-300 transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:text-neutral-700 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

export function Player() {
  const {
    currentTrack,
    isPlaying,
    isLoading,
    currentTime,
    duration,
    error,
    volume,
    muted,
    hasNext,
    hasPrev,
    togglePlay,
    playNext,
    playPrev,
    seekTo,
    setVolume,
    toggleMute,
  } = usePlayer();

  const { savedTrackById } = useDownload();

  const hasTrack = Boolean(currentTrack);
  const offlineArtworkUrl = hasTrack
    ? currentTrack.offlineArtworkUrl || savedTrackById.get(currentTrack.id)?.offlineArtworkUrl || null
    : null;
  const desktopCoverSrc = hasTrack
    ? offlineArtworkUrl || artworkVariant(currentTrack.artwork_url, 't300x300')
    : null;
  const mobileCoverSrc = hasTrack
    ? offlineArtworkUrl || artworkVariant(currentTrack.artwork_url, 'large')
    : null;
  const coverFallbackSrc = offlineArtworkUrl || (hasTrack ? currentTrack.artwork_url : null);
  const durationSeconds =
    duration > 0
      ? duration
      : currentTrack?.duration_ms > 0
        ? currentTrack.duration_ms / 1000
        : 0;
  const safeTime = Math.min(currentTime, durationSeconds || 0);
  const progress = durationSeconds > 0 ? Math.min(100, (safeTime / durationSeconds) * 100) : 0;
  const title = hasTrack ? currentTrack.title || 'Без названия' : 'Ничего не играет';
  const artist = hasTrack
    ? currentTrack.artist || currentTrack.user?.username || 'SoundCloud'
    : 'Выберите трек из списка';
  const subtitle = !hasTrack ? artist : error ? error : isLoading ? `Загрузка… · ${artist}` : artist;
  const volumeValue = muted ? 0 : volume;

  const handleMuteClick = () => {
    if (volume === 0) {
      setVolume(0.7);
    } else {
      toggleMute();
    }
  };

  const handleSeek = (event) => {
    seekTo(Number(event.target.value));
  };

  const handleVolume = (event) => {
    setVolume(Number(event.target.value));
  };

  const playIcon = isLoading ? (
    <Spinner className="h-[18px] w-[18px]" />
  ) : isPlaying ? (
    <Pause className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
  ) : (
    <Play className="ml-0.5 h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
  );

  return (
    <>
      {/* ------------------------------------------------------------ desktop */}
      <div className="fixed inset-x-0 bottom-0 z-50 hidden md:block">
        <div className="border-t border-white/10 bg-[#111111]/95 shadow-[0_-18px_50px_rgba(0,0,0,0.55)] backdrop-blur-2xl">
          <div className="mx-auto grid h-[88px] max-w-6xl grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)_minmax(0,0.7fr)] items-center gap-6 px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3.5">
              <CoverArt
                src={desktopCoverSrc}
                fallbackSrc={coverFallbackSrc}
                alt={hasTrack ? `Обложка: ${title}` : ''}
                icon={Music2}
                className="h-14 w-14 rounded-xl ring-1 ring-white/10"
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-white" title={title}>
                  {title}
                </p>
                <p
                  className={`mt-0.5 truncate text-xs ${hasTrack && error ? 'text-red-400' : 'text-neutral-400'}`}
                  title={hasTrack && error ? error : artist}
                >
                  {subtitle}
                </p>
              </div>
            </div>

            <div className="flex min-w-0 flex-col items-center gap-1">
              <div className="flex items-center gap-2">
                <ControlButton label="Предыдущий трек" onClick={playPrev} disabled={!hasPrev}>
                  <SkipBack className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
                </ControlButton>
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!hasTrack}
                  aria-label={isPlaying ? 'Пауза' : 'Слушать'}
                  title={isPlaying ? 'Пауза' : 'Слушать'}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-glow transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#111111] disabled:cursor-not-allowed disabled:bg-white/[0.06] disabled:text-neutral-600 disabled:shadow-none"
                >
                  {hasTrack ? (
                    isLoading ? (
                      <Spinner className="h-[18px] w-[18px]" />
                    ) : isPlaying ? (
                      <Pause className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
                    ) : (
                      <Play className="ml-0.5 h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
                    )
                  ) : (
                    <Play className="ml-0.5 h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
                  )}
                </button>
                <ControlButton label="Следующий трек" onClick={playNext} disabled={!hasNext}>
                  <SkipForward className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
                </ControlButton>
              </div>

              <div className="flex w-full items-center gap-2.5">
                <span className="w-10 shrink-0 text-right text-[11px] font-medium tabular-nums text-neutral-500">
                  {formatTime(hasTrack ? safeTime : 0)}
                </span>
                <input
                  type="range"
                  min="0"
                  max={durationSeconds > 0 ? durationSeconds : 0}
                  step="0.1"
                  value={durationSeconds > 0 ? safeTime : 0}
                  onChange={handleSeek}
                  disabled={!hasTrack || durationSeconds <= 0}
                  className="range-slider min-w-0 flex-1"
                  style={{ '--range-progress': `${progress}%` }}
                  aria-label="Перемотка трека"
                />
                <span className="w-10 shrink-0 text-[11px] font-medium tabular-nums text-neutral-500">
                  {formatTime(hasTrack ? durationSeconds : 0)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleMuteClick}
                aria-label={muted || volume === 0 ? 'Включить звук' : 'Выключить звук'}
                title={muted || volume === 0 ? 'Включить звук' : 'Выключить звук'}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-400 transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="h-[18px] w-[18px]" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-[18px] w-[18px]" aria-hidden="true" />
                )}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={volumeValue}
                onChange={handleVolume}
                className="range-slider w-24"
                style={{ '--range-progress': `${Math.round(volumeValue * 100)}%` }}
                aria-label="Громкость"
              />
            </div>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------- mobile */}
      <div className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-50 border-t border-white/10 bg-[#111111]/96 shadow-[0_-12px_40px_rgba(0,0,0,0.55)] backdrop-blur-2xl md:hidden">
        <div className="px-3 pb-2.5 pt-2.5">
          <div className="flex items-center gap-2.5">
            <CoverArt
              src={mobileCoverSrc}
              fallbackSrc={coverFallbackSrc}
              alt={hasTrack ? `Обложка: ${title}` : ''}
              icon={Music2}
              className="h-12 w-12 rounded-xl ring-1 ring-white/10"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-bold text-white" title={title}>
                {title}
              </p>
              <p
                className={`mt-0.5 truncate text-[11px] ${hasTrack && error ? 'text-red-400' : 'text-neutral-400'}`}
                title={hasTrack && error ? error : artist}
              >
                {subtitle}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              <ControlButton label="Предыдущий трек" onClick={playPrev} disabled={!hasPrev}>
                <SkipBack className="h-[17px] w-[17px]" fill="currentColor" aria-hidden="true" />
              </ControlButton>
              <button
                type="button"
                onClick={togglePlay}
                disabled={!hasTrack}
                aria-label={isPlaying ? 'Пауза' : 'Слушать'}
                title={isPlaying ? 'Пауза' : 'Слушать'}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-glow transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:bg-white/[0.06] disabled:text-neutral-600 disabled:shadow-none"
              >
                {hasTrack ? (
                  isLoading ? (
                    <Spinner className="h-4 w-4" />
                  ) : isPlaying ? (
                    <Pause className="h-4 w-4" fill="currentColor" aria-hidden="true" />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden="true" />
                  )
                ) : (
                  <Play className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden="true" />
                )}
              </button>
              <ControlButton label="Следующий трек" onClick={playNext} disabled={!hasNext}>
                <SkipForward className="h-[17px] w-[17px]" fill="currentColor" aria-hidden="true" />
              </ControlButton>
            </div>
          </div>

          <div className="mt-1.5 flex items-center gap-2">
            <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-neutral-500">
              {formatTime(hasTrack ? safeTime : 0)}
            </span>
            <input
              type="range"
              min="0"
              max={durationSeconds > 0 ? durationSeconds : 0}
              step="0.1"
              value={durationSeconds > 0 ? safeTime : 0}
              onChange={handleSeek}
              disabled={!hasTrack || durationSeconds <= 0}
              className="range-slider min-w-0 flex-1"
              style={{ '--range-progress': `${progress}%` }}
              aria-label="Перемотка трека"
            />
            <span className="w-8 shrink-0 text-[10px] tabular-nums text-neutral-500">
              {formatTime(hasTrack ? durationSeconds : 0)}
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
