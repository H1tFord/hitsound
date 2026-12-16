import { useEffect, useState } from 'react';
import { Flame, Music2, Radio, Trophy } from 'lucide-react';
import { api } from '../../lib/api';
import { getErrorMessage } from '../../lib/errors';
import { formatDate, tracksWord } from '../../lib/format';
import { TrackList } from '../TrackList';
import { EmptyState, ErrorState, TrackListSkeleton } from '../states';

const DEFAULT_GENRES = [
  { id: 'all-music', label: 'All' },
  { id: 'phonk', label: 'Phonk' },
  { id: 'hip-hop-rap', label: 'Hip-Hop & Rap' },
  { id: 'electronic', label: 'Electronic' },
  { id: 'pop', label: 'Pop' },
  { id: 'remix', label: 'Remix' },
];

const KINDS = [
  { id: 'trending', label: 'В тренде', icon: Flame },
  { id: 'top', label: 'Топ', icon: Trophy },
];

export function ChartsView() {
  const [genre, setGenre] = useState('all-music');
  const [kind, setKind] = useState('trending');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);

    api
      .charts({ genre, kind, limit: 30, signal: controller.signal })
      .then((response) => {
        setData(response);
        setLoading(false);
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        setError(getErrorMessage(err));
        setLoading(false);
      });

    return () => controller.abort();
  }, [genre, kind, reloadKey]);

  const genres = data?.genres?.length ? data.genres : DEFAULT_GENRES;
  const updatedLabel = data?.updated_at ? formatDate(data.updated_at) : null;

  return (
    <div>
      <header className="mb-6 sm:mb-8">
        <div className="mb-2.5 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-accent">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-accent/15">
            <Flame className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
          </span>
          Чарты SoundCloud
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
          Топы и тренды
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-neutral-400 sm:text-[15px]">
          Слушайте, что сейчас популярно на SoundCloud, переключайте жанры и сохраняйте треки
          одним нажатием.
        </p>
      </header>

      <section
        className="rounded-3xl border border-white/[0.07] bg-[#151515] p-2.5 sm:p-3.5"
        aria-label="Настройки чарта"
      >
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div
            className="no-scrollbar -mx-0.5 flex min-w-0 items-center gap-1.5 overflow-x-auto px-0.5 py-0.5"
            role="group"
            aria-label="Жанр"
          >
            {genres.map((item) => {
              const active = genre === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setGenre(item.id)}
                  aria-pressed={active}
                  className={`h-10 shrink-0 rounded-full px-4 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                    active
                      ? 'bg-accent text-white shadow-glow'
                      : 'border border-white/[0.07] bg-white/[0.03] text-neutral-300 hover:bg-white/[0.07] hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div
            className="inline-flex w-fit shrink-0 items-center rounded-full border border-white/[0.07] bg-black/25 p-1"
            role="group"
            aria-label="Тип чарта"
          >
            {KINDS.map((item) => {
              const Icon = item.icon;
              const active = kind === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setKind(item.id)}
                  aria-pressed={active}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                    active
                      ? 'bg-white text-neutral-950 shadow-sm'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {data && !loading && !error && (
        <div className="mb-3 mt-5 flex flex-col gap-2 px-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-extrabold tracking-tight text-white">
              {data.genre_label || genre}
            </h2>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-xs font-medium text-neutral-300">
              <Radio className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              {data.source_title}
            </span>
          </div>
          <p className="text-xs text-neutral-500">
            {data.tracks.length} {tracksWord(data.tracks.length)}
            {updatedLabel ? ` · обновлено ${updatedLabel}` : ''}
          </p>
        </div>
      )}

      <div className={data && !loading && !error ? '' : 'mt-5'}>
        {loading && <TrackListSkeleton count={8} />}

        {!loading && error && (
          <ErrorState
            title="Не удалось загрузить чарт"
            message={error}
            onRetry={() => setReloadKey((value) => value + 1)}
          />
        )}

        {!loading && !error && data && (
          data.tracks.length > 0 ? (
            <div className="rounded-3xl border border-white/[0.06] bg-panel p-1.5 shadow-panel sm:p-3">
              <TrackList tracks={data.tracks} showIndex />
            </div>
          ) : (
            <EmptyState
              icon={Music2}
              title="В этом чарте пока нет треков"
              description="Попробуйте выбрать другой жанр или переключить тип чарта."
            />
          )
        )}
      </div>
    </div>
  );
}
