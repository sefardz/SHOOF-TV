import { useState } from 'react';
import { ArrowLeft, ArrowRight, Bookmark, Check, Play } from 'lucide-react';
import type { Episode, Lang, Movie, Series } from '../types.ts';
import { dict, pick } from '../i18n.ts';
import { MediaPoster } from './MediaPoster.tsx';

interface MovieDetailProps {
  movie: Movie;
  related: Movie[];
  lang: Lang;
  isFavorited: boolean;
  onBack: () => void;
  onPlay: (movie: Movie) => void;
  onToggleFavorite: (contentType: 'movie' | 'series', id: number) => void;
  onOpenMovie: (slug: string) => void;
}

export function MovieDetailView({
  movie,
  related,
  lang,
  isFavorited,
  onBack,
  onPlay,
  onToggleFavorite,
  onOpenMovie,
}: MovieDetailProps) {
  const t = dict[lang];
  const BackIcon = lang === 'ar' ? ArrowRight : ArrowLeft;
  const title = pick(lang, movie.title_en, movie.title_ar);
  const synopsis = pick(lang, movie.synopsis_en, movie.synopsis_ar);

  return (
    <div className="min-h-screen bg-[#09090B]">
      {/* Hero Backdrop */}
      <div className="relative w-full overflow-hidden">
        <div className="h-[460px] w-full md:h-[540px]">
          {movie.backdrop_url || movie.poster_url ? (
            <img
              src={movie.backdrop_url || movie.poster_url}
              alt={title}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-[#1B1F27] via-[#0F1014] to-[#09090B]" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/70 to-[#09090B]/25" />
        </div>

        <div className="absolute inset-x-0 bottom-0 mx-auto max-w-6xl px-6 pb-10">
          <button
            type="button"
            onClick={onBack}
            className="mb-6 inline-flex items-center gap-2 text-xs font-medium text-zinc-300 hover:text-white"
          >
            <BackIcon className="h-4 w-4" />
            <span>{t.navMovies}</span>
          </button>

          <div className="max-w-2xl">
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-zinc-300">
              <span>{movie.release_year}</span>
              <span aria-hidden="true">·</span>
              <span>{movie.duration_minutes} {t.minutes}</span>
              <span aria-hidden="true">·</span>
              <span>{movie.age_rating}</span>
              <span aria-hidden="true">·</span>
              <span>{movie.country}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-data">{movie.views_count.toLocaleString()} {t.views}</span>
            </div>

            <h1 className="font-display text-4xl font-semibold tracking-tight text-white md:text-5xl">
              {title}
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-zinc-200 md:text-base">
              {synopsis}
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              {movie.genres.map((g, i) => (
                <span key={g.id}>
                  {i > 0 ? <span className="me-2" aria-hidden="true">/</span> : null}
                  {pick(lang, g.name_en, g.name_ar)}
                </span>
              ))}
            </div>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onPlay(movie)}
                className="inline-flex items-center gap-2 rounded-lg bg-[#E89D24] px-6 py-3 text-sm font-semibold text-[#09090B] transition hover:bg-[#F3AE3B]"
              >
                <Play className="h-4 w-4" fill="currentColor" />
                <span>{t.watchNow}</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleFavorite('movie', movie.id)}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-5 py-3 text-sm font-medium text-white transition hover:bg-white/10"
              >
                {isFavorited ? <Check className="h-4 w-4 text-[#E89D24]" /> : <Bookmark className="h-4 w-4" />}
                <span>{isFavorited ? t.removeFavorite : t.addFavorite}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Credits */}
      <div className="mx-auto max-w-6xl border-t border-white/10 px-6 py-10">
        <div className="grid gap-8 md:grid-cols-3">
          {movie.director ? (
            <div>
              <h3 className="text-xs font-medium text-zinc-400">{t.director}</h3>
              <p className="mt-1.5 text-sm font-medium text-white">
                {pick(lang, movie.director.name_en, movie.director.name_ar)}
              </p>
            </div>
          ) : null}
          {movie.cast.length > 0 ? (
            <div className="md:col-span-2">
              <h3 className="text-xs font-medium text-zinc-400">{t.cast}</h3>
              <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
                {movie.cast.map((c, idx) => (
                  <div key={idx} className="text-sm">
                    <span className="text-white">{pick(lang, c.name_en, c.name_ar)}</span>
                    {c.character_name ? (
                      <span className="block text-xs text-zinc-500">{c.character_name}</span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Related Films */}
      {related.length > 0 ? (
        <section className="mx-auto max-w-6xl border-t border-white/10 px-6 py-12">
          <h2 className="mb-6 font-display text-xl font-semibold text-white">{t.relatedFilms}</h2>
          <div className="grid grid-cols-2 gap-5 md:grid-cols-4">
            {related.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onOpenMovie(m.slug)}
                className="group text-start"
              >
                <MediaPoster
                  src={m.poster_url}
                  alt={pick(lang, m.title_en, m.title_ar)}
                  title={pick(lang, m.title_en, m.title_ar)}
                  year={m.release_year}
                  palette={m.poster_palette}
                  className="rounded-lg"
                />
                <h3 className="mt-2.5 truncate text-sm font-medium text-white group-hover:text-[#E89D24]">
                  {pick(lang, m.title_en, m.title_ar)}
                </h3>
                <p className="text-xs text-zinc-400">
                  {m.release_year} · {m.duration_minutes} {t.minutes}
                </p>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

interface SeriesDetailProps {
  series: Series;
  lang: Lang;
  isFavorited: boolean;
  onBack: () => void;
  onPlayEpisode: (ep: Episode) => void;
  onToggleFavorite: (contentType: 'movie' | 'series', id: number) => void;
}

export function SeriesDetailView({
  series,
  lang,
  isFavorited,
  onBack,
  onPlayEpisode,
  onToggleFavorite,
}: SeriesDetailProps) {
  const t = dict[lang];
  const BackIcon = lang === 'ar' ? ArrowRight : ArrowLeft;
  const seasons = series.seasons || [];
  const [selectedSeasonId, setSelectedSeasonId] = useState<number>(seasons[0]?.id ?? 0);
  const currentSeason = seasons.find((s) => s.id === selectedSeasonId) ?? seasons[0];
  const title = pick(lang, series.title_en, series.title_ar);
  const synopsis = pick(lang, series.synopsis_en, series.synopsis_ar);

  return (
    <div className="min-h-screen bg-[#09090B]">
      <div className="relative w-full overflow-hidden">
        <div className="h-[460px] w-full md:h-[520px]">
          {series.backdrop_url || series.poster_url ? (
            <img
              src={series.backdrop_url || series.poster_url}
              alt={title}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-[#19202B] via-[#0F1014] to-[#09090B]" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/70 to-[#09090B]/25" />
        </div>

        <div className="absolute inset-x-0 bottom-0 mx-auto max-w-6xl px-6 pb-10">
          <button
            type="button"
            onClick={onBack}
            className="mb-6 inline-flex items-center gap-2 text-xs font-medium text-zinc-300 hover:text-white"
          >
            <BackIcon className="h-4 w-4" />
            <span>{t.navSeries}</span>
          </button>

          <div className="max-w-2xl">
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-zinc-300">
              <span>{series.release_year}</span>
              <span aria-hidden="true">·</span>
              <span>{series.season_count} {t.seasons}</span>
              <span aria-hidden="true">·</span>
              <span>{series.episode_count} {t.episodes}</span>
              <span aria-hidden="true">·</span>
              <span>{series.age_rating}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{series.status}</span>
            </div>

            <h1 className="font-display text-4xl font-semibold tracking-tight text-white md:text-5xl">
              {title}
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-zinc-200 md:text-base">
              {synopsis}
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              {currentSeason?.episodes?.[0] ? (
                <button
                  type="button"
                  onClick={() => onPlayEpisode(currentSeason.episodes[0])}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#E89D24] px-6 py-3 text-sm font-semibold text-[#09090B] transition hover:bg-[#F3AE3B]"
                >
                  <Play className="h-4 w-4" fill="currentColor" />
                  <span>{t.watchNow} · E1</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onToggleFavorite('series', series.id)}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-5 py-3 text-sm font-medium text-white transition hover:bg-white/10"
              >
                {isFavorited ? <Check className="h-4 w-4 text-[#E89D24]" /> : <Bookmark className="h-4 w-4" />}
                <span>{isFavorited ? t.removeFavorite : t.addFavorite}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Seasons & Episodes */}
      <section className="mx-auto max-w-6xl border-t border-white/10 px-6 py-10">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-display text-xl font-semibold text-white">{t.episodes}</h2>
          {seasons.length > 0 ? (
            <div className="flex flex-wrap gap-1 rounded-lg bg-[#121216] p-1">
              {seasons.map((sea) => (
                <button
                  key={sea.id}
                  type="button"
                  onClick={() => setSelectedSeasonId(sea.id)}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                    currentSeason?.id === sea.id ? 'bg-[#E89D24] text-[#09090B]' : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {pick(lang, sea.title_en, sea.title_ar)}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="divide-y divide-white/10 border-y border-white/10">
          {(currentSeason?.episodes || []).map((ep) => (
            <button
              key={ep.id}
              type="button"
              onClick={() => onPlayEpisode(ep)}
              className="group flex w-full items-center justify-between gap-4 py-5 text-start transition hover:bg-white/[0.03] px-3"
            >
              <div className="flex items-start gap-4 min-w-0">
                <span className="w-8 shrink-0 font-mono-data text-sm text-zinc-500">
                  {String(ep.episode_number).padStart(2, '0')}
                </span>
                <div className="min-w-0">
                  <h3 className="truncate text-base font-medium text-white group-hover:text-[#E89D24]">
                    {pick(lang, ep.title_en, ep.title_ar)}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-xs text-zinc-400">
                    {pick(lang, ep.synopsis_en, ep.synopsis_ar)}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-4">
                <span className="text-xs font-mono-data text-zinc-400">
                  {ep.duration_minutes} {t.minutes}
                </span>
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 text-white transition group-hover:border-[#E89D24] group-hover:bg-[#E89D24] group-hover:text-[#09090B]">
                  <Play className="h-3.5 w-3.5 translate-x-0.5" fill="currentColor" />
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
