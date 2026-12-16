import { Download, DownloadCloud, Flame, HardDriveDownload, Search } from 'lucide-react';
import { Brand } from './Brand';
import { useDownload } from '../context/downloadContext';
import { usePwaInstall } from '../context/pwaInstallContext';

export const TABS = [
  { id: 'charts', label: 'Топы', shortLabel: 'Топы', icon: Flame },
  { id: 'search', label: 'Поиск и ссылки', shortLabel: 'Поиск', icon: Search },
  { id: 'offline', label: 'Офлайн', shortLabel: 'Офлайн', icon: HardDriveDownload },
];

export function Header({ activeTab, onTabChange }) {
  const { setQueueOpen, queueOpen, stats } = useDownload();
  const { canInstall, installing, install } = usePwaInstall();

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#0f0f0f]/88 backdrop-blur-2xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-3 sm:px-6 lg:px-8">
        <Brand onClick={() => onTabChange('charts')} />

        <nav
          className="hidden items-center gap-1 rounded-full border border-white/[0.07] bg-white/[0.03] p-1 md:flex"
          aria-label="Основная навигация"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                  active
                    ? 'bg-accent text-white shadow-glow'
                    : 'text-neutral-400 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={2.2} />
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          {canInstall && (
            <button
              type="button"
              onClick={() => void install()}
              disabled={installing}
              aria-label="Установить HitSound"
              title="Установить HitSound"
              className="inline-flex h-10 items-center gap-2 rounded-full border border-accent/45 bg-accent/10 px-3 text-sm font-semibold text-orange-200 transition-colors hover:border-accent hover:bg-accent hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-wait disabled:opacity-60"
            >
              <Download className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden="true" />
              <span className="hidden lg:inline">Установить</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setQueueOpen(!queueOpen)}
            aria-expanded={queueOpen}
            aria-label={`Очередь загрузок${stats.activeCount > 0 ? `, активных: ${stats.activeCount}` : ''}`}
            className={`relative inline-flex h-10 items-center gap-2 rounded-full border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
              queueOpen
                ? 'border-accent/50 bg-accent/15 text-orange-200'
                : 'border-white/10 bg-white/[0.04] text-neutral-200 hover:border-white/20 hover:bg-white/[0.08] hover:text-white'
            }`}
          >
            <DownloadCloud className="h-[18px] w-[18px]" strokeWidth={2.1} />
            <span className="hidden sm:inline">Загрузки</span>
            {stats.activeCount > 0 ? (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-bold leading-none text-white">
                {stats.activeCount > 99 ? '99+' : stats.activeCount}
              </span>
            ) : stats.paused > 0 ? (
              <span
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500/25 px-1.5 text-[11px] font-bold leading-none text-amber-200"
                title="Очередь загрузок на паузе"
              >
                {stats.paused > 99 ? '99+' : stats.paused}
              </span>
            ) : stats.error > 0 ? (
              <span
                className="inline-flex h-2 w-2 rounded-full bg-red-400"
                aria-label="Есть ошибки загрузок"
              />
            ) : null}
          </button>
        </div>
      </div>
    </header>
  );
}
