import { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Lang, SubtitleTrack, VideoSource } from '../types.ts';
import { dict } from '../i18n.ts';
import { apiRequest } from '../api.ts';

export interface PlayerMedia {
  contentType: 'movie' | 'episode';
  contentId: number;
  seriesId?: number | null;
  title: string;
  subtitle?: string;
  posterUrl?: string;
  durationMinutes?: number;
  sources: VideoSource[];
  subtitles: SubtitleTrack[];
  initialProgressSeconds?: number;
  nextEpisode?: { id: number; slug: string; title_en: string; title_ar: string; episode_number: number; season_number?: number } | null;
  prevEpisode?: { id: number; slug: string; title_en: string; title_ar: string; episode_number: number; season_number?: number } | null;
}

interface VideoPlayerProps {
  media: PlayerMedia;
  lang: Lang;
  isSignedIn: boolean;
  onClose: () => void;
  onSelectEpisode?: (id: number) => void;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function VideoPlayer({ media, lang, isSignedIn, onClose, onSelectEpisode }: VideoPlayerProps) {
  const t = dict[lang];
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [activeSourceIdx, setActiveSourceIdx] = useState(0);
  const [activeSubtitleId, setActiveSubtitleId] = useState<number | 'off'>(
    media.subtitles.find((s) => s.language_code === lang)?.id ?? media.subtitles[0]?.id ?? 'off'
  );
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [currentTime, setCurrentTime] = useState(media.initialProgressSeconds || 0);
  const [duration, setDuration] = useState((media.durationMinutes || 90) * 60);
  const [fullscreen, setFullscreen] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [showSubtitleMenu, setShowSubtitleMenu] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [activeCueText, setActiveCueText] = useState('');

  const activeSource = media.sources[activeSourceIdx] ?? media.sources[0];

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === ' ' && document.activeElement?.tagName !== 'BUTTON') {
        e.preventDefault();
        togglePlay();
      }
      if (e.key === 'ArrowRight') seekBy(10);
      if (e.key === 'ArrowLeft') seekBy(-10);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Load subtitle preview text in case external MP4 falls back
  useEffect(() => {
    if (activeSubtitleId === 'off') {
      setActiveCueText('');
      return;
    }
    const track = media.subtitles.find((s) => s.id === activeSubtitleId);
    if (!track) return;
    fetch(track.url)
      .then((r) => r.text())
      .then((raw) => {
        const lines = raw
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l && l !== 'WEBVTT' && !l.includes('-->'));
        setActiveCueText(lines[0] || '');
      })
      .catch(() => setActiveCueText(''));
  }, [activeSubtitleId, media.subtitles]);

  // Persist watch progress periodically for signed-in viewers
  useEffect(() => {
    if (!isSignedIn) return;
    const timer = window.setInterval(() => {
      if (playing && currentTime > 2) {
        apiRequest('/api/history', {
          method: 'POST',
          body: JSON.stringify({
            content_type: media.contentType,
            content_id: media.contentId,
            series_id: media.seriesId || null,
            progress_seconds: Math.floor(currentTime),
            duration_seconds: Math.floor(duration || (media.durationMinutes || 60) * 60),
          }),
        }).catch(() => {});
      }
    }, 8000);
    return () => window.clearInterval(timer);
  }, [isSignedIn, playing, currentTime, duration, media]);

  // Apply subtitle track selection directly on native <video> textTracks
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    for (let i = 0; i < vid.textTracks.length; i++) {
      const tr = vid.textTracks[i];
      const match = media.subtitles[i];
      if (activeSubtitleId === 'off') {
        tr.mode = 'disabled';
      } else {
        tr.mode = match && match.id === activeSubtitleId ? 'showing' : 'hidden';
      }
    }
  }, [activeSubtitleId, media.subtitles]);

  // Simulate playback clock smoothly when in sandbox preview fallback
  useEffect(() => {
    if (!videoError || !playing) return;
    const iv = window.setInterval(() => {
      setCurrentTime((prev) => (prev + 1 < duration ? prev + 1 : duration));
    }, 1000);
    return () => window.clearInterval(iv);
  }, [videoError, playing, duration]);

  const togglePlay = () => {
    const vid = videoRef.current;
    if (videoError || !vid) {
      setPlaying((p) => !p);
      return;
    }
    if (vid.paused) {
      vid.play().then(() => setPlaying(true)).catch(() => setVideoError(true));
    } else {
      vid.pause();
      setPlaying(false);
    }
  };

  const seekBy = (delta: number) => {
    const next = Math.min(Math.max(0, currentTime + delta), duration || 1);
    setCurrentTime(next);
    if (videoRef.current && !videoError) {
      videoRef.current.currentTime = next;
    }
  };

  const handleScrub = (val: number) => {
    setCurrentTime(val);
    if (videoRef.current && !videoError) {
      videoRef.current.currentTime = val;
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
  };

  const handleVolume = (val: number) => {
    setVolume(val);
    setMuted(val === 0);
    if (videoRef.current) {
      videoRef.current.volume = val;
      videoRef.current.muted = val === 0;
    }
  };

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().then(() => setFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setFullscreen(false)).catch(() => {});
    }
  };

  const handleCloseAndSave = () => {
    if (isSignedIn && currentTime > 2) {
      apiRequest('/api/history', {
        method: 'POST',
        body: JSON.stringify({
          content_type: media.contentType,
          content_id: media.contentId,
          series_id: media.seriesId || null,
          progress_seconds: Math.floor(currentTime),
          duration_seconds: Math.floor(duration || (media.durationMinutes || 60) * 60),
        }),
      }).catch(() => {});
    }
    onClose();
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-0 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={media.title}
    >
      <div
        ref={containerRef}
        className="relative flex h-full w-full max-w-6xl flex-col overflow-hidden bg-[#09090B] md:h-auto md:aspect-video md:rounded-xl md:border md:border-white/10"
      >
        {/* Top overlay bar */}
        <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/85 via-black/40 to-transparent px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate font-display text-base font-semibold text-white md:text-lg">
              {media.title}
            </h2>
            {media.subtitle ? (
              <p className="truncate text-xs text-zinc-300">{media.subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={handleCloseAndSave}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white transition hover:bg-white/20"
            aria-label="Close player"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Media Viewport */}
        <div className="relative flex-1 bg-black" onClick={togglePlay}>
          {!videoError && activeSource ? (
            <video
              ref={videoRef}
              key={activeSource.id}
              src={activeSource.source_url}
              poster={media.posterUrl}
              playsInline
              crossOrigin="anonymous"
              className="h-full w-full object-contain"
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.duration && Number.isFinite(v.duration)) {
                  setDuration(v.duration);
                }
                if (media.initialProgressSeconds && media.initialProgressSeconds > 0) {
                  v.currentTime = Math.min(media.initialProgressSeconds, v.duration || media.initialProgressSeconds);
                }
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onError={() => setVideoError(true)}
            >
              {media.subtitles.map((sub) => (
                <track
                  key={sub.id}
                  src={sub.url}
                  kind="subtitles"
                  srcLang={sub.language_code}
                  label={sub.label}
                  default={sub.id === activeSubtitleId}
                />
              ))}
            </video>
          ) : (
            <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0D0D12]">
              {media.posterUrl ? (
                <img
                  src={media.posterUrl}
                  alt={media.title}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover opacity-35"
                />
              ) : null}
              <div className="relative z-10 max-w-md px-6 text-center">
                <p className="font-display text-lg font-semibold text-white">
                  {media.title}
                </p>
                <p className="mt-2 text-xs leading-relaxed text-zinc-300">
                  {lang === 'ar'
                    ? 'معاينة المشغل التفاعلي مفعّلة مع ترجمات WebVTT وحفظ التقدم. أضف رابط فيديو مرخص MP4 أو HLS من لوحة التحكم للتشغيل المباشر.'
                    : 'Interactive player preview active with WebVTT subtitles and progress tracking. Configure an authorized MP4/HLS source in Admin for direct playback.'}
                </p>
              </div>
              {activeCueText && activeSubtitleId !== 'off' ? (
                <div className="absolute inset-x-6 bottom-24 z-10 text-center">
                  <span className="inline-block rounded bg-black/80 px-4 py-1.5 text-sm text-white">
                    {activeCueText}
                  </span>
                </div>
              ) : null}
            </div>
          )}

          {!playing ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              aria-label="Play video"
              className="absolute left-1/2 top-1/2 z-10 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#E89D24] text-[#09090B] transition hover:bg-[#F3AE3B]"
            >
              <Play className="h-7 w-7 translate-x-0.5" fill="currentColor" />
            </button>
          ) : null}
        </div>

        {/* Bottom Controls */}
        <div className="z-20 bg-gradient-to-t from-black/95 via-black/85 to-transparent px-4 pb-4 pt-3 md:px-6">
          {/* Progress Scrubber */}
          <div className="mb-3 flex items-center gap-3">
            <span className="w-12 text-xs font-mono-data text-zinc-300">{formatTime(currentTime)}</span>
            <div className="relative flex flex-1 items-center">
              <input
                type="range"
                min={0}
                max={Math.max(1, duration)}
                value={Math.min(currentTime, Math.max(1, duration))}
                onChange={(e) => handleScrub(Number(e.target.value))}
                aria-label="Playback progress"
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/20 accent-[#E89D24]"
                style={{
                  background: `linear-gradient(to right, #E89D24 ${progressPct}%, rgba(255,255,255,0.2) ${progressPct}%)`,
                }}
              />
            </div>
            <span className="w-12 text-right text-xs font-mono-data text-zinc-300">{formatTime(duration)}</span>
          </div>

          {/* Control Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePlay}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-white hover:bg-white/10"
                aria-label={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
              </button>

              {media.prevEpisode && onSelectEpisode ? (
                <button
                  type="button"
                  onClick={() => onSelectEpisode(media.prevEpisode!.id)}
                  className="flex h-10 items-center gap-1 rounded-lg px-2.5 text-xs text-zinc-200 hover:bg-white/10 whitespace-nowrap"
                >
                  <SkipBack className="h-4 w-4" />
                  <span className="hidden sm:inline">{t.prevEpisode}</span>
                </button>
              ) : null}

              {media.nextEpisode && onSelectEpisode ? (
                <button
                  type="button"
                  onClick={() => onSelectEpisode(media.nextEpisode!.id)}
                  className="flex h-10 items-center gap-1 rounded-lg px-2.5 text-xs text-zinc-200 hover:bg-white/10 whitespace-nowrap"
                >
                  <span className="hidden sm:inline">{t.nextEpisode}</span>
                  <SkipForward className="h-4 w-4" />
                </button>
              ) : null}

              <div className="flex items-center gap-2 ps-1">
                <button
                  type="button"
                  onClick={toggleMute}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-white hover:bg-white/10"
                  aria-label={muted ? 'Unmute' : 'Mute'}
                >
                  {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => handleVolume(Number(e.target.value))}
                  aria-label="Volume"
                  className="hidden h-1 w-20 cursor-pointer appearance-none rounded-full bg-white/25 accent-[#E89D24] sm:block"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Subtitles selector */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowSubtitleMenu((s) => !s);
                    setShowQualityMenu(false);
                  }}
                  className="flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-zinc-200 hover:bg-white/10 whitespace-nowrap"
                >
                  <Subtitles className="h-4 w-4" />
                  <span>{t.subtitles}</span>
                </button>
                {showSubtitleMenu ? (
                  <div className="absolute bottom-11 end-0 min-w-[140px] rounded-lg border border-white/15 bg-[#121216] py-1 shadow-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSubtitleId('off');
                        setShowSubtitleMenu(false);
                      }}
                      className={`block w-full px-3 py-2 text-start text-xs hover:bg-white/10 ${activeSubtitleId === 'off' ? 'text-[#E89D24]' : 'text-zinc-200'}`}
                    >
                      {t.subtitlesOff}
                    </button>
                    {media.subtitles.map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => {
                          setActiveSubtitleId(sub.id);
                          setShowSubtitleMenu(false);
                        }}
                        className={`block w-full px-3 py-2 text-start text-xs hover:bg-white/10 ${activeSubtitleId === sub.id ? 'text-[#E89D24]' : 'text-zinc-200'}`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Quality selector */}
              {media.sources.length > 0 ? (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowQualityMenu((q) => !q);
                      setShowSubtitleMenu(false);
                    }}
                    className="flex h-9 items-center rounded-lg px-3 text-xs font-mono-data text-zinc-200 hover:bg-white/10 whitespace-nowrap"
                  >
                    {activeSource?.quality || '1080p'}
                  </button>
                  {showQualityMenu ? (
                    <div className="absolute bottom-11 end-0 min-w-[130px] rounded-lg border border-white/15 bg-[#121216] py-1 shadow-xl">
                      {media.sources.map((src, idx) => (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => {
                            setActiveSourceIdx(idx);
                            setVideoError(false);
                            setShowQualityMenu(false);
                          }}
                          className={`block w-full px-3 py-2 text-start text-xs hover:bg-white/10 ${idx === activeSourceIdx ? 'text-[#E89D24]' : 'text-zinc-200'}`}
                        >
                          {src.quality} · {src.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <button
                type="button"
                onClick={toggleFullscreen}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-white hover:bg-white/10"
                aria-label="Toggle fullscreen"
              >
                {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
