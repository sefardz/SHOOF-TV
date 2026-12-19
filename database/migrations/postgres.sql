-- SHOOF LIVE Unified Schema Reference (PostgreSQL 15+)
CREATE TABLE IF NOT EXISTS migrations (
  id SERIAL PRIMARY KEY,
  version VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  name VARCHAR(32) NOT NULL UNIQUE,
  label_en VARCHAR(80) NOT NULL,
  label_ar VARCHAR(80) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permissions (
  id SERIAL PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  label_en VARCHAR(80) NOT NULL,
  label_ar VARCHAR(80) NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  username VARCHAR(80) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  password_hash TEXT NOT NULL,
  role_id INT NOT NULL REFERENCES roles(id),
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'pending')),
  preferred_lang VARCHAR(2) NOT NULL DEFAULT 'en' CHECK (preferred_lang IN ('en', 'ar')),
  avatar_color VARCHAR(16) NOT NULL DEFAULT '#E89D24',
  bio TEXT NOT NULL DEFAULT '',
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  name_en VARCHAR(100) NOT NULL,
  name_ar VARCHAR(100) NOT NULL,
  description_en TEXT NOT NULL DEFAULT '',
  description_ar TEXT NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS genres (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  name_en VARCHAR(80) NOT NULL,
  name_ar VARCHAR(80) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS actors (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(120) NOT NULL UNIQUE,
  name_en VARCHAR(120) NOT NULL,
  name_ar VARCHAR(120) NOT NULL,
  bio_en TEXT NOT NULL DEFAULT '',
  bio_ar TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS directors (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(120) NOT NULL UNIQUE,
  name_en VARCHAR(120) NOT NULL,
  name_ar VARCHAR(120) NOT NULL,
  bio_en TEXT NOT NULL DEFAULT '',
  bio_ar TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS movies (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(160) NOT NULL UNIQUE,
  title_en VARCHAR(160) NOT NULL,
  title_ar VARCHAR(160) NOT NULL,
  synopsis_en TEXT NOT NULL,
  synopsis_ar TEXT NOT NULL,
  release_year INT NOT NULL,
  duration_minutes INT NOT NULL,
  age_rating VARCHAR(16) NOT NULL DEFAULT 'PG-13',
  country VARCHAR(80) NOT NULL DEFAULT 'International',
  language_code VARCHAR(8) NOT NULL DEFAULT 'en',
  poster_url TEXT NOT NULL DEFAULT '',
  backdrop_url TEXT NOT NULL DEFAULT '',
  category_id INT REFERENCES categories(id) ON DELETE SET NULL,
  director_id INT REFERENCES directors(id) ON DELETE SET NULL,
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  views_count BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS series (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(160) NOT NULL UNIQUE,
  title_en VARCHAR(160) NOT NULL,
  title_ar VARCHAR(160) NOT NULL,
  synopsis_en TEXT NOT NULL,
  synopsis_ar TEXT NOT NULL,
  release_year INT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'ongoing' CHECK (status IN ('ongoing', 'completed', 'upcoming')),
  age_rating VARCHAR(16) NOT NULL DEFAULT 'TV-14',
  country VARCHAR(80) NOT NULL DEFAULT 'International',
  language_code VARCHAR(8) NOT NULL DEFAULT 'en',
  poster_url TEXT NOT NULL DEFAULT '',
  backdrop_url TEXT NOT NULL DEFAULT '',
  category_id INT REFERENCES categories(id) ON DELETE SET NULL,
  director_id INT REFERENCES directors(id) ON DELETE SET NULL,
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  views_count BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS seasons (
  id SERIAL PRIMARY KEY,
  series_id INT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  season_number INT NOT NULL,
  title_en VARCHAR(140) NOT NULL,
  title_ar VARCHAR(140) NOT NULL,
  release_year INT,
  UNIQUE (series_id, season_number)
);

CREATE TABLE IF NOT EXISTS episodes (
  id SERIAL PRIMARY KEY,
  series_id INT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  season_id INT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  episode_number INT NOT NULL,
  slug VARCHAR(180) NOT NULL UNIQUE,
  title_en VARCHAR(160) NOT NULL,
  title_ar VARCHAR(160) NOT NULL,
  synopsis_en TEXT NOT NULL DEFAULT '',
  synopsis_ar TEXT NOT NULL DEFAULT '',
  duration_minutes INT NOT NULL DEFAULT 42,
  still_url TEXT NOT NULL DEFAULT '',
  views_count BIGINT NOT NULL DEFAULT 0,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (season_id, episode_number)
);

CREATE TABLE IF NOT EXISTS movie_cast (
  id SERIAL PRIMARY KEY,
  content_type VARCHAR(16) NOT NULL CHECK (content_type IN ('movie', 'series')),
  content_id INT NOT NULL,
  actor_id INT NOT NULL REFERENCES actors(id) ON DELETE CASCADE,
  character_name VARCHAR(120) NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS video_sources (
  id SERIAL PRIMARY KEY,
  content_type VARCHAR(16) NOT NULL CHECK (content_type IN ('movie', 'episode')),
  content_id INT NOT NULL,
  label VARCHAR(80) NOT NULL,
  quality VARCHAR(16) NOT NULL DEFAULT '1080p',
  source_type VARCHAR(16) NOT NULL DEFAULT 'mp4',
  source_url TEXT NOT NULL,
  license_note TEXT NOT NULL DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subtitles (
  id SERIAL PRIMARY KEY,
  content_type VARCHAR(16) NOT NULL CHECK (content_type IN ('movie', 'episode')),
  content_id INT NOT NULL,
  language_code VARCHAR(12) NOT NULL,
  label VARCHAR(60) NOT NULL,
  vtt_content TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS favorites (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_type VARCHAR(16) NOT NULL CHECK (content_type IN ('movie', 'series')),
  content_id INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, content_type, content_id)
);

CREATE TABLE IF NOT EXISTS watch_history (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_type VARCHAR(16) NOT NULL CHECK (content_type IN ('movie', 'episode')),
  content_id INT NOT NULL,
  series_id INT,
  progress_seconds INT NOT NULL DEFAULT 0,
  duration_seconds INT NOT NULL DEFAULT 0,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, content_type, content_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT NOT NULL,
  group_name VARCHAR(40) NOT NULL DEFAULT 'general',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  actor_id INT,
  actor_email VARCHAR(190) DEFAULT '',
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(60) DEFAULT '',
  details TEXT DEFAULT '',
  ip_address VARCHAR(64) DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
