import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAudioBlob } from '../db/offlineDb';
import { resolveStreamUrl } from '../lib/api';
import { useDownload } from './downloadContext';
import { PlayerContext } from './playerContext';

const VOLUME_KEY = 'sc-pwa-volume';

function isPlayable(track) {
  return Boolean(track && track.streamable !== false && track.permalink_url);
}

function readStoredVolume() {
  try {
    const raw = window.localStorage.getItem(VOLUME_KEY);
    const value = Number.parseFloat(raw);
    if (Number.isFinite(value)) return Math.min(1, Math.max(0, value));
  } catch {
    // localStorage may be unavailable
  }
  return 0.9;
}

export function PlayerProvider({ children }) {
  const { hydrated, savedTrackById } = useDownload();
  const audioRef = useRef(null);

  const [queue, setQueue] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [currentTrack, setCurrentTrack] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState(null);
  const [volume, setVolumeState] = useState(readStoredVolume);
  const [muted, setMuted] = useState(false);

  const queueRef = useRef([]);
  const indexRef = useRef(-1);
  const currentTrackRef = useRef(null);
  const pendingSeekRef = useRef(null);
  const durationRef = useRef(0);
  const loadTokenRef = useRef(0);
  const loadedTrackIdRef = useRef(null);
  // { trackId, url } — the single active object URL for offline audio playback.
  const offlineSourceRef = useRef(null);
  const hydratedRef = useRef(hydrated);
  const savedTrackByIdRef = useRef(savedTrackById);

  useEffect(() => {
    hydratedRef.current = hydrated;
    savedTrackByIdRef.current = savedTrackById;
  }, [hydrated, savedTrackById]);

  const releaseOfflineSource = useCallback(() => {
    const current = offlineSourceRef.current;
    offlineSourceRef.current = null;
    if (current?.url) {
      try {
        URL.revokeObjectURL(current.url);
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(
    () => () => {
      loadTokenRef.current += 1;
      releaseOfflineSource();
    },
    [releaseOfflineSource],
  );

  const updateQueue = useCallback((next) => {
    queueRef.current = next;
    setQueue(next);
  }, []);

  const updateIndex = useCallback((next) => {
    indexRef.current = next;
    setCurrentIndex(next);
  }, []);

  const updateCurrentTrack = useCallback((next) => {
    currentTrackRef.current = next;
    setCurrentTrack(next);
  }, []);

  const startAudio = useCallback(async () => {
    const audio = audioRef.current;
    const track = currentTrackRef.current;
    if (!audio) return;
    if (audio.error && track) {
      const offline = offlineSourceRef.current;
      const url =
        offline?.trackId === track.id && offline.url ? offline.url : resolveStreamUrl(track);
      if (url) {
        audio.src = url;
        loadedTrackIdRef.current = track.id;
        audio.load();
      }
    }
    if (audio.ended) {
      try {
        audio.currentTime = 0;
      } catch {
        // ignore
      }
    }
    setError(null);
    setIsLoading(true);
    try {
      await audio.play();
    } catch (playError) {
      if (playError?.name === 'AbortError') return;
      setIsLoading(false);
      setIsPlaying(false);
      // If the media element itself failed, handleAudioError owns the message.
      if (!audio.error) {
        setError('Не удалось начать воспроизведение. Нажмите Play ещё раз.');
      }
    }
  }, []);

  const loadTrack = useCallback(
    (track, autoplay = true) => {
      const audio = audioRef.current;
      if (!audio || !track) return;

      const token = ++loadTokenRef.current;
      pendingSeekRef.current = null;
      setError(null);
      setIsLoading(true);
      setCurrentTime(0);
      const initialDuration = track.duration_ms > 0 ? track.duration_ms / 1000 : 0;
      durationRef.current = initialDuration;
      setDuration(initialDuration);
      loadedTrackIdRef.current = null;
      // Stop the previous source while the offline lookup runs (it resolves in ms).
      try {
        audio.pause();
      } catch {
        // ignore
      }

      const applySource = (url) => {
        if (token !== loadTokenRef.current) return;
        if (!url) {
          setIsLoading(false);
          setError('Не удалось определить источник аудио для этого трека.');
          return;
        }
        audio.src = url;
        loadedTrackIdRef.current = track.id;
        audio.load();
        if (autoplay) {
          void startAudio();
        } else {
          setIsLoading(false);
        }
      };

      const loadFromNetwork = () => {
        releaseOfflineSource();
        applySource(resolveStreamUrl(track));
      };

      // Fast path: the offline library is already hydrated and this track is not
      // stored locally — start the network load synchronously from the user gesture.
      if (hydratedRef.current && !savedTrackByIdRef.current.has(track.id)) {
        loadFromNetwork();
        return;
      }

      // IndexedDB lookup: if a saved audio Blob exists, always play it locally via
      // an object URL and never touch /api/download.
      (async () => {
        let blob = null;
        try {
          blob = await getAudioBlob(track.id);
        } catch (lookupError) {
          console.warn('Failed to read offline audio from IndexedDB', lookupError);
        }
        if (token !== loadTokenRef.current) return;

        if (blob) {
          let objectUrl = '';
          try {
            objectUrl = URL.createObjectURL(blob);
          } catch (createError) {
            console.warn('Failed to create object URL for offline audio', createError);
          }
          if (objectUrl) {
            releaseOfflineSource();
            offlineSourceRef.current = { trackId: track.id, url: objectUrl };
            applySource(objectUrl);
            return;
          }
        }
        loadFromNetwork();
      })();
    },
    [releaseOfflineSource, startAudio],
  );

  const goToIndex = useCallback(
    (index, autoplay = true) => {
      const list = queueRef.current;
      if (index < 0 || index >= list.length) return;
      const track = list[index];
      indexRef.current = index;
      setCurrentIndex(index);
      currentTrackRef.current = track;
      setCurrentTrack(track);
      loadTrack(track, autoplay);
    },
    [loadTrack],
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrackRef.current) return;
    if (audio.paused) {
      void startAudio();
    } else {
      audio.pause();
    }
  }, [startAudio]);

  /**
   * Play a track in the context of a list. The playable tracks of that list
   * become the queue used by Next/Previous.
   */
  const playTrack = useCallback(
    (track, list) => {
      const audio = audioRef.current;
      if (!audio || !isPlayable(track)) return false;

      const rawList = Array.isArray(list) && list.length > 0 ? list : [track];
      const playable = [];
      const seen = new Set();
      for (const item of rawList) {
        if (!isPlayable(item) || seen.has(item.id)) continue;
        seen.add(item.id);
        playable.push(item);
      }
      let targetIndex = playable.findIndex((item) => item.id === track.id);
      if (targetIndex === -1) {
        playable.push(track);
        targetIndex = playable.length - 1;
      }

      const isSameTrack =
        currentTrackRef.current?.id === track.id &&
        loadedTrackIdRef.current === track.id &&
        Boolean(audio.src);

      updateQueue(playable);
      updateIndex(targetIndex);
      if (isSameTrack) {
        if (audio.paused) {
          void startAudio();
        } else {
          audio.pause();
        }
        return true;
      }

      updateCurrentTrack(track);
      loadTrack(track, true);
      return true;
    },
    [loadTrack, startAudio, updateCurrentTrack, updateIndex, updateQueue],
  );

  const playNext = useCallback(() => {
    const list = queueRef.current;
    const index = indexRef.current;
    if (index < 0 || index + 1 >= list.length) return;
    goToIndex(index + 1, true);
  }, [goToIndex]);

  const playPrev = useCallback(() => {
    const index = indexRef.current;
    if (index <= 0) return;
    goToIndex(index - 1, true);
  }, [goToIndex]);

  const seekTo = useCallback((seconds) => {
    const audio = audioRef.current;
    if (!audio || !currentTrackRef.current) return;
    const max = durationRef.current > 0 ? durationRef.current : 0;
    const next = Math.max(0, Math.min(Number(seconds) || 0, max));
    if (audio.readyState >= 1) {
      try {
        audio.currentTime = next;
      } catch {
        // seeking may fail before metadata is ready
      }
    } else {
      pendingSeekRef.current = next;
    }
    setCurrentTime(next);
  }, []);

  const setVolume = useCallback((next) => {
    const clamped = Math.max(0, Math.min(1, Number(next) || 0));
    setVolumeState(clamped);
    setMuted(clamped === 0);
    try {
      window.localStorage.setItem(VOLUME_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((prev) => !prev);
  }, []);

  // Keep the actual audio element volume in sync with state.
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.volume = muted ? 0 : volume;
  }, [volume, muted]);

  // Prefer the locally stored cover Blob when the track is available offline.
  const savedCoverUrl = currentTrack
    ? currentTrack.offlineArtworkUrl || savedTrackById.get(currentTrack.id)?.offlineArtworkUrl || null
    : null;
  const mediaArtworkUrl = savedCoverUrl || currentTrack?.artwork_url || null;

  // Media Session metadata for lock screen / OS media controls (progressive enhancement).
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!currentTrack) {
      try {
        navigator.mediaSession.metadata = null;
      } catch {
        // ignore
      }
      return;
    }
    try {
      navigator.mediaSession.metadata = new window.MediaMetadata({
        title: currentTrack.title || 'Без названия',
        artist: currentTrack.artist || currentTrack.user?.username || 'SoundCloud',
        album: 'HitSound',
        artwork: mediaArtworkUrl
          ? [{ src: mediaArtworkUrl, sizes: '500x500' }]
          : [],
      });
    } catch {
      // MediaMetadata may be unavailable
    }
  }, [currentTrack, mediaArtworkUrl]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    try {
      session.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // ignore
    }
  }, [isPlaying]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    const setHandler = (action, handler) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // action not supported by this browser
      }
    };
    setHandler('play', () => void startAudio());
    setHandler('pause', () => audioRef.current?.pause());
    setHandler('previoustrack', () => playPrev());
    setHandler('nexttrack', () => playNext());
    setHandler('seekto', (details) => {
      if (typeof details?.seekTime === 'number') seekTo(details.seekTime);
    });
    return () => {
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto']) {
        try {
          session.setActionHandler(action, null);
        } catch {
          // ignore
        }
      }
    };
  }, [playNext, playPrev, seekTo, startAudio]);

  // ------------------------------------------------------------------ audio events

  const handleLoadedMetadata = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      durationRef.current = audio.duration;
      setDuration(audio.duration);
    }
    if (pendingSeekRef.current !== null) {
      const target = pendingSeekRef.current;
      pendingSeekRef.current = null;
      try {
        audio.currentTime = Math.min(target, durationRef.current || target);
        setCurrentTime(target);
      } catch {
        // ignore
      }
    }
  }, []);

  const handleDurationChange = useCallback(() => {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
      durationRef.current = audio.duration;
      setDuration(audio.duration);
    }
  }, []);

  const handleTimeUpdate = useCallback(() => {
    const audio = audioRef.current;
    if (audio) setCurrentTime(audio.currentTime || 0);
  }, []);

  const handleEnded = useCallback(() => {
    const list = queueRef.current;
    const index = indexRef.current;
    if (index >= 0 && index + 1 < list.length) {
      goToIndex(index + 1, true);
    } else {
      setIsPlaying(false);
      setIsLoading(false);
    }
  }, [goToIndex]);

  const handleAudioError = useCallback(() => {
    const audio = audioRef.current;
    const track = currentTrackRef.current;
    if (!audio || !audio.src || !track) return;
    setIsLoading(false);
    setIsPlaying(false);
    const offline = offlineSourceRef.current;
    const isOfflineSource = Boolean(offline && offline.trackId === track.id);
    setError(
      isOfflineSource
        ? 'Не удалось воспроизвести сохранённый файл. Удалите трек из офлайн-медиатеки и скачайте заново.'
        : 'Не удалось загрузить аудио. Трек может быть недоступен, либо сервер не смог получить его из SoundCloud.',
    );
  }, []);

  const hasNext = currentIndex >= 0 && currentIndex < queue.length - 1;
  const hasPrev = currentIndex > 0;

  const value = useMemo(
    () => ({
      queue,
      currentIndex,
      currentTrack,
      isPlaying,
      isLoading,
      currentTime,
      duration,
      error,
      volume,
      muted,
      hasNext,
      hasPrev,
      playTrack,
      togglePlay,
      playNext,
      playPrev,
      seekTo,
      setVolume,
      toggleMute,
    }),
    [
      queue,
      currentIndex,
      currentTrack,
      isPlaying,
      isLoading,
      currentTime,
      duration,
      error,
      volume,
      muted,
      hasNext,
      hasPrev,
      playTrack,
      togglePlay,
      playNext,
      playPrev,
      seekTo,
      setVolume,
      toggleMute,
    ],
  );

  return (
    <PlayerContext.Provider value={value}>
      {children}
      <audio
        ref={audioRef}
        preload="auto"
        onPlay={() => {
          setIsPlaying(true);
          setError(null);
        }}
        onPlaying={() => {
          setIsPlaying(true);
          setIsLoading(false);
        }}
        onPause={() => setIsPlaying(false)}
        onWaiting={() => setIsLoading(true)}
        onCanPlay={() => setIsLoading(false)}
        onLoadStart={() => setIsLoading(true)}
        onLoadedMetadata={handleLoadedMetadata}
        onDurationChange={handleDurationChange}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        onError={handleAudioError}
      />
    </PlayerContext.Provider>
  );
}
