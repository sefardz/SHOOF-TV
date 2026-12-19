import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import {
  type DatabaseAdapter,
  detectDatabaseDrivers,
  detectEnvironmentInfo,
} from './db/adapter.ts';
import {
  buildFromManualInput,
  resolveDatabaseConfig,
  saveManualConfig,
  toPublicDatabaseSummary,
} from './db/discovery.ts';
import {
  inspectSqliteDatabase,
  runSafeAutoInstall,
  testLiveDatabaseConnection,
} from './db/inspector.ts';
import {
  clearInstallJournal,
  detectHostingCapabilities,
  readInstallJournal,
  runAutonomousProvisioning,
  selectProvisioningStrategy,
} from './db/provisioner.ts';
import { initializeRemoteDatabase } from './db/sqlProvisioner.ts';
import {
  createInstallLockFile,
  readInstallLockFile,
  verifyAndRemoveInstallLock,
} from './db/vault.ts';
import { runMigrations } from './db/migrations.ts';
import { INITIAL_VERSION, seedDatabase } from './db/seed.ts';
import {
  createRateLimiter,
  escapeXml,
  generateSessionToken,
  hashPassword,
  hashToken,
  isPathInside,
  parseCookies,
  safeUrl,
  sanitizeFilename,
  slugify,
  timingSafeEqualString,
  verifyCsrfForCookieAuth,
  verifyPassword,
} from './security.ts';

export interface AuthUser {
  id: number;
  email: string;
  username: string;
  full_name: string;
  role: string;
  status: string;
  preferred_lang: 'en' | 'ar';
  avatar_color: string;
  bio: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionTokenHash?: string;
    }
  }
}

export interface CreateAppOptions {
  db: DatabaseAdapter;
  backupsDir?: string;
  installLockPath?: string;
  vaultPath?: string;
  env?: Record<string, string | undefined>;
}

const SESSION_COOKIE_NAME = 'shoof_session';

function getSessionTtlMs(): number {
  const hours = Number(process.env.SESSION_TTL_HOURS || 72);
  const safeHours = Number.isFinite(hours) && hours >= 1 && hours <= 720 ? hours : 72;
  return safeHours * 60 * 60 * 1000;
}

