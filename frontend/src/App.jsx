import { useCallback, useEffect, useState } from 'react';
import { BottomNav } from './components/BottomNav';
import { DownloadQueuePanel } from './components/DownloadQueuePanel';
import { Header, TABS } from './components/Header';
import { Player } from './components/Player';
import { ChartsView } from './components/views/ChartsView';
import { OfflineView } from './components/views/OfflineView';
import { SearchView } from './components/views/SearchView';
import { DownloadProvider } from './context/DownloadProvider';
import { PlayerProvider } from './context/PlayerProvider';
import { PwaInstallProvider } from './context/PwaInstallProvider';

function readTabFromHash() {
  if (typeof window === 'undefined') return 'charts';
  const hash = window.location.hash.replace(/^#\/?/, '').trim();
  return TABS.some((tab) => tab.id === hash) ? hash : 'charts';
}

export default function App() {
  const [activeTab, setActiveTab] = useState(readTabFromHash);

  const handleTabChange = useCallback((nextTab) => {
    if (!TABS.some((tab) => tab.id === nextTab)) return;
    setActiveTab((prev) => {
      if (prev === nextTab) return prev;
      return nextTab;
    });
    const nextHash = `#/${nextTab}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const handleHashChange = () => {
      const next = readTabFromHash();
      setActiveTab((prev) => (prev === next ? prev : next));
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  return (
    <PwaInstallProvider>
      <DownloadProvider>
        <PlayerProvider>
          <div className="page-backdrop flex min-h-dvh flex-col">
            <Header activeTab={activeTab} onTabChange={handleTabChange} />

            <main className="mx-auto w-full max-w-6xl flex-1 px-3 pb-[calc(164px+env(safe-area-inset-bottom))] pt-6 sm:px-6 sm:pt-8 md:pb-[128px] lg:px-8">
              {activeTab === 'charts' && <ChartsView />}
              {activeTab === 'search' && <SearchView />}
              {activeTab === 'offline' && <OfflineView onNavigate={handleTabChange} />}
            </main>

            <footer className="mx-auto hidden w-full max-w-6xl px-6 pb-[120px] text-center text-[11px] leading-relaxed text-neutral-600 md:block lg:px-8">
              HitSound · неофициальный клиент · скачанные треки и обложки хранятся в
              IndexedDB на этом устройстве
            </footer>

            <Player />
            <BottomNav activeTab={activeTab} onTabChange={handleTabChange} />
            <DownloadQueuePanel />
          </div>
        </PlayerProvider>
      </DownloadProvider>
    </PwaInstallProvider>
  );
}
