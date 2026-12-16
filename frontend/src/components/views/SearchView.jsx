import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Clipboard,
  Inbox,
  Link2,
  ListMusic,
  Music2,
  Search,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { getErrorMessage } from '../../lib/errors';
import {
  artworkVariant,
  extractSoundCloudUrl,
  followersWord,
  formatCount,
  tracksWord,
} from '../../lib/format';
import { CoverArt } from '../CoverArt';
import { ResolvedPanel } from '../ResolvedPanel';
import { TrackList } from '../TrackList';
import {
  CardGridSkeleton,
  EmptyState,
  ErrorState,
  ResolvedSkeleton,
  Spinner,
  TrackListSkeleton,
} from '../states';

const PAGE_SIZE = 20;

const SEARCH_TABS = [
  {
    id: 'tracks',
    label: 'Треки',
    icon: Music2,
    placeholder: 'Например: phonk, lofi, remix…',
    idleTitle: 'Найдите трек на SoundCloud',
    idleDescription:
      'Введите название трека, исполнителя или жанр. Результаты можно сразу слушать и скачивать.',
    suggestions: ['phonk', 'lofi', 'remix', 'electronic'],
  },
  {
    id: 'playlists',
    label: 'Плейлисты',
    icon: ListMusic,
    placeholder: 'Название плейлиста или жанр…',
    idleTitle: 'Найдите публичный плейлист',
    idleDescription:
      'Ищите подборки по названию или жанру, открывайте плейлист и слушайте все треки подряд.',
    suggestions: ['phonk', 'chill', 'workout', 'electronic'],
  },
  {
    id: 'users',
    label: 'Артисты',
    icon: Users,
    placeholder: 'Имя артиста или лейбла…',
    idleTitle: 'Найдите артиста',
    idleDescription:
      'Найдите профиль исполнителя, откройте все его загрузки и слушайте или скачивайте их списком.',
    suggestions: ['playaphonk', 'kordhell', 'lofi girl', 'electronic'],
  },
];

const INITIAL_SEARCH = {
  submitted: false,
  query: '',
  type: 'tracks',
  items: [],
  total: null,
  hasMore: false,
  nextOffset: 0,
  loading: false,
  loadingMore: false,
  error: null,
  loadMoreError: null,
};

const INITIAL_RESOLVE = { status: 'idle', data: null, error: null, url: '' };

function itemId(item) {
  return item?.id;
}