function getClientIp(req: Request): string {
  return (
    (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
    req.socket.remoteAddress ||
    ''
  );
}

function getSettingsMap(db: DatabaseAdapter): Record<string, string> {
  const rows = db.all<{ key: string; value: string }>('SELECT key, value FROM settings');
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

function logAudit(
  db: DatabaseAdapter,
  req: Request,
  action: string,
  entityType: string,
  entityId: string | number = '',
  details = ''
) {
  try {
    db.run(
      'INSERT INTO audit_logs (actor_id, actor_email, action, entity_type, entity_id, details, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [req.user?.id ?? null, req.user?.email ?? 'system', action, entityType, String(entityId), details.slice(0, 500), getClientIp(req)]
    );
  } catch {
    // Audit write must never crash primary response
  }
}

function hydrateMovie(db: DatabaseAdapter, row: Record<string, unknown>) {
  const id = Number(row.id);
  const genres = db.all<{ id: number; slug: string; name_en: string; name_ar: string }>(
    `SELECT g.id, g.slug, g.name_en, g.name_ar
     FROM genres g
     JOIN movie_genres mg ON mg.genre_id = g.id
     WHERE mg.movie_id = ?`,
    [id]
  );
  const cast = db.all<{ actor_id: number; name_en: string; name_ar: string; character_name: string }>(
    `SELECT mc.actor_id, a.name_en, a.name_ar, mc.character_name
     FROM movie_cast mc
     JOIN actors a ON a.id = mc.actor_id
     WHERE mc.content_type = 'movie' AND mc.content_id = ?
     ORDER BY mc.sort_order ASC`,
    [id]
  );
  const sources = db.all(
    `SELECT id, label, quality, source_type, source_url, license_note, is_default
     FROM video_sources
     WHERE content_type = 'movie' AND content_id = ?
     ORDER BY is_default DESC, id ASC`,
    [id]
  );
  const subtitles = db.all(
    `SELECT id, language_code, label, is_default
     FROM subtitles
     WHERE content_type = 'movie' AND content_id = ?
     ORDER BY is_default DESC, id ASC`,
    [id]
  ).map((s) => ({ ...s, url: `/api/subtitles/${s.id}.vtt` }));

  const category = row.category_id
    ? db.get<{ id: number; slug: string; name_en: string; name_ar: string }>(
        'SELECT id, slug, name_en, name_ar FROM categories WHERE id = ?',
        [row.category_id]
      )
    : null;
  const director = row.director_id
    ? db.get<{ id: number; slug: string; name_en: string; name_ar: string }>(
        'SELECT id, slug, name_en, name_ar FROM directors WHERE id = ?',
        [row.director_id]
      )
    : null;

  return {
    ...row,
    content_type: 'movie',
    is_featured: Boolean(row.is_featured),
    is_published: Boolean(row.is_published),
    genres,
    category,
    director,
    cast,
    sources,
    subtitles,
  };
}

function hydrateSeries(db: DatabaseAdapter, row: Record<string, unknown>, includeEpisodes = false) {
  const id = Number(row.id);
  const genres = db.all<{ id: number; slug: string; name_en: string; name_ar: string }>(
    `SELECT g.id, g.slug, g.name_en, g.name_ar
     FROM genres g
     JOIN series_genres sg ON sg.genre_id = g.id
     WHERE sg.series_id = ?`,
    [id]
  );
  const category = row.category_id
    ? db.get<{ id: number; slug: string; name_en: string; name_ar: string }>(
        'SELECT id, slug, name_en, name_ar FROM categories WHERE id = ?',
        [row.category_id]
      )
    : null;
  const director = row.director_id
    ? db.get<{ id: number; slug: string; name_en: string; name_ar: string }>(
        'SELECT id, slug, name_en, name_ar FROM directors WHERE id = ?',
        [row.director_id]
      )
    : null;
  const cast = db.all<{ actor_id: number; name_en: string; name_ar: string; character_name: string }>(
    `SELECT mc.actor_id, a.name_en, a.name_ar, mc.character_name
     FROM movie_cast mc
     JOIN actors a ON a.id = mc.actor_id
     WHERE mc.content_type = 'series' AND mc.content_id = ?
     ORDER BY mc.sort_order ASC`,
    [id]
  );
  const seasonCount = db.get<{ c: number }>('SELECT COUNT(*) as c FROM seasons WHERE series_id = ?', [id])?.c ?? 0;
  const episodeCount = db.get<{ c: number }>('SELECT COUNT(*) as c FROM episodes WHERE series_id = ?', [id])?.c ?? 0;

  let seasons: Record<string, unknown>[] | undefined;
  if (includeEpisodes) {
    const seaRows = db.all<Record<string, unknown>>(
      'SELECT * FROM seasons WHERE series_id = ? ORDER BY season_number ASC',
      [id]
    );
    seasons = seaRows.map((sea) => {
      const episodes = db.all<Record<string, unknown>>(
        'SELECT * FROM episodes WHERE season_id = ? ORDER BY episode_number ASC',
        [sea.id]
      );
      return { ...sea, episodes };
    });
  }

  return {
    ...row,
    content_type: 'series',
    is_featured: Boolean(row.is_featured),
    is_published: Boolean(row.is_published),
    genres,
    category,
    director,
    cast,
    season_count: seasonCount,
    episode_count: episodeCount,
    ...(seasons ? { seasons } : {}),
  };
}

function getBackupChecksum(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function createJsonBackupSnapshot(db: DatabaseAdapter, type: 'database' | 'config' | 'full') {
  const settings = db.all('SELECT key, value, group_name FROM settings');
  if (type === 'config') {
    return {
      format: 'shoof-live-backup-v1',
      type,
      version: INITIAL_VERSION,
      created_at: new Date().toISOString(),
      settings,
    };
  }
  const tables = [
    'categories', 'genres', 'actors', 'directors', 'movies', 'movie_genres',
    'series', 'series_genres', 'seasons', 'episodes', 'movie_cast',
    'video_sources', 'subtitles', 'redirects', 'settings', 'migrations',
  ];
  const data: Record<string, unknown[]> = {};
  for (const t of tables) {
    data[t] = db.all(`SELECT * FROM ${t}`);
  }
  return {
    format: 'shoof-live-backup-v1',
    type,
    version: INITIAL_VERSION,
    created_at: new Date().toISOString(),
    tables: data,
  };
}

export function createApiApp(options: CreateAppOptions) {
  const { db } = options;
  const backupsDir = path.resolve(options.backupsDir || path.resolve(process.cwd(), 'data', 'backups'));
  fs.mkdirSync(backupsDir, { recursive: true });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));

  // Basic security headers (do not set X-Frame-Options because preview runs in an iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Rate limiters
  const authLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 60, keyPrefix: 'auth' });
  const apiLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 240, keyPrefix: 'api' });
  app.use('/api/', apiLimiter);

  // Extract authenticated session if present
  app.use((req: Request, _res: Response, next: NextFunction) => {
    let rawToken = '';
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      rawToken = authHeader.slice(7).trim();
    } else {
      const cookies = parseCookies(req.headers.cookie);
      rawToken = cookies[SESSION_COOKIE_NAME] || '';
    }
    if (rawToken) {
      const tokenHash = hashToken(rawToken);
      const row = db.get<{
        id: number;
        email: string;
        username: string;
        full_name: string;
        role_name: string;
        status: string;
        preferred_lang: 'en' | 'ar';
        avatar_color: string;
        bio: string;
        expires_at: string;
      }>(
        `SELECT u.id, u.email, u.username, u.full_name, r.name as role_name, u.status,
                u.preferred_lang, u.avatar_color, u.bio, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         JOIN roles r ON r.id = u.role_id
         WHERE s.token_hash = ?`,
        [tokenHash]
      );
      if (row && row.status === 'active' && new Date(row.expires_at).getTime() > Date.now()) {
        req.user = {
          id: row.id,
          email: row.email,
          username: row.username,
          full_name: row.full_name,
          role: row.role_name,
          status: row.status,
          preferred_lang: row.preferred_lang,
          avatar_color: row.avatar_color,
          bio: row.bio,
        };
        req.sessionTokenHash = tokenHash;
      }
    }
    next();
  });

  // CSRF check for cookie-authenticated mutations
  app.use('/api/', (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const cookies = parseCookies(req.headers.cookie);
    const usesCookieAuth = !authHeader && Boolean(cookies[SESSION_COOKIE_NAME]);
    if (usesCookieAuth && !verifyCsrfForCookieAuth(req)) {
      res.status(403).json({ ok: false, error: 'Cross-site request blocked.', code: 'CSRF_BLOCKED' });
      return;
    }
    next();
  });

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.', code: 'UNAUTHORIZED' });
      return;
    }
    next();
  };

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.', code: 'UNAUTHORIZED' });
      return;
    }
    if (req.user.role !== 'admin' && req.user.role !== 'editor') {
      res.status(403).json({ ok: false, error: 'Administrator permission required.', code: 'FORBIDDEN' });
      return;
    }
    next();
  };

  const requireStrictAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Authentication required.', code: 'UNAUTHORIZED' });
      return;
    }
    if (req.user.role !== 'admin') {
      res.status(403).json({ ok: false, error: 'Super administrator permission required.', code: 'FORBIDDEN' });
      return;
    }
    next();
  };

  const issueSession = (req: Request, res: Response, userId: number): string => {
    const rawToken = generateSessionToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + getSessionTtlMs()).toISOString();
    db.run(
      'INSERT INTO sessions (user_id, token_hash, user_agent, ip_address, expires_at) VALUES (?, ?, ?, ?, ?)',
      [userId, tokenHash, String(req.headers['user-agent'] || '').slice(0, 250), getClientIp(req), expiresAt]
    );
    db.run('UPDATE users SET last_login_at = datetime(\'now\') WHERE id = ?', [userId]);
    res.cookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      maxAge: getSessionTtlMs(),
      path: '/',
    });
    return rawToken;
  };

  const hasAdminClaimed = (): boolean => {
    const count = db.get<{ c: number }>(
      `SELECT COUNT(*) as c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'admin'`
    )?.c ?? 0;
    return count > 0;
  };

  // --- SEO Routes ---
  app.get('/robots.txt', (req, res) => {
    const settings = getSettingsMap(db);
    const baseUrl = settings.site_url || `${req.protocol}://${req.get('host')}`;
    const allowIndex = settings.seo_robots_index !== 'false';
    const content = allowIndex
      ? `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /install\nSitemap: ${baseUrl.replace(/\/$/, '')}/sitemap.xml\n`
      : `User-agent: *\nDisallow: /\n`;
    res.type('text/plain').send(content);
  });

  app.get('/sitemap.xml', (req, res) => {
    const settings = getSettingsMap(db);
    const baseUrl = (settings.site_url || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const movies = db.all<{ slug: string; updated_at: string }>('SELECT slug, updated_at FROM movies WHERE is_published = 1');
    const series = db.all<{ slug: string; updated_at: string }>('SELECT slug, updated_at FROM series WHERE is_published = 1');
    const genres = db.all<{ slug: string }>('SELECT slug FROM genres');
    const urls = [
      { loc: '/', priority: '1.0' },
      { loc: '/movies', priority: '0.9' },
      { loc: '/series', priority: '0.9' },
      { loc: '/genres', priority: '0.8' },
      { loc: '/search', priority: '0.7' },
      { loc: '/contact', priority: '0.5' },
      ...movies.map((m) => ({ loc: `/movie/${m.slug}`, priority: '0.8', lastmod: m.updated_at.slice(0, 10) })),
      ...series.map((s) => ({ loc: `/series/${s.slug}`, priority: '0.8', lastmod: s.updated_at.slice(0, 10) })),
      ...genres.map((g) => ({ loc: `/genres/${g.slug}`, priority: '0.6' })),
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map(
        (u) =>
          `  <url><loc>${escapeXml(baseUrl + u.loc)}</loc>${'lastmod' in u && u.lastmod ? `<lastmod>${escapeXml(u.lastmod)}</lastmod>` : ''}<priority>${u.priority}</priority></url>`
      )
      .join('\n')}\n</urlset>\n`;
    res.type('application/xml').send(xml);
  });

  // --- Subtitles WebVTT ---
  app.get('/api/subtitles/:id.vtt', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).type('text/plain').send('Invalid subtitle id');
      return;
    }
    const sub = db.get<{ vtt_content: string }>('SELECT vtt_content FROM subtitles WHERE id = ?', [id]);
    if (!sub) {
      res.status(404).type('text/plain').send('Subtitle track not found');
      return;
    }
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(sub.vtt_content);
  });

  // --- Health ---
  app.get('/api/health', (_req, res) => {
    const movieCount = db.get<{ c: number }>('SELECT COUNT(*) as c FROM movies')?.c ?? 0;
    const seriesCount = db.get<{ c: number }>('SELECT COUNT(*) as c FROM series')?.c ?? 0;
    const episodeCount = db.get<{ c: number }>('SELECT COUNT(*) as c FROM episodes')?.c ?? 0;
    const instanceId = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'instance_id'")?.value ?? null;
    res.json({
      ok: true,
      edition: 'nodejs',
      version: INITIAL_VERSION,
      instance_id: instanceId,
      database: db.driver,
      admin_claimed: hasAdminClaimed(),
      catalog: { movies: movieCount, series: seriesCount, episodes: episodeCount },
      timestamp: new Date().toISOString(),
    });
  });

  // --- Public Settings ---
  app.get('/api/settings', (_req, res) => {
    const settings = getSettingsMap(db);
    const installState = db.get('SELECT installed, locked, current_step, site_configured, admin_claimed, db_driver FROM install_state WHERE id = 1');
    res.json({
      ok: true,
      settings: {
        site_name: settings.site_name || 'SHOOF LIVE',
        site_tagline_en: settings.site_tagline_en || '',
        site_tagline_ar: settings.site_tagline_ar || '',
        default_lang: settings.default_lang || 'en',
        rtl_enabled: settings.rtl_enabled !== 'false',
        seo_meta_title: settings.seo_meta_title || '',
        seo_meta_description: settings.seo_meta_description || '',
        player_autoplay: settings.player_autoplay === 'true',
        player_default_quality: settings.player_default_quality || '1080p',
        player_resume_enabled: settings.player_resume_enabled !== 'false',
        cms_version: settings.cms_version || INITIAL_VERSION,
        cms_edition: 'nodejs',
        db_driver: settings.db_driver || db.driver,
      },
      install: installState,
    });
  });

  // --- Auth Endpoints ---
  app.get('/api/auth/setup-status', (_req, res) => {
    const adminPasscodeEnv = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
    res.json({
      ok: true,
      admin_claimed: hasAdminClaimed(),
      env_passcode_configured: adminPasscodeEnv,
      needs_first_run_setup: !hasAdminClaimed() && !adminPasscodeEnv,
    });
  });

  app.post('/api/auth/claim-admin', authLimiter, (req, res) => {
    const { email, full_name, password } = req.body ?? {};
    const adminPasscodeEnv = process.env.ADMIN_PASSCODE?.trim();
    if (adminPasscodeEnv) {
      res.status(403).json({
        ok: false,
        error: 'Server environment ADMIN_PASSCODE is configured. Sign in with the environment passcode instead.',
      });
      return;
    }
    if (hasAdminClaimed()) {
      res.status(409).json({ ok: false, error: 'An administrator account has already been created.' });
      return;
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(full_name || 'Administrator').trim().slice(0, 80);
    const cleanPass = String(password || '');
    if (!cleanEmail.includes('@') || cleanEmail.length < 5) {
      res.status(400).json({ ok: false, error: 'Please provide a valid email address.' });
      return;
    }
    if (cleanPass.length < 8) {
      res.status(400).json({ ok: false, error: 'Administrator password must be at least 8 characters.' });
      return;
    }
    const username = slugify(cleanEmail.split('@')[0]) + '-admin';
    const adminRole = db.get<{ id: number }>('SELECT id FROM roles WHERE name = ?', ['admin']);
    if (!adminRole) {
      res.status(500).json({ ok: false, error: 'Admin role missing. Run database migrations.' });
      return;
    }
    try {
      const result = db.transaction(() => {
        if (hasAdminClaimed()) {
          throw new Error('ALREADY_CLAIMED');
        }
        const ins = db.run(
          'INSERT INTO users (email, username, full_name, password_hash, role_id, status, preferred_lang) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [cleanEmail, username, cleanName, hashPassword(cleanPass), adminRole.id, 'active', 'en']
        );
        db.run('UPDATE install_state SET admin_claimed = 1, updated_at = datetime(\'now\') WHERE id = 1');
        return Number(ins.lastInsertRowid);
      });
      const token = issueSession(req, res, result);
      logAudit(db, req, 'admin.claimed', 'user', result, `Initial admin account claimed for ${cleanEmail}`);
      res.status(201).json({
        ok: true,
        token,
        user: {
          id: result,
          email: cleanEmail,
          username,
          full_name: cleanName,
          role: 'admin',
          status: 'active',
          preferred_lang: 'en',
          avatar_color: '#E89D24',
          bio: '',
        },
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_CLAIMED') {
        res.status(409).json({ ok: false, error: 'Administrator already exists.' });
        return;
      }
      res.status(400).json({ ok: false, error: 'Email or username is already registered.' });
    }
  });

  app.post('/api/auth/register', authLimiter, (req, res) => {
    const { email, username, full_name, password, preferred_lang } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(full_name || '').trim().slice(0, 80);
    const cleanPass = String(password || '');
    const cleanLang = preferred_lang === 'ar' ? 'ar' : 'en';
    const cleanUsername = slugify(String(username || cleanEmail.split('@')[0] || 'member'));

    if (!cleanEmail.includes('@') || cleanEmail.length < 5) {
      res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
      return;
    }
    if (!cleanName || cleanName.length < 2) {
      res.status(400).json({ ok: false, error: 'Please enter your full name.' });
      return;
    }
    if (cleanPass.length < 8) {
      res.status(400).json({ ok: false, error: 'Password must be at least 8 characters.' });
      return;
    }

    const viewerRole = db.get<{ id: number }>('SELECT id FROM roles WHERE name = ?', ['viewer']);
    if (!viewerRole) {
      res.status(500).json({ ok: false, error: 'Viewer role unavailable.' });
      return;
    }
    try {
      const existing = db.get('SELECT id FROM users WHERE email = ? OR username = ?', [cleanEmail, cleanUsername]);
      if (existing) {
        res.status(409).json({ ok: false, error: 'An account with this email or username already exists.' });
        return;
      }
      const ins = db.run(
        'INSERT INTO users (email, username, full_name, password_hash, role_id, status, preferred_lang) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [cleanEmail, cleanUsername, cleanName, hashPassword(cleanPass), viewerRole.id, 'active', cleanLang]
      );
      const userId = Number(ins.lastInsertRowid);
      const token = issueSession(req, res, userId);
      logAudit(db, req, 'auth.register', 'user', userId, cleanEmail);
      res.status(201).json({
        ok: true,
        token,
        user: {
          id: userId,
          email: cleanEmail,
          username: cleanUsername,
          full_name: cleanName,
          role: 'viewer',
          status: 'active',
          preferred_lang: cleanLang,
          avatar_color: '#E89D24',
          bio: '',
        },
      });
    } catch {
      res.status(400).json({ ok: false, error: 'Unable to register account.' });
    }
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    const { email, password } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(password || '');
    if (!cleanPass) {
      res.status(400).json({ ok: false, error: 'Password is required.' });
      return;
    }

    // Optional server-side ADMIN_PASSCODE override for emergency admin sign-in
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode && timingSafeEqualString(cleanPass, envPasscode) && (!cleanEmail || cleanEmail === 'admin' || cleanEmail.includes('admin'))) {
      let adminRow = db.get<{
        id: number; email: string; username: string; full_name: string;
        status: string; preferred_lang: 'en' | 'ar'; avatar_color: string; bio: string;
      }>(
        `SELECT u.id, u.email, u.username, u.full_name, u.status, u.preferred_lang, u.avatar_color, u.bio
         FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'admin' ORDER BY u.id ASC LIMIT 1`
      );
      if (!adminRow) {
        const adminRole = db.get<{ id: number }>('SELECT id FROM roles WHERE name = ?', ['admin'])!;
        const fallbackEmail = cleanEmail.includes('@') ? cleanEmail : 'admin@shoof.local';
        const ins = db.run(
          'INSERT INTO users (email, username, full_name, password_hash, role_id, status, preferred_lang) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [fallbackEmail, 'site-admin', 'Administrator', hashPassword(envPasscode), adminRole.id, 'active', 'en']
        );
        adminRow = {
          id: Number(ins.lastInsertRowid),
          email: fallbackEmail,
          username: 'site-admin',
          full_name: 'Administrator',
          status: 'active',
          preferred_lang: 'en',
          avatar_color: '#E89D24',
          bio: '',
        };
      }
      const token = issueSession(req, res, adminRow.id);
      logAudit(db, req, 'auth.login.env_passcode', 'user', adminRow.id, adminRow.email);
      res.json({ ok: true, token, user: { ...adminRow, role: 'admin' } });
      return;
    }

    const row = db.get<{
      id: number; email: string; username: string; full_name: string; password_hash: string;
      role_name: string; status: string; preferred_lang: 'en' | 'ar'; avatar_color: string; bio: string;
    }>(
      `SELECT u.*, r.name as role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.email = ? OR u.username = ?`,
      [cleanEmail, cleanEmail]
    );

    if (!row || !verifyPassword(cleanPass, row.password_hash)) {
      res.status(401).json({ ok: false, error: 'Invalid email or password.' });
      return;
    }
    if (row.status !== 'active') {
      res.status(403).json({ ok: false, error: 'This account is currently suspended.' });
      return;
    }

    const token = issueSession(req, res, row.id);
    logAudit(db, req, 'auth.login', 'user', row.id, row.email);
    res.json({
      ok: true,
      token,
      user: {
        id: row.id,
        email: row.email,
        username: row.username,
        full_name: row.full_name,
        role: row.role_name,
        status: row.status,
        preferred_lang: row.preferred_lang,
        avatar_color: row.avatar_color,
        bio: row.bio,
      },
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (req.sessionTokenHash) {
      db.run('DELETE FROM sessions WHERE token_hash = ?', [req.sessionTokenHash]);
    }
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/', sameSite: 'none', secure: true, partitioned: true });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => {
    if (!req.user) {
      res.json({ ok: true, user: null });
      return;
    }
    res.json({ ok: true, user: req.user });
  });

  app.post('/api/auth/password-reset-request', authLimiter, (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (cleanEmail.includes('@')) {
      logAudit(db, req, 'auth.password_reset_requested', 'user', '', cleanEmail);
    }
    // Always return neutral response to prevent account enumeration
    res.json({
      ok: true,
      message: 'If an account matches that email, password recovery instructions have been logged for the configured mail relay.',
    });
  });

  // --- Profile ---
  app.get('/api/profile', requireAuth, (req, res) => {
    const favCount = db.get<{ c: number }>('SELECT COUNT(*) as c FROM favorites WHERE user_id = ?', [req.user!.id])?.c ?? 0;
    const historyCount = db.get<{ c: number }>('SELECT COUNT(*) as c FROM watch_history WHERE user_id = ?', [req.user!.id])?.c ?? 0;
    res.json({
      ok: true,
      user: req.user,
      stats: { favorites: favCount, watched: historyCount },
    });
  });

  app.patch('/api/profile', requireAuth, (req, res) => {
    const fullName = String(req.body?.full_name ?? req.user!.full_name).trim().slice(0, 80);
    const bio = String(req.body?.bio ?? req.user!.bio).trim().slice(0, 300);
    const preferredLang = req.body?.preferred_lang === 'ar' ? 'ar' : 'en';
    db.run(
      'UPDATE users SET full_name = ?, bio = ?, preferred_lang = ?, updated_at = datetime(\'now\') WHERE id = ?',
      [fullName, bio, preferredLang, req.user!.id]
    );
    logAudit(db, req, 'profile.updated', 'user', req.user!.id, '');
    res.json({
      ok: true,
      user: { ...req.user!, full_name: fullName, bio, preferred_lang: preferredLang },
    });
  });

  // --- Catalog: Categories, Genres, People ---
  app.get('/api/categories', (_req, res) => {
    const categories = db.all('SELECT * FROM categories ORDER BY sort_order ASC, id ASC');
    const genres = db.all('SELECT * FROM genres ORDER BY name_en ASC');
    const actors = db.all('SELECT * FROM actors ORDER BY name_en ASC');
    const directors = db.all('SELECT * FROM directors ORDER BY name_en ASC');
    res.json({ ok: true, categories, genres, actors, directors });
  });

  // --- Movies ---
  app.get('/api/movies', (req, res) => {
    const { genre, category, year, featured, sort = 'newest', limit = '50', offset = '0' } = req.query;
    const where: string[] = ['is_published = 1'];
    const params: unknown[] = [];

    if (featured === 'true' || featured === '1') {
      where.push('is_featured = 1');
    }
    if (year && Number.isInteger(Number(year))) {
      where.push('release_year = ?');
      params.push(Number(year));
    }
    if (category && typeof category === 'string') {
      where.push('category_id = (SELECT id FROM categories WHERE slug = ?)');
      params.push(category);
    }
    if (genre && typeof genre === 'string') {
      where.push('id IN (SELECT mg.movie_id FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id WHERE g.slug = ?)');
      params.push(genre);
    }

    const orderSql =
      sort === 'views'
        ? 'views_count DESC'
        : sort === 'title'
          ? 'title_en ASC'
          : 'release_year DESC, id DESC';

    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    const rows = db.all<Record<string, unknown>>(
      `SELECT * FROM movies WHERE ${where.join(' AND ')} ORDER BY ${orderSql} LIMIT ? OFFSET ?`,
      [...params, safeLimit, safeOffset]
    );
    res.json({ ok: true, movies: rows.map((r) => hydrateMovie(db, r)) });
  });

  app.get('/api/movies/:slugOrId', (req, res) => {
    const key = req.params.slugOrId;
    const row = /^\d+$/.test(key)
      ? db.get<Record<string, unknown>>('SELECT * FROM movies WHERE id = ?', [Number(key)])
      : db.get<Record<string, unknown>>('SELECT * FROM movies WHERE slug = ?', [key]);
    if (!row) {
      res.status(404).json({ ok: false, error: 'Movie not found.' });
      return;
    }
    db.run('UPDATE movies SET views_count = views_count + 1 WHERE id = ?', [row.id]);
    const related = db.all<Record<string, unknown>>(
      'SELECT * FROM movies WHERE is_published = 1 AND id != ? ORDER BY views_count DESC LIMIT 4',
      [row.id]
    ).map((r) => hydrateMovie(db, r));

    res.json({ ok: true, movie: hydrateMovie(db, { ...row, views_count: Number(row.views_count) + 1 }), related });
  });

  // --- Series & Episodes ---
  app.get('/api/series', (req, res) => {
    const { genre, category, status, featured, limit = '50' } = req.query;
    const where: string[] = ['is_published = 1'];
    const params: unknown[] = [];

    if (featured === 'true' || featured === '1') {
      where.push('is_featured = 1');
    }
    if (status && ['ongoing', 'completed', 'upcoming'].includes(String(status))) {
      where.push('status = ?');
      params.push(String(status));
    }
    if (category && typeof category === 'string') {
      where.push('category_id = (SELECT id FROM categories WHERE slug = ?)');
      params.push(category);
    }
    if (genre && typeof genre === 'string') {
      where.push('id IN (SELECT sg.series_id FROM series_genres sg JOIN genres g ON g.id = sg.genre_id WHERE g.slug = ?)');
      params.push(genre);
    }

    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const rows = db.all<Record<string, unknown>>(
      `SELECT * FROM series WHERE ${where.join(' AND ')} ORDER BY is_featured DESC, release_year DESC, id DESC LIMIT ?`,
      [...params, safeLimit]
    );
    res.json({ ok: true, series: rows.map((r) => hydrateSeries(db, r, false)) });
  });

  app.get('/api/series/:slugOrId', (req, res) => {
    const key = req.params.slugOrId;
    const row = /^\d+$/.test(key)
      ? db.get<Record<string, unknown>>('SELECT * FROM series WHERE id = ?', [Number(key)])
      : db.get<Record<string, unknown>>('SELECT * FROM series WHERE slug = ?', [key]);
    if (!row) {
      res.status(404).json({ ok: false, error: 'Series not found.' });
      return;
    }
    db.run('UPDATE series SET views_count = views_count + 1 WHERE id = ?', [row.id]);
    res.json({ ok: true, series: hydrateSeries(db, { ...row, views_count: Number(row.views_count) + 1 }, true) });
  });

  app.get('/api/episodes/:idOrSlug', (req, res) => {
    const key = req.params.idOrSlug;
    const ep = /^\d+$/.test(key)
      ? db.get<Record<string, unknown>>('SELECT * FROM episodes WHERE id = ?', [Number(key)])
      : db.get<Record<string, unknown>>('SELECT * FROM episodes WHERE slug = ?', [key]);
    if (!ep) {
      res.status(404).json({ ok: false, error: 'Episode not found.' });
      return;
    }
    db.run('UPDATE episodes SET views_count = views_count + 1 WHERE id = ?', [ep.id]);
    const sources = db.all(
      'SELECT id, label, quality, source_type, source_url, license_note, is_default FROM video_sources WHERE content_type = \'episode\' AND content_id = ? ORDER BY is_default DESC, id ASC',
      [ep.id]
    );
    const subtitles = db.all(
      'SELECT id, language_code, label, is_default FROM subtitles WHERE content_type = \'episode\' AND content_id = ? ORDER BY is_default DESC, id ASC',
      [ep.id]
    ).map((s) => ({ ...s, url: `/api/subtitles/${s.id}.vtt` }));

    const seriesRow = db.get<Record<string, unknown>>('SELECT id, slug, title_en, title_ar, backdrop_url, poster_url FROM series WHERE id = ?', [ep.series_id]);
    const seasonRow = db.get<Record<string, unknown>>('SELECT id, season_number, title_en, title_ar FROM seasons WHERE id = ?', [ep.season_id]);
    const siblingEpisodes = db.all<Record<string, unknown>>(
      `SELECT e.id, e.slug, e.episode_number, e.title_en, e.title_ar, e.duration_minutes, s.season_number
       FROM episodes e
       JOIN seasons s ON s.id = e.season_id
       WHERE e.series_id = ?
       ORDER BY s.season_number ASC, e.episode_number ASC`,
      [ep.series_id]
    );
    const idx = siblingEpisodes.findIndex((x) => Number(x.id) === Number(ep.id));
    const nextEpisode = idx >= 0 && idx < siblingEpisodes.length - 1 ? siblingEpisodes[idx + 1] : null;
    const prevEpisode = idx > 0 ? siblingEpisodes[idx - 1] : null;

    res.json({
      ok: true,
      episode: { ...ep, sources, subtitles, series: seriesRow, season: seasonRow },
      next_episode: nextEpisode,
      prev_episode: prevEpisode,
    });
  });

  // --- Search ---
  app.get('/api/search', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const type = String(req.query.type || 'all');
    const genre = String(req.query.genre || '');
    const year = req.query.year ? Number(req.query.year) : 0;

    let movies: Record<string, unknown>[] = [];
    let series: Record<string, unknown>[] = [];

    if (type === 'all' || type === 'movie') {
      const mWhere = ['is_published = 1'];
      const mParams: unknown[] = [];
      if (q) {
        mWhere.push('(LOWER(title_en) LIKE ? OR LOWER(title_ar) LIKE ? OR LOWER(synopsis_en) LIKE ? OR LOWER(synopsis_ar) LIKE ?)');
        const like = `%${q}%`;
        mParams.push(like, like, like, like);
      }
      if (genre) {
        mWhere.push('id IN (SELECT mg.movie_id FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id WHERE g.slug = ?)');
        mParams.push(genre);
      }
      if (year > 1900) {
        mWhere.push('release_year = ?');
        mParams.push(year);
      }
      movies = db.all<Record<string, unknown>>(`SELECT * FROM movies WHERE ${mWhere.join(' AND ')} ORDER BY views_count DESC LIMIT 40`, mParams).map((r) => hydrateMovie(db, r));
    }

    if (type === 'all' || type === 'series') {
      const sWhere = ['is_published = 1'];
      const sParams: unknown[] = [];
      if (q) {
        sWhere.push('(LOWER(title_en) LIKE ? OR LOWER(title_ar) LIKE ? OR LOWER(synopsis_en) LIKE ? OR LOWER(synopsis_ar) LIKE ?)');
        const like = `%${q}%`;
        sParams.push(like, like, like, like);
      }
      if (genre) {
        sWhere.push('id IN (SELECT sg.series_id FROM series_genres sg JOIN genres g ON g.id = sg.genre_id WHERE g.slug = ?)');
        sParams.push(genre);
      }
      if (year > 1900) {
        sWhere.push('release_year = ?');
        sParams.push(year);
      }
      series = db.all<Record<string, unknown>>(`SELECT * FROM series WHERE ${sWhere.join(' AND ')} ORDER BY views_count DESC LIMIT 40`, sParams).map((r) => hydrateSeries(db, r, false));
    }

    res.json({ ok: true, query: q, results: { movies, series }, total: movies.length + series.length });
  });

  // --- Favorites ---
  app.get('/api/favorites', requireAuth, (req, res) => {
    const rows = db.all<{ id: number; content_type: 'movie' | 'series'; content_id: number; created_at: string }>(
      'SELECT * FROM favorites WHERE user_id = ? ORDER BY created_at DESC',
      [req.user!.id]
    );
    const items = rows
      .map((f) => {
        if (f.content_type === 'movie') {
          const m = db.get<Record<string, unknown>>('SELECT * FROM movies WHERE id = ?', [f.content_id]);
          return m ? { ...f, item: hydrateMovie(db, m) } : null;
        }
        const s = db.get<Record<string, unknown>>('SELECT * FROM series WHERE id = ?', [f.content_id]);
        return s ? { ...f, item: hydrateSeries(db, s, false) } : null;
      })
      .filter(Boolean);
    res.json({ ok: true, favorites: items });
  });

  app.post('/api/favorites', requireAuth, (req, res) => {
    const { content_type, content_id } = req.body ?? {};
    if (!['movie', 'series'].includes(content_type) || !Number.isInteger(Number(content_id))) {
      res.status(400).json({ ok: false, error: 'Invalid favorite item.' });
      return;
    }
    const cid = Number(content_id);
    const existing = db.get<{ id: number }>(
      'SELECT id FROM favorites WHERE user_id = ? AND content_type = ? AND content_id = ?',
      [req.user!.id, content_type, cid]
    );
    if (existing) {
      db.run('DELETE FROM favorites WHERE id = ?', [existing.id]);
      res.json({ ok: true, favorited: false });
      return;
    }
    db.run('INSERT INTO favorites (user_id, content_type, content_id) VALUES (?, ?, ?)', [req.user!.id, content_type, cid]);
    res.status(201).json({ ok: true, favorited: true });
  });

  app.delete('/api/favorites/:contentType/:contentId', requireAuth, (req, res) => {
    const { contentType, contentId } = req.params;
    db.run('DELETE FROM favorites WHERE user_id = ? AND content_type = ? AND content_id = ?', [
      req.user!.id,
      contentType,
      Number(contentId),
    ]);
    res.json({ ok: true });
  });

  // --- Watch History & Continue Watching ---
  app.get('/api/history', requireAuth, (req, res) => {
    const rows = db.all<{
      id: number; content_type: 'movie' | 'episode'; content_id: number; series_id: number | null;
      progress_seconds: number; duration_seconds: number; completed: number; updated_at: string;
    }>('SELECT * FROM watch_history WHERE user_id = ? ORDER BY updated_at DESC LIMIT 40', [req.user!.id]);

    const items = rows
      .map((h) => {
        if (h.content_type === 'movie') {
          const m = db.get<Record<string, unknown>>('SELECT id, slug, title_en, title_ar, poster_url, backdrop_url, poster_palette, duration_minutes FROM movies WHERE id = ?', [h.content_id]);
          return m ? { ...h, completed: Boolean(h.completed), item: m } : null;
        }
        const e = db.get<Record<string, unknown>>(
          `SELECT e.id, e.slug, e.title_en, e.title_ar, e.episode_number, e.duration_minutes, e.still_url,
                  s.id as series_id, s.slug as series_slug, s.title_en as series_title_en, s.title_ar as series_title_ar,
                  s.poster_url, s.backdrop_url, s.poster_palette, se.season_number
           FROM episodes e
           JOIN series s ON s.id = e.series_id
           JOIN seasons se ON se.id = e.season_id
           WHERE e.id = ?`,
          [h.content_id]
        );
        return e ? { ...h, completed: Boolean(h.completed), item: e } : null;
      })
      .filter(Boolean);

    const continueWatching = items.filter((i) => i && !i.completed && i.progress_seconds > 0);
    res.json({ ok: true, history: items, continue_watching: continueWatching });
  });

  app.post('/api/history', requireAuth, (req, res) => {
    const { content_type, content_id, series_id, progress_seconds, duration_seconds } = req.body ?? {};
    if (!['movie', 'episode'].includes(content_type) || !Number.isInteger(Number(content_id))) {
      res.status(400).json({ ok: false, error: 'Invalid watch history entry.' });
      return;
    }
    const progress = Math.max(0, Math.floor(Number(progress_seconds) || 0));
    const duration = Math.max(0, Math.floor(Number(duration_seconds) || 0));
    const completed = duration > 0 && progress / duration >= 0.92 ? 1 : 0;

    db.run(
      `INSERT INTO watch_history (user_id, content_type, content_id, series_id, progress_seconds, duration_seconds, completed, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id, content_type, content_id) DO UPDATE SET
         progress_seconds = excluded.progress_seconds,
         duration_seconds = excluded.duration_seconds,
         completed = excluded.completed,
         updated_at = datetime('now')`,
      [req.user!.id, content_type, Number(content_id), series_id ? Number(series_id) : null, progress, duration, completed]
    );
    res.json({ ok: true, progress_seconds: progress, duration_seconds: duration, completed: Boolean(completed) });
  });

  app.delete('/api/history/:id', requireAuth, (req, res) => {
    db.run('DELETE FROM watch_history WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user!.id]);
    res.json({ ok: true });
  });

  // --- Contact ---
  app.post('/api/contact', authLimiter, (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 100);
    const email = String(req.body?.email || '').trim().slice(0, 120);
    const subject = String(req.body?.subject || '').trim().slice(0, 140);
    const message = String(req.body?.message || '').trim().slice(0, 2000);
    if (!name || !email.includes('@') || !subject || message.length < 10) {
      res.status(400).json({ ok: false, error: 'Please complete all fields (message at least 10 characters).' });
      return;
    }
    const ins = db.run(
      'INSERT INTO contact_messages (name, email, subject, message) VALUES (?, ?, ?, ?)',
      [name, email, subject, message]
    );
    res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  // --- Commercial & Automatic Installation Wizard API ---
  const installLockPath = options.installLockPath;
  const vaultPath = options.vaultPath;
  const runtimeEnv = options.env || process.env;

  const isInstallerLocked = (): boolean => {
    const state = db.get<{ locked: number }>('SELECT locked FROM install_state WHERE id = 1');
    return Boolean(state?.locked) || Boolean(readInstallLockFile(installLockPath));
  };

  const normalizeDbSelection = (rawDriver: unknown): { driver: 'sqlite' | 'postgres' | 'mysql'; providerHint?: 'mariadb' | 'mysql' | 'postgres' | 'sqlite' } => {
    const val = String(rawDriver || '').toLowerCase();
    if (val === 'mariadb') return { driver: 'mysql', providerHint: 'mariadb' };
    if (val === 'mysql') return { driver: 'mysql', providerHint: 'mysql' };
    if (val === 'postgres' || val === 'postgresql') return { driver: 'postgres', providerHint: 'postgres' };
    return { driver: 'sqlite', providerHint: 'sqlite' };
  };

  app.get('/api/installer/status', (_req, res) => {
    const state = db.get('SELECT * FROM install_state WHERE id = 1') as Record<string, unknown> | undefined;
    const migrations = db.all('SELECT version, name, applied_at FROM migrations ORDER BY version ASC');
    const discovered = resolveDatabaseConfig(runtimeEnv, { manualConfigPath: vaultPath, allowDefaultSqlite: true });
    const inspection = inspectSqliteDatabase(db);
    const lockRecord = readInstallLockFile(installLockPath);
    res.json({
      ok: true,
      state: {
        installed: Boolean(state?.installed),
        locked: Boolean(state?.locked) || Boolean(lockRecord),
        lock_file_present: Boolean(lockRecord),
        current_step: Number(state?.current_step || 1),
        site_configured: Boolean(state?.site_configured),
        admin_claimed: hasAdminClaimed(),
        db_driver: String(state?.db_driver || db.driver),
        installed_at: state?.installed_at ?? lockRecord?.lockedAt ?? null,
      },
      database: toPublicDatabaseSummary(discovered),
      inspection,
      migrations,
      drivers: detectDatabaseDrivers(),
    });
  });

  app.get('/api/installer/detect-environment', (_req, res) => {
    const discovered = resolveDatabaseConfig(runtimeEnv, { manualConfigPath: vaultPath, allowDefaultSqlite: true });
    res.json({
      ok: true,
      environment: detectEnvironmentInfo(),
      database: toPublicDatabaseSummary(discovered),
    });
  });

  app.get('/api/installer/discover', async (_req, res) => {
    const discovered = resolveDatabaseConfig(runtimeEnv, { manualConfigPath: vaultPath, allowDefaultSqlite: true });
    const summary = toPublicDatabaseSummary(discovered);
    const liveTest = await testLiveDatabaseConnection(discovered);
    const inspection = inspectSqliteDatabase(db);
    res.json({
      ok: true,
      database: summary,
      connection: liveTest,
      inspection,
      environment: detectEnvironmentInfo(),
    });
  });

  app.post('/api/installer/test-database', async (req, res) => {
    const useManual = Boolean(
      req.body?.connectionUrl || req.body?.host || req.body?.database || req.body?.sqlitePath
    );
    const normalized = normalizeDbSelection(req.body?.driver);
    const config = useManual
      ? buildFromManualInput({
          driver: normalized.driver,
          providerHint: normalized.providerHint,
          connectionUrl: typeof req.body?.connectionUrl === 'string' ? req.body.connectionUrl : undefined,
          host: typeof req.body?.host === 'string' ? req.body.host : undefined,
          port: req.body?.port ? Number(req.body.port) : undefined,
          database: typeof req.body?.database === 'string' ? req.body.database : undefined,
          username: typeof req.body?.username === 'string' ? req.body.username : undefined,
          password: typeof req.body?.password === 'string' ? req.body.password : undefined,
          sqlitePath: typeof req.body?.sqlitePath === 'string' ? req.body.sqlitePath : undefined,
          ssl: Boolean(req.body?.ssl),
        })
      : resolveDatabaseConfig(process.env, { allowDefaultSqlite: true });

    const result = await testLiveDatabaseConnection(config);
    res.status(result.ok ? 200 : 400).json({
      ...result,
      summary: toPublicDatabaseSummary(config),
    });
  });

  app.post('/api/installer/save-manual-db', (req, res) => {
    if (isInstallerLocked()) {
      res.status(403).json({
        ok: false,
        error: 'تم قفل معالج التثبيت. لا يمكن تعديل إعدادات قاعدة البيانات بعد اكتمال التثبيت.',
      });
      return;
    }
    const existingEnv = resolveDatabaseConfig(runtimeEnv, { manualConfigPath: vaultPath, allowDefaultSqlite: false });
    if (existingEnv.envPriorityApplied && existingEnv.hasValidCredentials) {
      res.json({
        ok: true,
        envPriorityApplied: true,
        summary: toPublicDatabaseSummary(existingEnv),
        message: 'تم اعتماد متغيرات بيئة الاستضافة تلقائياً لأنها ذات أولوية أعلى.',
      });
      return;
    }
    const normalized = normalizeDbSelection(req.body?.driver);
    const manualInput = {
      driver: normalized.driver,
      providerHint: normalized.providerHint,
      connectionUrl: typeof req.body?.connectionUrl === 'string' ? req.body.connectionUrl.trim() : undefined,
      host: typeof req.body?.host === 'string' ? req.body.host.trim() : undefined,
      port: req.body?.port ? Number(req.body.port) : undefined,
      database: typeof req.body?.database === 'string' ? req.body.database.trim() : undefined,
      username: typeof req.body?.username === 'string' ? req.body.username.trim() : undefined,
      password: typeof req.body?.password === 'string' ? req.body.password : undefined,
      sqlitePath: typeof req.body?.sqlitePath === 'string' ? req.body.sqlitePath.trim() : './data/shoof-live.sqlite',
      ssl: Boolean(req.body?.ssl),
    };
    const resolved = buildFromManualInput(manualInput);
    if (!resolved.hasValidCredentials) {
      res.status(400).json({
        ok: false,
        error: 'يرجى إدخال بيانات الاتصال كاملة (المضيف، اسم قاعدة البيانات، واسم المستخدم) أو رابط اتصال صحيح.',
      });
      return;
    }
    saveManualConfig(manualInput, vaultPath);
    logAudit(db, req, 'installer.manual_db_saved', 'system', '', `driver=${resolved.providerHint}`);
    res.json({ ok: true, encrypted: true, summary: toPublicDatabaseSummary(resolved) });
  });

  app.post('/api/installer/provision-remote', async (req, res) => {
    if (isInstallerLocked()) {
      res.status(403).json({
        ok: false,
        errorEn: 'Installer is locked. Remote database provisioning is disabled.',
        errorAr: 'معالج التثبيت مقفل. لا يمكن تشغيل التهيئة بعد اكتمال التثبيت.',
      });
      return;
    }

    const hasManualBody = Boolean(
      req.body?.connectionUrl || req.body?.host || req.body?.database
    );
    const normalized = normalizeDbSelection(req.body?.driver);
    const manualInput = hasManualBody
      ? {
          driver: normalized.driver,
          providerHint: normalized.providerHint,
          connectionUrl: typeof req.body?.connectionUrl === 'string' ? req.body.connectionUrl.trim() : undefined,
          host: typeof req.body?.host === 'string' ? req.body.host.trim() : undefined,
          port: req.body?.port ? Number(req.body.port) : undefined,
          database: typeof req.body?.database === 'string' ? req.body.database.trim() : undefined,
          username: typeof req.body?.username === 'string' ? req.body.username.trim() : undefined,
          password: typeof req.body?.password === 'string' ? req.body.password : undefined,
          ssl: Boolean(req.body?.ssl),
        }
      : null;

    const existingEnv = resolveDatabaseConfig(runtimeEnv, { manualConfigPath: vaultPath, allowDefaultSqlite: false });
    const config =
      manualInput
        ? buildFromManualInput(manualInput)
        : existingEnv.hasValidCredentials
          ? existingEnv
          : resolveDatabaseConfig(runtimeEnv, { manualConfigPath: vaultPath, allowDefaultSqlite: false });

    if (config.driver !== 'postgres' && config.driver !== 'mysql') {
      res.status(400).json({
        ok: false,
        errorEn: 'Select PostgreSQL or MySQL/MariaDB with valid credentials to initialize a remote database.',
        errorAr: 'يرجى اختيار PostgreSQL أو MySQL/MariaDB مع إدخال بيانات اتصال صالحة.',
      });
      return;
    }
    if (!config.hasValidCredentials) {
      res.status(400).json({
        ok: false,
        errorEn: 'Missing required database credentials (host, database name, username).',
        errorAr: 'بيانات الاتصال غير مكتملة (المضيف، اسم قاعدة البيانات، اسم المستخدم).',
      });
      return;
    }

    try {
      const report = await initializeRemoteDatabase(config, {
        siteName: typeof req.body?.site_name === 'string' ? req.body.site_name : undefined,
        defaultLang: req.body?.default_lang === 'en' ? 'en' : 'ar',
      });
      // Save encrypted credentials only when provided manually (never overwrite env priority)
      if (manualInput && !(existingEnv.envPriorityApplied && existingEnv.hasValidCredentials)) {
        saveManualConfig(manualInput, vaultPath);
      }
      logAudit(db, req, 'installer.remote_db_provisioned', 'system', '', `driver=${config.providerHint}; tables=${report.totalTablesAfter}`);
      res.json({
        ...report,
        encrypted: Boolean(manualInput && !(existingEnv.envPriorityApplied && existingEnv.hasValidCredentials)),
        summary: toPublicDatabaseSummary(config),
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Remote database connection failed';
      // Redact anything resembling connection strings or passwords
      const safeMsg = rawMsg.replace(/:\/\/[^@]+@/g, '://***:***@').slice(0, 220);
      res.status(400).json({
        ok: false,
        errorEn: `Could not initialize remote database: ${safeMsg}`,
        errorAr: `تعذر تهيئة قاعدة البيانات الخارجية: ${safeMsg}`,
      });
    }
  });

  app.post('/api/installer/auto-install', (req, res) => {
    if (isInstallerLocked()) {
      res.status(403).json({
        ok: false,
        error: 'Installer is locked. Unlock with your recovery code to rerun installation.',
      });
      return;
    }
    const discovered = resolveDatabaseConfig(process.env, { allowDefaultSqlite: true });
    const defaultLang = req.body?.default_lang === 'en' ? 'en' : 'ar';
    const result = runSafeAutoInstall(db, discovered, { defaultLang });
    if (result.ok) {
      logAudit(db, req, 'installer.auto_install', 'system', '', `state=${result.inspectionBefore.state}`);
    }
    res.status(result.conflict ? 409 : result.ok ? 200 : 500).json({
      ...result,
      database: toPublicDatabaseSummary(discovered),
    });
  });

  app.get('/api/installer/provisioning-plan', (_req, res) => {
    const hosting = detectHostingCapabilities(process.env);
    const plan = selectProvisioningStrategy(hosting, process.env);
    const discovered = resolveDatabaseConfig(process.env, { allowDefaultSqlite: true });
    const journal = readInstallJournal();
    res.json({
      ok: true,
      hosting,
      plan,
      database: toPublicDatabaseSummary(discovered),
      journal,
    });
  });

  app.post('/api/installer/provision', async (req, res) => {
    if (isInstallerLocked()) {
      res.status(409).json({
        ok: false,
        conflict: true,
        errorEn: 'Installer is locked. Provisioning cannot run again.',
        errorAr: 'معالج التثبيت مقفل. تم إتمام التجهيز مسبقاً لحماية البيانات.',
      });
      return;
    }
    const defaultLang = req.body?.default_lang === 'en' ? 'en' : 'ar';
    const result = await runAutonomousProvisioning(db, { defaultLang });
    if (result.ok) {
      logAudit(db, req, 'installer.provisioned', 'system', '', `strategy=${result.strategy}`);
    }
    res.status(result.conflict ? 409 : result.ok ? 200 : 500).json(result);
  });

  app.post('/api/installer/reset-journal', (_req, res) => {
    if (isInstallerLocked()) {
      res.status(403).json({ ok: false, error: 'Installer is locked.' });
      return;
    }
    clearInstallJournal();
    res.json({ ok: true });
  });

  app.post('/api/installer/run-migrations', (req, res) => {
    if (isInstallerLocked()) {
      res.status(403).json({ ok: false, error: 'Installer is locked. Unlock requires your recovery code.' });
      return;
    }
    const result = runMigrations(db);
    seedDatabase(db);
    db.run('UPDATE install_state SET current_step = MAX(current_step, 7), updated_at = datetime(\'now\') WHERE id = 1');
    logAudit(db, req, 'installer.migrations', 'system', '', `Applied: ${result.applied.join(', ') || 'up to date'}`);
    res.json({ ok: true, ...result });
  });

  app.post('/api/installer/create-admin', authLimiter, (req, res) => {
    if (isInstallerLocked()) {
      res.status(403).json({ ok: false, error: 'Installer is locked.' });
      return;
    }
    if (hasAdminClaimed()) {
      res.json({ ok: true, already_exists: true, message: 'Administrator account already configured.' });
      return;
    }
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const cleanName = String(req.body?.full_name || 'Administrator').trim().slice(0, 80);
    const cleanPass = String(req.body?.password || '');
    if (!cleanEmail.includes('@') || cleanPass.length < 8) {
      res.status(400).json({ ok: false, error: 'Valid email and password (8+ characters) are required.' });
      return;
    }
    const adminRole = db.get<{ id: number }>('SELECT id FROM roles WHERE name = ?', ['admin'])!;
    const username = `${slugify(cleanEmail.split('@')[0])}-admin`;
    const ins = db.run(
      'INSERT INTO users (email, username, full_name, password_hash, role_id, status, preferred_lang) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [cleanEmail, username, cleanName, hashPassword(cleanPass), adminRole.id, 'active', 'en']
    );
    const userId = Number(ins.lastInsertRowid);
    db.run('UPDATE install_state SET admin_claimed = 1, current_step = MAX(current_step, 8), updated_at = datetime(\'now\') WHERE id = 1');
    const token = issueSession(req, res, userId);
    logAudit(db, req, 'installer.create_admin', 'user', userId, cleanEmail);
    res.status(201).json({
      ok: true,
      token,
      user: {
        id: userId, email: cleanEmail, username, full_name: cleanName,
        role: 'admin', status: 'active', preferred_lang: 'en', avatar_color: '#E89D24', bio: '',
      },
    });
  });

  app.post('/api/installer/configure-site', (req, res) => {
    if (isInstallerLocked()) {
      res.status(403).json({ ok: false, error: 'Installer is locked.' });
      return;
    }
    const updates: [string, string, string][] = [
      ['site_name', String(req.body?.site_name || 'SHOOF LIVE').trim().slice(0, 80), 'general'],
      ['site_url', safeUrl(req.body?.site_url || ''), 'general'],
      ['default_lang', req.body?.default_lang === 'ar' ? 'ar' : 'en', 'localization'],
      ['seo_meta_title', String(req.body?.seo_meta_title || 'SHOOF LIVE – Movies & TV Series Streaming Platform').trim().slice(0, 120), 'seo'],
      ['seo_meta_description', String(req.body?.seo_meta_description || 'Stream curated films and series in English and Arabic.').trim().slice(0, 200), 'seo'],
    ];
    for (const [k, v, g] of updates) {
      db.run(
        `INSERT INTO settings (key, value, group_name, updated_at) VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
        [k, v, g]
      );
    }
    db.run('UPDATE install_state SET site_configured = 1, current_step = MAX(current_step, 9), updated_at = datetime(\'now\') WHERE id = 1');
    res.json({ ok: true });
  });

  app.post('/api/installer/verify', (_req, res) => {
    const env = detectEnvironmentInfo();
    const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'");
    const required = ['users', 'roles', 'movies', 'series', 'seasons', 'episodes', 'genres', 'categories', 'favorites', 'watch_history', 'video_sources', 'subtitles', 'settings', 'audit_logs', 'migrations'];
    const presentSet = new Set(tables.map((t) => t.name));
    const missing = required.filter((r) => !presentSet.has(r));
    const checks = [
      { id: 'runtime', label: 'Node.js 22+ runtime', passed: env.nodeVersionOk },
      { id: 'storage', label: 'Writable storage directory', passed: env.storageWritable },
      { id: 'schema', label: 'All core CMS tables migrated', passed: missing.length === 0 },
      { id: 'admin', label: 'Administrator account configured', passed: hasAdminClaimed() },
    ];
    res.json({ ok: checks.every((c) => c.passed), checks, missing_tables: missing });
  });

  app.post('/api/installer/lock', (req, res) => {
    if (isInstallerLocked()) {
      res.status(409).json({ ok: false, error: 'Installer is already locked.' });
      return;
    }
    if (!hasAdminClaimed()) {
      res.status(400).json({ ok: false, error: 'Create an administrator account before locking the installer.' });
      return;
    }
    const { lock, recoveryCode } = createInstallLockFile(installLockPath);
    db.run(
      `UPDATE install_state SET installed = 1, locked = 1, current_step = 10, installed_at = datetime('now'), updated_at = datetime('now') WHERE id = 1`
    );
    logAudit(db, req, 'installer.locked', 'system', '', `Installation locked; instance=${lock.instanceId}`);
    res.json({
      ok: true,
      locked: true,
      installed: true,
      instance_id: lock.instanceId,
      locked_at: lock.lockedAt,
      recovery_code: recoveryCode,
    });
  });

  app.post('/api/installer/unlock', authLimiter, (req, res) => {
    const code = typeof req.body?.recovery_code === 'string' ? req.body.recovery_code : '';
    const check = verifyAndRemoveInstallLock(code, { lockPath: installLockPath });
    if (!check.ok) {
      res.status(403).json({
        ok: false,
        errorEn: 'Invalid recovery code. Reinstallation remains locked.',
        errorAr: 'رمز الاستعادة غير صحيح. يظل معالج التثبيت مقفلاً لحماية البيانات.',
      });
      return;
    }
    db.run(`UPDATE install_state SET locked = 0, updated_at = datetime('now') WHERE id = 1`);
    logAudit(db, req, 'installer.unlocked', 'system', '', `method=${check.method}`);
    res.json({ ok: true, locked: false, method: check.method });
  });

  // --- Admin Dashboard & CRUD ---
  app.get('/api/admin/stats', requireAdmin, (_req, res) => {
    const movies = db.get<{ c: number; v: number }>('SELECT COUNT(*) as c, COALESCE(SUM(views_count), 0) as v FROM movies');
    const series = db.get<{ c: number; v: number }>('SELECT COUNT(*) as c, COALESCE(SUM(views_count), 0) as v FROM series');
    const episodes = db.get<{ c: number }>('SELECT COUNT(*) as c FROM episodes');
    const users = db.get<{ c: number }>('SELECT COUNT(*) as c FROM users');
    const favorites = db.get<{ c: number }>('SELECT COUNT(*) as c FROM favorites');
    const messages = db.get<{ c: number }>("SELECT COUNT(*) as c FROM contact_messages WHERE status = 'new'");
    const topMovies = db.all('SELECT id, slug, title_en, title_ar, views_count, release_year FROM movies ORDER BY views_count DESC LIMIT 5');
    const topSeries = db.all('SELECT id, slug, title_en, title_ar, views_count, release_year FROM series ORDER BY views_count DESC LIMIT 5');
    const recentActivity = db.all('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 12');

    res.json({
      ok: true,
      totals: {
        movies: movies?.c ?? 0,
        series: series?.c ?? 0,
        episodes: episodes?.c ?? 0,
        users: users?.c ?? 0,
        total_views: (movies?.v ?? 0) + (series?.v ?? 0),
        favorites: favorites?.c ?? 0,
        unread_messages: messages?.c ?? 0,
      },
      top_movies: topMovies,
      top_series: topSeries,
      recent_activity: recentActivity,
    });
  });

  // Admin Movies CRUD
  app.get('/api/admin/movies', requireAdmin, (_req, res) => {
    const rows = db.all<Record<string, unknown>>('SELECT * FROM movies ORDER BY id DESC');
    res.json({ ok: true, movies: rows.map((r) => hydrateMovie(db, r)) });
  });

  app.post('/api/admin/movies', requireAdmin, (req, res) => {
    const b = req.body ?? {};
    const titleEn = String(b.title_en || '').trim().slice(0, 140);
    const titleAr = String(b.title_ar || titleEn).trim().slice(0, 140);
    if (!titleEn) {
      res.status(400).json({ ok: false, error: 'Movie English title is required.' });
      return;
    }
    const slug = slugify(String(b.slug || titleEn));
    const posterUrl = safeUrl(b.poster_url || '');
    const backdropUrl = safeUrl(b.backdrop_url || posterUrl);
    const sourceUrl = safeUrl(b.source_url || '');
    try {
      const movieId = db.transaction(() => {
        const ins = db.run(
          `INSERT INTO movies (slug, title_en, title_ar, synopsis_en, synopsis_ar, release_year, duration_minutes, age_rating, country, language_code, poster_url, backdrop_url, category_id, director_id, is_featured, is_published, seo_title_en, seo_description_en)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            slug, titleEn, titleAr,
            String(b.synopsis_en || '').slice(0, 1500),
            String(b.synopsis_ar || b.synopsis_en || '').slice(0, 1500),
            Number(b.release_year) || new Date().getFullYear(),
            Math.max(1, Number(b.duration_minutes) || 95),
            String(b.age_rating || 'PG-13').slice(0, 16),
            String(b.country || 'International').slice(0, 80),
            String(b.language_code || 'en').slice(0, 8),
            posterUrl, backdropUrl,
            b.category_id ? Number(b.category_id) : null,
            b.director_id ? Number(b.director_id) : null,
            b.is_featured ? 1 : 0,
            b.is_published === false ? 0 : 1,
            `${titleEn} – SHOOF LIVE`,
            String(b.synopsis_en || '').slice(0, 155),
          ]
        );
        const id = Number(ins.lastInsertRowid);
        if (Array.isArray(b.genre_ids)) {
          for (const gId of b.genre_ids) {
            db.run('INSERT OR IGNORE INTO movie_genres (movie_id, genre_id) VALUES (?, ?)', [id, Number(gId)]);
          }
        }
        if (sourceUrl) {
          db.run(
            'INSERT INTO video_sources (content_type, content_id, label, quality, source_type, source_url, is_default) VALUES (?, ?, ?, ?, ?, ?, 1)',
            ['movie', id, 'Primary Stream', String(b.quality || '1080p'), String(b.source_type || 'mp4'), sourceUrl]
          );
        }
        return id;
      });
      logAudit(db, req, 'movie.created', 'movie', movieId, titleEn);
      const created = db.get<Record<string, unknown>>('SELECT * FROM movies WHERE id = ?', [movieId])!;
      res.status(201).json({ ok: true, movie: hydrateMovie(db, created) });
    } catch {
      res.status(409).json({ ok: false, error: 'A movie with that slug already exists.' });
    }
  });

  app.put('/api/admin/movies/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.get<Record<string, unknown>>('SELECT * FROM movies WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ ok: false, error: 'Movie not found.' });
      return;
    }
    const b = req.body ?? {};
    const titleEn = String(b.title_en ?? existing.title_en).trim().slice(0, 140);
    const titleAr = String(b.title_ar ?? existing.title_ar).trim().slice(0, 140);
    db.run(
      `UPDATE movies SET title_en=?, title_ar=?, synopsis_en=?, synopsis_ar=?, release_year=?, duration_minutes=?,
        age_rating=?, country=?, poster_url=?, backdrop_url=?, is_featured=?, is_published=?, updated_at=datetime('now')
       WHERE id = ?`,
      [
        titleEn, titleAr,
        String(b.synopsis_en ?? existing.synopsis_en),
        String(b.synopsis_ar ?? existing.synopsis_ar),
        Number(b.release_year ?? existing.release_year),
        Number(b.duration_minutes ?? existing.duration_minutes),
        String(b.age_rating ?? existing.age_rating),
        String(b.country ?? existing.country),
        b.poster_url !== undefined ? safeUrl(b.poster_url) : String(existing.poster_url),
        b.backdrop_url !== undefined ? safeUrl(b.backdrop_url) : String(existing.backdrop_url),
        b.is_featured !== undefined ? (b.is_featured ? 1 : 0) : Number(existing.is_featured),
        b.is_published !== undefined ? (b.is_published ? 1 : 0) : Number(existing.is_published),
        id,
      ]
    );
    if (Array.isArray(b.genre_ids)) {
      db.run('DELETE FROM movie_genres WHERE movie_id = ?', [id]);
      for (const gId of b.genre_ids) {
        db.run('INSERT OR IGNORE INTO movie_genres (movie_id, genre_id) VALUES (?, ?)', [id, Number(gId)]);
      }
    }
    logAudit(db, req, 'movie.updated', 'movie', id, titleEn);
    const updated = db.get<Record<string, unknown>>('SELECT * FROM movies WHERE id = ?', [id])!;
    res.json({ ok: true, movie: hydrateMovie(db, updated) });
  });

  app.delete('/api/admin/movies/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    db.run('DELETE FROM video_sources WHERE content_type = \'movie\' AND content_id = ?', [id]);
    db.run('DELETE FROM subtitles WHERE content_type = \'movie\' AND content_id = ?', [id]);
    db.run('DELETE FROM favorites WHERE content_type = \'movie\' AND content_id = ?', [id]);
    db.run('DELETE FROM movies WHERE id = ?', [id]);
    logAudit(db, req, 'movie.deleted', 'movie', id, '');
    res.json({ ok: true });
  });

  // Admin Series CRUD
  app.get('/api/admin/series', requireAdmin, (_req, res) => {
    const rows = db.all<Record<string, unknown>>('SELECT * FROM series ORDER BY id DESC');
    res.json({ ok: true, series: rows.map((r) => hydrateSeries(db, r, true)) });
  });

  app.post('/api/admin/series', requireAdmin, (req, res) => {
    const b = req.body ?? {};
    const titleEn = String(b.title_en || '').trim().slice(0, 140);
    if (!titleEn) {
      res.status(400).json({ ok: false, error: 'Series English title is required.' });
      return;
    }
    const slug = slugify(String(b.slug || titleEn));
    try {
      const ins = db.run(
        `INSERT INTO series (slug, title_en, title_ar, synopsis_en, synopsis_ar, release_year, status, age_rating, country, poster_url, backdrop_url, is_featured, is_published)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          slug, titleEn, String(b.title_ar || titleEn).slice(0, 140),
          String(b.synopsis_en || '').slice(0, 1500),
          String(b.synopsis_ar || b.synopsis_en || '').slice(0, 1500),
          Number(b.release_year) || new Date().getFullYear(),
          ['ongoing', 'completed', 'upcoming'].includes(b.status) ? b.status : 'ongoing',
          String(b.age_rating || 'TV-14'),
          String(b.country || 'International'),
          safeUrl(b.poster_url || ''),
          safeUrl(b.backdrop_url || b.poster_url || ''),
          b.is_featured ? 1 : 0,
          b.is_published === false ? 0 : 1,
        ]
      );
      const id = Number(ins.lastInsertRowid);
      logAudit(db, req, 'series.created', 'series', id, titleEn);
      const created = db.get<Record<string, unknown>>('SELECT * FROM series WHERE id = ?', [id])!;
      res.status(201).json({ ok: true, series: hydrateSeries(db, created, true) });
    } catch {
      res.status(409).json({ ok: false, error: 'A series with that slug already exists.' });
    }
  });

  app.delete('/api/admin/series/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    db.run('DELETE FROM favorites WHERE content_type = \'series\' AND content_id = ?', [id]);
    db.run('DELETE FROM series WHERE id = ?', [id]);
    logAudit(db, req, 'series.deleted', 'series', id, '');
    res.json({ ok: true });
  });

  app.post('/api/admin/seasons', requireAdmin, (req, res) => {
    const { series_id, season_number, title_en, title_ar, release_year } = req.body ?? {};
    const ins = db.run(
      'INSERT INTO seasons (series_id, season_number, title_en, title_ar, release_year) VALUES (?, ?, ?, ?, ?)',
      [Number(series_id), Number(season_number) || 1, String(title_en || 'Season'), String(title_ar || 'موسم'), Number(release_year) || new Date().getFullYear()]
    );
    logAudit(db, req, 'season.created', 'season', Number(ins.lastInsertRowid), '');
    res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  app.post('/api/admin/episodes', requireAdmin, (req, res) => {
    const b = req.body ?? {};
    const epSlug = slugify(`${b.series_id}-s${b.season_id}-e${b.episode_number}-${b.title_en || Date.now()}`);
    const ins = db.run(
      `INSERT INTO episodes (series_id, season_id, episode_number, slug, title_en, title_ar, synopsis_en, synopsis_ar, duration_minutes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        Number(b.series_id), Number(b.season_id), Number(b.episode_number) || 1, epSlug,
        String(b.title_en || 'Episode'), String(b.title_ar || 'حلقة'),
        String(b.synopsis_en || ''), String(b.synopsis_ar || ''), Number(b.duration_minutes) || 42,
      ]
    );
    const epId = Number(ins.lastInsertRowid);
    if (b.source_url) {
      const safe = safeUrl(b.source_url);
      if (safe) {
        db.run(
          'INSERT INTO video_sources (content_type, content_id, label, quality, source_type, source_url, is_default) VALUES (?, ?, ?, ?, ?, ?, 1)',
          ['episode', epId, 'Primary Stream', String(b.quality || '1080p'), 'mp4', safe]
        );
      }
    }
    logAudit(db, req, 'episode.created', 'episode', epId, String(b.title_en || ''));
    res.status(201).json({ ok: true, id: epId, slug: epSlug });
  });

  // Admin Genres & Categories CRUD
  app.post('/api/admin/genres', requireAdmin, (req, res) => {
    const nameEn = String(req.body?.name_en || '').trim();
    const nameAr = String(req.body?.name_ar || nameEn).trim();
    if (!nameEn) {
      res.status(400).json({ ok: false, error: 'Genre name is required.' });
      return;
    }
    try {
      const slug = slugify(nameEn);
      const ins = db.run('INSERT INTO genres (slug, name_en, name_ar) VALUES (?, ?, ?)', [slug, nameEn, nameAr]);
      logAudit(db, req, 'genre.created', 'genre', Number(ins.lastInsertRowid), nameEn);
      res.status(201).json({ ok: true, genre: { id: Number(ins.lastInsertRowid), slug, name_en: nameEn, name_ar: nameAr } });
    } catch {
      res.status(409).json({ ok: false, error: 'Genre already exists.' });
    }
  });

  app.delete('/api/admin/genres/:id', requireAdmin, (req, res) => {
    db.run('DELETE FROM genres WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  });

  // Admin Video Sources & Subtitles
  app.post('/api/admin/sources', requireAdmin, (req, res) => {
    const { content_type, content_id, label, quality, source_type, source_url, license_note } = req.body ?? {};
    const validUrl = safeUrl(source_url);
    if (!['movie', 'episode'].includes(content_type) || !validUrl) {
      res.status(400).json({ ok: false, error: 'Valid content type and HTTP/HTTPS source URL required.' });
      return;
    }
    const ins = db.run(
      'INSERT INTO video_sources (content_type, content_id, label, quality, source_type, source_url, license_note, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
      [content_type, Number(content_id), String(label || 'Stream'), String(quality || '1080p'), String(source_type || 'mp4'), validUrl, String(license_note || 'Authorized stream')]
    );
    logAudit(db, req, 'source.created', 'video_source', Number(ins.lastInsertRowid), label || '');
    res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid) });
  });

  app.post('/api/admin/subtitles', requireAdmin, (req, res) => {
    const { content_type, content_id, language_code, label, vtt_content } = req.body ?? {};
    if (!['movie', 'episode'].includes(content_type) || !String(vtt_content || '').trim().startsWith('WEBVTT')) {
      res.status(400).json({ ok: false, error: 'Subtitle track must start with WEBVTT header.' });
      return;
    }
    const ins = db.run(
      'INSERT INTO subtitles (content_type, content_id, language_code, label, vtt_content, is_default) VALUES (?, ?, ?, ?, ?, 0)',
      [content_type, Number(content_id), String(language_code || 'en'), String(label || 'English'), String(vtt_content)]
    );
    logAudit(db, req, 'subtitle.created', 'subtitle', Number(ins.lastInsertRowid), label || '');
    res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid), url: `/api/subtitles/${Number(ins.lastInsertRowid)}.vtt` });
  });

  // Admin Users & Roles
  app.get('/api/admin/users', requireStrictAdmin, (_req, res) => {
    const users = db.all(
      `SELECT u.id, u.email, u.username, u.full_name, u.status, u.preferred_lang, u.last_login_at, u.created_at,
              r.name as role, r.label_en as role_label_en
       FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.id DESC`
    );
    const roles = db.all('SELECT id, name, label_en, label_ar, description FROM roles');
    res.json({ ok: true, users, roles });
  });

  app.patch('/api/admin/users/:id', requireStrictAdmin, (req, res) => {
    const targetId = Number(req.params.id);
    const { role, status } = req.body ?? {};
    if (status && ['active', 'suspended', 'pending'].includes(status)) {
      db.run('UPDATE users SET status = ?, updated_at = datetime(\'now\') WHERE id = ?', [status, targetId]);
    }
    if (role && ['admin', 'editor', 'viewer'].includes(role)) {
      const r = db.get<{ id: number }>('SELECT id FROM roles WHERE name = ?', [role]);
      if (r) {
        db.run('UPDATE users SET role_id = ?, updated_at = datetime(\'now\') WHERE id = ?', [r.id, targetId]);
      }
    }
    logAudit(db, req, 'user.updated', 'user', targetId, JSON.stringify({ role, status }));
    res.json({ ok: true });
  });

  // Admin Settings
  app.get('/api/admin/settings', requireStrictAdmin, (_req, res) => {
    const rows = db.all('SELECT key, value, group_name, updated_at FROM settings ORDER BY group_name, key');
    res.json({ ok: true, settings: rows });
  });

  app.patch('/api/admin/settings', requireStrictAdmin, (req, res) => {
    const pairs = req.body?.settings;
    if (!pairs || typeof pairs !== 'object') {
      res.status(400).json({ ok: false, error: 'Settings object required.' });
      return;
    }
    for (const [k, v] of Object.entries(pairs)) {
      if (!/^[a-z0-9_]+$/.test(k)) continue;
      db.run(
        `INSERT INTO settings (key, value, group_name, updated_at) VALUES (?, ?, 'general', datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
        [k, String(v ?? '').slice(0, 500)]
      );
    }
    logAudit(db, req, 'settings.updated', 'settings', '', Object.keys(pairs).join(', '));
    res.json({ ok: true });
  });

  // Admin Redirects & Contact Messages & Audit Logs
  app.get('/api/admin/redirects', requireAdmin, (_req, res) => {
    res.json({ ok: true, redirects: db.all('SELECT * FROM redirects ORDER BY id DESC') });
  });

  app.post('/api/admin/redirects', requireAdmin, (req, res) => {
    const src = String(req.body?.source_path || '').trim();
    const tgt = String(req.body?.target_path || '').trim();
    const code = Number(req.body?.status_code) === 302 ? 302 : 301;
    if (!src.startsWith('/') || !tgt.startsWith('/')) {
      res.status(400).json({ ok: false, error: 'Paths must start with /' });
      return;
    }
    try {
      const ins = db.run('INSERT INTO redirects (source_path, target_path, status_code) VALUES (?, ?, ?)', [src, tgt, code]);
      res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid) });
    } catch {
      res.status(409).json({ ok: false, error: 'Redirect source path already exists.' });
    }
  });

  app.delete('/api/admin/redirects/:id', requireAdmin, (req, res) => {
    db.run('DELETE FROM redirects WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  });

  app.get('/api/admin/messages', requireAdmin, (_req, res) => {
    res.json({ ok: true, messages: db.all('SELECT * FROM contact_messages ORDER BY id DESC LIMIT 100') });
  });

  app.patch('/api/admin/messages/:id', requireAdmin, (req, res) => {
    const status = ['new', 'read', 'resolved'].includes(req.body?.status) ? req.body.status : 'read';
    db.run('UPDATE contact_messages SET status = ? WHERE id = ?', [status, Number(req.params.id)]);
    res.json({ ok: true });
  });

  app.get('/api/admin/audit-logs', requireStrictAdmin, (_req, res) => {
    res.json({ ok: true, logs: db.all('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200') });
  });

  // --- Backup & Restore ---
  app.get('/api/backups', requireStrictAdmin, (_req, res) => {
    res.json({ ok: true, backups: db.all('SELECT * FROM backups ORDER BY id DESC') });
  });

  app.post('/api/backups', requireStrictAdmin, (req, res) => {
    const type = ['database', 'config', 'full'].includes(req.body?.backup_type) ? req.body.backup_type : 'full';
    const note = String(req.body?.note || '').trim().slice(0, 180);
    const snapshot = createJsonBackupSnapshot(db, type);
    const payload = JSON.stringify(snapshot, null, 2);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = sanitizeFilename(`shoof-backup-${type}-${timestamp}.json`);
    const targetPath = path.resolve(backupsDir, filename);
    if (!isPathInside(backupsDir, targetPath)) {
      res.status(400).json({ ok: false, error: 'Invalid backup target path.' });
      return;
    }
    fs.writeFileSync(targetPath, payload, 'utf8');
    const sizeBytes = Buffer.byteLength(payload, 'utf8');
    const sha256 = getBackupChecksum(payload);
    const ins = db.run(
      'INSERT INTO backups (filename, backup_type, size_bytes, sha256, note, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      [filename, type, sizeBytes, sha256, note, req.user!.id]
    );
    logAudit(db, req, 'backup.created', 'backup', Number(ins.lastInsertRowid), filename);
    res.status(201).json({
      ok: true,
      backup: { id: Number(ins.lastInsertRowid), filename, backup_type: type, size_bytes: sizeBytes, sha256, note },
    });
  });

  app.get('/api/backups/:id/download', requireStrictAdmin, (req, res) => {
    const row = db.get<{ filename: string }>('SELECT filename FROM backups WHERE id = ?', [Number(req.params.id)]);
    if (!row) {
      res.status(404).json({ ok: false, error: 'Backup not found.' });
      return;
    }
    const safeName = sanitizeFilename(row.filename);
    const resolved = path.resolve(backupsDir, safeName);
    if (!isPathInside(backupsDir, resolved) || !fs.existsSync(resolved)) {
      res.status(404).json({ ok: false, error: 'Backup file unavailable on disk.' });
      return;
    }
    res.download(resolved, safeName);
  });

  app.post('/api/backups/:id/verify', requireStrictAdmin, (req, res) => {
    const row = db.get<{ filename: string; sha256: string }>('SELECT filename, sha256 FROM backups WHERE id = ?', [Number(req.params.id)]);
    if (!row) {
      res.status(404).json({ ok: false, error: 'Backup not found.' });
      return;
    }
    const resolved = path.resolve(backupsDir, sanitizeFilename(row.filename));
    if (!isPathInside(backupsDir, resolved) || !fs.existsSync(resolved)) {
      res.status(404).json({ ok: false, error: 'Backup file missing.' });
      return;
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    const actualHash = getBackupChecksum(raw);
    const valid = actualHash === row.sha256;
    res.json({ ok: true, valid, expected_sha256: row.sha256, actual_sha256: actualHash });
  });

  app.delete('/api/backups/:id', requireStrictAdmin, (req, res) => {
    const id = Number(req.params.id);
    const row = db.get<{ filename: string }>('SELECT filename FROM backups WHERE id = ?', [id]);
    if (row) {
      const resolved = path.resolve(backupsDir, sanitizeFilename(row.filename));
      if (isPathInside(backupsDir, resolved) && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
      db.run('DELETE FROM backups WHERE id = ?', [id]);
      logAudit(db, req, 'backup.deleted', 'backup', id, row.filename);
    }
    res.json({ ok: true });
  });

  // --- Update Manager ---
  app.get('/api/updates', requireStrictAdmin, (_req, res) => {
    const history = db.all('SELECT * FROM updates ORDER BY id DESC');
    const migrations = db.all('SELECT * FROM migrations ORDER BY version ASC');
    res.json({
      ok: true,
      current_version: INITIAL_VERSION,
      available_version: INITIAL_VERSION,
      up_to_date: true,
      channel: 'stable',
      node_version: process.version,
      history,
      migrations,
    });
  });

  app.post('/api/updates/check', requireStrictAdmin, (req, res) => {
    logAudit(db, req, 'update.checked', 'system', '', `Checked version ${INITIAL_VERSION}`);
    res.json({
      ok: true,
      current_version: INITIAL_VERSION,
      available_version: INITIAL_VERSION,
      up_to_date: true,
      checked_at: new Date().toISOString(),
      compatibility: {
        node_ok: Number(process.versions.node.split('.')[0]) >= 22,
        db_driver: db.driver,
        uploads_preserved: true,
      },
    });
  });

  app.post('/api/updates/run-migrations', requireStrictAdmin, (req, res) => {
    // Automatically take a safety config backup before migrations
    const snapshot = createJsonBackupSnapshot(db, 'config');
    const payload = JSON.stringify(snapshot, null, 2);
    const filename = sanitizeFilename(`shoof-pre-update-${Date.now()}.json`);
    const targetPath = path.resolve(backupsDir, filename);
    if (isPathInside(backupsDir, targetPath)) {
      fs.writeFileSync(targetPath, payload, 'utf8');
      db.run(
        'INSERT INTO backups (filename, backup_type, size_bytes, sha256, note, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        [filename, 'config', Buffer.byteLength(payload, 'utf8'), getBackupChecksum(payload), 'Auto-backup before migration check', req.user!.id]
      );
    }
    const result = runMigrations(db);
    logAudit(db, req, 'update.migrations', 'system', '', JSON.stringify(result));
    res.json({ ok: true, ...result, backup_created: filename });
  });

  // Fallback for unknown API routes
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });

  return app;
}
