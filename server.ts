import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { SqliteAdapter } from './server/db/adapter.ts';
import { resolveDatabaseConfig, toPublicDatabaseSummary } from './server/db/discovery.ts';
import { runSafeAutoInstall } from './server/db/inspector.ts';
import { createApiApp } from './server/createApp.ts';

async function bootstrap() {
  const discovered = resolveDatabaseConfig(process.env, { allowDefaultSqlite: true });
  const publicSummary = toPublicDatabaseSummary(discovered);

  // Use native SQLite runtime storage (with safe automatic non-destructive initialization).
  // External PostgreSQL/Supabase/MySQL connections detected via env are inspected & tested cleanly in the installer.
  const sqliteTarget = discovered.driver === 'sqlite' ? discovered.sqlitePath : process.env.SQLITE_PATH;
  const db = new SqliteAdapter(sqliteTarget);
  runSafeAutoInstall(db, discovered, { defaultLang: 'ar' });

  const app = createApiApp({ db });
  const port = Number(process.env.PORT || 3000);
  const host = '0.0.0.0';
  const isProd = process.env.NODE_ENV === 'production';

  // Dynamic DB-managed redirect lookup for public page routes
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/src/') || req.path.startsWith('/assets/')) {
      next();
      return;
    }
    const match = db.get<{ id: number; target_path: string; status_code: number }>(
      'SELECT id, target_path, status_code FROM redirects WHERE source_path = ?',
      [req.path]
    );
    if (match) {
      db.run('UPDATE redirects SET hits = hits + 1 WHERE id = ?', [match.id]);
      res.redirect(match.status_code, match.target_path);
      return;
    }
    next();
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { index: false }));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, host, () => {
    console.log(
      `SHOOF LIVE listening on http://${host}:${port} | db=${publicSummary.driver} (${publicSummary.source})`
    );
  });
}

bootstrap().catch((err) => {
  console.error('Failed to boot SHOOF LIVE:', err);
  process.exit(1);
});
