/**
 * Subtle Moroccan Zellige 8-pointed star (Khatam) geometric accents.
 * Kept intentionally low-opacity to preserve cinema contrast and legibility.
 */

export function ZelligeBackdrop({ className = '' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full opacity-[0.045] ${className}`}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <pattern id="shoof-zellige-tile" width="64" height="64" patternUnits="userSpaceOnUse">
          <g fill="none" stroke="#E09F3E" strokeWidth="0.65">
            <rect x="16" y="16" width="32" height="32" />
            <rect x="16" y="16" width="32" height="32" transform="rotate(45 32 32)" />
            <circle cx="32" cy="32" r="5" stroke="#2A9D8F" />
            <path d="M0 32 L16 32 M48 32 L64 32 M32 0 L32 16 M32 48 L32 64" opacity="0.55" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#shoof-zellige-tile)" />
    </svg>
  );
}

export function ZelligeStarMark({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      className={`shrink-0 ${className}`}
    >
      <rect x="6" y="6" width="12" height="12" stroke="#E09F3E" strokeWidth="1.4" />
      <rect
        x="6"
        y="6"
        width="12"
        height="12"
        transform="rotate(45 12 12)"
        stroke="#2A9D8F"
        strokeWidth="1.4"
      />
      <circle cx="12" cy="12" r="2" fill="#E09F3E" />
    </svg>
  );
}

export function ZelligeSectionDivider({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-3 ${className}`} aria-hidden="true">
      <div className="zellige-divider flex-1" />
      <ZelligeStarMark className="h-3.5 w-3.5 opacity-75" />
      <div className="zellige-divider flex-1" />
    </div>
  );
}
