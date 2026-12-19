import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { describe, it, before, after } from 'node:test';
import { SqliteAdapter } from '../server/db/adapter.ts';
import { resolveDatabaseConfig } from '../server/db/discovery.ts';
import { runSafeAutoInstall } from '../server/db/inspector.ts';
import { decryptDbCredentials } from '../server/db/vault.ts';
import { createApiApp } from '../server/createApp.ts';

interface IsolatedInstance {
  name: string;
  rootDir: string;
  dbPath: string;
  backupsDir: string;
  lockPath: string;
  vaultPath: string;
  keyPath: string;
  db: SqliteAdapter;
  server: http.Server;
  baseUrl: string;
  env: Record<string, string | undefined>;
}

async function createIsolatedInstance(
  name: string,
  env: Record<string, string | undefined>
): Promise<IsolatedInstance> {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), `shoof-customer-${name}-`));
  const dataDir = path.join(rootDir, 'data');
  const dbPath = path.join(dataDir, 'customer.sqlite');
  const backupsDir = path.join(dataDir, 'backups');
  const lockPath = path.join(dataDir, '.install.lock');
  const vaultPath = path.join(dataDir, 'runtime-db.enc.json');
  const keyPath = path.join(dataDir, '.instance-key');

  fs.mkdirSync(backupsDir, { recursive: true });
  const db = new SqliteAdapter(dbPath);
  const discovered = resolveDatabaseConfig(env, { manualConfigPath: vaultPath, allowDefaultSqlite: true });
  const init = runSafeAutoInstall(db, discovered, { defaultLang: 'ar' });
  assert.equal(init.ok, true, `${name} failed initial safe auto-install`);

  const app = createApiApp({ db, backupsDir, installLockPath: lockPath, vaultPath, env });
  const server = await new Promise<http.Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const addr = server.address() as { port: number };
  return {
    name,
    rootDir,
    dbPath,
    backupsDir,
    lockPath,
    vaultPath,
    keyPath,
    db,
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    env,
  };
}

async function closeInstance(inst: IsolatedInstance) {
  await new Promise<void>((resolve) => inst.server.close(() => resolve()));
  inst.db.close();
  fs.rmSync(inst.rootDir, { recursive: true, force: true });
}

