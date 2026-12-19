# SHOOF LIVE — Multilingual Streaming CMS

**SHOOF LIVE** is a lightweight movie and TV series streaming CMS inspired by Fliqs, featuring English & Arabic (LTR/RTL) interfaces, a full Node.js 22+ REST API with native SQLite, a companion PHP 8.2+ edition for shared hosting, normalized SQL migrations, an Admin Dashboard, a Backup & Update Manager, and a 10-step Installation Wizard.

## Quick Start (Node.js 22+)

```bash
npm install
npm run dev
```

Visit `http://localhost:3000` to browse the catalog, `/install` to run the 10-step setup wizard, or `/admin` after claiming the administrator account.

## Scripts

- `npm run dev` — Run Express API + Vite dev middleware on port 3000.
- `npm run build` — Build optimized frontend bundle into `/dist`.
- `npm start` — Serve production build and REST API.
- `npm test` — Execute automated API, auth, migration, SEO, and backup tests.
- `npm run lint` — TypeScript type check.

## Hosting Guides

- **Node.js (Render / Koyeb / VPS / Docker)**: See `Dockerfile`, `docker-compose.yml`, and `.env.example`. Set `DB_DRIVER=sqlite` (default) or configure `DATABASE_URL` with `pg`/`mysql2` and run `/database/migrations/postgres.sql` or `mysql.sql`.
- **PHP 8.2+ (cPanel / Apache / Nginx)**: Upload `/php-edition/` and built `/dist` assets, ensure PHP extensions `pdo_sqlite` / `pdo_mysql` / `pdo_pgsql` are enabled, and configure DB environment variables. Note: The PHP edition mirrors the core read API and environment detection; full write parity is provided by the Node.js edition.

## Security Highlights

- Passwords hashed with `scrypt` and verified with timing-safe comparison.
- Session tokens hashed with SHA-256 in the database and delivered via in-memory `Authorization: Bearer` headers (plus `HttpOnly; Secure; SameSite=None; Partitioned` cookie support with Origin CSRF checks).
- Parameterized prepared statements across all database queries.
- Installer locking prevents unauthorized reinstallation once completed.
- Path confinement and SHA-256 integrity verification on all backup archives.
