import { TABS } from './Header';

export function BottomNav({ activeTab, onTabChange }) {
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-[#0d0d0d]/96 pb-[env(safe-area-inset-bottom)] backdrop-blur-2xl md:hidden"
      aria-label="Мобильная навигация"
    >
      <div className="grid h-16 grid-cols-3">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors focus-visible:outline-none ${
                active ? 'text-accent' : 'text-neutral-500 active:text-neutral-300'
              }`}
            >
              <span
                className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                  active ? 'bg-accent/15' : 'bg-transparent'
                }`}
              >
                <Icon className="h-[19px] w-[19px]" strokeWidth={active ? 2.4 : 2} />
              </span>
              {tab.shortLabel}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
