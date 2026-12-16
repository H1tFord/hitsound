import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  deletePlaylistFromOffline,
  deleteTrackFromOffline,
  getAudioRecord,
  getCoverBlob,
  getTrackRecord,
  loadOfflineLibrary,
  playlistCoverKey,
  putPlaylistCover,
  putPlaylistRecord,
  saveTrackRecord,
  trackCoverKey,
} from '../db/offlineDb';
import { fetchArtworkBlob, fetchAudioBlob, saveBlobAsFile } from '../lib/download';
import { getErrorMessage } from '../lib/errors';
import { DownloadContext } from './downloadContext';

let jobSequence = 0;
function createJobKey(track) {
  jobSequence += 1;
  return `${track?.id || 'track'}-${Date.now()}-${jobSequence}`;
}

function isPlayable(track) {
  return Boolean(track && track.streamable !== false && track.permalink_url);
}

function sortTracksNewest(tracks) {
  return [...tracks].sort((a, b) =>
    String(b.savedAt || '').localeCompare(String(a.savedAt || '')),
  );
}

function sortPlaylistsNewest(playlists) {
  return [...playlists].sort((a, b) =>
    String(b.addedAt || '').localeCompare(String(a.addedAt || '')),
  );
}

function normalizePlaylistTracks(value) {
  return Array.isArray(value) ? value : [];
}

