// Thin client for the FastAPI backend.
// Local dev: Vite proxies "/api" to http://127.0.0.1:8000.
// Production: set VITE_API_URL (e.g. https://my-backend.onrender.com).

export const API_BASE = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message, { code = 'api_error', status = 0, details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/**
 * Build an absolute (when API_BASE is set) or same-origin URL for an API path.
 */
export function buildApiUrl(path, params) {
  const isAbsoluteBase = /^https?:\/\//i.test(API_BASE);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const raw = isAbsoluteBase ? `${API_BASE}${normalizedPath}` : normalizedPath;
  const origin =
    typeof window !== 'undefined' && window.location ? window.location.origin : 'http://localhost';
  const url = new URL(raw, origin);

  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
  }

  return isAbsoluteBase ? url.toString() : `${url.pathname}${url.search}`;
}

/**
 * Convert a track's backend-relative stream_url into a URL the browser can load,
 * taking VITE_API_URL into account.
 */
export function resolveStreamUrl(track) {
  const raw =
    track?.stream_url ||
    (track?.permalink_url ? buildApiUrl('/api/download', { url: track.permalink_url }) : '');
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${API_BASE}${raw.startsWith('/') ? raw : `/${raw}`}`;
}

async function requestJson(path, { params, signal } = {}) {
  const url = buildApiUrl(path, params);
  let response;
  try {
    response = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError('Network request failed', { code: 'network_error', status: 0 });
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const apiError = payload?.error;
    throw new ApiError(apiError?.message || `HTTP ${response.status}`, {
      code: apiError?.code || `http_${response.status}`,
      status: response.status,
      details: apiError?.details || null,
    });
  }

  if (payload === null || typeof payload !== 'object') {
    throw new ApiError('Invalid response from server', {
      code: 'invalid_response',
      status: response.status,
    });
  }

  return payload;
}

export const api = {
  health: (signal) => requestJson('/health', { signal }),
  charts: ({ genre = 'all-music', kind = 'trending', limit = 30, signal } = {}) =>
    requestJson('/api/charts', { params: { genre, kind, limit }, signal }),
  search: ({ q, type = 'tracks', limit = 20, offset = 0, signal }) =>
    requestJson('/api/search', { params: { q, type, limit, offset }, signal }),
  resolve: ({ url, signal }) => requestJson('/api/resolve', { params: { url }, signal }),
};
