import { buildApiUrl } from './api';
import { artworkVariant } from './format';

function parseFilename(header, fallback) {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      // ignore malformed header and try the plain parameter
    }
  }
  const quoted = /filename\s*=\s*"([^"]+)"/i.exec(header);
  if (quoted) return quoted[1];
  const plain = /filename\s*=\s*([^;]+)/i.exec(header);
  if (plain) return plain[1].trim();
  return fallback;
}

function fallbackFilename(track) {
  const artist = String(track.artist || track.user?.username || 'SoundCloud')
    .replace(/[\\/:*?"<>|]+/g, '')
    .trim();
  const title = String(track.title || 'track')
    .replace(/[\\/:*?"<>|]+/g, '')
    .trim();
  return `${artist ? `${artist} - ` : ''}${title || 'track'}.m4a`;
}

/**
 * Hand a Blob to the browser as a regular file download (to the Downloads folder).
 * Works offline: no network requests are made here.
 */
export function saveBlobAsFile(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename || 'track.m4a';
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
}

/**
 * Fetch the audio from /api/download with progress and return it as a Blob.
 * Backend serves the file only after it has been cached, so the first phase can
 * wait on server-side TTFB before bytes start streaming.
 */
export async function fetchAudioBlob(track, { signal, onProgress } = {}) {
  const url = buildApiUrl('/api/download', { url: track.permalink_url });
  let response;
  try {
    response = await fetch(url, {
      signal,
      headers: { Accept: 'audio/*, application/json' },
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    const networkError = new Error('Network request failed');
    networkError.code = 'network_error';
    throw networkError;
  }

  if (!response.ok) {
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    const apiError = new Error(payload?.error?.message || `HTTP ${response.status}`);
    apiError.code = payload?.error?.code || `http_${response.status}`;
    apiError.status = response.status;
    apiError.name = 'ApiError';
    throw apiError;
  }

  const contentLength = Number(response.headers.get('Content-Length'));
  const total = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0;
  const contentType = (response.headers.get('Content-Type') || 'audio/mp4').split(';')[0].trim();
  const filename = parseFilename(
    response.headers.get('Content-Disposition'),
    fallbackFilename(track),
  );

  let blob;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    let lastReport = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      received += value.byteLength;
      const now = performance.now();
      if (now - lastReport > 120) {
        lastReport = now;
        onProgress?.({ received, total });
      }
    }
    onProgress?.({ received, total });
    blob = new Blob(chunks, { type: contentType || 'audio/mp4' });
  } else {
    blob = await response.blob();
    onProgress?.({ received: blob.size, total: total || blob.size });
  }

  return {
    blob,
    filename,
    size: blob.size,
    mime: contentType || blob.type || 'audio/mp4',
  };
}

/**
 * Download the audio and immediately save it to the browser's Downloads folder.
 * Returns the fetched Blob as well (used by the offline cache).
 */
export async function fetchAudioToBrowser(track, options = {}) {
  const result = await fetchAudioBlob(track, options);
  saveBlobAsFile(result.blob, result.filename);
  return result;
}

/**
 * Best-effort artwork download for offline covers. Tries several SoundCloud CDN
 * sizes, bounded by an overall timeout so a slow CDN never blocks downloads.
 */
export async function fetchArtworkBlob(artworkUrl, { signal, timeoutMs = 8000 } = {}) {
  if (!artworkUrl) return null;
  const candidates = [];
  for (const candidate of [
    artworkUrl,
    artworkVariant(artworkUrl, 't300x300'),
    artworkVariant(artworkUrl, 'large'),
  ]) {
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    for (const url of candidates) {
      if (controller.signal.aborted) break;
      try {
        const response = await fetch(url, {
          signal: controller.signal,
          mode: 'cors',
          credentials: 'omit',
          headers: { Accept: 'image/*' },
        });
        if (!response.ok) continue;
        const blob = await response.blob();
        if (!blob || blob.size <= 0) continue;
        const mime = blob.type || 'image/jpeg';
        if (!mime.startsWith('image/')) continue;
        return { blob, mime, size: blob.size, sourceUrl: url };
      } catch {
        if (signal?.aborted) return null;
        if (timedOut) break;
        // CORS / network error for this size — try the next candidate.
      }
    }
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
