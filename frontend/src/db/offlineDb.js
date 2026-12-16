import { openDB } from 'idb';

/**
 * Persistent offline storage (Stage 3).
 *
 * IndexedDB database with four object stores:
 *   audio     — audio files as Blob (key: trackId)
 *   covers    — cover / artwork images as Blob (key: coverKey)
 *   tracks    — track metadata + offline stats (key: track id)
 *   playlists — saved playlists / artist collections (key: collection id)
 *
 * Everything here works without network access and without the backend.
 */

export const DB_NAME = 'soundcloud-pwa-offline';
export const DB_VERSION = 1;

export const STORES = {
  audio: 'audio',
  covers: 'covers',
  tracks: 'tracks',
  playlists: 'playlists',
};

export class OfflineStorageError extends Error {
  constructor(message, code = 'offline_save_failed', cause = null) {
    super(message);
    this.name = 'OfflineStorageError';
    this.code = code;
    this.cause = cause;
  }
}

export function toOfflineStorageError(error, fallbackCode = 'offline_save_failed') {
  if (error instanceof OfflineStorageError) return error;
  const name = error?.name || error?.inner?.name || '';
  if (name === 'QuotaExceededError' || /quota/i.test(error?.message || '')) {
    return new OfflineStorageError('Storage quota exceeded', 'quota_exceeded', error);
  }
  if (name === 'InvalidStateError' || name === 'SecurityError' || name === 'UnknownError') {
    return new OfflineStorageError(
      error?.message || 'IndexedDB is unavailable',
      'offline_db_unavailable',
      error,
    );
  }
  return new OfflineStorageError(error?.message || 'IndexedDB operation failed', fallbackCode, error);
}

let dbPromise = null;

export function openOfflineDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new OfflineStorageError('IndexedDB is not supported', 'offline_db_unavailable'),
    );
  }
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORES.audio)) {
          db.createObjectStore(STORES.audio, { keyPath: 'trackId' });
        }
        if (!db.objectStoreNames.contains(STORES.covers)) {
          db.createObjectStore(STORES.covers, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORES.tracks)) {
          db.createObjectStore(STORES.tracks, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.playlists)) {
          db.createObjectStore(STORES.playlists, { keyPath: 'id' });
        }
      },
      blocking() {
        // Another tab wants to upgrade the schema — release our connection.
        if (dbPromise) {
          dbPromise
            .then((db) => db.close())
            .catch(() => {})
            .finally(() => {
              dbPromise = null;
            });
        }
      },
      terminated() {
        dbPromise = null;
      },
    }).catch((error) => {
      dbPromise = null;
      throw toOfflineStorageError(error, 'offline_db_unavailable');
    });
  }
  return dbPromise;
}

export function trackCoverKey(trackId) {
  return `track:${trackId}`;
}

export function playlistCoverKey(playlistId) {
  return `collection:${playlistId}`;
}

function stripTrackRuntime(track) {
  if (!track || typeof track !== 'object') return {};
  const { offlineArtworkUrl: _offlineArtworkUrl, ...rest } = track;
  return rest;
}

function stripPlaylistRuntime(entry) {
  if (!entry || typeof entry !== 'object') return {};
  const { offlineArtworkUrl: _offlineArtworkUrl, ...rest } = entry;
  return rest;
}

function byteLength(text) {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length * 2;
  }
}

function withMetaSize(record) {
  const size = byteLength(JSON.stringify(record));
  return { ...record, metaSize: size };
}

function sortByDateDesc(list, field) {
  return [...list].sort((a, b) => String(b[field] || '').localeCompare(String(a[field] || '')));
}

/**
 * Read the whole offline library in one consistent read transaction.
 * Returns metadata records and a Map<coverKey, Blob> with cover blobs.
 */
export async function loadOfflineLibrary() {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction([STORES.tracks, STORES.playlists, STORES.covers], 'readonly');
    const tracksReq = tx.objectStore(STORES.tracks).getAll();
    const playlistsReq = tx.objectStore(STORES.playlists).getAll();
    const coversReq = tx.objectStore(STORES.covers).getAll();
    const [tracks, playlists, coverRows] = await Promise.all([tracksReq, playlistsReq, coversReq]);
    await tx.done.catch(() => {});

    const neededCoverKeys = new Set();
    for (const track of tracks) neededCoverKeys.add(track.coverKey || trackCoverKey(track.id));
    for (const playlist of playlists) {
      neededCoverKeys.add(playlist.coverKey || playlistCoverKey(playlist.id));
    }

    const covers = new Map();
    for (const row of coverRows) {
      if (row?.key && row.blob && neededCoverKeys.has(row.key)) {
        covers.set(row.key, row.blob);
      }
    }

    return {
      tracks: sortByDateDesc(tracks, 'savedAt'),
      playlists: sortByDateDesc(playlists, 'addedAt'),
      covers,
    };
  } catch (error) {
    throw toOfflineStorageError(error, 'offline_db_unavailable');
  }
}

