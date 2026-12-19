export type Lang = 'en' | 'ar';

export interface Genre {
  id: number;
  slug: string;
  name_en: string;
  name_ar: string;
}

export interface Category {
  id: number;
  slug: string;
  name_en: string;
  name_ar: string;
  description_en?: string;
  description_ar?: string;
}

export interface Person {
  id?: number;
  actor_id?: number;
  slug?: string;
  name_en: string;
  name_ar: string;
  character_name?: string;
}

export interface VideoSource {
  id: number;
  label: string;
  quality: string;
  source_type: 'mp4' | 'hls' | 'webm' | 'demo';
  source_url: string;
  license_note?: string;
  is_default?: number | boolean;
}

export interface SubtitleTrack {
  id: number;
  language_code: string;
  label: string;
  url: string;
  is_default?: number | boolean;
}

export interface Movie {
  id: number;
  content_type: 'movie';
  slug: string;
  title_en: string;
  title_ar: string;
  synopsis_en: string;
  synopsis_ar: string;
  release_year: number;
  duration_minutes: number;
  age_rating: string;
  country: string;
  language_code: string;
  poster_url: string;
  backdrop_url: string;
  poster_palette: string;
  is_featured: boolean;
  is_published: boolean;
  views_count: number;
  genres: Genre[];
  category: Category | null;
  director: Person | null;
  cast: Person[];
  sources: VideoSource[];
  subtitles: SubtitleTrack[];
}

export interface Episode {
  id: number;
  series_id: number;
  season_id: number;
  episode_number: number;
  slug: string;
  title_en: string;
  title_ar: string;
  synopsis_en: string;
  synopsis_ar: string;
  duration_minutes: number;
  still_url?: string;
  air_date?: string;
  views_count?: number;
  sources?: VideoSource[];
  subtitles?: SubtitleTrack[];
  season_number?: number;
  series?: {
    id: number;
    slug: string;
    title_en: string;
    title_ar: string;
    backdrop_url: string;
    poster_url: string;
  };
  season?: {
    id: number;
    season_number: number;
    title_en: string;
    title_ar: string;
  };
}

export interface Season {
  id: number;
  series_id: number;
  season_number: number;
  title_en: string;
  title_ar: string;
  release_year?: number;
  episodes: Episode[];
}

export interface Series {
  id: number;
  content_type: 'series';
  slug: string;
  title_en: string;
  title_ar: string;
  synopsis_en: string;
  synopsis_ar: string;
  release_year: number;
  status: 'ongoing' | 'completed' | 'upcoming';
  age_rating: string;
  country: string;
  language_code: string;
  poster_url: string;
  backdrop_url: string;
  poster_palette: string;
  is_featured: boolean;
  is_published: boolean;
  views_count: number;
  season_count: number;
  episode_count: number;
  genres: Genre[];
  category: Category | null;
  director: Person | null;
  cast: Person[];
  seasons?: Season[];
}

export interface User {
  id: number;
  email: string;
  username: string;
  full_name: string;
  role: 'admin' | 'editor' | 'viewer' | string;
  status: string;
  preferred_lang: Lang;
  avatar_color: string;
  bio: string;
}

export interface WatchHistoryItem {
  id: number;
  content_type: 'movie' | 'episode';
  content_id: number;
  series_id: number | null;
  progress_seconds: number;
  duration_seconds: number;
  completed: boolean;
  updated_at: string;
  item: {
    id: number;
    slug: string;
    title_en: string;
    title_ar: string;
    poster_url: string;
    backdrop_url: string;
    poster_palette?: string;
    duration_minutes: number;
    series_slug?: string;
    series_title_en?: string;
    series_title_ar?: string;
    season_number?: number;
    episode_number?: number;
  };
}

export interface FavoriteRecord {
  id: number;
  content_type: 'movie' | 'series';
  content_id: number;
  created_at: string;
  item: Movie | Series;
}

export interface SiteSettings {
  site_name: string;
  site_tagline_en: string;
  site_tagline_ar: string;
  default_lang: Lang;
  rtl_enabled: boolean;
  seo_meta_title: string;
  seo_meta_description: string;
  player_autoplay: boolean;
  player_default_quality: string;
  player_resume_enabled: boolean;
  cms_version: string;
  cms_edition: string;
  db_driver: string;
}

export type AppRoute =
  | { page: 'home' }
  | { page: 'movies' }
  | { page: 'series' }
  | { page: 'genres'; genreSlug?: string }
  | { page: 'search' }
  | { page: 'movie'; slug: string }
  | { page: 'series-detail'; slug: string }
  | { page: 'profile' }
  | { page: 'favorites' }
  | { page: 'history' }
  | { page: 'contact' }
  | { page: 'admin' }
  | { page: 'install' }
  | { page: 'not-found' };
