import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PwaInstallContext } from './pwaInstallContext';

function isStandaloneMode() {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
        window.navigator.standalone === true,
    );
  } catch {
    return false;
  }
}

/**
 * Tracks the browser's PWA install flow.
 *
 * Chromium fires `beforeinstallprompt` only when the app meets the install
 * criteria (HTTPS/localhost, manifest, icons, service worker). We defer the
 * event and expose `canInstall` so the «Установить HitSound» buttons are shown
 * only when the browser really supports installation.
 */
export function PwaInstallProvider({ children }) {
  const deferredPromptRef = useRef(null);
  const [canInstall, setCanInstall] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState(isStandaloneMode);

  useEffect(() => {
    const handleBeforeInstallPrompt = (event) => {
      event.preventDefault();
      if (isStandaloneMode()) {
        setInstalled(true);
        return;
      }
      deferredPromptRef.current = event;
      setCanInstall(true);
    };

    const handleAppInstalled = () => {
      deferredPromptRef.current = null;
      setCanInstall(false);
      setInstalling(false);
      setInstalled(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    let mediaQuery = null;
    const handleDisplayModeChange = (event) => {
      if (!event.matches) return;
      deferredPromptRef.current = null;
      setCanInstall(false);
      setInstalled(true);
    };
    try {
      mediaQuery = window.matchMedia?.('(display-mode: standalone)') || null;
      mediaQuery?.addEventListener?.('change', handleDisplayModeChange);
    } catch {
      mediaQuery = null;
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery?.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  const install = useCallback(async () => {
    const promptEvent = deferredPromptRef.current;
    if (!promptEvent) return 'unavailable';

    setInstalling(true);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      // A deferred prompt can only be used once.
      deferredPromptRef.current = null;
      const outcome = choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
      if (outcome === 'accepted') {
        setInstalling(false);
        // Keep the button hidden while the browser finishes the install;
        // `appinstalled` / standalone mode will confirm it.
        setCanInstall(false);
      } else {
        setInstalling(false);
        setCanInstall(false);
      }
      return outcome;
    } catch {
      deferredPromptRef.current = null;
      setInstalling(false);
      setCanInstall(false);
      return 'unavailable';
    }
  }, []);

  const value = useMemo(
    () => ({ canInstall, installed, installing, install }),
    [canInstall, installed, installing, install],
  );

  return <PwaInstallContext.Provider value={value}>{children}</PwaInstallContext.Provider>;
}
