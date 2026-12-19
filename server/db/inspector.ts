import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseAdapter } from './adapter.ts';
import type { ResolvedDatabaseConfig } from './discovery.ts';
import { runMigrations } from './migrations.ts';
import { seedDatabase } from './seed.ts';

export type DatabaseStateKind = 'empty' | 'partial' | 'initialized';

export interface DatabaseInspection {
  driver: string;
  state: DatabaseStateKind;
  tables: string[];
  requiredTablesCount: number;
  missingTables: string[];
  appliedMigrations: string[];
  existingData: {
    movies: number;
    series: number;
    episodes: number;
    users: number;
    admins: number;
  };
  preservesExistingData: boolean;
  summaryEn: string;
  summaryAr: string;
}

export interface AutoInstallStep {
  id: string;
  labelEn: string;
  labelAr: string;
  status: 'passed' | 'skipped' | 'failed';
  detailEn: string;
  detailAr: string;
}

const REQUIRED_TABLES = [
  'migrations', 'roles', 'permissions', 'users', 'sessions',
  'categories', 'genres', 'actors', 'directors',
  'movies', 'series', 'seasons', 'episodes',
  'movie_cast', 'video_sources', 'subtitles',
  'favorites', 'watch_history', 'settings', 'audit_logs', 'install_state',
];

const activeInstalls = new WeakSet<DatabaseAdapter>();

export function inspectSqliteDatabase(db: DatabaseAdapter): DatabaseInspection {
  const tableRows = db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
  );
  const tables = tableRows.map((r) => r.name);
  const tableSet = new Set(tables);
  const missingTables = REQUIRED_TABLES.filter((t) => !tableSet.has(t));

  let appliedMigrations: string[] = [];
  if (tableSet.has('migrations')) {
    try {
      appliedMigrations = db
        .all<{ version: string; name: string }>('SELECT version, name FROM migrations ORDER BY version ASC')
        .map((m) => `${m.version}_${m.name}`);
    } catch {
      appliedMigrations = [];
    }
  }

  const countTable = (name: string): number => {
    if (!tableSet.has(name)) return 0;
    try {
      return db.get<{ c: number }>(`SELECT COUNT(*) as c FROM ${name}`)?.c ?? 0;
    } catch {
      return 0;
    }
  };

  const movies = countTable('movies');
  const series = countTable('series');
  const episodes = countTable('episodes');
  const users = countTable('users');
  let admins = 0;
  if (tableSet.has('users') && tableSet.has('roles')) {
    try {
      admins =
        db.get<{ c: number }>(
          "SELECT COUNT(*) as c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'admin'"
        )?.c ?? 0;
    } catch {
      admins = 0;
    }
  }

  let state: DatabaseStateKind = 'empty';
  let summaryEn = 'Empty database ready for automatic initialization.';
  let summaryAr = 'قاعدة بيانات فارغة وجاهزة للتهيئة التلقائية الآمنة.';

  if (tables.length === 0) {
    state = 'empty';
  } else if (missingTables.length > 0 || !tableSet.has('settings') || countTable('roles') === 0) {
    state = 'partial';
    summaryEn = `Partially initialized (${tables.length} tables found, ${missingTables.length} required tables missing). Missing schema will be added safely without deleting existing data.`;
    summaryAr = `مهيأة جزئياً (تم العثور على ${tables.length} جدولاً و${missingTables.length} جدولاً مفقوداً). سيتم استكمال البنية بأمان دون حذف أي بيانات.`;
  } else {
    state = 'initialized';
    summaryEn = `Existing installation detected (${movies} movies, ${series} series, ${users} users). All existing data will be preserved.`;
    summaryAr = `تم اكتشاف تثبيت سابق (${movies} فيلم، ${series} مسلسل، ${users} مستخدم). سيتم الحفاظ على جميع البيانات الحالية بالكامل.`;
  }

  return {
    driver: db.driver,
    state,
    tables,
    requiredTablesCount: REQUIRED_TABLES.length,
    missingTables,
    appliedMigrations,
    existingData: { movies, series, episodes, users, admins },
    preservesExistingData: movies > 0 || series > 0 || users > 0,
    summaryEn,
    summaryAr,
  };
}

