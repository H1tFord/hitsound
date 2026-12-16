import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  DownloadCloud,
  Info,
  ListMusic,
  Music2,
  Play,
  Users,
  X,
} from 'lucide-react';
import { CoverArt } from './CoverArt';
import { EmptyState } from './states';
import { TrackList } from './TrackList';
import { useDownload } from '../context/downloadContext';
import { usePlayer } from '../context/playerContext';
import {
  followersWord,
  formatCount,
  formatDurationMs,
  getTrackAvailability,
  tracksWord,
} from '../lib/format';

export function ResolvedPanel({ data, onClose }) {
  const { playTrack } = usePlayer();
  const { enqueueTracks, savedTrackIds, savedTrackById, savedPlaylists } = useDownload();
  const [downloadNotice, setDownloadNotice] = useState(null);

  useEffect(() => {
    setDownloadNotice(null);
  }, [data]);

  if (!data) return null;

  const kind = data.kind;
  const trackItem = kind === 'track' ? data.track : null;
  const playlist = kind === 'playlist' ? data.playlist : null;
  const user = kind === 'user' ? data.user : null;

  const tracks =
    kind === 'track'
      ? [data.track]
      : kind === 'playlist'
        ? playlist.tracks || []
        : data.tracks || [];

  const playableTracks = tracks.filter((item) => getTrackAvailability(item).playable);
  const unplayableCount = tracks.length - playableTracks.length;
  const downloadedCount = playableTracks.filter((item) => savedTrackIds.has(item.id)).length;
  const missingCount = playableTracks.length - downloadedCount;

  const savedCollectionId =
    kind === 'playlist' && playlist
      ? `playlist-${playlist.id}`
      : kind === 'user' && user
        ? `user-${user.id}`
        : null;
  const savedCollection = savedCollectionId
    ? savedPlaylists.find((item) => item.id === savedCollectionId)
    : null;
  const offlineArtworkUrl =
    savedCollection?.offlineArtworkUrl ||
    (trackItem ? savedTrackById.get(trackItem.id)?.offlineArtworkUrl : null) ||
    null;

  let badge = 'Трек';
  let BadgeIcon = Music2;
  let title = '';
  let subtitle = '';
  let artwork = null;
  let isAvatar = false;
  let description = null;
  let permalink = null;
  let metaChips = [];
  let ArtFallbackIcon = Music2;

  if (trackItem) {
    badge = 'Трек';
    BadgeIcon = Music2;
    ArtFallbackIcon = Music2;
    title = trackItem.title || 'Без названия';
    subtitle = trackItem.artist || trackItem.user?.username || 'Неизвестный исполнитель';
    artwork = trackItem.artwork_url;
    description = trackItem.description;
    permalink = trackItem.permalink_url;
    metaChips = [
      trackItem.duration_ms > 0 ? formatDurationMs(trackItem.duration_ms) : null,
      trackItem.genre,
      `${formatCount(trackItem.playback_count)} прослушиваний`,
      `${formatCount(trackItem.likes_count)} лайков`,
    ];
  } else if (playlist) {
    badge = playlist.is_album ? 'Альбом' : 'Плейлист';
    BadgeIcon = ListMusic;
    ArtFallbackIcon = ListMusic;
    title = playlist.title || 'Без названия';
    subtitle = playlist.user?.username || 'SoundCloud';
    artwork = playlist.artwork_url;
    description = playlist.description;
    permalink = playlist.permalink_url;
    metaChips = [
      `${formatCount(playlist.track_count || tracks.length)} ${tracksWord(playlist.track_count || tracks.length)}`,
      playlist.genre,
      playlist.likes_count > 0 ? `${formatCount(playlist.likes_count)} лайков` : null,
    ];
  } else if (user) {
    badge = 'Артист';
    BadgeIcon = Users;
    ArtFallbackIcon = Users;
    isAvatar = true;
    title = user.username || 'Без имени';
    subtitle = user.full_name || 'Профиль SoundCloud';
    artwork = user.avatar_url;
    description = user.description;
    permalink = user.permalink_url;
    metaChips = [
      `${formatCount(user.track_count)} ${tracksWord(user.track_count)}`,
      `${formatCount(user.followers_count)} ${followersWord(user.followers_count)}`,
      user.city || null,
    ];
  }

  const firstPlayable = playableTracks[0] || null;
  const isCollection = kind === 'playlist' || kind === 'user';
  const tracksComplete = kind !== 'user' || data.tracks_complete !== false;
  const listTitle = kind === 'track' ? 'Трек по ссылке' : 'Треки';

  const massLabel =
    kind === 'playlist'
      ? 'Скачать весь плейлист'
      : kind === 'user'
        ? 'Скачать все треки'
        : 'Скачать трек';

  const handlePlay = () => {
    if (firstPlayable) playTrack(firstPlayable, tracks);
  };

  const handleDownload = () => {
    if (playableTracks.length === 0) return;
    if (kind === 'track') {
      const result = enqueueTracks([trackItem]);
      if (result.added === 0 && result.requeued === 0) {
        setDownloadNotice('Трек уже сохранён в офлайн-медиатеке.');
      } else {
        setDownloadNotice(null);
      }
      return;
    }
    const meta =
      kind === 'playlist'
        ? {
            id: `playlist-${playlist.id}`,
            kind: 'playlist',
            title: playlist.title || 'Плейлист',
            author: playlist.user?.username || 'SoundCloud',
            artwork_url: playlist.artwork_url,
            permalink_url: playlist.permalink_url,
            totalCount: tracks.length,
          }
        : {
            id: `user-${user.id}`,
            kind: 'user',
            title: user.username || 'Артист',
            author: 'Все треки профиля',
            artwork_url: user.avatar_url,
            permalink_url: user.permalink_url,
            totalCount: tracks.length,
          };
    const result = enqueueTracks(tracks, { openPanel: true, playlist: meta });
    if (result.added === 0 && result.requeued === 0) {
      setDownloadNotice(
        missingCount === 0
          ? `Все доступные треки (${playableTracks.length}) уже сохранены в офлайн-медиатеке.`
          : 'Все доступные треки уже в очереди или сохранены в офлайн-медиатеке.',
      );
    } else {
      setDownloadNotice(null);
    }
  };

  return (
    <section
      className="relative overflow-hidden rounded-3xl border border-white/[0.07] bg-gradient-to-br from-[#1d1d1d] via-[#151515] to-[#111111] shadow-panel"
      aria-label="Результат по ссылке SoundCloud"
    >
      <div
        className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-accent/10 blur-3xl"
        aria-hidden="true"
      />

      <button
        type="button"
        onClick={onClose}
        aria-label="Закрыть результат"
        title="Закрыть"
        className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-black/30 text-neutral-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 sm:right-5 sm:top-5"
      >
        <X className="h-4 w-4" strokeWidth={2.2} />
      </button>

      <div className="relative p-4 sm:p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
          <CoverArt
            src={offlineArtworkUrl || artwork}
            fallbackSrc={offlineArtworkUrl || artwork}
            alt={`Обложка: ${title}`}
            icon={ArtFallbackIcon}
            fallbackText={isAvatar ? title.slice(0, 1) : null}
            iconClassName="h-10 w-10"
            rounded={isAvatar ? 'rounded-full' : 'rounded-2xl'}
            loading="eager"
            className={`h-32 w-32 shadow-2xl ring-1 ring-white/10 sm:h-40 sm:w-40 ${
              isAvatar ? 'rounded-full' : 'rounded-2xl'
            }`}
          />

          <div className="min-w-0 flex-1 sm:pb-0.5">
            <div className="flex flex-wrap items-center gap-2 pr-10">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-orange-300">
                <BadgeIcon className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                {badge}
              </span>
              {permalink && (
                <a
                  href={permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-neutral-500 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                  title="Открыть в SoundCloud"
                >
                  SoundCloud
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </div>

            <h2 className="mt-2.5 break-words text-2xl font-extrabold leading-tight tracking-tight text-white sm:text-3xl">
              {title}
            </h2>
            <p className="mt-1 text-sm font-medium text-neutral-300">{subtitle}</p>

            {metaChips.filter(Boolean).length > 0 && (
              <p className="mt-2 text-xs leading-relaxed text-neutral-500">
                {metaChips.filter(Boolean).join(' · ')}
              </p>
            )}

            {description && (
              <p className="mt-2.5 line-clamp-3 max-w-2xl text-sm leading-relaxed text-neutral-400">
                {description}
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handlePlay}
                disabled={!firstPlayable}
                title={!firstPlayable ? 'Нет доступных для прослушивания треков' : undefined}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-bold text-white shadow-glow transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-panel disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
              >
                <Play className="h-4 w-4" fill="currentColor" aria-hidden="true" />
                {isCollection ? 'Слушать всё' : 'Слушать'}
              </button>

              <button
                type="button"
                onClick={handleDownload}
                disabled={playableTracks.length === 0}
                title={
                  playableTracks.length === 0
                    ? 'Нет доступных для скачивания треков'
                    : massLabel
                }
                className="inline-flex h-11 items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] px-5 text-sm font-bold text-white transition hover:border-accent/45 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isCollection ? (
                  <DownloadCloud className="h-4 w-4 text-orange-300" strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4 text-orange-300" strokeWidth={2.2} aria-hidden="true" />
                )}
                {massLabel}
                {isCollection && playableTracks.length > 0 && (
                  <span className="rounded-full bg-black/30 px-2 py-0.5 text-[11px] font-bold tabular-nums text-neutral-300">
                    {playableTracks.length}
                  </span>
                )}
              </button>
            </div>

            {downloadedCount > 0 && playableTracks.length > 0 && (
              <p className="mt-2.5 text-[11px] text-neutral-500">
                В офлайн-медиатеке:{' '}
                <span className="font-semibold text-emerald-300/90">
                  {downloadedCount} из {playableTracks.length}
                </span>{' '}
                доступных {tracksWord(playableTracks.length)}
              </p>
            )}

            {downloadNotice && (
              <p
                role="status"
                className="mt-2 inline-flex items-start gap-1.5 text-xs leading-relaxed text-emerald-300"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {downloadNotice}
              </p>
            )}
          </div>
        </div>

        {!tracksComplete && (
          <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-amber-500/20 bg-amber-500/[0.06] px-4 py-3 text-sm leading-relaxed text-amber-100/90">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <p>
              SoundCloud вернул не все треки профиля — достигнут лимит сервера. Список может быть
              неполным.
            </p>
          </div>
        )}

        <div className="mt-6">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-bold uppercase tracking-[0.16em] text-neutral-300">
                {listTitle}
              </h3>
              <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] font-bold tabular-nums text-neutral-400">
                {tracks.length}
              </span>
            </div>
            {unplayableCount > 0 && (
              <span className="inline-flex items-center gap-1.5 text-xs text-amber-300/80">
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
                {unplayableCount} {tracksWord(unplayableCount)} недоступно
              </span>
            )}
          </div>

          {tracks.length > 0 ? (
            <div className="rounded-2xl border border-white/[0.06] bg-[#101010]/85 p-1.5 sm:p-2.5">
              <TrackList tracks={tracks} showIndex />
            </div>
          ) : (
            <EmptyState
              icon={kind === 'user' ? Users : ListMusic}
              title="Треков нет"
              description={
                kind === 'user'
                  ? 'У этого артиста пока нет доступных загрузок.'
                  : 'В этой коллекции пока нет треков.'
              }
            />
          )}
        </div>
      </div>
    </section>
  );
}
