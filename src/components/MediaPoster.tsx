import { useState } from 'react';
import { Film } from 'lucide-react';

interface MediaPosterProps {
  src?: string;
  alt: string;
  title: string;
  year?: number;
  palette?: string;
  aspect?: 'poster' | 'backdrop';
  className?: string;
}

export function MediaPoster({
  src,
  alt,
  title,
  year,
  palette = '#18181D,#09090B,#E89D24',
  aspect = 'poster',
  className = '',
}: MediaPosterProps) {
  const [failed, setFailed] = useState(false);
  const [primary, dark, accent] = palette.split(',').map((c) => c.trim());
  const ratioClass = aspect === 'backdrop' ? 'aspect-video' : 'aspect-[3/4]';

  if (src && !failed) {
    return (
      <div className={`relative overflow-hidden bg-[#121216] ${ratioClass} ${className}`}>
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04]"
        />
      </div>
    );
  }

  // Intentional typographic cinema poster artwork for slots without photography or on load failure
  return (
    <div
      className={`relative flex flex-col justify-between overflow-hidden p-5 ${ratioClass} ${className}`}
      style={{
        background: `linear-gradient(155deg, ${primary || '#18181D'} 0%, ${dark || '#09090B'} 100%)`,
      }}
      role="img"
      aria-label={alt}
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
        viewBox="0 0 300 400"
        preserveAspectRatio="xMidYMid slice"
      >
        <circle cx="240" cy="80" r="110" fill="none" stroke={accent || '#E89D24'} strokeWidth="1" />
        <line x1="0" y1="300" x2="300" y2="210" stroke="rgba(255,255,255,0.28)" strokeWidth="0.75" />
        <line x1="0" y1="322" x2="300" y2="232" stroke="rgba(255,255,255,0.12)" strokeWidth="0.75" />
      </svg>
      <div className="relative flex items-center justify-between text-[11px] font-mono-data text-white/55">
        <span>SHOOF</span>
        {year ? <span>{year}</span> : null}
      </div>
      <div className="relative space-y-2">
        <Film className="h-4 w-4 text-white/40" aria-hidden="true" />
        <p className="font-display text-lg font-semibold leading-tight text-white/95 line-clamp-3">
          {title}
        </p>
      </div>
    </div>
  );
}
