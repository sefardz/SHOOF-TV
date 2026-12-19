import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DbDriver = 'sqlite' | 'postgres' | 'mysql';

export interface DriverCapability {
  driver: DbDriver;
  label: string;
  available: boolean;
  builtIn: boolean;
  notes: string;
}

export interface DbConfig {
  driver: DbDriver;
  sqlitePath?: string;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  ssl?: boolean;
}

export interface SqlResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface DatabaseAdapter {
  driver: DbDriver;
  exec(sql: string): void;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): T | undefined;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): T[];
  run(sql: string, params?: unknown[]): SqlResult;
  transaction<T>(fn: () => T): T;
  close(): void;
}

function hasModule(name: string): boolean {
  try {
    const resolved = path.resolve(process.cwd(), 'node_modules', name);
    return fs.existsSync(resolved);
  } catch {
    return false;
  }
}

export function detectDatabaseDrivers(): DriverCapability[] {
  const pgInstalled = hasModule('pg');
  const mysqlInstalled = hasModule('mysql2');
  return [
    {
      driver: 'sqlite',
      label: 'SQLite (Node.js 22 built-in)',
      available: true,
      builtIn: true,
      notes: 'Uses native node:sqlite DatabaseSync with WAL journaling and foreign key enforcement.',
    },
    {
      driver: 'postgres',
      label: 'PostgreSQL / Supabase',
      available: pgInstalled,
      builtIn: false,
      notes: pgInstalled
        ? 'pg driver installed and ready for PostgreSQL and Supabase SSL connections.'
        : 'Install the "pg" package to connect PostgreSQL or Supabase.',
    },
    {
      driver: 'mysql',
      label: 'MySQL / MariaDB',
      available: mysqlInstalled,
      builtIn: false,
      notes: mysqlInstalled
        ? 'mysql2 driver installed and ready for MySQL/MariaDB connections.'
        : 'Install the "mysql2" package to connect MySQL or MariaDB.',
    },
  ];
}

export function detectEnvironmentInfo() {
  const dataDir = path.resolve(process.cwd(), 'data');
  const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
  const backupsDir = path.resolve(process.cwd(), 'data', 'backups');
  let dataWritable = false;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.mkdirSync(backupsDir, { recursive: true });
    fs.accessSync(dataDir, fs.constants.W_OK | fs.constants.R_OK);
    dataWritable = true;
  } catch {
    dataWritable = false;
  }

  return {
    edition: 'nodejs',
    runtime: `Node.js ${process.version}`,
    platform: `${process.platform} (${process.arch})`,
    nodeVersionOk: Number(process.versions.node.split('.')[0]) >= 22,
    httpsConfigured: Boolean(process.env.APP_URL?.startsWith('https://')),
    customPort: Number(process.env.PORT || 3000),
    bindHost: '0.0.0.0',
    storageWritable: dataWritable,
    hasDatabaseUrl: Boolean(
      process.env.DATABASE_URL ||
      process.env.SUPABASE_DB_URL ||
      process.env.POSTGRES_URL ||
      process.env.MYSQL_URL ||
      process.env.MARIADB_URL
    ),
    hasAdminPasscodeEnv: Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0),
    sqliteBuiltIn: true,
    drivers: detectDatabaseDrivers(),
    envKeysDetected: [
      'PORT',
      'APP_URL',
      'DB_DRIVER',
      'DATABASE_URL',
      'SUPABASE_DB_URL',
      'POSTGRES_URL',
      'MYSQL_URL',
      'DB_HOST',
      'DB_PORT',
      'DB_USER',
      'DB_PASSWORD',
      'DB_NAME',
      'PGHOST',
      'PGDATABASE',
      'MYSQL_HOST',
      'SQLITE_PATH',
      'ADMIN_PASSCODE',
    ].map((key) => ({ key, present: Boolean(process.env[key]) })),
  };
}

export class SqliteAdapter implements DatabaseAdapter {
  driver: DbDriver = 'sqlite';
  private db: DatabaseSync;
  public readonly filePath: string;

  constructor(sqlitePath?: string) {
    const defaultPath = process.env.SQLITE_PATH || './data/shoof-live.sqlite';
    this.filePath = path.resolve(process.cwd(), sqlitePath || defaultPath);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    this.db = new DatabaseSync(this.filePath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined {
    const stmt = this.db.prepare(sql);
    return stmt.get(...(params as (string | number | bigint | Uint8Array | null)[])) as T | undefined;
  }

  all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    return stmt.all(...(params as (string | number | bigint | Uint8Array | null)[])) as T[];
  }

  run(sql: string, params: unknown[] = []): SqlResult {
    const stmt = this.db.prepare(sql);
    const result = stmt.run(...(params as (string | number | bigint | Uint8Array | null)[]));
    return {
      changes: Number(result.changes ?? 0),
      lastInsertRowid: result.lastInsertRowid ?? 0,
    };
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}

export function testDatabaseConfig(config: DbConfig): { ok: boolean; message: string; latencyMs: number } {
  const start = Date.now();
  if (config.driver === 'sqlite') {
    try {
      const target = config.sqlitePath || process.env.SQLITE_PATH || './data/shoof-live.sqlite';
      const resolved = path.resolve(process.cwd(), target);
      const dataRoot = path.resolve(process.cwd(), 'data');
      if (!resolved.startsWith(dataRoot + path.sep) && target !== process.env.SQLITE_PATH) {
        return {
          ok: false,
          message: 'For safety, SQLite paths entered in the installer must reside inside ./data/.',
          latencyMs: Date.now() - start,
        };
      }
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      const testDb = new DatabaseSync(resolved);
      testDb.exec('SELECT 1;');
      testDb.close();
      return {
        ok: true,
        message: 'SQLite connection succeeded and storage path is writable.',
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to open SQLite database file.',
        latencyMs: Date.now() - start,
      };
    }
  }

  const capability = detectDatabaseDrivers().find((d) => d.driver === config.driver);
  return {
    ok: Boolean(capability?.available),
    message: capability?.available
      ? `Driver "${config.driver}" is installed. Use the live connection tester to verify host credentials.`
      : capability?.notes || `Driver "${config.driver}" is not installed in this runtime.`,
    latencyMs: Date.now() - start,
  };
}
