export function formatTime(totalSeconds) {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? totalSeconds : 0;
  const rounded = Math.floor(safe);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  return `${minutes}:${ss}`;
}

export function formatDurationMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  return formatTime(ms / 1000);
}

const compactFormatter = new Intl.NumberFormat('ru-RU', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function formatCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) return new Intl.NumberFormat('ru-RU').format(n);
  try {
    return compactFormatter.format(n);
  } catch {
    return String(n);
  }
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 МБ';
  const KB = 1024;
  const MB = 1024 * KB;
  const GB = 1024 * MB;
  if (n < MB) return `${Math.max(1, Math.round(n / KB))} КБ`;
  if (n < GB) {
    const value = n / MB;
    return `${value.toFixed(n >= 10 * MB ? 0 : 1).replace('.', ',')} МБ`;
  }
  const value = n / GB;
  return `${value.toFixed(value >= 10 ? 0 : value >= 1 ? 1 : 2).replace('.', ',')} ГБ`;
}

export function formatDate(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(date);
  } catch {
    return null;
  }
}

export function pluralizeRu(count, one, few, many) {
  const n = Math.abs(Number(count) || 0);
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export function tracksWord(count) {
  return pluralizeRu(count, 'трек', 'трека', 'треков');
}

export function playlistsWord(count) {
  return pluralizeRu(count, 'плейлист', 'плейлиста', 'плейлистов');
}

export function artistsWord(count) {
  return pluralizeRu(count, 'артист', 'артиста', 'артистов');
}

export function followersWord(count) {
  return pluralizeRu(count, 'подписчик', 'подписчика', 'подписчиков');
}

/**
 * SoundCloud serves artwork in several sizes with the same file prefix.
 * Backend normalizes artwork_url to t500x500; small thumbnails can use -large.
 */
export function artworkVariant(url, size = 'large') {
  if (!url) return url;
  return url.replace(/-t500x500\.(jpg|jpeg|png|webp)(\?|$)/i, `-${size}.$1$2`);
}

/**
 * Extract a SoundCloud link from arbitrary pasted text. Returns null if none.
 */
export function extractSoundCloudUrl(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();
  const withScheme = /^(?:https?:\/\/)?(?:[\w-]+\.)*soundcloud\.com\/\S+/i.test(trimmed)
    ? trimmed.replace(/^(?!https?:\/\/)/i, 'https://')
    : trimmed;
  const match = withScheme.match(
    /https?:\/\/(?:[\w-]+\.)*soundcloud\.com\/[^\s<>"']+/i,
  );
  if (!match) return null;
  return match[0].replace(/[.,;!?)\]}]+$/g, '');
}

export function getTrackAvailability(track) {
  if (!track || !track.permalink_url) {
    return { playable: false, label: 'Недоступен' };
  }
  if (track.streamable === false) {
    if (track.policy === 'SNIP') return { playable: false, label: 'Только превью' };
    if (track.policy === 'BLOCK') return { playable: false, label: 'Заблокирован' };
    return { playable: false, label: 'Недоступен' };
  }
  return { playable: true, label: null };
}
