import fs from 'node:fs';
import path from 'node:path';
import type { DbDriver } from './adapter.ts';
import { decryptDbCredentials, encryptDbCredentials } from './vault.ts';

export type CredentialSource = 'env_url' | 'env_vars' | 'manual_saved' | 'default_sqlite' | 'none';
export type ProviderHint = 'supabase' | 'postgres' | 'mysql' | 'mariadb' | 'sqlite' | 'unknown';

export interface ResolvedDatabaseConfig {
  driver: DbDriver;
  providerHint: ProviderHint;
  source: CredentialSource;
  sourceLabel: string;
  connectionUrl?: string;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  sqlitePath?: string;
  ssl: boolean;
  hasValidCredentials: boolean;
  envPriorityApplied: boolean;
}

/**
 * Strictly redacted snapshot safe to send to frontend UI and installer diagnostics.
 * Never includes raw passwords, tokens, or full connection URLs.
 */
export interface PublicDatabaseSummary {
  driver: DbDriver;
  providerHint: ProviderHint;
  source: CredentialSource;
  sourceLabelEn: string;
  sourceLabelAr: string;
  hostMasked: string;
  port: number | null;
  databaseName: string;
  usernameMasked: string;
  ssl: boolean;
  hasPassword: boolean;
  hasValidCredentials: boolean;
  detectedAutomatically: boolean;
  envPriorityApplied: boolean;
  missingFields: string[];
}

export interface ManualDbInput {
  driver: DbDriver;
  providerHint?: ProviderHint;
  connectionUrl?: string;
  host?: string;
  port?: number | string;
  database?: string;
  username?: string;
  password?: string;
  sqlitePath?: string;
  ssl?: boolean;
}

const DEFAULT_PORTS: Record<DbDriver, number | undefined> = {
  postgres: 5432,
  mysql: 3306,
  sqlite: undefined,
};

const MANUAL_CONFIG_FILE = path.resolve(process.cwd(), 'data', 'runtime-db.enc.json');
const LEGACY_PLAINTEXT_CONFIG_FILE = path.resolve(process.cwd(), 'data', 'runtime-db.json');

function getVaultPaths(configPath?: string): { vaultPath: string; keyPath: string; legacyPath: string } {
  const vaultPath = configPath || MANUAL_CONFIG_FILE;
  const dir = path.dirname(vaultPath);
  const keyPath = configPath ? path.join(dir, '.instance-key') : path.resolve(process.cwd(), 'data', '.instance-key');
  const legacyPath = configPath ? configPath : LEGACY_PLAINTEXT_CONFIG_FILE;
  return { vaultPath, keyPath, legacyPath };
}

export function maskValue(value: string | undefined, keepStart = 2): string {
  if (!value) return '';
  if (value.length <= keepStart) return '***';
  return `${value.slice(0, keepStart)}***`;
}

export function maskHost(host: string | undefined): string {
  if (!host) return '';
  if (host === 'localhost' || host === '127.0.0.1') return host;
  const parts = host.split('.');
  if (parts.length <= 2) return `${parts[0].slice(0, 3)}***.${parts[1] || ''}`;
  return `${parts[0].slice(0, 4)}***.${parts.slice(-2).join('.')}`;
}

export function detectDriverFromUrl(rawUrl: string): { driver: DbDriver; providerHint: ProviderHint } | null {
  const lower = rawUrl.trim().toLowerCase();
  if (lower.startsWith('postgres://') || lower.startsWith('postgresql://')) {
    const isSupabase =
      lower.includes('.supabase.co') ||
      lower.includes('.supabase.com') ||
      lower.includes('pooler.supabase.com');
    return { driver: 'postgres', providerHint: isSupabase ? 'supabase' : 'postgres' };
  }
  if (lower.startsWith('mysql://') || lower.startsWith('mysql2://')) {
    return { driver: 'mysql', providerHint: 'mysql' };
  }
  if (lower.startsWith('mariadb://')) {
    return { driver: 'mysql', providerHint: 'mariadb' };
  }
  if (lower.startsWith('sqlite://') || lower.startsWith('file:')) {
    return { driver: 'sqlite', providerHint: 'sqlite' };
  }
  return null;
}