export function DownloadProvider({ children }) {
  const [jobs, setJobs] = useState([]);
  const [savedTracks, setSavedTracks] = useState([]);
  const [savedPlaylists, setSavedPlaylists] = useState([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [hydrating, setHydrating] = useState(true);
  const [hydrationError, setHydrationError] = useState(null);
  const [storageEstimate, setStorageEstimate] = useState({ usage: 0, quota: 0 });

  const jobsRef = useRef([]);
  const savedTracksRef = useRef([]);
  const savedPlaylistsRef = useRef([]);
  const runningRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const abortRef = useRef(null);
  const runQueueRef = useRef(null);

  const mountedRef = useRef(true);
  const loadGenerationRef = useRef(0);
  const coverUrlsRef = useRef(new Set());

  const createCoverUrl = useCallback((blob) => {
    const url = URL.createObjectURL(blob);
    coverUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeCoverUrl = useCallback((url) => {
    if (!url) return;
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
    coverUrlsRef.current.delete(url);
  }, []);

  const applyJobs = useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(jobsRef.current) : updater;
    jobsRef.current = next;
    setJobs(next);
  }, []);

  const applySavedTracks = useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(savedTracksRef.current) : updater;
    savedTracksRef.current = next;
    setSavedTracks(next);
  }, []);

  const applySavedPlaylists = useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(savedPlaylistsRef.current) : updater;
    savedPlaylistsRef.current = next;
    setSavedPlaylists(next);
  }, []);

  const refreshStorageEstimate = useCallback(async () => {
    try {
      if (!navigator?.storage?.estimate) return;
      const estimate = await navigator.storage.estimate();
      if (!mountedRef.current) return;
      setStorageEstimate({
        usage: Number(estimate?.usage) || 0,
        quota: Number(estimate?.quota) || 0,
      });
    } catch {
      // StorageManager is optional (may be blocked in private mode).
    }
  }, []);

  // ------------------------------------------------------------------ hydration

  const hydrate = useCallback(async () => {
    const generation = ++loadGenerationRef.current;
    setHydrating(true);
    setHydrationError(null);
    setHydrated(false);

    try {
      const library = await loadOfflineLibrary();
      if (!mountedRef.current || generation !== loadGenerationRef.current) return;

      const coverUrlByKey = new Map();
      for (const [key, blob] of library.covers.entries()) {
        try {
          coverUrlByKey.set(key, createCoverUrl(blob));
        } catch {
          // Ignore a single unreadable cover; the gradient fallback will be shown.
        }
      }

      const hydratedTracks = library.tracks.map((track) => ({
        ...track,
        offlineArtworkUrl: coverUrlByKey.get(track.coverKey || trackCoverKey(track.id)) || null,
      }));
      const hydratedPlaylists = library.playlists.map((playlist) => ({
        ...playlist,
        tracks: normalizePlaylistTracks(playlist.tracks),
        offlineArtworkUrl:
          coverUrlByKey.get(playlist.coverKey || playlistCoverKey(playlist.id)) || null,
      }));

      // Keep anything added while IndexedDB was being read (e.g. a download finished first).
      const existingTrackIds = new Set(savedTracksRef.current.map((item) => item.id));
      const existingPlaylistIds = new Set(savedPlaylistsRef.current.map((item) => item.id));
      const freshTracks = hydratedTracks.filter((track) => {
        if (!existingTrackIds.has(track.id)) return true;
        revokeCoverUrl(track.offlineArtworkUrl);
        return false;
      });
      const freshPlaylists = hydratedPlaylists.filter((playlist) => {
        if (!existingPlaylistIds.has(playlist.id)) return true;
        revokeCoverUrl(playlist.offlineArtworkUrl);
        return false;
      });

      applySavedTracks(sortTracksNewest([...savedTracksRef.current, ...freshTracks]));
      applySavedPlaylists(sortPlaylistsNewest([...savedPlaylistsRef.current, ...freshPlaylists]));
      setHydrated(true);
      setHydrating(false);
      void refreshStorageEstimate();
    } catch (error) {
      if (!mountedRef.current || generation !== loadGenerationRef.current) return;
      setHydrationError(getErrorMessage(error));
      setHydrated(true);
      setHydrating(false);
    }
  }, [
    applySavedPlaylists,
    applySavedTracks,
    createCoverUrl,
    refreshStorageEstimate,
    revokeCoverUrl,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    void hydrate();
    return () => {
      mountedRef.current = false;
      loadGenerationRef.current += 1;
      abortRef.current?.abort();
      for (const url of coverUrlsRef.current) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
      coverUrlsRef.current.clear();
    };
  }, [hydrate]);

  // ------------------------------------------------------------------ playlists

  /**
   * Register a playlist / artist collection immediately (optimistically in state)
   * and persist it to IndexedDB together with its cover Blob.
   */
  const registerPlaylist = useCallback(
    (meta, tracks) => {
      const now = new Date().toISOString();
      const existing = savedPlaylistsRef.current.find((item) => item.id === meta.id) || null;
      const base = {
        ...(existing || {}),
        id: meta.id,
        kind: meta.kind || 'playlist',
        title: meta.title || 'Плейлист',
        author: meta.author || 'SoundCloud',
        artwork_url: meta.artwork_url || null,
        permalink_url: meta.permalink_url || null,
        totalCount: tracks.length,
        tracks,
        addedAt: existing?.addedAt || now,
        updatedAt: now,
        offlineArtworkUrl: existing?.offlineArtworkUrl || null,
        hasOfflineCover: Boolean(existing?.hasOfflineCover || existing?.offlineArtworkUrl),
      };
      const needsCover =
        Boolean(base.artwork_url) && !existing?.offlineArtworkUrl && !existing?.hasOfflineCover;

      applySavedPlaylists(
        sortPlaylistsNewest([base, ...savedPlaylistsRef.current.filter((item) => item.id !== base.id)]),
      );

      const previous = existing;

      (async () => {
        try {
          const savedRecord = await putPlaylistRecord(base);
          if (!mountedRef.current) return;
          const current = savedPlaylistsRef.current.find((item) => item.id === base.id);
          if (!current) return;

          const merged = {
            ...current,
            ...savedRecord,
            offlineArtworkUrl: current.offlineArtworkUrl || null,
          };
          applySavedPlaylists(
            sortPlaylistsNewest([
              merged,
              ...savedPlaylistsRef.current.filter((item) => item.id !== base.id),
            ]),
          );
          void refreshStorageEstimate();

          if (!needsCover) return;
          const cover = await fetchArtworkBlob(base.artwork_url);
          if (!cover || !mountedRef.current) return;

          let updatedRecord = null;
          try {
            updatedRecord = await putPlaylistCover(base.id, cover);
          } catch (error) {
            console.warn('Failed to persist playlist cover', error);
            return;
          }
          if (!updatedRecord || !mountedRef.current) return;

          const latest = savedPlaylistsRef.current.find((item) => item.id === base.id);
          if (!latest) return;
          let offlineArtworkUrl = latest.offlineArtworkUrl || null;
          if (!offlineArtworkUrl) {
            try {
              offlineArtworkUrl = createCoverUrl(cover.blob);
            } catch {
              offlineArtworkUrl = null;
            }
          }
          const updated = { ...latest, ...updatedRecord, offlineArtworkUrl };
          applySavedPlaylists(
            sortPlaylistsNewest(
              savedPlaylistsRef.current.map((item) => (item.id === base.id ? updated : item)),
            ),
          );
          void refreshStorageEstimate();
        } catch (error) {
          console.warn('Failed to save playlist to IndexedDB', error);
          if (!mountedRef.current) return;
          if (!previous) {
            const current = savedPlaylistsRef.current.find((item) => item.id === base.id);
            if (current && current.addedAt === base.addedAt) {
              applySavedPlaylists(savedPlaylistsRef.current.filter((item) => item.id !== base.id));
            }
          } else {
            applySavedPlaylists(
              sortPlaylistsNewest([
                previous,
                ...savedPlaylistsRef.current.filter((item) => item.id !== base.id),
              ]),
            );
          }
        }
      })();
    },
    [
      applySavedPlaylists,
      createCoverUrl,
      refreshStorageEstimate,
    ],
  );

  // ------------------------------------------------------------------ queue runner

  const runQueue = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    try {
      for (;;) {
        if (stopRequestedRef.current) break;
        const nextJob = jobsRef.current.find((job) => job.status === 'queued');
        if (!nextJob) break;

        const controller = new AbortController();
        abortRef.current = controller;
        applyJobs((prev) =>
          prev.map((job) =>
            job.key === nextJob.key
              ? { ...job, status: 'downloading', progress: -1, error: null, received: 0, total: 0 }
              : job,
          ),
        );

        const track = nextJob.track;

        try {
          // Safety net: if the track is already stored in IndexedDB (e.g. the user
          // clicked before hydration finished), reuse the cached Blob and never
          // request /api/download again.
          const cached = await getAudioRecord(track.id).catch(() => null);
          if (cached?.blob && cached.blob.size > 0) {
            const [cachedTrackRecord, existing] = await Promise.all([
              getTrackRecord(track.id).catch(() => null),
              Promise.resolve(savedTracksRef.current.find((item) => item.id === track.id) || null),
            ]);
            let offlineArtworkUrl = existing?.offlineArtworkUrl || null;
            if (!offlineArtworkUrl) {
              const coverBlob = await getCoverBlob(trackCoverKey(track.id)).catch(() => null);
              if (coverBlob?.size) {
                try {
                  offlineArtworkUrl = createCoverUrl(coverBlob);
                } catch {
                  offlineArtworkUrl = null;
                }
              }
            }
            const cachedEntry = {
              ...track,
              ...(cachedTrackRecord || {}),
              ...(existing || {}),
              id: track.id,
              savedAt: cachedTrackRecord?.savedAt || existing?.savedAt || cached.savedAt || new Date().toISOString(),
              savedSize: cached.size || cached.blob.size,
              savedMime: cached.mime || existing?.savedMime || cachedTrackRecord?.savedMime || null,
              savedFilename:
                cached.filename || existing?.savedFilename || cachedTrackRecord?.savedFilename || null,
              offlineArtworkUrl,
            };
            applySavedTracks(
              sortTracksNewest([
                cachedEntry,
                ...savedTracksRef.current.filter((item) => item.id !== track.id),
              ]),
            );
            applyJobs((prev) =>
              prev.map((job) =>
                job.key === nextJob.key
                  ? {
                      ...job,
                      status: 'done',
                      progress: 1,
                      received: cachedEntry.savedSize,
                      total: cachedEntry.savedSize,
                      filename: cached.filename || existing?.savedFilename || null,
                      size: cachedEntry.savedSize,
                      hasOfflineCopy: true,
                      hasCover: Boolean(offlineArtworkUrl),
                      error: null,
                    }
                  : job,
              ),
            );
            try {
              saveBlobAsFile(cached.blob, cached.filename || existing?.savedFilename || 'track.m4a');
            } catch (error) {
              console.warn('Failed to save file to the Downloads folder', error);
            }
            continue;
          }

          // Fetch the cover in parallel with audio so a slow CDN never adds much delay.
          const coverPromise = fetchArtworkBlob(track.artwork_url, {
            signal: controller.signal,
          }).catch(() => null);

          const audio = await fetchAudioBlob(track, {
            signal: controller.signal,
            onProgress: ({ received, total }) => {
              const progress = total > 0 ? Math.min(1, received / total) : -1;
              applyJobs((prev) =>
                prev.map((job) =>
                  job.key === nextJob.key && job.status === 'downloading'
                    ? { ...job, progress, received, total }
                    : job,
                ),
              );
            },
          });
          const cover = await coverPromise;
          if (controller.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }

          const savedAt = new Date().toISOString();
          const record = await saveTrackRecord({
            track,
            audioBlob: audio.blob,
            audioMime: audio.mime,
            filename: audio.filename,
            savedAt,
            cover,
          });

          let offlineArtworkUrl = null;
          if (cover?.blob?.size) {
            try {
              offlineArtworkUrl = createCoverUrl(cover.blob);
            } catch {
              offlineArtworkUrl = null;
            }
          }
          const savedEntry = { ...record, offlineArtworkUrl };

          const replaced = savedTracksRef.current.find((item) => item.id === savedEntry.id);
          if (replaced?.offlineArtworkUrl && replaced.offlineArtworkUrl !== offlineArtworkUrl) {
            revokeCoverUrl(replaced.offlineArtworkUrl);
          }
          applySavedTracks(
            sortTracksNewest([
              savedEntry,
              ...savedTracksRef.current.filter((item) => item.id !== savedEntry.id),
            ]),
          );
          applyJobs((prev) =>
            prev.map((job) =>
              job.key === nextJob.key
                ? {
                    ...job,
                    status: 'done',
                    progress: 1,
                    received: audio.size,
                    total: audio.size,
                    filename: audio.filename,
                    size: audio.size,
                    hasOfflineCopy: true,
                    hasCover: Boolean(record.hasOfflineCover),
                    error: null,
                  }
                : job,
            ),
          );

          // Also hand the user a regular file in the browser's Downloads folder.
          try {
            saveBlobAsFile(audio.blob, audio.filename);
          } catch (error) {
            console.warn('Failed to save file to the Downloads folder', error);
          }
          void refreshStorageEstimate();
        } catch (err) {
          if (err?.name === 'AbortError') {
            applyJobs((prev) =>
              prev.map((job) =>
                job.key === nextJob.key && job.status === 'downloading'
                  ? { ...job, status: 'paused', progress: -1, received: 0, total: 0 }
                  : job,
              ),
            );
            continue;
          }
          applyJobs((prev) =>
            prev.map((job) =>
              job.key === nextJob.key
                ? {
                    ...job,
                    status: 'error',
                    progress: -1,
                    error: getErrorMessage(err) || 'Не удалось скачать трек.',
                  }
                : job,
            ),
          );
        } finally {
          if (abortRef.current === controller) abortRef.current = null;
        }
      }
    } finally {
      runningRef.current = false;
      abortRef.current = null;
      // Handles the race where a new job was queued while the previous runner was aborting.
      if (!stopRequestedRef.current && jobsRef.current.some((job) => job.status === 'queued')) {
        window.setTimeout(() => runQueueRef.current?.(), 0);
      }
    }
  }, [applyJobs, applySavedTracks, createCoverUrl, refreshStorageEstimate, revokeCoverUrl]);

  useEffect(() => {
    runQueueRef.current = runQueue;
  }, [runQueue]);

  /**
   * Add tracks to the download queue.
   * - Tracks already stored in IndexedDB are skipped (never downloaded twice).
   * - Tracks with a paused/error job are re-queued instead of duplicated.
   * - `options.playlist` registers the collection in the offline library.
   */
  const enqueueTracks = useCallback(
    (rawTracks, options = {}) => {
      const list = (Array.isArray(rawTracks) ? rawTracks : [rawTracks]).filter(Boolean);
      const playable = [];
      const seen = new Set();
      for (const track of list) {
        if (!isPlayable(track) || seen.has(track.id)) continue;
        seen.add(track.id);
        playable.push(track);
      }

      const savedIds = new Set(savedTracksRef.current.map((track) => track.id));
      const existingByTrack = new Map();
      for (const job of jobsRef.current) {
        const id = job.track?.id;
        if (id && job.status !== 'done') existingByTrack.set(id, job);
      }

      let alreadySaved = 0;
      let requeued = 0;
      const requeueKeys = new Set();
      const newJobs = [];

      for (const track of playable) {
        if (savedIds.has(track.id)) {
          alreadySaved += 1;
          continue;
        }
        const existing = existingByTrack.get(track.id);
        if (existing) {
          if (existing.status === 'error' || existing.status === 'paused') {
            requeueKeys.add(existing.key);
            requeued += 1;
          }
          continue;
        }
        newJobs.push({
          key: createJobKey(track),
          track,
          status: 'queued',
          progress: -1,
          received: 0,
          total: 0,
          error: null,
          addedAt: Date.now(),
        });
      }

      if (options.playlist && playable.length > 0) {
        registerPlaylist(options.playlist, playable);
      }

      if (newJobs.length > 0 || requeueKeys.size > 0) {
        applyJobs((prev) => [
          ...prev.map((job) =>
            requeueKeys.has(job.key)
              ? { ...job, status: 'queued', progress: -1, received: 0, total: 0, error: null }
              : job,
          ),
          ...newJobs,
        ]);
        stopRequestedRef.current = false;
        // runQueue checks runningRef; if a runner is still unwinding, its finally block reschedules.
        void runQueue();
      }
      if (options.openPanel && (newJobs.length > 0 || requeueKeys.size > 0)) {
        setQueueOpen(true);
      }

      return {
        added: newJobs.length,
        requeued,
        alreadySaved,
        total: playable.length,
        skipped: playable.length - newJobs.length,
      };
    },
    [applyJobs, registerPlaylist, runQueue],
  );

  const pauseQueue = useCallback(() => {
    stopRequestedRef.current = true;
    applyJobs((prev) =>
      prev.map((job) =>
        job.status === 'queued' ? { ...job, status: 'paused', progress: -1 } : job,
      ),
    );
    abortRef.current?.abort();
  }, [applyJobs]);

  const resumeQueue = useCallback(() => {
    stopRequestedRef.current = false;
    applyJobs((prev) =>
      prev.map((job) =>
        job.status === 'paused' ? { ...job, status: 'queued', progress: -1, error: null } : job,
      ),
    );
    window.setTimeout(() => runQueueRef.current?.(), 0);
  }, [applyJobs]);

  const retryJob = useCallback(
    (key) => {
      stopRequestedRef.current = false;
      applyJobs((prev) =>
        prev.map((job) =>
          job.key === key
            ? { ...job, status: 'queued', progress: -1, received: 0, total: 0, error: null }
            : job,
        ),
      );
      window.setTimeout(() => runQueueRef.current?.(), 0);
    },
    [applyJobs],
  );

  const removeJob = useCallback(
    (key) => {
      applyJobs((prev) => prev.filter((job) => job.key !== key || job.status === 'downloading'));
    },
    [applyJobs],
  );

  const clearDone = useCallback(() => {
    applyJobs((prev) =>
      prev.filter((job) => job.status !== 'done' && job.status !== 'error'),
    );
  }, [applyJobs]);

  // ------------------------------------------------------------------ offline library actions

  const exportSavedTrack = useCallback(async (trackOrId) => {
    const trackId = typeof trackOrId === 'string' ? trackOrId : trackOrId?.id;
    if (!trackId) return false;
    try {
      const record = await getAudioRecord(trackId);
      if (!record?.blob) return false;
      const fallbackName =
        savedTracksRef.current.find((item) => item.id === trackId)?.savedFilename || 'track.m4a';
      saveBlobAsFile(record.blob, record.filename || fallbackName);
      return true;
    } catch (error) {
      console.warn('Failed to export saved track', error);
      return false;
    }
  }, []);

  const removeSavedTrack = useCallback(
    async (trackId) => {
      await deleteTrackFromOffline(trackId);
      if (!mountedRef.current) return;
      const existing = savedTracksRef.current.find((item) => item.id === trackId);
      if (existing?.offlineArtworkUrl) revokeCoverUrl(existing.offlineArtworkUrl);
      applySavedTracks(savedTracksRef.current.filter((item) => item.id !== trackId));
      applyJobs((prev) =>
        prev.filter((job) => !(job.track?.id === trackId && job.status === 'done')),
      );
      void refreshStorageEstimate();
    },
    [applyJobs, applySavedTracks, refreshStorageEstimate, revokeCoverUrl],
  );

  const removeSavedPlaylist = useCallback(
    async (playlistId) => {
      await deletePlaylistFromOffline(playlistId);
      if (!mountedRef.current) return;
      const existing = savedPlaylistsRef.current.find((item) => item.id === playlistId);
      if (existing?.offlineArtworkUrl) revokeCoverUrl(existing.offlineArtworkUrl);
      applySavedPlaylists(savedPlaylistsRef.current.filter((item) => item.id !== playlistId));
      void refreshStorageEstimate();
    },
    [applySavedPlaylists, refreshStorageEstimate, revokeCoverUrl],
  );

  // ------------------------------------------------------------------ derived state

  const savedTrackById = useMemo(
    () => new Map(savedTracks.map((track) => [track.id, track])),
    [savedTracks],
  );

  const savedTrackIds = useMemo(() => new Set(savedTracks.map((track) => track.id)), [savedTracks]);

  const jobByTrackId = useMemo(() => {
    const map = new Map();
    for (const job of jobs) {
      if (job.track?.id) map.set(job.track.id, job);
    }
    return map;
  }, [jobs]);

  const storageStats = useMemo(() => {
    let audioBytes = 0;
    let coverBytes = 0;
    let metadataBytes = 0;
    for (const track of savedTracks) {
      audioBytes += Number(track.savedSize) || 0;
      coverBytes += Number(track.coverSize) || 0;
      metadataBytes += Number(track.metaSize) || 0;
    }
    for (const playlist of savedPlaylists) {
      coverBytes += Number(playlist.coverSize) || 0;
      metadataBytes += Number(playlist.metaSize) || 0;
    }
    return {
      trackCount: savedTracks.length,
      playlistCount: savedPlaylists.length,
      audioBytes,
      coverBytes,
      metadataBytes,
      totalBytes: audioBytes + coverBytes + metadataBytes,
      usage: storageEstimate.usage,
      quota: storageEstimate.quota,
    };
  }, [savedTracks, savedPlaylists, storageEstimate]);

  const stats = useMemo(() => {
    let queued = 0;
    let downloading = 0;
    let paused = 0;
    let done = 0;
    let error = 0;
    let activeJob = null;
    for (const job of jobs) {
      if (job.status === 'queued') queued += 1;
      else if (job.status === 'downloading') {
        downloading += 1;
        if (!activeJob) activeJob = job;
      } else if (job.status === 'paused') paused += 1;
      else if (job.status === 'done') done += 1;
      else if (job.status === 'error') error += 1;
    }
    return {
      total: jobs.length,
      queued,
      downloading,
      paused,
      done,
      error,
      activeJob,
      activeCount: queued + downloading,
      finishedCount: done + error,
    };
  }, [jobs]);

  const value = useMemo(
    () => ({
      jobs,
      jobByTrackId,
      savedTracks,
      savedPlaylists,
      savedTrackById,
      savedTrackIds,
      storageStats,
      hydrated,
      hydrating,
      hydrationError,
      retryHydration: hydrate,
      queueOpen,
      setQueueOpen,
      enqueueTracks,
      pauseQueue,
      resumeQueue,
      retryJob,
      removeJob,
      clearDone,
      exportSavedTrack,
      removeSavedTrack,
      removeSavedPlaylist,
      stats,
    }),
    [
      jobs,
      jobByTrackId,
      savedTracks,
      savedPlaylists,
      savedTrackById,
      savedTrackIds,
      storageStats,
      hydrated,
      hydrating,
      hydrationError,
      hydrate,
      queueOpen,
      enqueueTracks,
      pauseQueue,
      resumeQueue,
      retryJob,
      removeJob,
      clearDone,
      exportSavedTrack,
      removeSavedTrack,
      removeSavedPlaylist,
      stats,
    ],
  );

  return <DownloadContext.Provider value={value}>{children}</DownloadContext.Provider>;
}
