export function BrandMark({ className = 'h-10 w-10' }) {
  return (
    <svg
      viewBox="0 0 512 512"
      className={`shrink-0 rounded-[22%] shadow-[0_8px_24px_-8px_rgba(255,85,0,0.75)] ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="512" height="512" rx="112" fill="#0f0f0f" />
      <path
        d="M112 272C172 156 340 156 400 272C340 388 172 388 112 272Z"
        fill="#0f0f0f"
        stroke="#ffffff"
        strokeWidth="20"
        strokeLinejoin="round"
      />
      <circle cx="256" cy="272" r="54" fill="none" stroke="#ffffff" strokeWidth="16" />
      <circle cx="256" cy="272" r="24" fill="#ffffff" />
      <circle cx="280" cy="246" r="7" fill="#ffffff" />
      <path
        d="M85 236C85 92 427 92 427 236"
        fill="none"
        stroke="#ff5500"
        strokeWidth="44"
        strokeLinecap="round"
      />
      <rect x="46" y="190" width="78" height="188" rx="39" fill="#ff5500" />
      <rect x="388" y="190" width="78" height="188" rx="39" fill="#ff5500" />
      <rect x="65" y="216" width="40" height="136" rx="20" fill="#0f0f0f" opacity="0.22" />
      <rect x="407" y="216" width="40" height="136" rx="20" fill="#0f0f0f" opacity="0.22" />
    </svg>
  );
}

export function Brand({ onClick }) {
  const content = (
    <>
      <BrandMark />
      <span className="flex flex-col items-start leading-none">
        <span className="text-[17px] font-extrabold tracking-tight text-white">
          Hit<span className="text-accent">Sound</span>
        </span>
        <span className="mt-1 text-[10px] font-bold uppercase tracking-[0.22em] text-neutral-500">
          Music Player
        </span>
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="flex items-center gap-2.5 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        aria-label="HitSound — на главную"
      >
        {content}
      </button>
    );
  }

  return <div className="flex items-center gap-2.5">{content}</div>;
}