function PlaylistCard({ playlist, onOpen }) {
  const title = playlist.title || 'Без названия';
  const author = playlist.user?.username || 'SoundCloud';
  const trackCount = playlist.track_count || 0;

  return (
    <article className="flex flex-col rounded-2xl border border-white/[0.07] bg-panel p-3.5 transition-colors hover:border-accent/25 hover:bg-[#171717]">
      <div className="flex gap-3.5">
        <CoverArt
          src={artworkVariant(playlist.artwork_url, 'large')}
          fallbackSrc={playlist.artwork_url}
          alt={`Обложка: ${title}`}
          icon={ListMusic}
          className="h-20 w-20 rounded-xl"
        />
        <div className="min-w-0 flex-1">
          <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
            <ListMusic className="h-3 w-3" aria-hidden="true" />
            Плейлист
          </span>
          <h3
            className="mt-1.5 line-clamp-2 text-[15px] font-bold leading-snug text-white"
            title={title}
          >
            {title}
          </h3>
          <p className="mt-1 truncate text-sm text-neutral-400">{author}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
            <span className="inline-flex items-center gap-1">
              <Music2 className="h-3.5 w-3.5" aria-hidden="true" />
              {formatCount(trackCount)} {tracksWord(trackCount)}
            </span>
            {playlist.likes_count > 0 && (
              <span>{formatCount(playlist.likes_count)} лайков</span>
            )}
          </div>
        </div>
      </div>
      <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-white/[0.05] pt-3">
        <span className="min-w-0 truncate text-xs text-neutral-500">
          {playlist.genre || 'Публичный плейлист'}
        </span>
        <button
          type="button"
          onClick={() => onOpen(playlist)}
          disabled={!playlist.permalink_url}
          className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-3.5 text-xs font-bold text-white transition hover:border-accent/45 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-40"
        >
          Открыть треки
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}

function UserCard({ user, onOpen }) {
  const name = user.username || 'Без имени';
  const initial = name.trim().slice(0, 1).toUpperCase() || '?';

  return (
    <article className="flex h-full flex-col items-center rounded-2xl border border-white/[0.07] bg-panel px-4 pb-4 pt-5 text-center transition-colors hover:border-accent/25 hover:bg-[#171717]">
      <div className="relative">
        <CoverArt
          src={user.avatar_url}
          fallbackSrc={user.avatar_url}
          alt={`Аватар: ${name}`}
          icon={Users}
          fallbackText={initial}
          rounded="rounded-full"
          className="h-20 w-20 rounded-full ring-2 ring-white/10"
        />
        {user.verified && (
          <span
            className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-panel bg-accent text-white"
            title="Подтверждённый аккаунт"
          >
            <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
          </span>
        )}
      </div>
      <h3 className="mt-3 max-w-full truncate text-base font-bold text-white" title={name}>
        {name}
      </h3>
      {user.full_name && (
        <p className="mt-0.5 max-w-full truncate text-xs text-neutral-400">{user.full_name}</p>
      )}
      <div className="mt-3 flex items-center gap-2 text-xs text-neutral-500">
        <span>
          {formatCount(user.followers_count)} {followersWord(user.followers_count)}
        </span>
        <span className="text-neutral-700">•</span>
        <span>
          {formatCount(user.track_count)} {tracksWord(user.track_count)}
        </span>
      </div>
      <div className="mt-auto w-full pt-4">
        <button
          type="button"
          onClick={() => onOpen(user)}
          disabled={!user.permalink_url}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-4 text-xs font-bold text-white transition hover:border-accent/45 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-40"
        >
          Показать треки
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}

export function SearchView() {
  const [queryInput, setQueryInput] = useState('');
  const [queryError, setQueryError] = useState(null);
  const [searchType, setSearchType] = useState('tracks');
  const [search, setSearch] = useState(INITIAL_SEARCH);

  const [linkUrl, setLinkUrl] = useState('');
  const [linkInputError, setLinkInputError] = useState(null);
  const [resolve, setResolve] = useState(INITIAL_RESOLVE);

  const searchAbortRef = useRef(null);
  const resolveAbortRef = useRef(null);
  const resultsRef = useRef(null);
  const searchInputRef = useRef(null);
  const linkInputRef = useRef(null);

  const activeTab = SEARCH_TABS.find((tab) => tab.id === searchType) || SEARCH_TABS[0];
  const resolving = resolve.status === 'loading';

  useEffect(
    () => () => {
      searchAbortRef.current?.abort();
      resolveAbortRef.current?.abort();
    },
    [],
  );

  const scrollToResults = useCallback(() => {
    const target = resultsRef.current;
    if (!target) return;
    window.requestAnimationFrame(() => {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  }, []);

  const closeResolve = useCallback(() => {
    resolveAbortRef.current?.abort();
    resolveAbortRef.current = null;
    setResolve(INITIAL_RESOLVE);
  }, []);

  const runResolve = useCallback(
    (rawUrl) => {
      const candidate = extractSoundCloudUrl(rawUrl) || String(rawUrl || '').trim();
      if (!candidate) {
        setLinkInputError('Вставьте ссылку SoundCloud.');
        linkInputRef.current?.focus();
        return;
      }
      resolveAbortRef.current?.abort();
      const controller = new AbortController();
      resolveAbortRef.current = controller;
      setLinkInputError(null);
      setResolve({ status: 'loading', data: null, error: null, url: candidate });
      scrollToResults();

      api
        .resolve({ url: candidate, signal: controller.signal })
        .then((data) => {
          if (controller.signal.aborted) return;
          setResolve({ status: 'success', data, error: null, url: candidate });
        })
        .catch((err) => {
          if (err?.name === 'AbortError' || controller.signal.aborted) return;
          setResolve({
            status: 'error',
            data: null,
            error: getErrorMessage(err),
            url: candidate,
          });
        });
    },
    [scrollToResults],
  );

  const runSearch = useCallback(
    (rawQuery, type, options = {}) => {
      const { append = false, offset = 0 } = options;
      const q = String(rawQuery || '').trim();
      if (!q) return;

      if (!append) {
        searchAbortRef.current?.abort();
        const controller = new AbortController();
        searchAbortRef.current = controller;
        closeResolve();
        setQueryError(null);
        setSearch({
          ...INITIAL_SEARCH,
          submitted: true,
          query: q,
          type,
          loading: true,
        });
        scrollToResults();

        api
          .search({ q, type, limit: PAGE_SIZE, offset: 0, signal: controller.signal })
          .then((response) => {
            if (controller.signal.aborted) return;
            const items = response[type] || [];
            setSearch({
              submitted: true,
              query: q,
              type,
              items,
              total: response.total ?? null,
              hasMore: Boolean(response.has_more),
              nextOffset: PAGE_SIZE,
              loading: false,
              loadingMore: false,
              error: null,
              loadMoreError: null,
            });
          })
          .catch((err) => {
            if (err?.name === 'AbortError' || controller.signal.aborted) return;
            setSearch((prev) => ({
              ...prev,
              loading: false,
              error: getErrorMessage(err),
            }));
          });
        return;
      }

      const controller = new AbortController();
      searchAbortRef.current = controller;
      setSearch((prev) => ({ ...prev, loadingMore: true, loadMoreError: null }));

      api
        .search({ q, type, limit: PAGE_SIZE, offset, signal: controller.signal })
        .then((response) => {
          if (controller.signal.aborted) return;
          const newItems = response[type] || [];
          setSearch((prev) => {
            if (prev.query !== q || prev.type !== type) return prev;
            const seen = new Set(prev.items.map(itemId));
            const merged = [
              ...prev.items,
              ...newItems.filter((item) => !seen.has(itemId(item))),
            ];
            return {
              ...prev,
              items: merged,
              total: response.total ?? prev.total,
              hasMore: Boolean(response.has_more),
              nextOffset: offset + PAGE_SIZE,
              loadingMore: false,
              loadMoreError: null,
            };
          });
        })
        .catch((err) => {
          if (err?.name === 'AbortError' || controller.signal.aborted) return;
          setSearch((prev) => ({
            ...prev,
            loadingMore: false,
            loadMoreError: getErrorMessage(err),
          }));
        });
    },
    [closeResolve, scrollToResults],
  );

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    const q = queryInput.trim();
    if (!q) {
      setQueryError('Введите поисковый запрос — например, phonk или lofi.');
      searchInputRef.current?.focus();
      return;
    }
    setQueryError(null);
    runSearch(q, searchType);
  };

  const handleTypeChange = (nextType) => {
    if (nextType === searchType) return;
    setSearchType(nextType);
    setQueryError(null);
    const q = queryInput.trim();
    if (q) {
      runSearch(q, nextType);
      return;
    }
    searchAbortRef.current?.abort();
    closeResolve();
    setSearch({ ...INITIAL_SEARCH, type: nextType });
  };

  const handleSuggestion = (term) => {
    setQueryInput(term);
    setQueryError(null);
    runSearch(term, searchType);
  };

  const handleClearInput = () => {
    setQueryInput('');
    setQueryError(null);
    searchInputRef.current?.focus();
  };

  const handleLoadMore = () => {
    if (search.loadingMore || !search.hasMore) return;
    runSearch(search.query, search.type, {
      append: true,
      offset: search.nextOffset,
    });
  };

  const handleResolveSubmit = (event) => {
    event.preventDefault();
    const candidate = extractSoundCloudUrl(linkUrl) || linkUrl.trim();
    if (!candidate) {
      setLinkInputError('Вставьте ссылку SoundCloud.');
      linkInputRef.current?.focus();
      return;
    }
    if (!/soundcloud\.com/i.test(candidate)) {
      setLinkInputError(
        'Это не похоже на ссылку SoundCloud. Пример: https://soundcloud.com/artist/track',
      );
      linkInputRef.current?.focus();
      return;
    }
    setLinkUrl(candidate);
    runResolve(candidate);
  };

  const handleLinkPaste = (event) => {
    const text = event.clipboardData?.getData('text') || '';
    const extracted = extractSoundCloudUrl(text);
    if (!extracted) return;
    event.preventDefault();
    setLinkUrl(extracted);
    setLinkInputError(null);
    runResolve(extracted);
  };

  const handlePasteClick = async () => {
    try {
      if (!navigator.clipboard?.readText) throw new Error('Clipboard API unavailable');
      const text = await navigator.clipboard.readText();
      if (!text?.trim()) {
        setLinkInputError('Буфер обмена пуст. Скопируйте ссылку SoundCloud.');
        return;
      }
      const extracted = extractSoundCloudUrl(text);
      if (!extracted) {
        setLinkInputError(
          'В буфере обмена нет ссылки SoundCloud. Вставьте ссылку вручную (Ctrl+V).',
        );
        return;
      }
      setLinkUrl(extracted);
      setLinkInputError(null);
      runResolve(extracted);
    } catch {
      setLinkInputError(
        'Не удалось прочитать буфер обмена. Вставьте ссылку вручную (Ctrl+V).',
      );
      linkInputRef.current?.focus();
    }
  };

  const openCollectionFromCard = (permalinkUrl) => {
    if (!permalinkUrl) return;
    setLinkUrl(permalinkUrl);
    setLinkInputError(null);
    runResolve(permalinkUrl);
  };

  // ------------------------------------------------------------------ results area

  let content = null;

  if (resolve.status !== 'idle') {
    if (resolve.status === 'loading') {
      content = <ResolvedSkeleton />;
    } else if (resolve.status === 'error') {
      content = (
        <div className="space-y-3">
          <ErrorState
            title="Не удалось открыть ссылку"
            message={resolve.error}
            onRetry={() => runResolve(resolve.url)}
          />
          <div className="flex justify-center">
            <button
              type="button"
              onClick={closeResolve}
              className="inline-flex h-9 items-center rounded-full px-4 text-xs font-semibold text-neutral-400 transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              Закрыть
            </button>
          </div>
        </div>
      );
    } else {
      content = <ResolvedPanel data={resolve.data} onClose={closeResolve} />;
    }
  } else if (search.loading) {
    content = (
      <div>
        <div className="mb-3 px-1">
          <div className="h-5 w-44 animate-pulse rounded-full bg-white/[0.07]" />
        </div>
        {search.type === 'tracks' ? (
          <TrackListSkeleton count={6} showIndex={false} />
        ) : (
          <CardGridSkeleton count={6} />
        )}
      </div>
    );
  } else if (search.error) {
    content = (
      <ErrorState
        title="Поиск не удался"
        message={search.error}
        onRetry={() => runSearch(search.query, search.type)}
      />
    );
  } else if (search.submitted) {
    const resultType = search.type;
    const items = search.items;
    content = (
      <div>
        <div className="mb-3 flex flex-col gap-1 px-1 sm:flex-row sm:items-baseline sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2 className="text-lg font-extrabold tracking-tight text-white">Результаты поиска</h2>
            <span className="min-w-0 truncate text-sm text-neutral-500">«{search.query}»</span>
          </div>
          {search.total !== null && search.total !== undefined && (
            <span className="shrink-0 text-xs text-neutral-500">
              Найдено: {formatCount(search.total)}
            </span>
          )}
        </div>

        {items.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title="Ничего не найдено"
            description="Попробуйте изменить запрос или переключить вкладку — «Треки», «Плейлисты» или «Артисты»."
          />
        ) : resultType === 'tracks' ? (
          <div className="rounded-3xl border border-white/[0.06] bg-panel p-1.5 shadow-panel sm:p-3">
            <TrackList tracks={items} showIndex={false} />
          </div>
        ) : resultType === 'playlists' ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((playlist, index) => (
              <PlaylistCard
                key={`${playlist.id}-${index}`}
                playlist={playlist}
                onOpen={(item) => openCollectionFromCard(item.permalink_url)}
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {items.map((user, index) => (
              <UserCard
                key={`${user.id}-${index}`}
                user={user}
                onOpen={(item) => openCollectionFromCard(item.permalink_url)}
              />
            ))}
          </div>
        )}

        {items.length > 0 && (search.hasMore || search.loadMoreError) && (
          <div className="mt-5 flex flex-col items-center gap-2">
            {search.loadMoreError && (
              <p className="text-center text-xs text-red-400">{search.loadMoreError}</p>
            )}
            {search.hasMore && (
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={search.loadingMore}
                className="inline-flex h-11 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-6 text-sm font-bold text-white transition hover:border-white/20 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-60"
              >
                {search.loadingMore && <Spinner className="h-4 w-4" />}
                {search.loadingMore ? 'Загружаем…' : 'Показать ещё'}
              </button>
            )}
          </div>
        )}
      </div>
    );
  } else {
    content = (
      <EmptyState
        icon={Search}
        title={activeTab.idleTitle}
        description={activeTab.idleDescription}
        action={
          <div className="flex flex-col items-center gap-2.5">
            <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-neutral-600">
              Попробуйте
            </span>
            <div className="flex flex-wrap justify-center gap-2">
              {activeTab.suggestions.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => handleSuggestion(term)}
                  className="inline-flex h-9 items-center rounded-full border border-white/10 bg-white/[0.04] px-3.5 text-xs font-semibold text-neutral-300 transition hover:border-accent/45 hover:bg-accent/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  {term}
                </button>
              ))}
            </div>
          </div>
        }
      />
    );
  }

  // ------------------------------------------------------------------ render

  return (
    <div>
      <header className="mb-6 sm:mb-8">
        <div className="mb-2.5 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-accent">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-accent/15">
            <Search className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
          </span>
          Поиск и ссылки
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
          Найдите что послушать
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-neutral-400 sm:text-[15px]">
          Ищите треки, плейлисты и артистов или вставьте ссылку SoundCloud — откроем трек,
          плейлист или все загрузки профиля.
        </p>
      </header>

      <section
        className="rounded-3xl border border-white/[0.07] bg-[#151515] p-4 sm:p-5"
        aria-label="Поиск по SoundCloud"
      >
        <form onSubmit={handleSearchSubmit} noValidate>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-neutral-500"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={queryInput}
                onChange={(event) => {
                  setQueryInput(event.target.value);
                  if (queryError) setQueryError(null);
                }}
                placeholder={activeTab.placeholder}
                aria-label="Поисковый запрос"
                autoComplete="off"
                enterKeyHint="search"
                className="h-12 w-full rounded-2xl border border-white/10 bg-black/25 pl-11 pr-10 text-[15px] text-white outline-none transition placeholder:text-neutral-600 focus:border-accent/60 focus:ring-2 focus:ring-accent/15 [&::-webkit-search-cancel-button]:hidden"
              />
              {queryInput && (
                <button
                  type="button"
                  onClick={handleClearInput}
                  aria-label="Очистить строку поиска"
                  className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-neutral-500 transition hover:bg-white/[0.07] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={search.loading}
              className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-2xl bg-accent px-6 text-sm font-bold text-white shadow-glow transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#151515] disabled:cursor-wait disabled:opacity-60 disabled:shadow-none"
            >
              {search.loading ? (
                <Spinner className="h-4 w-4" />
              ) : (
                <Search className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
              )}
              Найти
            </button>
          </div>

          <div
            className="mt-3 flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Тип поиска"
          >
            {SEARCH_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = searchType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleTypeChange(tab.id)}
                  aria-pressed={active}
                  className={`inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                    active
                      ? 'bg-white text-neutral-950 shadow-sm'
                      : 'border border-white/[0.07] bg-white/[0.03] text-neutral-400 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </form>

        {queryError && (
          <p role="alert" className="mt-2.5 flex items-center gap-1.5 text-xs text-red-400">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {queryError}
          </p>
        )}
      </section>

      <section
        className="relative mt-4 overflow-hidden rounded-3xl border border-accent/20 bg-gradient-to-br from-[#1b1613] via-[#151515] to-[#121212] p-4 sm:p-5"
        aria-label="Открыть ссылку SoundCloud"
      >
        <div
          className="pointer-events-none absolute -right-14 -top-16 h-44 w-44 rounded-full bg-accent/10 blur-3xl"
          aria-hidden="true"
        />
        <div className="relative">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
              <Link2 className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-white sm:text-[17px]">
                Вставить ссылку SoundCloud
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-neutral-400 sm:text-sm">
                Трек, плейлист или профиль артиста — откроем все треки и покажем кнопку
                «Скачать весь плейлист».
              </p>
            </div>
          </div>

          <form
            onSubmit={handleResolveSubmit}
            noValidate
            className="mt-3.5 flex flex-col gap-2.5 sm:flex-row"
          >
            <div className="relative min-w-0 flex-1">
              <Link2
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500"
                aria-hidden="true"
              />
              <input
                ref={linkInputRef}
                type="url"
                value={linkUrl}
                onChange={(event) => {
                  setLinkUrl(event.target.value);
                  if (linkInputError) setLinkInputError(null);
                }}
                onPaste={handleLinkPaste}
                placeholder="https://soundcloud.com/…"
                aria-label="Ссылка SoundCloud"
                autoComplete="off"
                spellCheck={false}
                inputMode="url"
                enterKeyHint="go"
                className="h-12 w-full rounded-2xl border border-white/10 bg-black/30 pl-10 pr-3 text-sm text-white outline-none transition placeholder:text-neutral-600 focus:border-accent/60 focus:ring-2 focus:ring-accent/15"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handlePasteClick}
                disabled={resolving}
                className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-4 text-sm font-semibold text-neutral-200 transition hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50"
              >
                <Clipboard className="h-4 w-4" aria-hidden="true" />
                Вставить
              </button>
              <button
                type="submit"
                disabled={resolving}
                className="inline-flex h-12 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-white px-5 text-sm font-bold text-neutral-950 transition hover:bg-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#151515] disabled:cursor-wait disabled:opacity-60 sm:flex-none"
              >
                {resolving ? (
                  <Spinner className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                )}
                Открыть
              </button>
            </div>
          </form>

          {linkInputError && (
            <p
              role="alert"
              className="mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-red-400"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {linkInputError}
            </p>
          )}
        </div>
      </section>

      <div ref={resultsRef} className="mt-6 scroll-mt-24">
        {content}
      </div>
    </div>
  );
}
