import { createContext, useContext } from 'react';

// Kept separate from DownloadProvider.jsx so React Fast Refresh only reloads the
// provider component when it is edited (context identity stays stable).
export const DownloadContext = createContext(null);

export function useDownload() {
  const context = useContext(DownloadContext);
  if (!context) throw new Error('useDownload must be used inside DownloadProvider');
  return context;
}