export async function getAudioRecord(trackId) {
  if (!trackId) return null;
  try {
    const db = await openOfflineDb();
    return (await db.get(STORES.audio, trackId)) || null;
  } catch (error) {
    throw toOfflineStorageError(error, 'offline_db_unavailable');
  }
}

export async function getTrackRecord(trackId) {
  if (!trackId) return null;
  try {
    const db = await openOfflineDb();
    return (await db.get(STORES.tracks, trackId)) || null;
  } catch (error) {
    throw toOfflineStorageError(error, 'offline_db_unavailable');
  }
}

export async function getAudioBlob(trackId) {
  const record = await getAudioRecord(trackId);
  const blob = record?.blob;
  return blob instanceof Blob || (blob && typeof blob.size === 'number') ? blob : null;
}

export async function getCoverBlob(coverKey) {
  if (!coverKey) return null;
  const db = await openOfflineDb();
  const record = await db.get(STORES.covers, coverKey);
  return record?.blob || null;
}

/**
 * Persist a finished track download atomically: audio Blob, optional cover Blob
 * and the track metadata. Returns the metadata record that is stored in IDB.
 */
export async function saveTrackRecord({
  track,
  audioBlob,
  audioMime,
  filename,
  savedAt = new Date().toISOString(),
  cover = null,
}) {
  if (!track?.id) throw new OfflineStorageError('Track has no id', 'offline_save_failed');
  if (!(audioBlob instanceof Blob) || audioBlob.size === 0) {
    throw new OfflineStorageError('Audio blob is empty', 'offline_save_failed');
  }

  const coverKey = trackCoverKey(track.id);
  const size = audioBlob.size;
  const mime = audioMime || audioBlob.type || 'audio/mp4';

  let record = {
    ...stripTrackRuntime(track),
    savedAt,
    savedFilename: filename || null,
    savedSize: size,
    savedMime: mime,
    coverKey,
    coverSize: cover?.blob?.size || 0,
    coverMime: cover?.mime || null,
    hasOfflineCover: Boolean(cover?.blob?.size),
  };
  record = withMetaSize(record);

  try {
    const db = await openOfflineDb();
    const tx = db.transaction([STORES.audio, STORES.covers, STORES.tracks], 'readwrite');
    tx.objectStore(STORES.audio).put({
      trackId: track.id,
      blob: audioBlob,
      mime,
      size,
      filename: filename || null,
      savedAt,
    });
    if (cover?.blob?.size) {
      tx.objectStore(STORES.covers).put({
        key: coverKey,
        blob: cover.blob,
        mime: cover.mime || cover.blob.type || 'image/jpeg',
        size: cover.blob.size,
        savedAt,
        sourceUrl: cover.sourceUrl || track.artwork_url || null,
      });
    }
    tx.objectStore(STORES.tracks).put(record);
    await tx.done;
    return record;
  } catch (error) {
    throw toOfflineStorageError(error, 'offline_save_failed');
  }
}

/**
 * Insert or update a saved playlist / artist collection.
 * Preserves addedAt and existing cover info from the previous record.
 */
export async function putPlaylistRecord(entry) {
  if (!entry?.id) throw new OfflineStorageError('Playlist has no id', 'offline_save_failed');
  const now = new Date().toISOString();

  try {
    const db = await openOfflineDb();
    const tx = db.transaction([STORES.playlists], 'readwrite');
    const store = tx.objectStore(STORES.playlists);
    const existing = await store.get(entry.id);
    const clean = stripPlaylistRuntime(entry);
    const coverKey = existing?.coverKey || playlistCoverKey(entry.id);

    let record = {
      ...existing,
      ...clean,
      id: entry.id,
      addedAt: existing?.addedAt || entry.addedAt || now,
      updatedAt: now,
      tracks: Array.isArray(entry.tracks) ? entry.tracks.map(stripTrackRuntime) : existing?.tracks || [],
      coverKey,
      coverSize: existing?.coverSize || 0,
      coverMime: existing?.coverMime || null,
      hasOfflineCover: Boolean(existing?.hasOfflineCover),
    };
    record = withMetaSize(record);
    await store.put(record);
    await tx.done;
    return record;
  } catch (error) {
    throw toOfflineStorageError(error, 'offline_save_failed');
  }
}

