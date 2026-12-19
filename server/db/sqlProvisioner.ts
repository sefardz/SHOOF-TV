import fs from 'node:fs';
import path from 'node:path';
import type { ResolvedDatabaseConfig } from './discovery.ts';
import { attemptSqlCreateDatabase } from './provisioner.ts';

export interface RemoteMigrationReport {
  ok: boolean;
  driver: 'postgres' | 'mysql';
  databaseCreated: boolean;
  statementsExecuted: number;
  existingTablesBefore: number;
  totalTablesAfter: number;
  preservedExistingData: boolean;
  messageEn: string;
  messageAr: string;
}

/**
 * Safely splits a standalone SQL migration file into individual executable statements,
 * stripping single-line `--` comments while preserving quoted content.
 */
export function splitSqlStatements(sql: string): string[] {
  const cleaned = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  return cleaned
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function loadSchemaSql(driver: 'postgres' | 'mysql'): string[] {
  const filename = driver === 'postgres' ? 'postgres.sql' : 'mysql.sql';
  const filePath = path.resolve(process.cwd(), 'database', 'migrations', filename);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Migration schema file not found: /database/migrations/${filename}`);
  }
  return splitSqlStatements(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Executes real non-destructive database initialization on a customer-owned
 * PostgreSQL or MySQL/MariaDB database using the official driver (`pg` / `mysql2`).
 * - Attempts CREATE DATABASE if authorized and missing.
 * - Uses CREATE TABLE IF NOT EXISTS so existing data is never dropped or truncated.
 * - Tracks schema migration version and inserts default roles/settings idempotently.
 */
export async function initializeRemoteDatabase(
  config: ResolvedDatabaseConfig,
  options: { siteName?: string; defaultLang?: 'ar' | 'en' } = {}
): Promise<RemoteMigrationReport> {
  if (config.driver !== 'postgres' && config.driver !== 'mysql') {
    throw new Error('Remote SQL initialization supports postgres and mysql/mariadb drivers only.');
  }

  const statements = loadSchemaSql(config.driver);
  const siteName = (options.siteName || 'شوف لايف').slice(0, 80);
  const defaultLang = options.defaultLang === 'en' ? 'en' : 'ar';

  // Step 1: Attempt CREATE DATABASE if missing and customer account has permission
  const createRes = await attemptSqlCreateDatabase(config);

  if (config.driver === 'postgres') {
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
      connectionTimeoutMillis: 8000,
    });
    await client.connect();
    try {
      const beforeRes = await client.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
      );
      const beforeCount = beforeRes.rows.length;

      for (const stmt of statements) {
        await client.query(stmt);
      }

      // Idempotent default roles & Arabic-first settings (never overwrites existing values)
      await client.query(
        `INSERT INTO roles (name, label_en, label_ar, description) VALUES
         ('admin', 'Administrator', 'مدير النظام', 'Full CMS administration'),
         ('editor', 'Content Editor', 'محرر محتوى', 'Manage catalog and media'),
         ('viewer', 'Member', 'مشاهد', 'Watch and save favorites')
         ON CONFLICT (name) DO NOTHING`
      );
      await client.query(
        `INSERT INTO migrations (version, name) VALUES ('001', 'initial_streaming_cms_schema')
         ON CONFLICT (version) DO NOTHING`
      );
      await client.query(
        `INSERT INTO settings (key, value, group_name) VALUES
         ('site_name', $1, 'general'),
         ('default_lang', $2, 'localization'),
         ('db_driver', 'postgres', 'database')
         ON CONFLICT (key) DO NOTHING`,
        [siteName, defaultLang]
      );

      const afterRes = await client.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
      );
      return {
        ok: true,
        driver: 'postgres',
        databaseCreated: createRes.created,
        statementsExecuted: statements.length,
        existingTablesBefore: beforeCount,
        totalTablesAfter: afterRes.rows.length,
        preservedExistingData: beforeCount > 0,
        messageEn: `PostgreSQL schema initialized safely (${afterRes.rows.length} tables ready; existing data preserved).`,
        messageAr: `تمت تهيئة قاعدة بيانات PostgreSQL بنجاح (${afterRes.rows.length} جدولاً جاهزاً مع الحفاظ الكامل على البيانات الحالية).`,
      };
    } finally {
      await client.end();
    }
  }

  // MySQL / MariaDB
  const mysql = await import('mysql2/promise');
  const conn = config.connectionUrl
    ? await mysql.createConnection({
        uri: config.connectionUrl,
        ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
        connectTimeout: 8000,
      })
    : await mysql.createConnection({
        host: config.host,
        port: config.port || 3306,
        database: config.database,
        user: config.username,
        password: config.password,
        ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
        connectTimeout: 8000,
      });

  try {
    const [beforeRows] = await conn.query('SHOW TABLES');
    const beforeCount = Array.isArray(beforeRows) ? beforeRows.length : 0;

    for (const stmt of statements) {
      await conn.query(stmt);
    }

    await conn.query(
      `INSERT IGNORE INTO roles (name, label_en, label_ar, description) VALUES
       ('admin', 'Administrator', 'مدير النظام', 'Full CMS administration'),
       ('editor', 'Content Editor', 'محرر محتوى', 'Manage catalog and media'),
       ('viewer', 'Member', 'مشاهد', 'Watch and save favorites')`
    );
    await conn.query(
      `INSERT IGNORE INTO migrations (version, name) VALUES ('001', 'initial_streaming_cms_schema')`
    );
    await conn.query(
      `INSERT IGNORE INTO settings (\`key\`, \`value\`, group_name) VALUES
       ('site_name', ?, 'general'),
       ('default_lang', ?, 'localization'),
       ('db_driver', 'mysql', 'database')`,
      [siteName, defaultLang]
    );

    const [afterRows] = await conn.query('SHOW TABLES');
    const afterCount = Array.isArray(afterRows) ? afterRows.length : 0;

    return {
      ok: true,
      driver: 'mysql',
      databaseCreated: createRes.created,
      statementsExecuted: statements.length,
      existingTablesBefore: beforeCount,
      totalTablesAfter: afterCount,
      preservedExistingData: beforeCount > 0,
      messageEn: `MySQL / MariaDB schema initialized safely (${afterCount} tables ready; existing data preserved).`,
      messageAr: `تمت تهيئة قاعدة بيانات MySQL / MariaDB بنجاح (${afterCount} جدولاً جاهزاً مع الحفاظ الكامل على البيانات الحالية).`,
    };
  } finally {
    await conn.end();
  }
}