export function parseConnectionUrl(rawUrl: string): Partial<ResolvedDatabaseConfig> | null {
  const trimmed = rawUrl.trim();
  const detected = detectDriverFromUrl(trimmed);
  if (!detected) return null;

  if (detected.driver === 'sqlite') {
    const cleaned = trimmed.replace(/^sqlite:\/\//i, '').replace(/^file:/i, '');
    return {
      driver: 'sqlite',
      providerHint: 'sqlite',
      sqlitePath: cleaned || './data/shoof-live.sqlite',
      ssl: false,
      hasValidCredentials: true,
    };
  }

  try {
    // Normalize mariadb:// or mysql2:// so standard URL parser handles it reliably
    const normalized = trimmed
      .replace(/^mariadb:\/\//i, 'mysql://')
      .replace(/^mysql2:\/\//i, 'mysql://');
    const parsed = new URL(normalized);
    const defaultPort = DEFAULT_PORTS[detected.driver];
    const port = parsed.port ? Number(parsed.port) : defaultPort;
    const database = parsed.pathname.replace(/^\//, '').split('?')[0] || '';
    const sslMode = (parsed.searchParams.get('sslmode') || parsed.searchParams.get('ssl') || '').toLowerCase();
    const isSupabase = detected.providerHint === 'supabase';
    const ssl =
      isSupabase ||
      sslMode === 'require' ||
      sslMode === 'verify-full' ||
      sslMode === 'verify-ca' ||
      sslMode === 'true' ||
      sslMode === '1';

    return {
      driver: detected.driver,
      providerHint: detected.providerHint,
      connectionUrl: trimmed,
      host: parsed.hostname,
      port,
      database,
      username: decodeURIComponent(parsed.username || ''),
      password: decodeURIComponent(parsed.password || ''),
      ssl,
      hasValidCredentials: Boolean(parsed.hostname && database && parsed.username),
    };
  } catch {
    return null;
  }
}

export function readSavedManualConfig(configPath?: string): ManualDbInput | null {
  const { vaultPath, keyPath, legacyPath } = getVaultPaths(configPath);
  // Priority: AES-256-GCM encrypted vault
  const decrypted = decryptDbCredentials({ vaultPath, keyPath });
  if (decrypted) return decrypted;

  // One-time migration for legacy plaintext runtime-db.json
  try {
    if (!fs.existsSync(legacyPath)) return null;
    const raw = fs.readFileSync(legacyPath, 'utf8');
    const parsed = JSON.parse(raw) as ManualDbInput & { algorithm?: string };
    if (parsed?.algorithm === 'aes-256-gcm') return null;
    if (!parsed || !['sqlite', 'postgres', 'mysql'].includes(parsed.driver)) return null;
    if (!configPath) {
      encryptDbCredentials(parsed, { vaultPath: MANUAL_CONFIG_FILE, keyPath });
      fs.unlinkSync(LEGACY_PLAINTEXT_CONFIG_FILE);
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveManualConfig(input: ManualDbInput, configPath?: string): void {
  const { vaultPath, keyPath } = getVaultPaths(configPath);
  const normalized: ManualDbInput = {
    driver: input.driver,
    providerHint: input.providerHint,
    connectionUrl: input.connectionUrl || undefined,
    host: input.host || undefined,
    port: input.port ? Number(input.port) : DEFAULT_PORTS[input.driver],
    database: input.database || undefined,
    username: input.username || undefined,
    password: input.password || undefined,
    sqlitePath: input.sqlitePath || undefined,
    ssl: Boolean(input.ssl),
  };
  encryptDbCredentials(normalized, { vaultPath, keyPath });
  // Ensure no legacy plaintext file lingers when saving to the default vault
  if (!configPath && fs.existsSync(LEGACY_PLAINTEXT_CONFIG_FILE)) {
    try {
      fs.unlinkSync(LEGACY_PLAINTEXT_CONFIG_FILE);
    } catch {
      // Ignore cleanup error
    }
  }
}

function buildResolvedFromDiscrete(
  env: Record<string, string | undefined>,
  source: CredentialSource
): ResolvedDatabaseConfig | null {
  const rawDriver = (env.DB_DRIVER || '').trim().toLowerCase();
  const host =
    env.DB_HOST ||
    env.PGHOST ||
    env.MYSQL_HOST ||
    env.MARIADB_HOST ||
    env.POSTGRES_HOST ||
    '';
  const portRaw =
    env.DB_PORT ||
    env.PGPORT ||
    env.MYSQL_PORT ||
    env.MARIADB_PORT ||
    env.POSTGRES_PORT ||
    '';
  const username =
    env.DB_USER ||
    env.DB_USERNAME ||
    env.PGUSER ||
    env.MYSQL_USER ||
    env.MARIADB_USER ||
    env.POSTGRES_USER ||
    '';
  const password =
    env.DB_PASSWORD ??
    env.DB_PASS ??
    env.PGPASSWORD ??
    env.MYSQL_PASSWORD ??
    env.MARIADB_PASSWORD ??
    env.POSTGRES_PASSWORD ??
    '';
  const database =
    env.DB_NAME ||
    env.DB_DATABASE ||
    env.PGDATABASE ||
    env.MYSQL_DATABASE ||
    env.MARIADB_DATABASE ||
    env.POSTGRES_DB ||
    '';

  const hasRemoteHints = Boolean(host || database || username || env.PGHOST || env.MYSQL_HOST || env.MARIADB_HOST);
  if (!hasRemoteHints) {
    if (rawDriver === 'sqlite' || env.SQLITE_PATH) {
      return {
        driver: 'sqlite',
        providerHint: 'sqlite',
        source,
        sourceLabel: 'SQLITE_PATH',
        sqlitePath: env.SQLITE_PATH || './data/shoof-live.sqlite',
        ssl: false,
        hasValidCredentials: true,
        envPriorityApplied: source === 'env_vars',
      };
    }
    return null;
  }

  let driver: DbDriver = 'postgres';
  let providerHint: ProviderHint = 'postgres';

  if (rawDriver === 'mysql' || rawDriver === 'mariadb') {
    driver = 'mysql';
    providerHint = rawDriver === 'mariadb' ? 'mariadb' : 'mysql';
  } else if (rawDriver === 'postgres' || rawDriver === 'postgresql' || rawDriver === 'pg') {
    driver = 'postgres';
    providerHint = host.includes('supabase') ? 'supabase' : 'postgres';
  } else if (rawDriver === 'sqlite') {
    return {
      driver: 'sqlite',
      providerHint: 'sqlite',
      source,
      sourceLabel: 'DB_DRIVER=sqlite',
      sqlitePath: env.SQLITE_PATH || './data/shoof-live.sqlite',
      ssl: false,
      hasValidCredentials: true,
      envPriorityApplied: source === 'env_vars',
    };
  } else if (env.MYSQL_HOST || env.MYSQL_DATABASE || env.MARIADB_HOST || Number(portRaw) === 3306) {
    driver = 'mysql';
    providerHint = env.MARIADB_HOST ? 'mariadb' : 'mysql';
  } else if (env.PGHOST || env.PGDATABASE || env.POSTGRES_HOST || Number(portRaw) === 5432 || host.includes('supabase')) {
    driver = 'postgres';
    providerHint = host.includes('supabase') ? 'supabase' : 'postgres';
  }

  const port = portRaw ? Number(portRaw) : DEFAULT_PORTS[driver];
  const sslEnv = (env.DB_SSL || env.PGSSLMODE || '').toLowerCase();
  const ssl =
    providerHint === 'supabase' ||
    sslEnv === 'true' ||
    sslEnv === '1' ||
    sslEnv === 'require';

  return {
    driver,
    providerHint,
    source,
    sourceLabel: env.PGHOST ? 'PGHOST/PGDATABASE' : env.MYSQL_HOST ? 'MYSQL_HOST/MYSQL_DATABASE' : 'DB_HOST/DB_NAME',
    host: host || undefined,
    port,
    database: database || undefined,
    username: username || undefined,
    password: password || undefined,
    ssl,
    hasValidCredentials: Boolean(host && database && username),
    envPriorityApplied: source === 'env_vars',
  };
}

/**
 * Resolves the effective database configuration from environment variables,
 * prioritizing valid hosting env vars over any manually saved installer config.
 */
export function resolveDatabaseConfig(
  env: Record<string, string | undefined> = process.env,
  options: { manualConfigPath?: string; allowDefaultSqlite?: boolean } = {}
): ResolvedDatabaseConfig {
  // Priority 1: Full provider connection URLs
  const urlCandidates: [string, string | undefined][] = [
    ['DATABASE_URL', env.DATABASE_URL],
    ['SUPABASE_DB_URL', env.SUPABASE_DB_URL],
    ['NEON_DATABASE_URL', env.NEON_DATABASE_URL],
    ['POSTGRES_URL', env.POSTGRES_URL],
    ['POSTGRESQL_URL', env.POSTGRESQL_URL],
    ['MYSQL_URL', env.MYSQL_URL],
    ['MARIADB_URL', env.MARIADB_URL],
    ['JAWSDB_URL', env.JAWSDB_URL],
    ['CLEARDB_DATABASE_URL', env.CLEARDB_DATABASE_URL],
  ];

  for (const [envKey, raw] of urlCandidates) {
    if (!raw || !raw.trim()) continue;
    const parsed = parseConnectionUrl(raw);
    if (parsed && parsed.driver) {
      return {
        driver: parsed.driver,
        providerHint: parsed.providerHint || parsed.driver,
        source: 'env_url',
        sourceLabel: envKey,
        connectionUrl: parsed.connectionUrl,
        host: parsed.host,
        port: parsed.port,
        database: parsed.database,
        username: parsed.username,
        password: parsed.password,
        sqlitePath: parsed.sqlitePath,
        ssl: Boolean(parsed.ssl),
        hasValidCredentials: Boolean(parsed.hasValidCredentials),
        envPriorityApplied: true,
      };
    }
  }

  // Priority 2: Standard discrete environment variables
  const fromVars = buildResolvedFromDiscrete(env, 'env_vars');
  if (fromVars && fromVars.hasValidCredentials) {
    return fromVars;
  }

  // Priority 3: Manually saved installer configuration (only when no valid env creds exist)
  const saved = readSavedManualConfig(options.manualConfigPath);
  if (saved) {
    if (saved.connectionUrl) {
      const parsed = parseConnectionUrl(saved.connectionUrl);
      if (parsed && parsed.driver) {
        return {
          driver: parsed.driver,
          providerHint: parsed.providerHint || parsed.driver,
          source: 'manual_saved',
          sourceLabel: 'Installer Manual URL',
          connectionUrl: parsed.connectionUrl,
          host: parsed.host,
          port: parsed.port,
          database: parsed.database,
          username: parsed.username,
          password: parsed.password,
          sqlitePath: parsed.sqlitePath,
          ssl: Boolean(parsed.ssl),
          hasValidCredentials: Boolean(parsed.hasValidCredentials),
          envPriorityApplied: false,
        };
      }
    }
    const defaultPort = DEFAULT_PORTS[saved.driver];
    return {
      driver: saved.driver,
      providerHint:
        saved.providerHint ||
        (saved.driver === 'postgres' && saved.host?.includes('supabase') ? 'supabase' : saved.driver),
      source: 'manual_saved',
      sourceLabel: 'Installer Manual Config',
      host: saved.host,
      port: saved.port ? Number(saved.port) : defaultPort,
      database: saved.database,
      username: saved.username,
      password: saved.password,
      sqlitePath: saved.sqlitePath || './data/shoof-live.sqlite',
      ssl: Boolean(saved.ssl || saved.host?.includes('supabase')),
      hasValidCredentials: saved.driver === 'sqlite' ? true : Boolean(saved.host && saved.database && saved.username),
      envPriorityApplied: false,
    };
  }

  // Priority 4: Partial env vars detected (inform user what is missing)
  if (fromVars) {
    return fromVars;
  }

  // Priority 5: Optional built-in SQLite fallback for zero-config deployments
  if (options.allowDefaultSqlite !== false) {
    return {
      driver: 'sqlite',
      providerHint: 'sqlite',
      source: 'default_sqlite',
      sourceLabel: 'Built-in SQLite',
      sqlitePath: './data/shoof-live.sqlite',
      ssl: false,
      hasValidCredentials: true,
      envPriorityApplied: false,
    };
  }

  return {
    driver: 'postgres',
    providerHint: 'unknown',
    source: 'none',
    sourceLabel: 'None',
    ssl: false,
    hasValidCredentials: false,
    envPriorityApplied: false,
  };
}

export function buildFromManualInput(input: ManualDbInput): ResolvedDatabaseConfig {
  if (input.connectionUrl && input.connectionUrl.trim()) {
    const parsed = parseConnectionUrl(input.connectionUrl);
    if (parsed && parsed.driver) {
      return {
        driver: parsed.driver,
        providerHint: parsed.providerHint || parsed.driver,
        source: 'manual_saved',
        sourceLabel: 'Manual URL',
        connectionUrl: parsed.connectionUrl,
        host: parsed.host,
        port: parsed.port,
        database: parsed.database,
        username: parsed.username,
        password: parsed.password,
        sqlitePath: parsed.sqlitePath,
        ssl: Boolean(parsed.ssl),
        hasValidCredentials: Boolean(parsed.hasValidCredentials),
        envPriorityApplied: false,
      };
    }
  }
  const driver: DbDriver = ['sqlite', 'postgres', 'mysql'].includes(input.driver) ? input.driver : 'sqlite';
  const port = input.port ? Number(input.port) : DEFAULT_PORTS[driver];
  const host = input.host?.trim();
  const isSupabase = Boolean(host && host.includes('supabase'));
  return {
    driver,
    providerHint: input.providerHint || (isSupabase ? 'supabase' : driver),
    source: 'manual_saved',
    sourceLabel: 'Manual Entry',
    host,
    port,
    database: input.database?.trim(),
    username: input.username?.trim(),
    password: input.password,
    sqlitePath: input.sqlitePath?.trim() || './data/shoof-live.sqlite',
    ssl: Boolean(input.ssl || isSupabase),
    hasValidCredentials: driver === 'sqlite' ? true : Boolean(host && input.database?.trim() && input.username?.trim()),
    envPriorityApplied: false,
  };
}

export function toPublicDatabaseSummary(config: ResolvedDatabaseConfig): PublicDatabaseSummary {
  const missingFields: string[] = [];
  if (config.driver !== 'sqlite') {
    if (!config.host) missingFields.push('DB_HOST');
    if (!config.database) missingFields.push('DB_NAME');
    if (!config.username) missingFields.push('DB_USER');
  }

  let sourceLabelEn = 'No database credentials detected';
  let sourceLabelAr = 'لم يتم اكتشاف بيانات قاعدة بيانات';
  if (config.source === 'env_url') {
    sourceLabelEn = `Auto-detected from ${config.sourceLabel}`;
    sourceLabelAr = `تم الاكتشاف تلقائياً من ${config.sourceLabel}`;
  } else if (config.source === 'env_vars') {
    sourceLabelEn = `Auto-detected from hosting variables (${config.sourceLabel})`;
    sourceLabelAr = `تم الاكتشاف تلقائياً من متغيرات الاستضافة (${config.sourceLabel})`;
  } else if (config.source === 'manual_saved') {
    sourceLabelEn = 'Configured manually via Installation Wizard';
    sourceLabelAr = 'تم الإدخال يدوياً عبر معالج التثبيت';
  } else if (config.source === 'default_sqlite') {
    sourceLabelEn = 'Built-in SQLite storage ready automatically';
    sourceLabelAr = 'تخزين SQLite المدمج جاهز تلقائياً';
  }

  return {
    driver: config.driver,
    providerHint: config.providerHint,
    source: config.source,
    sourceLabelEn,
    sourceLabelAr,
    hostMasked: config.driver === 'sqlite' ? config.sqlitePath || './data/shoof-live.sqlite' : maskHost(config.host),
    port: config.port ?? null,
    databaseName: config.driver === 'sqlite' ? path.basename(config.sqlitePath || 'shoof-live.sqlite') : config.database || '',
    usernameMasked: config.driver === 'sqlite' ? 'local' : maskValue(config.username),
    ssl: config.ssl,
    hasPassword: Boolean(config.password),
    hasValidCredentials: config.hasValidCredentials,
    detectedAutomatically: config.source === 'env_url' || config.source === 'env_vars' || config.source === 'default_sqlite',
    envPriorityApplied: config.envPriorityApplied,
    missingFields,
  };
}
