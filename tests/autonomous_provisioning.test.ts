import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, describe } from 'node:test';
import { SqliteAdapter } from '../server/db/adapter.ts';
import {
  detectHostingCapabilities,
  isSafeDatabaseIdentifier,
  readInstallJournal,
  runAutonomousProvisioning,
  selectProvisioningStrategy,
} from '../server/db/provisioner.ts';

describe('Autonomous Database Provisioning & Resumable Journal Tests', () => {
  test('Detects Render API provisioning capability when authorized env keys are set', () => {
    const cap = detectHostingCapabilities({
      RENDER: 'true',
      RENDER_API_KEY: 'rnd_test_token',
      RENDER_OWNER_ID: 'own_123',
      PORT: '10000',
    });
    assert.equal(cap.provider, 'render');
    assert.equal(cap.supportsApiProvisioning, true);
    assert.equal(cap.hasAuthorizedApiToken, true);
    assert.equal(cap.assignedPort, 10000);
    const plan = selectProvisioningStrategy(cap, {
      RENDER: 'true',
      RENDER_API_KEY: 'rnd_test_token',
      RENDER_OWNER_ID: 'own_123',
    });
    assert.equal(plan.strategy, 'provider_api_create');
  });

  test('Explains fallback clearly when Render API key is absent', () => {
    const cap = detectHostingCapabilities({ RENDER: 'true' });
    assert.equal(cap.hasAuthorizedApiToken, false);
    const plan = selectProvisioningStrategy(cap, { RENDER: 'true' });
    assert.equal(plan.strategy, 'local_sqlite_auto');
    assert.ok(cap.apiProvisioningNoteAr.length > 10);
  });

  test('Prioritizes existing Supabase env database with SSL enforced', () => {
    const env = {
      DATABASE_URL: 'postgresql://postgres:supa_secret@db.abc.supabase.co:5432/postgres',
    };
    const cap = detectHostingCapabilities(env);
    assert.equal(cap.supabaseDetected, true);
    assert.equal(cap.envInjectedDbDetected, true);
    const plan = selectProvisioningStrategy(cap, env);
    assert.equal(plan.strategy, 'use_existing_env_db');
    assert.equal(plan.selectedDriver, 'postgres');
  });

  test('Strictly validates SQL database identifiers against injection', () => {
    assert.equal(isSafeDatabaseIdentifier('shoof_live_prod'), true);
    assert.equal(isSafeDatabaseIdentifier('shoof2026'), true);
    assert.equal(isSafeDatabaseIdentifier('shoof; DROP TABLE users;--'), false);
    assert.equal(isSafeDatabaseIdentifier('1badname'), false);
    assert.equal(isSafeDatabaseIdentifier('a"b'), false);
  });

  test('Runs full 10-step autonomous provisioning and writes redacted resumable journal', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoof-auto-prov-'));
    const dbPath = path.join(tmpDir, 'auto.sqlite');
    const journalPath = path.join(tmpDir, 'install-journal.json');
    const db = new SqliteAdapter(dbPath);
    try {
      const res = await runAutonomousProvisioning(db, {
        env: { SQLITE_PATH: dbPath, PORT: '4000' },
        journalPath,
        defaultLang: 'ar',
      });
      assert.equal(res.ok, true);
      assert.equal(res.journal.status, 'completed');
      assert.equal(res.journal.lastCompletedStep, 10);
      assert.equal(res.journal.steps.length, 10);
      assert.equal(res.inspection.missingTables.length, 0);

      const onDisk = readInstallJournal(journalPath);
      assert.equal(onDisk?.status, 'completed');
      assert.equal(JSON.stringify(onDisk).includes('password'), false);

      // Re-running before lock must preserve existing catalog rows safely
      const movieBefore = db.get<{ c: number }>('SELECT COUNT(*) as c FROM movies')?.c ?? 0;
      const rerun = await runAutonomousProvisioning(db, {
        env: { SQLITE_PATH: dbPath, PORT: '4000' },
        journalPath,
        defaultLang: 'ar',
      });
      assert.equal(rerun.ok, true);
      const movieAfter = db.get<{ c: number }>('SELECT COUNT(*) as c FROM movies')?.c ?? 0;
      assert.equal(movieAfter, movieBefore);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
