import { AlertTriangle, LoaderCircle, RefreshCw } from 'lucide-react';

export function Spinner({ className = 'h-4 w-4' }) {
  return <LoaderCircle className={`animate-spin ${className}`} strokeWidth={2.3} aria-hidden="true" />;
}

export function TrackListSkeleton({ count = 8, showIndex = true }) {
  return (
    <div
      className="rounded-3xl border border-white/[0.06] bg-panel p-2 sm:p-3"
      aria-hidden="true"
    >
      <div className="space-y-1">
        {Array.from({ length: count }).map((_, index) => (
          <div
            key={index}
            className="flex animate-pulse items-center gap-3 px-2 py-2.5 sm:gap-4 sm:px-3"
          >
            {showIndex && <div className="hidden h-4 w-5 shrink-0 rounded-md bg-white/[0.06] sm:block" />}
            <div className="h-14 w-14 shrink-0 rounded-xl bg-white/[0.07] sm:h-16 sm:w-16" />
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="h-3.5 w-2/3 rounded-full bg-white/[0.08]" />
              <div className="h-3 w-2/5 rounded-full bg-white/[0.05]" />
            </div>
            <div className="hidden h-3 w-10 rounded-full bg-white/[0.05] lg:block" />
            <div className="h-3 w-9 rounded-full bg-white/[0.05]" />
            <div className="h-9 w-9 shrink-0 rounded-full bg-white/[0.06] sm:h-10 sm:w-10" />
            <div className="hidden h-9 w-24 shrink-0 rounded-full bg-white/[0.05] sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardGridSkeleton({ count = 6 }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className="animate-pulse rounded-2xl border border-white/[0.06] bg-panel p-4"
        >
          <div className="flex gap-3">
            <div className="h-20 w-20 shrink-0 rounded-xl bg-white/[0.07]" />
            <div className="flex-1 space-y-2.5 py-1">
              <div className="h-3 w-16 rounded-full bg-white/[0.06]" />
              <div className="h-3.5 w-4/5 rounded-full bg-white/[0.08]" />
              <div className="h-3 w-2/5 rounded-full bg-white/[0.05]" />
              <div className="h-3 w-1/2 rounded-full bg-white/[0.05]" />
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-white/[0.04] pt-3">
            <div className="h-3 w-24 rounded-full bg-white/[0.05]" />
            <div className="h-8 w-24 rounded-full bg-white/[0.06]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ResolvedSkeleton() {
  return (
    <div
      className="rounded-3xl border border-white/[0.07] bg-panel p-4 sm:p-6"
      aria-label="Загрузка данных по ссылке"
      role="status"
    >
      <div className="flex animate-pulse flex-col gap-5 sm:flex-row sm:items-end">
        <div className="h-28 w-28 shrink-0 rounded-2xl bg-white/[0.07] sm:h-36 sm:w-36" />
        <div className="flex-1 space-y-3 pb-1">
          <div className="h-4 w-24 rounded-full bg-white/[0.07]" />
          <div className="h-6 w-3/4 rounded-full bg-white/[0.09]" />
          <div className="h-3.5 w-1/3 rounded-full bg-white/[0.06]" />
          <div className="flex gap-2 pt-2">
            <div className="h-10 w-32 rounded-full bg-white/[0.07]" />
            <div className="h-10 w-44 rounded-full bg-white/[0.05]" />
          </div>
        </div>
      </div>
      <div className="mt-6 space-y-3 border-t border-white/[0.05] pt-5">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-xl bg-white/[0.06]" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-1/2 rounded-full bg-white/[0.07]" />
              <div className="h-3 w-1/4 rounded-full bg-white/[0.05]" />
            </div>
          </div>
        ))}
      </div>
      <span className="sr-only">Загружаем треки…</span>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  title = 'Не удалось загрузить',
  compact = false,
}) {
  return (
    <div
      role="alert"
      className={`flex flex-col items-center justify-center rounded-3xl border border-red-500/15 bg-red-500/[0.04] text-center ${
        compact ? 'gap-2.5 px-5 py-6' : 'gap-3 px-5 py-10 sm:px-8'
      }`}
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-red-500/10 text-red-400">
        <AlertTriangle className="h-5 w-5" strokeWidth={2.1} />
      </span>
      <div className="max-w-lg">
        <h3 className="text-base font-bold text-white">{title}</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-neutral-400">{message}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 inline-flex h-10 items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-4 text-sm font-semibold text-white transition hover:border-white/20 hover:bg-white/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <RefreshCw className="h-4 w-4" />
          Повторить
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action = null }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-3xl border border-white/[0.06] bg-panel px-5 py-10 text-center sm:px-8">
      {Icon && (
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.04] text-neutral-400">
          <Icon className="h-5 w-5" strokeWidth={2} />
        </span>
      )}
      <div className="max-w-md">
        <h3 className="text-base font-bold text-white">{title}</h3>
        {description && (
          <p className="mt-1.5 text-sm leading-relaxed text-neutral-400">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}
