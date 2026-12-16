import { createContext, useContext } from 'react';

// Kept separate from PwaInstallProvider.jsx so React Fast Refresh only reloads
// the provider component when it is edited (context identity stays stable).
export const PwaInstallContext = createContext(null);

export function usePwaInstall() {
  const context = useContext(PwaInstallContext);
  if (!context) throw new Error('usePwaInstall must be used inside PwaInstallProvider');
  return context;
}
