import { useEffect, useState } from 'react';
import { Music2 } from 'lucide-react';

/**
 * Artwork with graceful fallback: primary src -> fallbackSrc -> gradient + icon.
 */
export function CoverArt({
  src,
  fallbackSrc,
  alt = '',
  className = '',
  icon: Icon = Music2,
  iconClassName = 'h-1/3 w-1/3',
  fallbackText = null,
  rounded = 'rounded-xl',
  loading = 'lazy',
}) {
  const [stage, setStage] = useState(0);

  useEffect(() => {
    setStage(0);
  }, [src, fallbackSrc]);

  const primary = src || fallbackSrc || null;
  let current = null;
  if (primary) {
    if (stage === 0) current = primary;
    else if (stage === 1 && fallbackSrc && fallbackSrc !== primary) current = fallbackSrc;
  }

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-gradient-to-br from-[#2a2a2a] via-[#202020] to-[#161616] ${rounded} ${className}`}
    >
      {current ? (
        <img
          src={current}
          alt={alt}
          loading={loading}
          decoding="async"
          draggable="false"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => setStage((prev) => prev + 1)}
        />
      ) : fallbackText ? (
        <span className="relative select-none text-lg font-extrabold uppercase text-white/60">
          {fallbackText}
        </span>
      ) : (
        <>
          <span
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_25%_20%,rgba(255,85,0,0.18),transparent_55%)]"
            aria-hidden="true"
          />
          <Icon className={`relative text-white/30 ${iconClassName}`} strokeWidth={1.6} aria-hidden="true" />
        </>
      )}
    </span>
  );
}
