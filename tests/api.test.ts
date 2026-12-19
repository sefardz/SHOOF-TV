import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { test, describe, before, after } from 'node:test';
import { SqliteAdapter } from '../server/db/adapter.ts';
import { runMigrations } from '../server/db/migrations.ts';
import { seedDatabase } from '../server/db/seed.ts';
import { createApiApp } from '../server/createApp.ts';
import { hashPassword, verifyPassword, safeUrl, isPathInside } from '../server/security.ts';

describe('SHOOF LIVE Security & Utility Unit Tests', () => {
  test('scrypt password hashing and verification', () => {
    const hash = hashPassword('StrongPass!2026');
    assert.ok(hash.startsWith('scrypt:'));
    assert.equal(verifyPassword('StrongPass!2026', hash), true);
    assert.equal(verifyPassword('WrongPass', hash), false);
  });

  test('safeUrl blocks javascript and protocol-relative schemes', () => {
    assert.equal(safeUrl('javascript:alert(1)'), '');
    assert.equal(safeUrl('data:text/html,<script>'), '');
    assert.equal(safeUrl('//evil.example/x'), '');
    assert.equal(safeUrl('/movie/test'), '/movie/test');
    assert.equal(safeUrl('https://example.com/video.mp4'), 'https://example.com/video.mp4');
  });

  test('isPathInside prevents directory traversal', () => {
    const base = path.resolve(os.tmpdir(), 'shoof-test-base');
    assert.equal(isPathInside(base, path.join(base, 'backup.json')), true);
    assert.equal(isPathInside(base, path.join(base, '../secret.txt')), false);
  });
});

describe('SHOOF LIVE API, Installer, Auth, Admin, Backup & SEO Integration Tests', () => {
  let tmpDir: string;
  let db: SqliteAdapter;
  let server: http.Server;
  let baseUrl: string;
  let adminToken = '';

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoof-live-test-'));
    db = new SqliteAdapter(path.join(tmpDir, 'test.sqlite'));
    runMigrations(db);
    seedDatabase(db);
    const app = createApiApp({
      db,
      backupsDir: path.join(tmpDir, 'backups'),
      installLockPath: path.join(tmpDir, '.install.lock'),
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function api(urlPath: string, opts: RequestInit = {}) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* xml/vtt/text */ }
    return { status: res.status, json, text, headers: res.headers };
  }

  test('health endpoint returns seeded catalog counts', async () => {
    const r = await api('/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.ok(r.json.catalog.movies >= 6);
    assert.ok(r.json.catalog.series >= 3);
  });

  test('movies, series, search, and WebVTT subtitle endpoints work', async () => {
    const movies = await api('/api/movies');
    assert.equal(movies.status, 200);
    const firstMovie = movies.json.movies[0];
    assert.ok(firstMovie.slug);

    const search = await api('/api/search?q=meridian');
    assert.equal(search.status, 200);
    assert.ok(search.json.total >= 1);

    const subUrl = firstMovie.subtitles[0].url;
    const vtt = await api(subUrl);
    assert.equal(vtt.status, 200);
    assert.ok(vtt.text.startsWith('WEBVTT'));
  });

  test('SEO sitemap.xml and robots.txt render valid output', async () => {
    const robots = await api('/robots.txt');
    assert.equal(robots.status, 200);
    assert.ok(robots.text.includes('Sitemap:'));

    const sitemap = await api('/sitemap.xml');
    assert.equal(sitemap.status, 200);
    assert.ok(sitemap.text.includes('<urlset'));
    assert.ok(sitemap.text.includes('/movie/the-last-meridian'));
  });

  test('admin routes reject unauthenticated access', async () => {
    const r = await api('/api/admin/stats');
    assert.equal(r.status, 401);
  });

  test('installer creates first admin, configures site, verifies, and locks', async () => {
    const env = await api('/api/installer/detect-environment');
    assert.equal(env.status, 200);
    assert.equal(env.json.environment.sqliteBuiltIn, true);

    const claim = await api('/api/installer/create-admin', {
      method: 'POST',
      body: JSON.stringify({
        email: 'owner@shoof.test',
        full_name: 'Site Owner',
        password: 'AdminPassword123!',
      }),
    });
    assert.equal(claim.status, 201);
    adminToken = claim.json.token;

    const verify = await api('/api/installer/verify', { method: 'POST' });
    assert.equal(verify.status, 200);
    assert.equal(verify.json.ok, true);

    const lock = await api('/api/installer/lock', { method: 'POST' });
    assert.equal(lock.status, 200);
    assert.equal(lock.json.locked, true);
    assert.match(lock.json.recovery_code, /^SHOOF-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);

    // Locked installer refuses subsequent lock or mutation
    const relock = await api('/api/installer/lock', { method: 'POST' });
    assert.equal(relock.status, 409);

    const badUnlock = await api('/api/installer/unlock', {
      method: 'POST',
      body: JSON.stringify({ recovery_code: 'SHOOF-0000-0000-0000' }),
    });
    assert.equal(badUnlock.status, 403);

    const goodUnlock = await api('/api/installer/unlock', {
      method: 'POST',
      body: JSON.stringify({ recovery_code: lock.json.recovery_code }),
    });
    assert.equal(goodUnlock.status, 200);
    assert.equal(goodUnlock.json.locked, false);
  });

  test('admin CRUD, backup creation, and checksum verification work', async () => {
    const authHeaders = { Authorization: `Bearer ${adminToken}` };
    const created = await api('/api/admin/movies', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title_en: 'Test Horizon',
        title_ar: 'أفق تجريبي',
        synopsis_en: 'Integration test film entry.',
        release_year: 2026,
        duration_minutes: 98,
      }),
    });
    assert.equal(created.status, 201);
    const id = created.json.movie.id;

    const backup = await api('/api/backups', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ backup_type: 'full', note: 'Test snapshot' }),
    });
    assert.equal(backup.status, 201);

    const check = await api(`/api/backups/${backup.json.backup.id}/verify`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(check.status, 200);
    assert.equal(check.json.valid, true);

    const del = await api(`/api/admin/movies/${id}`, { method: 'DELETE', headers: authHeaders });
    assert.equal(del.status, 200);
  });
});
