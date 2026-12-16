import { createContext, useContext } from 'react';

// Kept separate from PlayerProvider.jsx so React Fast Refresh only reloads the
// provider component when it is edited (context identity stays stable).
export const PlayerContext = createContext(null);

export function usePlayer() {
  const context = useContext(PlayerContext);
  if (!context) throw new Error('usePlayer must be used inside PlayerProvider');
  return context;
}
