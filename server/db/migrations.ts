import type { DatabaseAdapter } from './adapter.ts';

export interface Migration {
  version: string;
  name: string;
  up(db: DatabaseAdapter): void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: '001',
    name: 'initial_streaming_cms_schema',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS migrations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          version TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS roles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          label_en TEXT NOT NULL,
          label_ar TEXT NOT NULL,
          description TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS permissions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          label_en TEXT NOT NULL,
          label_ar TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS role_permissions (
          role_id INTEGER NOT NULL,
          permission_id INTEGER NOT NULL,
          PRIMARY KEY (role_id, permission_id),
          FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
          FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL UNIQUE,
          username TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role_id INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'pending')),
          preferred_lang TEXT NOT NULL DEFAULT 'en' CHECK (preferred_lang IN ('en', 'ar')),
          avatar_color TEXT NOT NULL DEFAULT '#E89D24',
          bio TEXT NOT NULL DEFAULT '',
          last_login_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (role_id) REFERENCES roles(id)
        );
        CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
        CREATE INDEX IF NOT EXISTS idx_users_role ON users(role_id);

        CREATE TABLE IF NOT EXISTS sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          user_agent TEXT DEFAULT '',
          ip_address TEXT DEFAULT '',
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);

        CREATE TABLE IF NOT EXISTS categories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          name_en TEXT NOT NULL,
          name_ar TEXT NOT NULL,
          description_en TEXT NOT NULL DEFAULT '',
          description_ar TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS genres (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          name_en TEXT NOT NULL,
          name_ar TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS actors (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          name_en TEXT NOT NULL,
          name_ar TEXT NOT NULL,
          bio_en TEXT NOT NULL DEFAULT '',
          bio_ar TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS directors (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          name_en TEXT NOT NULL,
          name_ar TEXT NOT NULL,
          bio_en TEXT NOT NULL DEFAULT '',
          bio_ar TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS movies (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          title_en TEXT NOT NULL,
          title_ar TEXT NOT NULL,
          synopsis_en TEXT NOT NULL,
          synopsis_ar TEXT NOT NULL,
          release_year INTEGER NOT NULL,
          duration_minutes INTEGER NOT NULL,
          age_rating TEXT NOT NULL DEFAULT 'PG-13',
          country TEXT NOT NULL DEFAULT 'International',
          language_code TEXT NOT NULL DEFAULT 'en',
          poster_url TEXT NOT NULL DEFAULT '',
          backdrop_url TEXT NOT NULL DEFAULT '',
          poster_palette TEXT NOT NULL DEFAULT '#18181D,#09090B,#E89D24',
          category_id INTEGER,
          director_id INTEGER,
          is_featured INTEGER NOT NULL DEFAULT 0,
          is_published INTEGER NOT NULL DEFAULT 1,
          views_count INTEGER NOT NULL DEFAULT 0,
          seo_title_en TEXT DEFAULT '',
          seo_title_ar TEXT DEFAULT '',
          seo_description_en TEXT DEFAULT '',
          seo_description_ar TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
          FOREIGN KEY (director_id) REFERENCES directors(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_movies_slug ON movies(slug);
        CREATE INDEX IF NOT EXISTS idx_movies_featured ON movies(is_featured, is_published);
        CREATE INDEX IF NOT EXISTS idx_movies_year ON movies(release_year);

        CREATE TABLE IF NOT EXISTS movie_genres (
          movie_id INTEGER NOT NULL,
          genre_id INTEGER NOT NULL,
          PRIMARY KEY (movie_id, genre_id),
          FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE CASCADE,
          FOREIGN KEY (genre_id) REFERENCES genres(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS series (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          title_en TEXT NOT NULL,
          title_ar TEXT NOT NULL,
          synopsis_en TEXT NOT NULL,
          synopsis_ar TEXT NOT NULL,
          release_year INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'ongoing' CHECK (status IN ('ongoing', 'completed', 'upcoming')),
          age_rating TEXT NOT NULL DEFAULT 'TV-14',
          country TEXT NOT NULL DEFAULT 'International',
          language_code TEXT NOT NULL DEFAULT 'en',
          poster_url TEXT NOT NULL DEFAULT '',
          backdrop_url TEXT NOT NULL DEFAULT '',
          poster_palette TEXT NOT NULL DEFAULT '#141A24,#09090B,#E89D24',
          category_id INTEGER,
          director_id INTEGER,
          is_featured INTEGER NOT NULL DEFAULT 0,
          is_published INTEGER NOT NULL DEFAULT 1,
          views_count INTEGER NOT NULL DEFAULT 0,
          seo_title_en TEXT DEFAULT '',
          seo_title_ar TEXT DEFAULT '',
          seo_description_en TEXT DEFAULT '',
          seo_description_ar TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
          FOREIGN KEY (director_id) REFERENCES directors(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_series_slug ON series(slug);
        CREATE INDEX IF NOT EXISTS idx_series_featured ON series(is_featured, is_published);

        CREATE TABLE IF NOT EXISTS series_genres (
          series_id INTEGER NOT NULL,
          genre_id INTEGER NOT NULL,
          PRIMARY KEY (series_id, genre_id),
          FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE,
          FOREIGN KEY (genre_id) REFERENCES genres(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS seasons (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          series_id INTEGER NOT NULL,
          season_number INTEGER NOT NULL,
          title_en TEXT NOT NULL,
          title_ar TEXT NOT NULL,
          release_year INTEGER,
          UNIQUE (series_id, season_number),
          FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS episodes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          series_id INTEGER NOT NULL,
          season_id INTEGER NOT NULL,
          episode_number INTEGER NOT NULL,
          slug TEXT NOT NULL UNIQUE,
          title_en TEXT NOT NULL,
          title_ar TEXT NOT NULL,
          synopsis_en TEXT NOT NULL DEFAULT '',
          synopsis_ar TEXT NOT NULL DEFAULT '',
          duration_minutes INTEGER NOT NULL DEFAULT 42,
          still_url TEXT NOT NULL DEFAULT '',
          air_date TEXT,
          views_count INTEGER NOT NULL DEFAULT 0,
          is_published INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (season_id, episode_number),
          FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE,
          FOREIGN KEY (season_id) REFERENCES seasons(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_episodes_series ON episodes(series_id, season_id);

        CREATE TABLE IF NOT EXISTS movie_cast (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          content_type TEXT NOT NULL CHECK (content_type IN ('movie', 'series')),
          content_id INTEGER NOT NULL,
          actor_id INTEGER NOT NULL,
          character_name TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (actor_id) REFERENCES actors(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_cast_lookup ON movie_cast(content_type, content_id);

        CREATE TABLE IF NOT EXISTS video_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          content_type TEXT NOT NULL CHECK (content_type IN ('movie', 'episode')),
          content_id INTEGER NOT NULL,
          label TEXT NOT NULL,
          quality TEXT NOT NULL DEFAULT '1080p',
          source_type TEXT NOT NULL DEFAULT 'mp4' CHECK (source_type IN ('mp4', 'hls', 'webm', 'demo')),
          source_url TEXT NOT NULL,
          license_note TEXT NOT NULL DEFAULT 'Authorized distribution stream',
          is_default INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_sources_content ON video_sources(content_type, content_id);

        CREATE TABLE IF NOT EXISTS subtitles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          content_type TEXT NOT NULL CHECK (content_type IN ('movie', 'episode')),
          content_id INTEGER NOT NULL,
          language_code TEXT NOT NULL,
          label TEXT NOT NULL,
          vtt_content TEXT NOT NULL,
          is_default INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_subtitles_content ON subtitles(content_type, content_id);

        CREATE TABLE IF NOT EXISTS favorites (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          content_type TEXT NOT NULL CHECK (content_type IN ('movie', 'series')),
          content_id INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (user_id, content_type, content_id),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id);

        CREATE TABLE IF NOT EXISTS watch_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          content_type TEXT NOT NULL CHECK (content_type IN ('movie', 'episode')),
          content_id INTEGER NOT NULL,
          series_id INTEGER,
          progress_seconds INTEGER NOT NULL DEFAULT 0,
          duration_seconds INTEGER NOT NULL DEFAULT 0,
          completed INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (user_id, content_type, content_id),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_history_user ON watch_history(user_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          group_name TEXT NOT NULL DEFAULT 'general',
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          actor_id INTEGER,
          actor_email TEXT DEFAULT '',
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT DEFAULT '',
          details TEXT DEFAULT '',
          ip_address TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
      `);
    },
  },
  {
    version: '002',
    name: 'seo_redirects_backups_updates_contact',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS redirects (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_path TEXT NOT NULL UNIQUE,
          target_path TEXT NOT NULL,
          status_code INTEGER NOT NULL DEFAULT 301 CHECK (status_code IN (301, 302)),
          hits INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS backups (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          filename TEXT NOT NULL UNIQUE,
          backup_type TEXT NOT NULL DEFAULT 'full' CHECK (backup_type IN ('database', 'config', 'full')),
          size_bytes INTEGER NOT NULL DEFAULT 0,
          sha256 TEXT NOT NULL,
          note TEXT DEFAULT '',
          created_by INTEGER,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS updates (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          version TEXT NOT NULL,
          channel TEXT NOT NULL DEFAULT 'stable',
          status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('available', 'applied', 'rolled_back', 'failed')),
          checksum TEXT NOT NULL DEFAULT '',
          notes_en TEXT NOT NULL DEFAULT '',
          notes_ar TEXT NOT NULL DEFAULT '',
          applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS contact_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          subject TEXT NOT NULL,
          message TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'resolved')),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS install_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          installed INTEGER NOT NULL DEFAULT 0,
          locked INTEGER NOT NULL DEFAULT 0,
          current_step INTEGER NOT NULL DEFAULT 1,
          site_configured INTEGER NOT NULL DEFAULT 0,
          admin_claimed INTEGER NOT NULL DEFAULT 0,
          db_driver TEXT NOT NULL DEFAULT 'sqlite',
          installed_at TEXT,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT OR IGNORE INTO install_state (id, installed, locked, current_step, site_configured, admin_claimed, db_driver)
        VALUES (1, 0, 0, 1, 0, 0, 'sqlite');
      `);
    },
  },
];

export function runMigrations(db: DatabaseAdapter): { applied: string[]; total: number } {
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const appliedRows = db.all<{ version: string }>('SELECT version FROM migrations ORDER BY version ASC');
  const appliedSet = new Set(appliedRows.map((r) => r.version));
  const newlyApplied: string[] = [];

  for (const migration of MIGRATIONS) {
    if (appliedSet.has(migration.version)) continue;
    db.transaction(() => {
      migration.up(db);
      db.run('INSERT INTO migrations (version, name) VALUES (?, ?)', [migration.version, migration.name]);
    });
    newlyApplied.push(`${migration.version}_${migration.name}`);
  }

  return { applied: newlyApplied, total: MIGRATIONS.length };
}