export async function testLiveDatabaseConnection(
  config: ResolvedDatabaseConfig
): Promise<{ ok: boolean; latencyMs: number; messageEn: string; messageAr: string; tablesFound?: number; state?: DatabaseStateKind }> {
  const start = Date.now();

  if (config.driver === 'sqlite') {
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const target = config.sqlitePath || './data/shoof-live.sqlite';
      const resolved = path.resolve(process.cwd(), target);
      const dataRoot = path.resolve(process.cwd(), 'data');
      if (!resolved.startsWith(dataRoot + path.sep) && target !== process.env.SQLITE_PATH) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          messageEn: 'SQLite database path must remain inside ./data/.',
          messageAr: 'يجب أن يكون مسار ملف SQLite داخل المجلد ./data/ للحماية.',
        };
      }
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      const testDb = new DatabaseSync(resolved);
      testDb.exec('SELECT 1;');
      const rows = testDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
      testDb.close();
      return {
        ok: true,
        latencyMs: Date.now() - start,
        tablesFound: rows.length,
        state: rows.length === 0 ? 'empty' : rows.length >= 15 ? 'initialized' : 'partial',
        messageEn: 'SQLite connection succeeded and storage is writable.',
        messageAr: 'تم الاتصال بقاعدة بيانات SQLite بنجاح ومساحة التخزين قابلة للكتابة.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to open SQLite file';
      return {
        ok: false,
        latencyMs: Date.now() - start,
        messageEn: msg,
        messageAr: `تعذر فتح قاعدة بيانات SQLite: ${msg}`,
      };
    }
  }

  if (config.driver === 'postgres') {
    if (!config.hasValidCredentials && !config.connectionUrl) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        messageEn: 'Missing PostgreSQL host, database name, or username.',
        messageAr: 'بيانات الاتصال بـ PostgreSQL غير مكتملة (المضيف أو اسم القاعدة أو المستخدم مفقود).',
      };
    }
    try {
      const pg = await import('pg');
      const Client = pg.default?.Client || pg.Client;
      const client = new Client({
        connectionString: config.connectionUrl || undefined,
        host: config.connectionUrl ? undefined : config.host,
        port: config.connectionUrl ? undefined : config.port || 5432,
        database: config.connectionUrl ? undefined : config.database,
        user: config.connectionUrl ? undefined : config.username,
        password: config.connectionUrl ? undefined : config.password,
        ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
        connectionTimeoutMillis: 6000,
      });
      await client.connect();
      const res = await client.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
      );
      await client.end();
      const count = res.rows.length;
      return {
        ok: true,
        latencyMs: Date.now() - start,
        tablesFound: count,
        state: count === 0 ? 'empty' : count >= 15 ? 'initialized' : 'partial',
        messageEn: config.providerHint === 'supabase'
          ? 'Connected to Supabase PostgreSQL successfully.'
          : 'Connected to PostgreSQL successfully.',
        messageAr: config.providerHint === 'supabase'
          ? 'تم الاتصال بقاعدة بيانات Supabase PostgreSQL بنجاح.'
          : 'تم الاتصال بقاعدة بيانات PostgreSQL بنجاح.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PostgreSQL connection error';
      return {
        ok: false,
        latencyMs: Date.now() - start,
        messageEn: msg,
        messageAr: `تعذر الاتصال بـ PostgreSQL: ${msg}`,
      };
    }
  }

  if (config.driver === 'mysql') {
    if (!config.hasValidCredentials && !config.connectionUrl) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        messageEn: 'Missing MySQL host, database name, or username.',
        messageAr: 'بيانات الاتصال بـ MySQL غير مكتملة.',
      };
    }
    try {
      const mysql = await import('mysql2/promise');
      const conn = config.connectionUrl
        ? await mysql.createConnection({
            uri: config.connectionUrl,
            ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
            connectTimeout: 6000,
          })
        : await mysql.createConnection({
            host: config.host,
            port: config.port || 3306,
            database: config.database,
            user: config.username,
            password: config.password,
            ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
            connectTimeout: 6000,
          });
      const [rows] = await conn.query('SHOW TABLES');
      await conn.end();
      const count = Array.isArray(rows) ? rows.length : 0;
      return {
        ok: true,
        latencyMs: Date.now() - start,
        tablesFound: count,
        state: count === 0 ? 'empty' : count >= 12 ? 'initialized' : 'partial',
        messageEn: 'Connected to MySQL / MariaDB successfully.',
        messageAr: 'تم الاتصال بقاعدة بيانات MySQL / MariaDB بنجاح.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MySQL connection error';
      return {
        ok: false,
        latencyMs: Date.now() - start,
        messageEn: msg,
        messageAr: `تعذر الاتصال بـ MySQL / MariaDB: ${msg}`,
      };
    }
  }

  return {
    ok: false,
    latencyMs: Date.now() - start,
    messageEn: 'Unsupported database driver.',
    messageAr: 'محرك قاعدة البيانات غير مدعوم.',
  };
}

/**
 * Runs non-destructive automatic database initialization on the active adapter.
 * Guards against duplicate/concurrent runs and preserves all existing data.
 */