/**
 * Save the cover Blob for an existing playlist record and update its metadata.
 * Returns the updated playlist record, or null if the playlist was deleted meanwhile.
 */
export async function putPlaylistCover(playlistId, cover) {
  if (!playlistId || !cover?.blob?.size) return null;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction([STORES.covers, STORES.playlists], 'readwrite');
    const playlists = tx.objectStore(STORES.playlists);
    const existing = await playlists.get(playlistId);
    if (!existing) {
      await tx.done;
      return null;
    }
    const coverKey = existing.coverKey || playlistCoverKey(playlistId);
    const mime = cover.mime || cover.blob.type || 'image/jpeg';
    await tx.objectStore(STORES.covers).put({
      key: coverKey,
      blob: cover.blob,
      mime,
      size: cover.blob.size,
      savedAt: new Date().toISOString(),
      sourceUrl: cover.sourceUrl || existing.artwork_url || null,
    });
    let updated = {
      ...existing,
      coverKey,
      coverSize: cover.blob.size,
      coverMime: mime,
      hasOfflineCover: true,
    };
    updated = withMetaSize(updated);
    await playlists.put(updated);
    await tx.done;
    return updated;
  } catch (error) {
    throw toOfflineStorageError(error, 'offline_save_failed');
  }
}

/**
 * Delete a saved track: audio Blob, its cover Blob and metadata.
 * Saved playlists stay — their progress is computed from remaining tracks.
 */
export async function deleteTrackFromOffline(trackId) {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction([STORES.audio, STORES.covers, STORES.tracks], 'readwrite');
    const tracks = tx.objectStore(STORES.tracks);
    const existing = await tracks.get(trackId);
    const coverKey = existing?.coverKey || trackCoverKey(trackId);
    tx.objectStore(STORES.audio).delete(trackId);
    tx.objectStore(STORES.covers).delete(coverKey);
    tracks.delete(trackId);
    await tx.done;
    return Boolean(existing);
  } catch (error) {
    throw toOfflineStorageError(error, 'offline_db_unavailable');
  }
}

/**
 * Delete a saved playlist/collection and its cover. Downloaded tracks stay.
 */
export async function deletePlaylistFromOffline(playlistId) {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction([STORES.playlists, STORES.covers], 'readwrite');
    const playlists = tx.objectStore(STORES.playlists);
    const existing = await playlists.get(playlistId);
    const coverKey = existing?.coverKey || playlistCoverKey(playlistId);
    tx.objectStore(STORES.covers).delete(coverKey);
    playlists.delete(playlistId);
    await tx.done;
    return Boolean(existing);
  } catch (error) {
    throw toOfflineStorageError(error, 'offline_db_unavailable');
  }
}

/**
 * Convenience helper for diagnostics: exact number of records per store and
 * total bytes of audio + covers + metadata stored in the database.
 */
export async function getOfflineStorageStats() {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction([STORES.audio, STORES.covers, STORES.tracks, STORES.playlists], 'readonly');
    const audioReq = tx.objectStore(STORES.audio).getAll();
    const coversReq = tx.objectStore(STORES.covers).getAll();
    const tracksReq = tx.objectStore(STORES.tracks).getAll();
    const playlistsReq = tx.objectStore(STORES.playlists).getAll();
    const [audio, covers, tracks, playlists] = await Promise.all([
      audioReq,
      coversReq,
      tracksReq,
      playlistsReq,
    ]);
    await tx.done.catch(() => {});
    const audioBytes = audio.reduce((sum, item) => sum + (item.size || item.blob?.size || 0), 0);
    const coverBytes = covers.reduce((sum, item) => sum + (item.size || item.blob?.size || 0), 0);
    const metadataBytes =
      tracks.reduce((sum, item) => sum + (item.metaSize || 0), 0) +
      playlists.reduce((sum, item) => sum + (item.metaSize || 0), 0);
    return {
      trackCount: tracks.length,
      playlistCount: playlists.length,
      coverCount: covers.length,
      audioBytes,
      coverBytes,
      metadataBytes,
      totalBytes: audioBytes + coverBytes + metadataBytes,
    };
  } catch (error) {
    throw toOfflineStorageError(error, 'offline_db_unavailable');
  }
}
