import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, describe } from 'node:test';
import {
  resolveDatabaseConfig,
  saveManualConfig,
  toPublicDatabaseSummary,
} from '../server/db/discovery.ts';
import { SqliteAdapter } from '../server/db/adapter.ts';
import { inspectSqliteDatabase, runSafeAutoInstall } from '../server/db/inspector.ts';
import { runMigrations } from '../server/db/migrations.ts';
import { seedDatabase } from '../server/db/seed.ts';

describe('Universal Database Discovery, Safe Auto-Install & Preservation Tests (10 Scenarios)', () => {
  test('1. Detects PostgreSQL credentials from standard PG* hosting env vars', () => {
    const cfg = resolveDatabaseConfig(
      {
        PGHOST: 'pg.hosting.internal',
        PGUSER: 'shoof_user',
        PGPASSWORD: 'super_secret_pg_password',
        PGDATABASE: 'shoof_prod',
      },
      { allowDefaultSqlite: false }
    );
    assert.equal(cfg.driver, 'postgres');
    assert.equal(cfg.port, 5432);
    assert.equal(cfg.source, 'env_vars');
    assert.equal(cfg.hasValidCredentials, true);
    const pub = toPublicDatabaseSummary(cfg);
    assert.equal(pub.detectedAutomatically, true);
    assert.equal(JSON.stringify(pub).includes('super_secret_pg_password'), false);
  });

  test('2. Detects Supabase PostgreSQL URL and enables SSL automatically', () => {
    const cfg = resolveDatabaseConfig(
      {
        DATABASE_URL: 'postgresql://postgres:secret_supa@aws-0-eu-west-1.pooler.supabase.com:6543/postgres',
      },
      { allowDefaultSqlite: false }
    );
    assert.equal(cfg.driver, 'postgres');
    assert.equal(cfg.providerHint, 'supabase');
    assert.equal(cfg.port, 6543);
    assert.equal(cfg.ssl, true);
    assert.equal(cfg.hasValidCredentials, true);
    const pub = toPublicDatabaseSummary(cfg);
    assert.equal(JSON.stringify(pub).includes('secret_supa'), false);
  });

  test('3. Detects MySQL / MariaDB credentials with automatic default port 3306', () => {
    const cfg = resolveDatabaseConfig(
      {
        MYSQL_URL: 'mysql://admin:mysql_secret@db.mysql-host.example/shoof_media',
      },
      { allowDefaultSqlite: false }
    );
    assert.equal(cfg.driver, 'mysql');
    assert.equal(cfg.port, 3306);
    assert.equal(cfg.database, 'shoof_media');
    assert.equal(cfg.hasValidCredentials, true);
  });

  test('4. Prioritizes complete DATABASE_URL over manually saved configuration', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoof-disc-'));
    try {
      const manualPath = path.join(tmpDir, 'runtime-db.json');
      saveManualConfig(
        {
          driver: 'mysql',
          host: 'manual.host.local',
          database: 'manual_db',
          username: 'manual_user',
          password: 'manual_password',
        },
        manualPath
      );
      const cfg = resolveDatabaseConfig(
        { DATABASE_URL: 'postgres://envuser:envpass@env-host.example/env_db' },
        { manualConfigPath: manualPath, allowDefaultSqlite: false }
      );
      assert.equal(cfg.source, 'env_url');
      assert.equal(cfg.driver, 'postgres');
      assert.equal(cfg.envPriorityApplied, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('5. Detects separate standard DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME variables', () => {
    const cfg = resolveDatabaseConfig(
      {
        DB_DRIVER: 'mariadb',
        DB_HOST: 'mariadb.cluster.example',
        DB_USER: 'cms',
        DB_PASSWORD: 'cms_password',
        DB_NAME: 'shoof_cms',
      },
      { allowDefaultSqlite: false }
    );
    assert.equal(cfg.driver, 'mysql');
    assert.equal(cfg.providerHint, 'mariadb');
    assert.equal(cfg.port, 3306);
    assert.equal(cfg.hasValidCredentials, true);
  });

  test('6. Missing credentials fall back safely to manual configuration without leaking secrets', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoof-empty-'));
    try {
      const cfg = resolveDatabaseConfig(
        {},
        { manualConfigPath: path.join(tmpDir, 'nonexistent.json'), allowDefaultSqlite: false }
      );
      assert.equal(cfg.source, 'none');
      assert.equal(cfg.hasValidCredentials, false);
      const pub = toPublicDatabaseSummary(cfg);
      assert.equal(pub.detectedAutomatically, false);
      assert.ok(pub.missingFields.includes('DB_HOST'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('7. Existing initialized database preserves all records during auto-install', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoof-preserve-'));
    const dbPath = path.join(tmpDir, 'existing.sqlite');
    const db = new SqliteAdapter(dbPath);
    try {
      runMigrations(db);
      seedDatabase(db);
      db.run(
        `INSERT INTO movies (slug, title_en, title_ar, synopsis_en, synopsis_ar, release_year, duration_minutes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['preserved-film', 'Preserved Film', 'فيلم محفوظ', 'Must survive re-install', 'يجب بقاؤه', 2026, 95]
      );
      const before = inspectSqliteDatabase(db);
      assert.equal(before.state, 'initialized');
      const movieCountBefore = before.existingData.movies;

      const discovered = resolveDatabaseConfig({ SQLITE_PATH: dbPath });
      const res = runSafeAutoInstall(db, discovered, { defaultLang: 'ar' });
      assert.equal(res.ok, true);
      assert.equal(res.inspectionAfter.existingData.movies, movieCountBefore);
      const stillThere = db.get<{ title_en: string }>('SELECT title_en FROM movies WHERE slug = ?', ['preserved-film']);
      assert.equal(stillThere?.title_en, 'Preserved Film');
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('8. Recovers safely from partial/interrupted installation and respects lock', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoof-partial-'));
    const dbPath = path.join(tmpDir, 'partial.sqlite');
    const db = new SqliteAdapter(dbPath);
    try {
      // Simulate interrupted installation with only migrations table present
      db.exec(`
        CREATE TABLE migrations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          version TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      const before = inspectSqliteDatabase(db);
      assert.equal(before.state, 'partial');

      const discovered = resolveDatabaseConfig({ SQLITE_PATH: dbPath });
      const recovered = runSafeAutoInstall(db, discovered, { defaultLang: 'ar' });
      assert.equal(recovered.ok, true);
      assert.equal(recovered.inspectionAfter.missingTables.length, 0);

      // Lock installer and confirm repeated auto-install is refused
      db.run('UPDATE install_state SET installed = 1, locked = 1 WHERE id = 1');
      const blocked = runSafeAutoInstall(db, discovered, { defaultLang: 'ar' });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.conflict, true);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('9. Server binds to 0.0.0.0 using hosting PORT environment variable', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.ok(serverSrc.includes("const host = '0.0.0.0'"));
    assert.ok(serverSrc.includes('process.env.PORT'));
  });

  test('10. Arabic is configured as default RTL language in HTML, seed, and frontend', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    assert.ok(html.includes('lang="ar"'));
    assert.ok(html.includes('dir="rtl"'));
    assert.ok(html.includes('Cairo'));
    assert.ok(html.includes('Tajawal'));
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes("shoof_lang"));
    assert.ok(appSrc.includes("return 'ar'"));
  });
});