export function runSafeAutoInstall(
  db: DatabaseAdapter,
  discovered: ResolvedDatabaseConfig,
  options: { allowDefaultSeed?: boolean; defaultLang?: 'ar' | 'en' } = {}
): {
  ok: boolean;
  conflict?: boolean;
  errorEn?: string;
  errorAr?: string;
  inspectionBefore: DatabaseInspection;
  inspectionAfter: DatabaseInspection;
  steps: AutoInstallStep[];
} {
  if (activeInstalls.has(db)) {
    return {
      ok: false,
      conflict: true,
      errorEn: 'Another installation process is already running on this database. Please wait.',
      errorAr: 'توجد عملية تثبيت أخرى قيد التنفيذ حالياً على هذه القاعدة. يرجى الانتظار قليلاً.',
      inspectionBefore: inspectSqliteDatabase(db),
      inspectionAfter: inspectSqliteDatabase(db),
      steps: [],
    };
  }

  activeInstalls.add(db);
  const steps: AutoInstallStep[] = [];
  try {
    const stateRow = (() => {
      try {
        return db.get<{ locked: number; installed: number }>('SELECT locked, installed FROM install_state WHERE id = 1');
      } catch {
        return undefined;
      }
    })();

    if (stateRow?.locked) {
      const snap = inspectSqliteDatabase(db);
      return {
        ok: false,
        conflict: true,
        errorEn: 'Installation is already complete and locked.',
        errorAr: 'اكتمل التثبيت مسبقاً وتم قفل المعالج لحماية البيانات.',
        inspectionBefore: snap,
        inspectionAfter: snap,
        steps,
      };
    }

    steps.push({
      id: 'detect',
      labelEn: 'Detect database configuration',
      labelAr: 'اكتشاف إعدادات قاعدة البيانات',
      status: 'passed',
      detailEn: `Driver: ${discovered.driver} (${discovered.source})`,
      detailAr: `المحرك: ${discovered.driver} (${discovered.source === 'manual_saved' ? 'يدوي' : 'تلقائي'})`,
    });

    const before = inspectSqliteDatabase(db);
    steps.push({
      id: 'inspect',
      labelEn: 'Inspect existing database structure',
      labelAr: 'فحص بنية قاعدة البيانات الحالية',
      status: 'passed',
      detailEn: before.summaryEn,
      detailAr: before.summaryAr,
    });

    // Safe incremental migrations — never drop or truncate tables
    const migRes = runMigrations(db);
    steps.push({
      id: 'migrate',
      labelEn: 'Run incremental schema migrations',
      labelAr: 'تشغيل الترحيلات وإنشاء الجداول بأمان',
      status: 'passed',
      detailEn: migRes.applied.length
        ? `Applied ${migRes.applied.length} migration(s): ${migRes.applied.join(', ')}`
        : `Schema already up to date (${migRes.total} migrations).`,
      detailAr: migRes.applied.length
        ? `تم تطبيق ${migRes.applied.length} ترحيل بنجاح دون المساس بالبيانات.`
        : `البنية محدثة بالكامل (${migRes.total} ترحيلات).`,
    });

    // Seed baseline roles/catalog ONLY if database is empty (never overwrite existing data!)
    const seedRes = options.allowDefaultSeed === false ? { seeded: false } : seedDatabase(db);
    steps.push({
      id: 'seed',
      labelEn: 'Initialize default configuration',
      labelAr: 'تهيئة الإعدادات الافتراضية',
      status: seedRes.seeded ? 'passed' : 'skipped',
      detailEn: seedRes.seeded
        ? 'Created default roles, permissions, settings, and starter catalog.'
        : 'Existing records detected — preserved all existing data.',
      detailAr: seedRes.seeded
        ? 'تم إنشاء الأدوار والإعدادات الافتراضية وبيانات البداية.'
        : 'تم رصد بيانات حالية — تم الحفاظ عليها بالكامل دون استبدال.',
    });

    // Ensure Arabic-first default setting exists if newly created
    const langVal = options.defaultLang || 'ar';
    db.run(
      `INSERT OR IGNORE INTO settings (key, value, group_name) VALUES ('default_lang', ?, 'localization')`,
      [langVal]
    );
    db.run(
      `INSERT OR IGNORE INTO settings (key, value, group_name) VALUES ('instance_id', ?, 'system')`,
      [crypto.randomUUID()]
    );
    db.run(
      `INSERT OR REPLACE INTO settings (key, value, group_name, updated_at) VALUES ('db_driver', ?, 'database', datetime('now'))`,
      [db.driver]
    );
    db.run(
      `UPDATE install_state SET db_driver = ?, current_step = MAX(current_step, 7), updated_at = datetime('now') WHERE id = 1`,
      [db.driver]
    );

    const after = inspectSqliteDatabase(db);
    steps.push({
      id: 'verify',
      labelEn: 'Verify tables and readiness',
      labelAr: 'التحقق النهائي من الجداول والجاهزية',
      status: after.missingTables.length === 0 ? 'passed' : 'failed',
      detailEn: `${after.tables.length} tables verified and ready.`,
      detailAr: `تم التحقق من ${after.tables.length} جدولاً والنظام جاهز للمتابعة.`,
    });

    return {
      ok: after.missingTables.length === 0,
      inspectionBefore: before,
      inspectionAfter: after,
      steps,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected installation error';
    const snap = inspectSqliteDatabase(db);
    return {
      ok: false,
      errorEn: msg,
      errorAr: `حدث خطأ أثناء التهيئة التلقائية: ${msg}`,
      inspectionBefore: snap,
      inspectionAfter: snap,
      steps,
    };
  } finally {
    activeInstalls.delete(db);
  }
}
