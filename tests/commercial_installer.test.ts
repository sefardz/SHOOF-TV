import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildFromManualInput,
  resolveDatabaseConfig,
  saveManualConfig,
  toPublicDatabaseSummary,
} from '../server/db/discovery.ts';
import {
  createInstallLockFile,
  decryptDbCredentials,
  encryptDbCredentials,
  readInstallLockFile,
  verifyAndRemoveInstallLock,
} from '../server/db/vault.ts';
import { loadSchemaSql } from '../server/db/sqlProvisioner.ts';
import { SqliteAdapter } from '../server/db/adapter.ts';
import { runMigrations } from '../server/db/migrations.ts';
import { seedDatabase } from '../server/db/seed.ts';
import { runSafeAutoInstall } from '../server/db/inspector.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('Commercial Customer Installer — All 7 Scenarios', () => {
  it('1. detects existing MySQL configuration with default port 3306 and valid mysql.sql schema', () => {
    const cfg = resolveDatabaseConfig(
      {
        DB_DRIVER: 'mysql',
        DB_HOST: 'mysql.customer-host.example',
        DB_NAME: 'shoof_customer_mysql',
        DB_USER: 'cust_mysql',
        DB_PASSWORD: 'MySqlStrongPassword!99',
      },
      { allowDefaultSqlite: false }
    );
    assert.equal(cfg.driver, 'mysql');
    assert.equal(cfg.providerHint, 'mysql');
    assert.equal(cfg.port, 3306);
    assert.equal(cfg.hasValidCredentials, true);
    assert.equal(cfg.envPriorityApplied, true);

    const summary = toPublicDatabaseSummary(cfg);
    assert.equal(summary.hasPassword, true);
    assert.ok(!JSON.stringify(summary).includes('MySqlStrongPassword!99'));

    const stmts = loadSchemaSql('mysql');
    assert.ok(stmts.length >= 10, 'Expected full mysql.sql table statements');
    assert.ok(
      stmts.every((s) => !/\bDROP\s+TABLE\b/i.test(s) && !/\bTRUNCATE\b/i.test(s)),
      'Schema migrations must never drop or truncate customer data'
    );
  });

  it('2. detects MariaDB configuration with default port 3306 and preserves mariadb hint & utf8mb4', () => {
    const cfg = buildFromManualInput({
      driver: 'mysql',
      providerHint: 'mariadb',
      host: 'mariadb.customer-vps.example',
      database: 'shoof_maria',
      username: 'maria_admin',
      password: 'MariaDbPassword!42',
    });
    assert.equal(cfg.driver, 'mysql');
    assert.equal(cfg.providerHint, 'mariadb');
    assert.equal(cfg.port, 3306);
    assert.equal(cfg.hasValidCredentials, true);

    const rawSql = fs.readFileSync(path.resolve(process.cwd(), 'database', 'migrations', 'mysql.sql'), 'utf8');
    assert.match(rawSql.toLowerCase(), /utf8mb4/);
  });

  it('3. detects existing PostgreSQL configuration with default port 5432 and valid postgres.sql schema', () => {
    const cfg = resolveDatabaseConfig(
      {
        DB_DRIVER: 'postgres',
        DB_HOST: 'pg.customer-cloud.example',
        DB_NAME: 'shoof_pg',
        DB_USER: 'pg_owner',
        DB_PASSWORD: 'PgStrongPassword!77',
      },
      { allowDefaultSqlite: false }
    );
    assert.equal(cfg.driver, 'postgres');
    assert.equal(cfg.providerHint, 'postgres');
    assert.equal(cfg.port, 5432);
    assert.equal(cfg.hasValidCredentials, true);

    const stmts = loadSchemaSql('postgres');
    assert.ok(stmts.length >= 10, 'Expected full postgres.sql table statements');
    assert.ok(
      stmts.every((s) => !/\bDROP\s+TABLE\b/i.test(s) && !/\bTRUNCATE\b/i.test(s)),
      'PostgreSQL schema migrations must never drop or truncate customer data'
    );
  });

  it('4. prioritizes DATABASE_URL over manually saved encrypted customer credentials', () => {
    const tmp = makeTempDir('shoof-comm-url-');
    try {
      const vaultPath = path.join(tmp, 'runtime-db.enc.json');
      saveManualConfig(
        {
          driver: 'mysql',
          host: 'manual.example.com',
          port: 3306,
          database: 'manual_db',
          username: 'manual_user',
          password: 'ManualSecretPassword!',
        },
        vaultPath
      );

      const resolved = resolveDatabaseConfig(
        {
          DATABASE_URL: 'postgresql://env_user:EnvSecret%21@env-pg.example.com:5432/env_shoof',
        },
        { manualConfigPath: vaultPath, allowDefaultSqlite: false }
      );
      assert.equal(resolved.source, 'env_url');
      assert.equal(resolved.driver, 'postgres');
      assert.equal(resolved.database, 'env_shoof');
      assert.equal(resolved.envPriorityApplied, true);

      const summary = toPublicDatabaseSummary(resolved);
      assert.ok(!JSON.stringify(summary).includes('EnvSecret'));
      assert.ok(!JSON.stringify(summary).includes('ManualSecretPassword'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('5. encrypts manual wizard credentials at rest with AES-256-GCM (no plaintext password on disk)', () => {
    const tmp = makeTempDir('shoof-comm-vault-');
    try {
      const vaultPath = path.join(tmp, 'runtime-db.enc.json');
      const keyPath = path.join(tmp, '.instance-key');
      const secretPass = 'UltraSecretCustomerDBPass_2026!';

      const envelope = encryptDbCredentials(
        {
          driver: 'mysql',
          providerHint: 'mariadb',
          host: 'customer-db.internal',
          port: 3306,
          database: 'customer_media',
          username: 'media_admin',
          password: secretPass,
          ssl: false,
        },
        { vaultPath, keyPath }
      );

      assert.equal(envelope.algorithm, 'aes-256-gcm');
      const rawFile = fs.readFileSync(vaultPath, 'utf8');
      assert.ok(!rawFile.includes(secretPass), 'Plaintext password must NEVER appear in encrypted vault file');
      assert.ok(!rawFile.includes('customer-db.internal'), 'Plaintext host must be encrypted inside ciphertext');

      const decrypted = decryptDbCredentials({ vaultPath, keyPath });
      assert.ok(decrypted);
      assert.equal(decrypted.password, secretPass);
      assert.equal(decrypted.providerHint, 'mariadb');
      assert.equal(decrypted.port, 3306);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('6. preserves SSL-required database setting across URL parsing and encrypted vault roundtrip', () => {
    const tmp = makeTempDir('shoof-comm-ssl-');
    try {
      const vaultPath = path.join(tmp, 'runtime-db.enc.json');
      const keyPath = path.join(tmp, '.instance-key');

      const fromUrl = resolveDatabaseConfig(
        {
          DATABASE_URL: 'postgresql://cloud_u:CloudP%40ss@db.managed-host.example:5432/prod_db?sslmode=require',
        },
        { allowDefaultSqlite: false }
      );
      assert.equal(fromUrl.ssl, true);
      assert.equal(fromUrl.port, 5432);

      encryptDbCredentials(
        {
          driver: 'postgres',
          host: 'db.managed-host.example',
          port: 5432,
          database: 'prod_db',
          username: 'cloud_u',
          password: 'SslVaultPassword!',
          ssl: true,
        },
        { vaultPath, keyPath }
      );
      const restored = decryptDbCredentials({ vaultPath, keyPath });
      assert.equal(restored?.ssl, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('7. preserves existing data on reinstall and enforces cryptographic lock + one-time recovery code', () => {
    const tmp = makeTempDir('shoof-comm-lock-');
    try {
      const dbPath = path.join(tmp, 'existing-customer.sqlite');
      const lockPath = path.join(tmp, '.install.lock');
      const db = new SqliteAdapter(dbPath);
      runMigrations(db);
      seedDatabase(db);

      const beforeMovies = db.get<{ c: number }>('SELECT COUNT(*) as c FROM movies')?.c ?? 0;
      assert.ok(beforeMovies > 0);

      // Re-run safe auto-install over existing database -> must preserve every row
      const reinstallRes = runSafeAutoInstall(
        db,
        {
          driver: 'sqlite',
          providerHint: 'sqlite',
          source: 'default_sqlite',
          sourceLabel: 'Test SQLite',
          sqlitePath: dbPath,
          ssl: false,
          hasValidCredentials: true,
          envPriorityApplied: false,
        },
        { defaultLang: 'ar' }
      );
      assert.equal(reinstallRes.ok, true);
      const afterMovies = db.get<{ c: number }>('SELECT COUNT(*) as c FROM movies')?.c ?? 0;
      assert.equal(afterMovies, beforeMovies, 'Reinstall must never wipe existing catalog data');

      // Lock installation and verify plaintext recovery code is NOT stored in lock file
      const { lock, recoveryCode } = createInstallLockFile(lockPath);
      assert.match(recoveryCode, /^SHOOF-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
      const rawLock = fs.readFileSync(lockPath, 'utf8');
      assert.ok(!rawLock.includes(recoveryCode), 'Lock file must store only SHA-256 hash of recovery code');
      assert.equal(readInstallLockFile(lockPath)?.instanceId, lock.instanceId);

      // Wrong recovery code must fail and keep lock file intact
      const badCheck = verifyAndRemoveInstallLock('SHOOF-0000-0000-0000', { lockPath, adminPasscodeEnv: '' });
      assert.equal(badCheck.ok, false);
      assert.ok(fs.existsSync(lockPath), 'Lock file must remain after failed recovery attempt');

      // Valid one-time recovery code unlocks and removes lock file
      const goodCheck = verifyAndRemoveInstallLock(recoveryCode, { lockPath, adminPasscodeEnv: '' });
      assert.equal(goodCheck.ok, true);
      assert.equal(goodCheck.method, 'recovery_code');
      assert.ok(!fs.existsSync(lockPath), 'Lock file must be removed after valid recovery unlock');

      db.close();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
