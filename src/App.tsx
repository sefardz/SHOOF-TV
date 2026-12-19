/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  Menu,
  Play,
  Search,
  User as UserIcon,
  X,
} from 'lucide-react';
import type {
  AppRoute,
  Episode,
  FavoriteRecord,
  Genre,
  Lang,
  Movie,
  Series,
  SiteSettings,
  User,
  WatchHistoryItem,
} from './types.ts';
import { dict, pick } from './i18n.ts';
import { apiRequest, setAuthToken } from './api.ts';
import { MediaPoster } from './components/MediaPoster.tsx';
import { VideoPlayer, type PlayerMedia } from './components/VideoPlayer.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { MovieDetailView, SeriesDetailView } from './components/DetailView.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { InstallerWizard } from './components/InstallerWizard.tsx';
import { ZelligeBackdrop, ZelligeSectionDivider, ZelligeStarMark } from './components/ZelligePattern.tsx';

function parseRoute(pathname: string): AppRoute {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/') return { page: 'home' };
  if (p === '/movies') return { page: 'movies' };
  if (p === '/series') return { page: 'series' };
  if (p === '/genres') return { page: 'genres' };
  if (p.startsWith('/genres/')) return { page: 'genres', genreSlug: p.slice(8) };
  if (p === '/search') return { page: 'search' };
  if (p.startsWith('/movie/')) return { page: 'movie', slug: p.slice(7) };
  if (p.startsWith('/series/')) return { page: 'series-detail', slug: p.slice(8) };
  if (p === '/profile') return { page: 'profile' };
  if (p === '/favorites') return { page: 'favorites' };
  if (p === '/history') return { page: 'history' };
  if (p === '/contact') return { page: 'contact' };
  if (p === '/admin') return { page: 'admin' };
  if (p === '/install') return { page: 'install' };
  return { page: 'not-found' };
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => parseRoute(window.location.pathname));
  const [lang, setLangState] = useState<Lang>(() => {
    try {
      const saved = window.localStorage.getItem('shoof_lang');
      return saved === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });
  const setLang = useCallback((next: Lang | ((prev: Lang) => Lang)) => {
    setLangState((prev) => {
      const val = typeof next === 'function' ? next(prev) : next;
      try {
        window.localStorage.setItem('shoof_lang', val);
      } catch {
        // ignore storage errors
      }
      return val;
    });
  }, []);
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [seriesList, setSeriesList] = useState<Series[]>([]);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [loading, setLoading] = useState(true);
  const [heroIdx, setHeroIdx] = useState(0);

  // Auth & member data
  const [user, setUser] = useState<User | null>(null);
  const [favorites, setFavorites] = useState<FavoriteRecord[]>([]);
  const [history, setHistory] = useState<WatchHistoryItem[]>([]);
  const [continueWatching, setContinueWatching] = useState<WatchHistoryItem[]>([]);

  // Detail page state
  const [activeMovie, setActiveMovie] = useState<Movie | null>(null);
  const [relatedMovies, setRelatedMovies] = useState<Movie[]>([]);
  const [activeSeries, setActiveSeries] = useState<Series | null>(null);

  // Overlays
  const [playerMedia, setPlayerMedia] = useState<PlayerMedia | null>(null);
  const [authModal, setAuthModal] = useState<'login' | 'register' | 'reset' | 'claim' | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Search & filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchType, setSearchType] = useState<'all' | 'movie' | 'series'>('all');
  const [searchGenre, setSearchGenre] = useState('');
  const [searchYear, setSearchYear] = useState('');
  const [searchResults, setSearchResults] = useState<{ movies: Movie[]; series: Series[] } | null>(null);
  const [selectedGenreSlug, setSelectedGenreSlug] = useState<string>('');

  // Profile & Contact forms
  const [profileSaved, setProfileSaved] = useState('');
  const [contactState, setContactState] = useState({ name: '', email: '', subject: '', message: '', status: '' });

  const t = dict[lang];

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(parseRoute(path));
    setAccountMenuOpen(false);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Sync HTML dir/lang for full RTL/LTR layout
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Dynamic SEO document title & meta description
  useEffect(() => {
    const baseName = settings?.site_name || 'SHOOF LIVE';
    let title = `${baseName} – Movies & TV Series Streaming Platform`;
    if (route.page === 'movies') title = `${t.navMovies} – ${baseName}`;
    if (route.page === 'series') title = `${t.navSeries} – ${baseName}`;
    if (route.page === 'search') title = `${t.navSearch} – ${baseName}`;
    if (route.page === 'movie' && activeMovie) {
      title = `${pick(lang, activeMovie.title_en, activeMovie.title_ar)} – ${baseName}`;
    }
    if (route.page === 'series-detail' && activeSeries) {
      title = `${pick(lang, activeSeries.title_en, activeSeries.title_ar)} – ${baseName}`;
    }
    if (route.page === 'admin') title = `Admin Console – ${baseName}`;
    if (route.page === 'install') title = `Installation Wizard – ${baseName}`;
    document.title = title;
  }, [route, lang, settings, activeMovie, activeSeries, t]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const [stRes, movRes, serRes, catRes] = await Promise.all([
        apiRequest<{ settings: SiteSettings }>('/api/settings'),
        apiRequest<{ movies: Movie[] }>('/api/movies'),
        apiRequest<{ series: Series[] }>('/api/series'),
        apiRequest<{ genres: Genre[] }>('/api/categories'),
      ]);
      setSettings(stRes.settings);
      setMovies(movRes.movies || []);
      setSeriesList(serRes.series || []);
      setGenres(catRes.genres || []);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMemberData = useCallback(async () => {
    try {
      const me = await apiRequest<{ user: User | null }>('/api/auth/me');
      setUser(me.user);
      if (me.user) {
        const [favRes, histRes] = await Promise.all([
          apiRequest<{ favorites: FavoriteRecord[] }>('/api/favorites'),
          apiRequest<{ history: WatchHistoryItem[]; continue_watching: WatchHistoryItem[] }>('/api/history'),
        ]);
        setFavorites(favRes.favorites || []);
        setHistory(histRes.history || []);
        setContinueWatching(histRes.continue_watching || []);
      } else {
        setFavorites([]);
        setHistory([]);
        setContinueWatching([]);
      }
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    loadCatalog();
    loadMemberData();
  }, [loadCatalog, loadMemberData]);

  // Load detail pages when route changes
  useEffect(() => {
    if (route.page === 'movie') {
      setActiveMovie(null);
      apiRequest<{ movie: Movie; related: Movie[] }>(`/api/movies/${route.slug}`)
        .then((res) => {
          setActiveMovie(res.movie);
          setRelatedMovies(res.related || []);
        })
        .catch(() => navigate('/404'));
    } else if (route.page === 'series-detail') {
      setActiveSeries(null);
      apiRequest<{ series: Series }>(`/api/series/${route.slug}`)
        .then((res) => setActiveSeries(res.series))
        .catch(() => navigate('/404'));
    } else if (route.page === 'genres') {
      setSelectedGenreSlug(route.genreSlug || '');
    }
  }, [route, navigate]);

  // Live search effect
  useEffect(() => {
    if (route.page !== 'search') return;
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (searchType !== 'all') params.set('type', searchType);
    if (searchGenre) params.set('genre', searchGenre);
    if (searchYear) params.set('year', searchYear);
    const timer = window.setTimeout(() => {
      apiRequest<{ results: { movies: Movie[]; series: Series[] } }>(`/api/search?${params.toString()}`)
        .then((r) => setSearchResults(r.results))
        .catch(() => {});
    }, 180);
    return () => window.clearTimeout(timer);
  }, [route.page, searchQuery, searchType, searchGenre, searchYear]);

  const featuredItems = [
    ...movies.filter((m) => m.is_featured),
    ...seriesList.filter((s) => s.is_featured),
  ];
  const heroItem = featuredItems[heroIdx % Math.max(1, featuredItems.length)];

  const isFavorited = (contentType: 'movie' | 'series', id: number) =>
    favorites.some((f) => f.content_type === contentType && f.content_id === id);

  const handleToggleFavorite = async (contentType: 'movie' | 'series', id: number) => {
    if (!user) {
      setAuthModal('login');
      return;
    }
    await apiRequest('/api/favorites', {
      method: 'POST',
      body: JSON.stringify({ content_type: contentType, content_id: id }),
    });
    loadMemberData();
  };

  const handlePlayMovie = (movie: Movie, resumeSeconds = 0) => {
    setPlayerMedia({
      contentType: 'movie',
      contentId: movie.id,
      title: pick(lang, movie.title_en, movie.title_ar),
      subtitle: `${movie.release_year} · ${movie.duration_minutes} ${t.minutes}`,
      posterUrl: movie.backdrop_url || movie.poster_url,
      durationMinutes: movie.duration_minutes,
      sources: movie.sources || [],
      subtitles: movie.subtitles || [],
      initialProgressSeconds: resumeSeconds,
    });
  };

  const handlePlayEpisodeById = async (episodeId: number, resumeSeconds = 0) => {
    const res = await apiRequest<{
      episode: Episode;
      next_episode: any;
      prev_episode: any;
    }>(`/api/episodes/${episodeId}`);
    const ep = res.episode;
    setPlayerMedia({
      contentType: 'episode',
      contentId: ep.id,
      seriesId: ep.series_id,
      title: ep.series ? pick(lang, ep.series.title_en, ep.series.title_ar) : pick(lang, ep.title_en, ep.title_ar),
      subtitle: `S${ep.season?.season_number || 1} E${ep.episode_number} · ${pick(lang, ep.title_en, ep.title_ar)}`,
      posterUrl: ep.still_url || ep.series?.backdrop_url || ep.series?.poster_url,
      durationMinutes: ep.duration_minutes,
      sources: ep.sources || [],
      subtitles: ep.subtitles || [],
      initialProgressSeconds: resumeSeconds,
      nextEpisode: res.next_episode,
      prevEpisode: res.prev_episode,
    });
  };

  const handleSignOut = async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    setFavorites([]);
    setHistory([]);
    setContinueWatching([]);
    setAccountMenuOpen(false);
    if (route.page === 'admin' || route.page === 'profile' || route.page === 'favorites' || route.page === 'history') {
      navigate('/');
    }
  };

  const handleOpenAdmin = () => {
    if (!user) {
      apiRequest<{ needs_first_run_setup: boolean }>('/api/auth/setup-status')
        .then((s) => setAuthModal(s.needs_first_run_setup ? 'claim' : 'login'))
        .catch(() => setAuthModal('login'));
      return;
    }
    if (user.role !== 'admin' && user.role !== 'editor') {
      setAuthModal('login');
      return;
    }
    navigate('/admin');
  };

  // Dedicated full-screen views
  if (route.page === 'install') {
    return (
      <InstallerWizard
        lang={lang}
        onLangChange={setLang}
        onComplete={(u) => {
          if (u) setUser(u);
          loadCatalog();
        }}
        onExit={() => navigate('/')}
      />
    );
  }

  if (route.page === 'admin') {
    if (!user || (user.role !== 'admin' && user.role !== 'editor')) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090B] px-6 text-center">
          <h1 className="font-display text-2xl font-semibold text-white">Administrator Access Required</h1>
          <p className="mt-2 max-w-md text-sm text-zinc-400">
            Sign in with an administrator account or claim the first-run administrator password to open the CMS console.
          </p>
          <div className="mt-6 flex gap-3">
            <button
              type="button"
              onClick={handleOpenAdmin}
              className="rounded-lg bg-[#E89D24] px-5 py-2.5 text-sm font-semibold text-[#09090B]"
            >
              Sign In / Admin Setup
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="rounded-lg border border-white/15 px-5 py-2.5 text-sm text-zinc-200"
            >
              Back Home
            </button>
          </div>
          {authModal ? (
            <AuthModal
              lang={lang}
              initialMode={authModal}
              onClose={() => setAuthModal(null)}
              onSuccess={(u) => {
                setUser(u);
                setAuthModal(null);
                loadMemberData();
              }}
            />
          ) : null}
        </div>
      );
    }
    return (
      <AdminDashboard
        user={user}
        lang={lang}
        onExit={() => navigate('/')}
        onCatalogChanged={loadCatalog}
      />
    );
  }

  const renderPosterCard = (item: Movie | Series) => {
    const title = pick(lang, item.title_en, item.title_ar);
    const meta =
      item.content_type === 'movie'
        ? `${item.release_year} · ${item.duration_minutes} ${t.minutes}`
        : `${item.release_year} · ${item.season_count} ${t.seasons}`;

    return (
      <button
        key={`${item.content_type}-${item.id}`}
        type="button"
        onClick={() => navigate(item.content_type === 'movie' ? `/movie/${item.slug}` : `/series/${item.slug}`)}
        className="group text-start focus-visible:outline-none"
      >
        <MediaPoster
          src={item.poster_url}
          alt={title}
          title={title}
          year={item.release_year}
          palette={item.poster_palette}
          className="rounded-lg ring-1 ring-white/5 transition group-hover:ring-[#E89D24]/60"
        />
        <h3 className="mt-2.5 truncate text-sm font-medium text-zinc-100 transition group-hover:text-[#E89D24]">
          {title}
        </h3>
        <p className="mt-0.5 text-xs text-zinc-400">{meta}</p>
      </button>
    );
  };

  const filteredByGenre = (items: (Movie | Series)[]) => {
    if (!selectedGenreSlug) return items;
    return items.filter((item) => item.genres.some((g) => g.slug === selectedGenreSlug));
  };

  return (
    <div className="zellige-surface min-h-screen text-[#F4F4F5] flex flex-col">
      {/* Top Bar Contract: strictly 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 h-16 border-b border-white/[0.08] bg-[#09090C]/92 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-8 px-5 md:px-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex items-center gap-2 font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <ZelligeStarMark className="h-4 w-4" />
            <span>{t.brand}</span>
          </button>

          {/* Zone 2: 5 Concise Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-300">
            <button
              type="button"
              onClick={() => navigate('/movies')}
              className={`whitespace-nowrap shrink-0 transition hover:text-white ${route.page === 'movies' ? 'text-white underline decoration-[#E89D24] underline-offset-8' : ''}`}
            >
              {t.navMovies}
            </button>
            <button
              type="button"
              onClick={() => navigate('/series')}
              className={`whitespace-nowrap shrink-0 transition hover:text-white ${route.page === 'series' ? 'text-white underline decoration-[#E89D24] underline-offset-8' : ''}`}
            >
              {t.navSeries}
            </button>
            <button
              type="button"
              onClick={() => navigate('/genres')}
              className={`whitespace-nowrap shrink-0 transition hover:text-white ${route.page === 'genres' ? 'text-white underline decoration-[#E89D24] underline-offset-8' : ''}`}
            >
              {t.navGenres}
            </button>
            <button
              type="button"
              onClick={() => navigate('/search')}
              className={`whitespace-nowrap shrink-0 transition hover:text-white ${route.page === 'search' ? 'text-white underline decoration-[#E89D24] underline-offset-8' : ''}`}
            >
              {t.navSearch}
            </button>
            <button
              type="button"
              onClick={handleOpenAdmin}
              className="whitespace-nowrap shrink-0 transition hover:text-white"
            >
              {t.navAdmin}
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action (+ Mobile menu icon) */}
          <div className="relative flex items-center gap-3 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => setAccountMenuOpen((o) => !o)}
                className="flex items-center gap-2 rounded-lg bg-[#18181D] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#23232A]"
              >
                <UserIcon className="h-3.5 w-3.5 text-[#E89D24]" />
                <span className="max-w-[110px] truncate">{user.full_name}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModal('login')}
                className="rounded-lg bg-[#E89D24] px-4 py-2 text-xs font-semibold text-[#09090B] whitespace-nowrap shrink-0 transition hover:bg-[#F3AE3B]"
              >
                {t.navSignIn}
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-200 hover:bg-white/10 md:hidden"
              aria-label="Toggle menu"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>

            {accountMenuOpen && user ? (
              <div className="absolute end-0 top-12 w-52 rounded-xl border border-white/10 bg-[#121216] p-1.5 shadow-2xl">
                <button type="button" onClick={() => navigate('/profile')} className="block w-full rounded-lg px-3 py-2 text-start text-xs text-zinc-200 hover:bg-white/10">{t.profile}</button>
                <button type="button" onClick={() => navigate('/favorites')} className="block w-full rounded-lg px-3 py-2 text-start text-xs text-zinc-200 hover:bg-white/10">{t.favorites}</button>
                <button type="button" onClick={() => navigate('/history')} className="block w-full rounded-lg px-3 py-2 text-start text-xs text-zinc-200 hover:bg-white/10">{t.watchHistory}</button>
                <button type="button" onClick={() => setLang((l) => (l === 'en' ? 'ar' : 'en'))} className="block w-full rounded-lg px-3 py-2 text-start text-xs text-zinc-200 hover:bg-white/10">
                  {lang === 'en' ? 'العربية (RTL)' : 'English (LTR)'}
                </button>
                {(user.role === 'admin' || user.role === 'editor') ? (
                  <button type="button" onClick={() => navigate('/admin')} className="block w-full rounded-lg px-3 py-2 text-start text-xs text-[#E89D24] hover:bg-white/10">{t.adminConsole}</button>
                ) : null}
                <div className="my-1 border-t border-white/10" />
                <button type="button" onClick={handleSignOut} className="block w-full rounded-lg px-3 py-2 text-start text-xs text-red-400 hover:bg-white/10">{t.signOut}</button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen ? (
          <div className="border-b border-white/10 bg-[#0D0D10] px-5 py-4 md:hidden">
            <nav className="flex flex-col gap-3 text-sm text-zinc-200">
              <button type="button" onClick={() => navigate('/movies')} className="text-start py-1">{t.navMovies}</button>
              <button type="button" onClick={() => navigate('/series')} className="text-start py-1">{t.navSeries}</button>
              <button type="button" onClick={() => navigate('/genres')} className="text-start py-1">{t.navGenres}</button>
              <button type="button" onClick={() => navigate('/search')} className="text-start py-1">{t.navSearch}</button>
              <button type="button" onClick={handleOpenAdmin} className="text-start py-1">{t.navAdmin}</button>
              <button type="button" onClick={() => navigate('/install')} className="text-start py-1 text-zinc-400">{t.setupWizard}</button>
              <button
                type="button"
                onClick={() => {
                  setLang((l) => (l === 'en' ? 'ar' : 'en'));
                  setMobileMenuOpen(false);
                }}
                className="text-start py-1 text-[#E89D24]"
              >
                {lang === 'en' ? 'العربية (RTL)' : 'English (LTR)'}
              </button>
            </nav>
          </div>
        ) : null}
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {route.page === 'home' ? (
          <>
            {/* Featured Hero Showcase */}
            {loading ? (
              <div className="skeleton-block h-[540px] w-full" />
            ) : heroItem ? (
              <section className="relative h-[540px] w-full overflow-hidden md:h-[620px]">
                <img
                  src={heroItem.backdrop_url || heroItem.poster_url}
                  alt={pick(lang, heroItem.title_en, heroItem.title_ar)}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/55 to-[#09090B]/20" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#09090B]/90 via-[#09090B]/45 to-transparent rtl:bg-gradient-to-l" />

                <div className="absolute inset-x-0 bottom-0 mx-auto max-w-7xl px-5 pb-14 md:px-8">
                  <div className="max-w-xl">
                    <p className="mb-3 text-xs font-medium text-[#E89D24]">
                      {t.featured} · {heroItem.release_year}
                    </p>
                    <h1 className="font-display text-4xl font-semibold tracking-tight text-white md:text-6xl">
                      {pick(lang, heroItem.title_en, heroItem.title_ar)}
                    </h1>
                    <p className="mt-4 line-clamp-3 text-sm leading-relaxed text-zinc-200 md:text-base">
                      {pick(lang, heroItem.synopsis_en, heroItem.synopsis_ar)}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-zinc-300">
                      <span>{heroItem.age_rating}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {heroItem.content_type === 'movie'
                          ? `${heroItem.duration_minutes} ${t.minutes}`
                          : `${heroItem.season_count} ${t.seasons}`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{heroItem.genres.slice(0, 3).map((g) => pick(lang, g.name_en, g.name_ar)).join(' / ')}</span>
                    </div>

                    <div className="mt-7 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (heroItem.content_type === 'movie') {
                            handlePlayMovie(heroItem);
                          } else {
                            navigate(`/series/${heroItem.slug}`);
                          }
                        }}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#E89D24] px-6 py-3 text-sm font-semibold text-[#09090B] transition hover:bg-[#F3AE3B]"
                      >
                        <Play className="h-4 w-4" fill="currentColor" />
                        <span>{t.watchNow}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            heroItem.content_type === 'movie'
                              ? `/movie/${heroItem.slug}`
                              : `/series/${heroItem.slug}`
                          )
                        }
                        className="rounded-lg border border-white/20 bg-black/30 px-5 py-3 text-sm font-medium text-white backdrop-blur-sm transition hover:bg-white/10"
                      >
                        {t.moreDetails}
                      </button>
                    </div>
                  </div>

                  {/* Hero Carousel Controls */}
                  {featuredItems.length > 1 ? (
                    <div className="mt-8 flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setHeroIdx((i) => (i - 1 + featuredItems.length) % featuredItems.length)}
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white hover:bg-white/10"
                        aria-label="Previous featured title"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setHeroIdx((i) => (i + 1) % featuredItems.length)}
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white hover:bg-white/10"
                        aria-label="Next featured title"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                      <span className="font-mono-data text-xs text-zinc-400">
                        {String((heroIdx % featuredItems.length) + 1).padStart(2, '0')} / {String(featuredItems.length).padStart(2, '0')}
                      </span>
                    </div>
                  ) : null}
                </div>
              </section>
            ) : null}

            {/* Continue Watching (Signed-in viewers) */}
            {continueWatching.length > 0 ? (
              <section className="mx-auto max-w-7xl px-5 pt-12 md:px-8">
                <h2 className="mb-5 font-display text-xl font-semibold text-white">{t.continueWatching}</h2>
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
                  {continueWatching.slice(0, 4).map((h) => {
                    const pct = h.duration_seconds > 0 ? Math.min(100, (h.progress_seconds / h.duration_seconds) * 100) : 0;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => {
                          if (h.content_type === 'movie') {
                            const found = movies.find((m) => m.id === h.content_id);
                            if (found) handlePlayMovie(found, h.progress_seconds);
                          } else {
                            handlePlayEpisodeById(h.content_id, h.progress_seconds);
                          }
                        }}
                        className="group overflow-hidden rounded-lg border border-white/10 bg-[#121216] text-start"
                      >
                        <MediaPoster
                          src={h.item.backdrop_url || h.item.poster_url}
                          alt={pick(lang, h.item.title_en, h.item.title_ar)}
                          title={pick(lang, h.item.title_en, h.item.title_ar)}
                          palette={h.item.poster_palette}
                          aspect="backdrop"
                        />
                        <div className="h-1 w-full bg-white/10">
                          <div className="h-full bg-[#E89D24]" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="p-3.5">
                          <p className="truncate text-sm font-medium text-white group-hover:text-[#E89D24]">
                            {pick(lang, h.item.title_en, h.item.title_ar)}
                          </p>
                          <p className="mt-0.5 text-xs font-mono-data text-zinc-400">
                            {Math.round(pct)}% · {t.resumeFrom} {Math.floor(h.progress_seconds / 60)}m
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* Featured Films */}
            <section className="mx-auto max-w-7xl px-5 py-14 md:px-8">
              <div className="mb-6 flex items-baseline justify-between">
                <h2 className="font-display text-2xl font-semibold text-white">{t.latestMovies}</h2>
                <button
                  type="button"
                  onClick={() => navigate('/movies')}
                  className="text-xs font-medium text-[#E89D24] hover:underline"
                >
                  {t.navMovies}
                </button>
              </div>
              {loading ? (
                <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="skeleton-block aspect-[3/4] rounded-lg" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
                  {movies.slice(0, 6).map(renderPosterCard)}
                </div>
              )}
            </section>

            {/* Original Series */}
            <ZelligeSectionDivider className="mx-auto max-w-7xl px-5 md:px-8" />
            <section className="mx-auto max-w-7xl px-5 py-14 md:px-8">
              <div className="mb-6 flex items-baseline justify-between">
                <h2 className="font-display text-2xl font-semibold text-white">{t.trendingSeries}</h2>
                <button
                  type="button"
                  onClick={() => navigate('/series')}
                  className="text-xs font-medium text-[#E09F3E] hover:underline"
                >
                  {t.navSeries}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4">
                {seriesList.map(renderPosterCard)}
              </div>
            </section>

            {/* Browse by Genre */}
            <ZelligeSectionDivider className="mx-auto max-w-7xl px-5 md:px-8" />
            <section className="mx-auto max-w-7xl px-5 py-14 md:px-8">
              <h2 className="mb-5 font-display text-2xl font-semibold text-white">{t.browseByGenre}</h2>
              <div className="mb-8 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedGenreSlug('')}
                  className={`rounded-lg px-4 py-2 text-xs font-medium transition ${!selectedGenreSlug ? 'bg-[#E89D24] text-[#09090B]' : 'bg-[#121216] text-zinc-300 hover:bg-[#1F1F26]'}`}
                >
                  {t.allGenres}
                </button>
                {genres.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedGenreSlug(g.slug)}
                    className={`rounded-lg px-4 py-2 text-xs font-medium transition ${selectedGenreSlug === g.slug ? 'bg-[#E89D24] text-[#09090B]' : 'bg-[#121216] text-zinc-300 hover:bg-[#1F1F26]'}`}
                  >
                    {pick(lang, g.name_en, g.name_ar)}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
                {filteredByGenre([...movies, ...seriesList]).slice(0, 6).map(renderPosterCard)}
              </div>
            </section>
          </>
        ) : null}

        {route.page === 'movies' ? (
          <section className="mx-auto max-w-7xl px-5 py-12 md:px-8">
            <h1 className="mb-8 font-display text-3xl font-semibold text-white">{t.navMovies}</h1>
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
              {movies.map(renderPosterCard)}
            </div>
          </section>
        ) : null}

        {route.page === 'series' ? (
          <section className="mx-auto max-w-7xl px-5 py-12 md:px-8">
            <h1 className="mb-8 font-display text-3xl font-semibold text-white">{t.navSeries}</h1>
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4">
              {seriesList.map(renderPosterCard)}
            </div>
          </section>
        ) : null}

        {route.page === 'genres' ? (
          <section className="mx-auto max-w-7xl px-5 py-12 md:px-8">
            <h1 className="mb-6 font-display text-3xl font-semibold text-white">{t.navGenres}</h1>
            <div className="mb-8 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => navigate('/genres')}
                className={`rounded-lg px-4 py-2 text-xs font-medium ${!selectedGenreSlug ? 'bg-[#E89D24] text-[#09090B]' : 'bg-[#121216] text-zinc-300'}`}
              >
                {t.allGenres}
              </button>
              {genres.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => navigate(`/genres/${g.slug}`)}
                  className={`rounded-lg px-4 py-2 text-xs font-medium ${selectedGenreSlug === g.slug ? 'bg-[#E89D24] text-[#09090B]' : 'bg-[#121216] text-zinc-300'}`}
                >
                  {pick(lang, g.name_en, g.name_ar)}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
              {filteredByGenre([...movies, ...seriesList]).map(renderPosterCard)}
            </div>
          </section>
        ) : null}

        {route.page === 'search' ? (
          <section className="mx-auto max-w-7xl px-5 py-12 md:px-8">
            <h1 className="mb-6 font-display text-3xl font-semibold text-white">{t.navSearch}</h1>
            <div className="mb-8 flex flex-col gap-3 md:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.searchPlaceholder}
                  className="w-full rounded-lg border border-white/10 bg-[#121216] py-3 ps-10 pe-4 text-sm text-white placeholder-zinc-500 focus:border-[#E89D24] focus:outline-none"
                />
              </div>
              <select
                value={searchType}
                onChange={(e) => setSearchType(e.target.value as any)}
                className="rounded-lg border border-white/10 bg-[#121216] px-4 py-3 text-sm text-white"
              >
                <option value="all">{t.allTypes}</option>
                <option value="movie">{t.navMovies}</option>
                <option value="series">{t.navSeries}</option>
              </select>
              <select
                value={searchGenre}
                onChange={(e) => setSearchGenre(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#121216] px-4 py-3 text-sm text-white"
              >
                <option value="">{t.allGenres}</option>
                {genres.map((g) => (
                  <option key={g.id} value={g.slug}>{pick(lang, g.name_en, g.name_ar)}</option>
                ))}
              </select>
              <select
                value={searchYear}
                onChange={(e) => setSearchYear(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#121216] px-4 py-3 text-sm text-white"
              >
                <option value="">{t.allYears}</option>
                <option value="2026">2026</option>
                <option value="2025">2025</option>
                <option value="2024">2024</option>
              </select>
            </div>
            {searchResults ? (
              searchResults.movies.length + searchResults.series.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-[#121216] p-12 text-center">
                  <p className="text-sm text-zinc-400">{t.noResults}</p>
                  <button
                    type="button"
                    onClick={() => { setSearchQuery(''); setSearchGenre(''); setSearchYear(''); setSearchType('all'); }}
                    className="mt-4 rounded-lg border border-white/15 px-4 py-2 text-xs text-white"
                  >
                    {t.clearFilters}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
                  {[...searchResults.movies, ...searchResults.series].map(renderPosterCard)}
                </div>
              )
            ) : null}
          </section>
        ) : null}

        {route.page === 'movie' && activeMovie ? (
          <MovieDetailView
            movie={activeMovie}
            related={relatedMovies}
            lang={lang}
            isFavorited={isFavorited('movie', activeMovie.id)}
            onBack={() => navigate('/movies')}
            onPlay={(m) => handlePlayMovie(m)}
            onToggleFavorite={handleToggleFavorite}
            onOpenMovie={(slug) => navigate(`/movie/${slug}`)}
          />
        ) : null}

        {route.page === 'series-detail' && activeSeries ? (
          <SeriesDetailView
            series={activeSeries}
            lang={lang}
            isFavorited={isFavorited('series', activeSeries.id)}
            onBack={() => navigate('/series')}
            onPlayEpisode={(ep) => handlePlayEpisodeById(ep.id)}
            onToggleFavorite={handleToggleFavorite}
          />
        ) : null}

        {route.page === 'favorites' ? (
          <section className="mx-auto max-w-7xl px-5 py-12 md:px-8">
            <h1 className="mb-8 font-display text-3xl font-semibold text-white">{t.favorites}</h1>
            {!user ? (
              <button type="button" onClick={() => setAuthModal('login')} className="rounded-lg bg-[#E89D24] px-5 py-2.5 text-sm font-semibold text-[#09090B]">
                {t.navSignIn}
              </button>
            ) : favorites.length === 0 ? (
              <p className="text-sm text-zinc-400">No saved titles yet.</p>
            ) : (
              <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
                {favorites.map((f) => renderPosterCard(f.item))}
              </div>
            )}
          </section>
        ) : null}

        {route.page === 'history' ? (
          <section className="mx-auto max-w-5xl px-5 py-12 md:px-8">
            <h1 className="mb-8 font-display text-3xl font-semibold text-white">{t.watchHistory}</h1>
            {!user ? (
              <button type="button" onClick={() => setAuthModal('login')} className="rounded-lg bg-[#E89D24] px-5 py-2.5 text-sm font-semibold text-[#09090B]">
                {t.navSignIn}
              </button>
            ) : history.length === 0 ? (
              <p className="text-sm text-zinc-400">Your watch history will appear here as you stream.</p>
            ) : (
              <div className="divide-y divide-white/10 border-y border-white/10">
                {history.map((h) => (
                  <div key={h.id} className="flex items-center justify-between gap-4 py-4">
                    <div>
                      <p className="text-sm font-medium text-white">{pick(lang, h.item.title_en, h.item.title_ar)}</p>
                      <p className="text-xs font-mono-data text-zinc-400">
                        {Math.floor(h.progress_seconds / 60)}m / {Math.floor((h.duration_seconds || 60) / 60)}m · {h.completed ? 'Completed' : 'In progress'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/history/${h.id}`, { method: 'DELETE' });
                        loadMemberData();
                      }}
                      className="text-xs text-zinc-400 hover:text-red-400"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {route.page === 'profile' ? (
          <section className="mx-auto max-w-xl px-5 py-12 md:px-8">
            <h1 className="mb-6 font-display text-3xl font-semibold text-white">{t.profile}</h1>
            {!user ? (
              <button type="button" onClick={() => setAuthModal('login')} className="rounded-lg bg-[#E89D24] px-5 py-2.5 text-sm font-semibold text-[#09090B]">
                {t.navSignIn}
              </button>
            ) : (
              <form
                onSubmit={async (e: FormEvent<HTMLFormElement>) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  const r = await apiRequest<{ user: User }>('/api/profile', {
                    method: 'PATCH',
                    body: JSON.stringify({
                      full_name: fd.get('full_name'),
                      bio: fd.get('bio'),
                      preferred_lang: fd.get('preferred_lang'),
                    }),
                  });
                  setUser(r.user);
                  setLang(r.user.preferred_lang);
                  setProfileSaved('Profile updated.');
                }}
                className="space-y-4 rounded-xl border border-white/10 bg-[#121216] p-6"
              >
                <p className="text-xs text-zinc-400">{user.email} · {user.role}</p>
                <input name="full_name" defaultValue={user.full_name} className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white" />
                <textarea name="bio" defaultValue={user.bio} rows={3} placeholder="Short bio" className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white" />
                <select name="preferred_lang" defaultValue={user.preferred_lang} className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white">
                  <option value="en">English (LTR)</option>
                  <option value="ar">العربية (RTL)</option>
                </select>
                {profileSaved ? <p className="text-xs text-emerald-400">{profileSaved}</p> : null}
                <button type="submit" className="rounded-lg bg-[#E89D24] px-5 py-2.5 text-sm font-semibold text-[#09090B]">
                  Save Changes
                </button>
              </form>
            )}
          </section>
        ) : null}

        {route.page === 'contact' ? (
          <section className="mx-auto max-w-xl px-5 py-12 md:px-8">
            <h1 className="mb-2 font-display text-3xl font-semibold text-white">{t.contactUs}</h1>
            <p className="mb-8 text-sm text-zinc-400">Licensing inquiries, support requests, or catalog feedback.</p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiRequest('/api/contact', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: contactState.name,
                      email: contactState.email,
                      subject: contactState.subject,
                      message: contactState.message,
                    }),
                  });
                  setContactState({ name: '', email: '', subject: '', message: '', status: 'Message sent successfully.' });
                } catch (err) {
                  setContactState((s) => ({ ...s, status: err instanceof Error ? err.message : 'Unable to send message.' }));
                }
              }}
              className="space-y-4 rounded-xl border border-white/10 bg-[#121216] p-6"
            >
              <input required placeholder="Your name" value={contactState.name} onChange={(e) => setContactState({ ...contactState, name: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white" />
              <input required type="email" placeholder="you@example.com" value={contactState.email} onChange={(e) => setContactState({ ...contactState, email: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white" />
              <input required placeholder="Subject" value={contactState.subject} onChange={(e) => setContactState({ ...contactState, subject: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white" />
              <textarea required minLength={10} rows={4} placeholder="Message" value={contactState.message} onChange={(e) => setContactState({ ...contactState, message: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white" />
              {contactState.status ? <p className="text-xs text-[#E89D24]">{contactState.status}</p> : null}
              <button type="submit" className="rounded-lg bg-[#E89D24] px-5 py-2.5 text-sm font-semibold text-[#09090B]">
                Send Message
              </button>
            </form>
          </section>
        ) : null}

        {route.page === 'not-found' ? (
          <section className="flex flex-col items-center justify-center px-6 py-28 text-center">
            <p className="font-mono-data text-sm text-[#E89D24]">404</p>
            <h1 className="mt-2 font-display text-4xl font-semibold text-white">{t.pageNotFound}</h1>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="mt-7 rounded-lg bg-[#E89D24] px-6 py-2.5 text-sm font-semibold text-[#09090B]"
            >
              {t.backHome}
            </button>
          </section>
        ) : null}
      </main>

      {/* Footer */}
      <footer className="relative overflow-hidden border-t border-white/[0.08] bg-[#09090C]">
        <ZelligeBackdrop className="opacity-[0.03]" />
        <div className="relative z-10 mx-auto grid max-w-7xl gap-8 px-5 py-12 text-sm md:grid-cols-4 md:px-8">
          <div>
            <p className="font-display text-base font-bold text-white">{t.brand}</p>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">{t.footerTagline}</p>
            <button
              type="button"
              onClick={() => setLang((l) => (l === 'en' ? 'ar' : 'en'))}
              className="mt-4 inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/10"
            >
              <Globe className="h-3.5 w-3.5 text-[#E89D24]" />
              <span>{lang === 'en' ? 'العربية (RTL)' : 'English (LTR)'}</span>
            </button>
          </div>
          <div>
            <p className="mb-3 text-xs font-medium text-zinc-400">{t.footerExplore}</p>
            <ul className="space-y-2 text-xs text-zinc-300">
              <li><button type="button" onClick={() => navigate('/movies')} className="hover:text-white">{t.navMovies}</button></li>
              <li><button type="button" onClick={() => navigate('/series')} className="hover:text-white">{t.navSeries}</button></li>
              <li><button type="button" onClick={() => navigate('/genres')} className="hover:text-white">{t.navGenres}</button></li>
              <li><button type="button" onClick={() => navigate('/search')} className="hover:text-white">{t.navSearch}</button></li>
            </ul>
          </div>
          <div>
            <p className="mb-3 text-xs font-medium text-zinc-400">{t.footerAccount}</p>
            <ul className="space-y-2 text-xs text-zinc-300">
              <li><button type="button" onClick={() => navigate('/profile')} className="hover:text-white">{t.profile}</button></li>
              <li><button type="button" onClick={() => navigate('/favorites')} className="hover:text-white">{t.favorites}</button></li>
              <li><button type="button" onClick={() => navigate('/history')} className="hover:text-white">{t.watchHistory}</button></li>
              <li><button type="button" onClick={() => navigate('/contact')} className="hover:text-white">{t.contactUs}</button></li>
            </ul>
          </div>
          <div>
            <p className="mb-3 text-xs font-medium text-zinc-400">{t.footerSystem}</p>
            <ul className="space-y-2 text-xs text-zinc-300">
              <li><button type="button" onClick={handleOpenAdmin} className="hover:text-white">{t.adminConsole}</button></li>
              <li><button type="button" onClick={() => navigate('/install')} className="hover:text-white">{t.setupWizard}</button></li>
              <li><a href="/sitemap.xml" target="_blank" rel="noreferrer" className="hover:text-white">Sitemap XML</a></li>
              <li><a href="/robots.txt" target="_blank" rel="noreferrer" className="hover:text-white">Robots.txt</a></li>
            </ul>
          </div>
        </div>
        <div className="border-t border-white/[0.06] py-5 text-center text-xs text-zinc-500">
          © {new Date().getFullYear()} {t.rights}
        </div>
      </footer>

      {/* Video Player Overlay */}
      {playerMedia ? (
        <VideoPlayer
          media={playerMedia}
          lang={lang}
          isSignedIn={Boolean(user)}
          onClose={() => {
            setPlayerMedia(null);
            if (user) loadMemberData();
          }}
          onSelectEpisode={(epId) => handlePlayEpisodeById(epId)}
        />
      ) : null}

      {/* Auth Modal */}
      {authModal ? (
        <AuthModal
          lang={lang}
          initialMode={authModal}
          onClose={() => setAuthModal(null)}
          onSuccess={(u) => {
            setUser(u);
            setAuthModal(null);
            loadMemberData();
          }}
        />
      ) : null}
    </div>
  );
}