async function req(inst: IsolatedInstance, urlPath: string, opts: RequestInit = {}) {
  const res = await fetch(`${inst.baseUrl}${urlPath}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const json = await res.json();
  return { status: res.status, json };
}

describe('Acceptance Test: Two Completely Independent Customer Installations', () => {
  let customerA: IsolatedInstance;
  let customerB: IsolatedInstance;
  let adminTokenA = '';
  let adminTokenB = '';
  let recoveryCodeA = '';
  let recoveryCodeB = '';
  let movieIdA = 0;
  let movieIdB = 0;

  before(async () => {
    // Customer A: Hosting account #1 with no pre-injected env DB (uses wizard manual MariaDB/MySQL)
    customerA = await createIsolatedInstance('alpha', {});
    // Customer B: Hosting account #2 with its own independent PostgreSQL env configuration
    customerB = await createIsolatedInstance('beta', {});
  });

  after(async () => {
    // Cleanup customerB if still alive
    if (fs.existsSync(customerB.rootDir)) {
      await closeInstance(customerB);
    }
    if (fs.existsSync(customerA.rootDir)) {
      await closeInstance(customerA);
    }
  });

  it('assigns globally unique instance IDs and independent storage paths', async () => {
    const healthA = await req(customerA, '/api/health');
    const healthB = await req(customerB, '/api/health');
    assert.equal(healthA.status, 200);
    assert.equal(healthB.status, 200);
    assert.ok(healthA.json.instance_id);
    assert.ok(healthB.json.instance_id);
    assert.notEqual(healthA.json.instance_id, healthB.json.instance_id);
    assert.notEqual(customerA.dbPath, customerB.dbPath);
  });

  it('stores separate AES-256-GCM encrypted credentials with unique keys that cannot cross-decrypt', async () => {
    const saveA = await req(customerA, '/api/installer/save-manual-db', {
      method: 'POST',
      body: JSON.stringify({
        driver: 'mariadb',
        host: 'mariadb.customer-alpha.example',
        port: 3306,
        database: 'alpha_streaming',
        username: 'alpha_db_user',
        password: 'AlphaOnlySecretPassword!1',
      }),
    });
    assert.equal(saveA.status, 200);
    assert.equal(saveA.json.encrypted, true);
    assert.equal(saveA.json.summary.providerHint, 'mariadb');

    const saveB = await req(customerB, '/api/installer/save-manual-db', {
      method: 'POST',
      body: JSON.stringify({
        driver: 'postgres',
        host: 'pg.customer-beta.example',
        port: 5432,
        database: 'beta_cinema',
        username: 'beta_db_user',
        password: 'BetaOnlySecretPassword!2',
        ssl: true,
      }),
    });
    assert.equal(saveB.status, 200);
    assert.equal(saveB.json.encrypted, true);
    assert.equal(saveB.json.summary.providerHint, 'postgres');
    assert.equal(saveB.json.summary.ssl, true);

    // Keys must be completely unique
    const keyA = fs.readFileSync(customerA.keyPath, 'utf8');
    const keyB = fs.readFileSync(customerB.keyPath, 'utf8');
    assert.notEqual(keyA, keyB);

    // Cross-decryption MUST fail
    const crossAB = decryptDbCredentials({ vaultPath: customerA.vaultPath, keyPath: customerB.keyPath });
    const crossBA = decryptDbCredentials({ vaultPath: customerB.vaultPath, keyPath: customerA.keyPath });
    assert.equal(crossAB, null);
    assert.equal(crossBA, null);

    // Own-key decryption returns strictly own credentials
    assert.equal(decryptDbCredentials({ vaultPath: customerA.vaultPath, keyPath: customerA.keyPath })?.database, 'alpha_streaming');
    assert.equal(decryptDbCredentials({ vaultPath: customerB.vaultPath, keyPath: customerB.keyPath })?.database, 'beta_cinema');
  });

  it('creates independent administrator accounts, locks independently, and rejects cross-instance recovery codes', async () => {
    const adminA = await req(customerA, '/api/installer/create-admin', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@alpha-tv.example', full_name: 'Alpha Owner', password: 'AlphaAdminPassword!1' }),
    });
    const adminB = await req(customerB, '/api/installer/create-admin', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@beta-stream.example', full_name: 'Beta Owner', password: 'BetaAdminPassword!2' }),
    });
    assert.equal(adminA.status, 201);
    assert.equal(adminB.status, 201);
    adminTokenA = adminA.json.token;
    adminTokenB = adminB.json.token;

    // Configure distinct site identities
    await req(customerA, '/api/installer/configure-site', {
      method: 'POST',
      body: JSON.stringify({ site_name: 'ALPHA CINEMA', site_url: 'https://alpha-tv.example', default_lang: 'ar' }),
    });
    await req(customerB, '/api/installer/configure-site', {
      method: 'POST',
      body: JSON.stringify({ site_name: 'BETA FLIX', site_url: 'https://beta-stream.example', default_lang: 'en' }),
    });

    const lockA = await req(customerA, '/api/installer/lock', { method: 'POST' });
    const lockB = await req(customerB, '/api/installer/lock', { method: 'POST' });
    assert.equal(lockA.status, 200);
    assert.equal(lockB.status, 200);
    recoveryCodeA = lockA.json.recovery_code;
    recoveryCodeB = lockB.json.recovery_code;
    assert.notEqual(recoveryCodeA, recoveryCodeB);

    // Cross-instance recovery unlock MUST fail
    const wrongUnlockB = await req(customerB, '/api/installer/unlock', {
      method: 'POST',
      body: JSON.stringify({ recovery_code: recoveryCodeA }),
    });
    assert.equal(wrongUnlockB.status, 403);

    const wrongUnlockA = await req(customerA, '/api/installer/unlock', {
      method: 'POST',
      body: JSON.stringify({ recovery_code: recoveryCodeB }),
    });
    assert.equal(wrongUnlockA.status, 403);

    // Own recovery code unlocks only own instance
    const unlockA = await req(customerA, '/api/installer/unlock', {
      method: 'POST',
      body: JSON.stringify({ recovery_code: recoveryCodeA }),
    });
    assert.equal(unlockA.status, 200);
    // Customer B must STILL remain locked
    const statusB = await req(customerB, '/api/installer/status');
    assert.equal(statusB.json.state.locked, true);
  });

  it('prevents cross-instance session tokens, catalog records, users, and settings leakage', async () => {
    // Customer A's admin token is rejected by Customer B and vice versa
    const crossAuthAB = await req(customerB, '/api/admin/stats', {
      headers: { Authorization: `Bearer ${adminTokenA}` },
    });
    const crossAuthBA = await req(customerA, '/api/admin/stats', {
      headers: { Authorization: `Bearer ${adminTokenB}` },
    });
    assert.equal(crossAuthAB.status, 401);
    assert.equal(crossAuthBA.status, 401);

    // Add unique movies in each installation
    const createdA = await req(customerA, '/api/admin/movies', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTokenA}` },
      body: JSON.stringify({
        title_en: 'Alpha Exclusive Documentary',
        title_ar: 'وثائقي ألفا الحصري',
        synopsis_en: 'Only exists on Customer Alpha.',
        release_year: 2026,
        duration_minutes: 95,
      }),
    });
    const createdB = await req(customerB, '/api/admin/movies', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTokenB}` },
      body: JSON.stringify({
        title_en: 'Beta Exclusive Thriller',
        title_ar: 'تشويق بيتا الحصري',
        synopsis_en: 'Only exists on Customer Beta.',
        release_year: 2026,
        duration_minutes: 112,
      }),
    });
    assert.equal(createdA.status, 201);
    assert.equal(createdB.status, 201);
    movieIdA = createdA.json.movie.id;
    movieIdB = createdB.json.movie.id;

    // Register a viewer strictly on Customer A
    const viewerA = await req(customerA, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: 'viewer@alpha-tv.example',
        full_name: 'Alpha Viewer',
        password: 'ViewerPassword!123',
      }),
    });
    assert.equal(viewerA.status, 201);

    // Verify zero leakage in catalog & settings
    const searchAlphaOnB = await req(customerB, '/api/search?q=Alpha%20Exclusive');
    const searchBetaOnA = await req(customerA, '/api/search?q=Beta%20Exclusive');
    assert.equal(searchAlphaOnB.json.total, 0);
    assert.equal(searchBetaOnA.json.total, 0);

    const settingsA = await req(customerA, '/api/settings');
    const settingsB = await req(customerB, '/api/settings');
    assert.equal(settingsA.json.settings.site_name, 'ALPHA CINEMA');
    assert.equal(settingsB.json.settings.site_name, 'BETA FLIX');

    // Verify user counts remain strictly isolated
    const statsA = await req(customerA, '/api/admin/stats', { headers: { Authorization: `Bearer ${adminTokenA}` } });
    const statsB = await req(customerB, '/api/admin/stats', { headers: { Authorization: `Bearer ${adminTokenB}` } });
    assert.equal(statsA.json.totals.users, 2); // alpha admin + alpha viewer
    assert.equal(statsB.json.totals.users, 1); // beta admin only

    // Verify both movie IDs are completely independent
    assert.ok(movieIdA > 0 && movieIdB > 0);
  });

  it('keeps Customer B completely healthy after Customer A is destroyed', async () => {
    await closeInstance(customerA);
    assert.equal(fs.existsSync(customerA.rootDir), false);

    const healthB = await req(customerB, '/api/health');
    assert.equal(healthB.status, 200);
    assert.equal(healthB.json.ok, true);

    const searchB = await req(customerB, '/api/search?q=Beta%20Exclusive');
    assert.equal(searchB.status, 200);
    assert.equal(searchB.json.total, 1);
  });
});
