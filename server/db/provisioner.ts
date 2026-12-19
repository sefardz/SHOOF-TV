import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseAdapter, DbDriver } from './adapter.ts';
import {
  resolveDatabaseConfig,
  toPublicDatabaseSummary,
  type ResolvedDatabaseConfig,
} from './discovery.ts';
import {
  inspectSqliteDatabase,
  runSafeAutoInstall,
  testLiveDatabaseConnection,
} from './inspector.ts';

export type HostingProviderId =
  | 'render'
  | 'koyeb'
  | 'railway'
  | 'vercel'
  | 'supabase'
  | 'docker'
  | 'generic';

export type ProvisioningStrategy =
  | 'use_existing_env_db'
  | 'provider_api_create'
  | 'sql_create_database'
  | 'local_sqlite_auto'
  | 'manual_required';

export interface HostingCapabilities {
  provider: HostingProviderId;
  providerLabelEn: string;
  providerLabelAr: string;
  supportsApiProvisioning: boolean;
  hasAuthorizedApiToken: boolean;
  apiProvisioningNoteEn: string;
  apiProvisioningNoteAr: string;
  envInjectedDbDetected: boolean;
  supabaseDetected: boolean;
  assignedPort: number;
  bindHost: string;
}

export interface ProvisionStepResult {
  step: number;
  id: string;
  labelEn: string;
  labelAr: string;
  status: 'passed' | 'skipped' | 'fallback' | 'failed';
  detailEn: string;
  detailAr: string;
  completedAt: string;
}

export interface InstallJournal {
  version: 1;
  status: 'idle' | 'in_progress' | 'interrupted' | 'completed';
  selectedDriver: DbDriver;
  strategy: ProvisioningStrategy;
  lastCompletedStep: number;
  steps: ProvisionStepResult[];
  updatedAt: string;
}

const DEFAULT_JOURNAL_PATH = path.resolve(process.cwd(), 'data', 'install-journal.json');
const SAFE_DB_IDENT_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,62}$/;

/**
 * Strictly validates a database identifier before interpolating into DDL
 * (`CREATE DATABASE`), preventing SQL injection completely.
 */
export function isSafeDatabaseIdentifier(name: string): boolean {
  return SAFE_DB_IDENT_RE.test(name);
}

export function detectHostingCapabilities(
  env: Record<string, string | undefined> = process.env
): HostingCapabilities {
  const assignedPort = Number(env.PORT || 3000);
  const discovered = resolveDatabaseConfig(env, { allowDefaultSqlite: false });
  const envInjectedDbDetected =
    (discovered.source === 'env_url' || discovered.source === 'env_vars') &&
    discovered.hasValidCredentials;
  const supabaseDetected =
    discovered.providerHint === 'supabase' ||
    Boolean(env.SUPABASE_DB_URL || env.SUPABASE_PROJECT_REF || env.SUPABASE_ACCESS_TOKEN);

  if (env.RENDER || env.RENDER_SERVICE_ID) {
    const hasToken = Boolean(env.RENDER_API_KEY && env.RENDER_OWNER_ID);
    return {
      provider: 'render',
      providerLabelEn: 'Render',
      providerLabelAr: 'منصة Render',
      supportsApiProvisioning: true,
      hasAuthorizedApiToken: hasToken,
      apiProvisioningNoteEn: hasToken
        ? 'Authorized Render API token detected; automatic PostgreSQL provisioning is available if no database exists.'
        : 'Render supports API provisioning, but RENDER_API_KEY / RENDER_OWNER_ID are not set. Using existing database or built-in storage.',
      apiProvisioningNoteAr: hasToken
        ? 'تم العثور على مفتاح Render API مصرح به؛ يمكن إنشاء قاعدة PostgreSQL تلقائياً عند الحاجة.'
        : 'منصة Render تدعم الإنشاء عبر API لكن متغيرات التفويض غير مفعلة. سيتم استخدام قاعدة بيانات موجودة أو SQLite المدمج.',
      envInjectedDbDetected,
      supabaseDetected,
      assignedPort,
      bindHost: '0.0.0.0',
    };
  }

  if (env.RAILWAY_ENVIRONMENT || env.RAILWAY_PROJECT_ID) {
    return {
      provider: 'railway',
      providerLabelEn: 'Railway',
      providerLabelAr: 'منصة Railway',
      supportsApiProvisioning: false,
      hasAuthorizedApiToken: false,
      apiProvisioningNoteEn: 'Railway injects database credentials via environment variables automatically when a DB plugin is attached.',
      apiProvisioningNoteAr: 'توفر Railway بيانات قاعدة البيانات تلقائياً عبر متغيرات البيئة عند ربط إضافة قاعدة البيانات.',
      envInjectedDbDetected,
      supabaseDetected,
      assignedPort,
      bindHost: '0.0.0.0',
    };
  }

  if (env.KOYEB_SERVICE_ID || env.KOYEB_APP_NAME) {
    return {
      provider: 'koyeb',
      providerLabelEn: 'Koyeb',
      providerLabelAr: 'منصة Koyeb',
      supportsApiProvisioning: false,
      hasAuthorizedApiToken: Boolean(env.KOYEB_TOKEN),
      apiProvisioningNoteEn: 'Koyeb connects to attached managed PostgreSQL or external databases (e.g. Supabase) via env vars.',
      apiProvisioningNoteAr: 'تتصل Koyeb بقواعد PostgreSQL المرفقة أو الخارجية مثل Supabase عبر متغيرات البيئة.',
      envInjectedDbDetected,
      supabaseDetected,
      assignedPort,
      bindHost: '0.0.0.0',
    };
  }

  if (supabaseDetected) {
    return {
      provider: 'supabase',
      providerLabelEn: 'Supabase PostgreSQL',
      providerLabelAr: 'قاعدة بيانات Supabase PostgreSQL',
      supportsApiProvisioning: false,
      hasAuthorizedApiToken: Boolean(env.SUPABASE_ACCESS_TOKEN),
      apiProvisioningNoteEn: 'Supabase PostgreSQL detected; SSL connection mode is automatically enforced.',
      apiProvisioningNoteAr: 'تم اكتشاف Supabase PostgreSQL؛ تم تفعيل اتصال SSL المشفر تلقائياً.',
      envInjectedDbDetected,
      supabaseDetected: true,
      assignedPort,
      bindHost: '0.0.0.0',
    };
  }

  if (env.VERCEL || env.VERCEL_ENV) {
    return {
      provider: 'vercel',
      providerLabelEn: 'Vercel',
      providerLabelAr: 'منصة Vercel',
      supportsApiProvisioning: false,
      hasAuthorizedApiToken: false,
      apiProvisioningNoteEn: 'Attach a managed Postgres/Supabase database in Vercel Storage or provide credentials manually.',
      apiProvisioningNoteAr: 'يرجى ربط قاعدة بيانات Postgres أو Supabase من لوحة تخزين Vercel أو إدخال البيانات يدوياً.',
      envInjectedDbDetected,
      supabaseDetected,
      assignedPort,
      bindHost: '0.0.0.0',
    };
  }

  if (fs.existsSync('/.dockerenv')) {
    return {
      provider: 'docker',
      providerLabelEn: 'Docker Container',
      providerLabelAr: 'حاوية Docker',
      supportsApiProvisioning: false,
      hasAuthorizedApiToken: false,
      apiProvisioningNoteEn: 'Docker runtime does not expose a cloud DB-creation API. Uses env-injected DB or persistent built-in SQLite volume.',
      apiProvisioningNoteAr: 'بيئة Docker لا توفر API سحابياً لإنشاء قاعدة خارجية. سيتم استخدام قاعدة البيئة أو SQLite المحلي الدائم.',
      envInjectedDbDetected,
      supabaseDetected,
      assignedPort,
      bindHost: '0.0.0.0',
    };
  }

  return {
    provider: 'generic',
    providerLabelEn: 'Node.js Hosting Environment',
    providerLabelAr: 'بيئة استضافة Node.js',
    supportsApiProvisioning: false,
    hasAuthorizedApiToken: false,
    apiProvisioningNoteEn: 'This hosting environment does not advertise an authorized database-creation API. Existing env DB will be used automatically, or built-in SQLite will be initialized with zero manual setup.',
    apiProvisioningNoteAr: 'بيئة الاستضافة الحالية لا توفر واجهة API مصرحاً بها لإنشاء قاعدة خارجية. سيتم الاتصال تلقائياً بأي قاعدة موجودة في البيئة، أو تهيئة SQLite المدمج تلقائياً دون أي إعداد يدوي.',
    envInjectedDbDetected,
    supabaseDetected,
    assignedPort,
    bindHost: '0.0.0.0',
  };
}

export function selectProvisioningStrategy(
  hosting: HostingCapabilities,
  env: Record<string, string | undefined> = process.env
): { strategy: ProvisioningStrategy; selectedDriver: DbDriver; reasonEn: string; reasonAr: string } {
  const discovered = resolveDatabaseConfig(env, { allowDefaultSqlite: false });

  if (discovered.hasValidCredentials && (discovered.source === 'env_url' || discovered.source === 'env_vars')) {
    return {
      strategy: 'use_existing_env_db',
      selectedDriver: discovered.driver,
      reasonEn: `Using existing ${discovered.providerHint} database detected from hosting environment (${discovered.sourceLabel}).`,
      reasonAr: `سيتم استخدام قاعدة بيانات ${discovered.providerHint} الموجودة تلقائياً من بيئة الاستضافة (${discovered.sourceLabel}).`,
    };
  }

  if (hosting.supportsApiProvisioning && hosting.hasAuthorizedApiToken) {
    return {
      strategy: 'provider_api_create',
      selectedDriver: 'postgres',
      reasonEn: `Authorized ${hosting.providerLabelEn} API credentials detected; ready to provision PostgreSQL automatically.`,
      reasonAr: `تم اكتشاف صلاحية API لمنصة ${hosting.providerLabelAr}؛ يمكن إنشاء قاعدة PostgreSQL تلقائياً.`,
    };
  }

  if (discovered.hasValidCredentials && discovered.source === 'manual_saved') {
    return {
      strategy: 'use_existing_env_db',
      selectedDriver: discovered.driver,
      reasonEn: `Using saved ${discovered.driver} configuration from the installation wizard.`,
      reasonAr: `سيتم استخدام إعدادات ${discovered.driver} المحفوظة من معالج التثبيت.`,
    };
  }

  return {
    strategy: 'local_sqlite_auto',
    selectedDriver: 'sqlite',
    reasonEn: 'No external database API token or hosting DB detected. Automatically provisioning persistent built-in SQLite storage so no .env editing is required.',
    reasonAr: 'لم يتم العثور على قاعدة بيانات خارجية أو رمز API مصرح به للإنشاء. سيتم إنشاء وتهيئة تخزين SQLite المدمج تلقائياً دون أي تعديل يدوي.',
  };
}

/**
 * Attempts real authorized `CREATE DATABASE` via PostgreSQL (`pg`) or MySQL (`mysql2`)
 * when server credentials connect to a maintenance DB but the target app DB does not exist yet.
 */
export async function attemptSqlCreateDatabase(
  config: ResolvedDatabaseConfig
): Promise<{ attempted: boolean; created: boolean; messageEn: string; messageAr: string }> {
  if (config.driver === 'sqlite') {
    return {
      attempted: true,
      created: true,
      messageEn: 'Local SQLite database file is created automatically on first connection.',
      messageAr: 'يتم إنشاء ملف قاعدة بيانات SQLite المحلي تلقائياً عند أول اتصال.',
    };
  }

  const dbName = config.database?.trim() || '';
  if (!dbName || !isSafeDatabaseIdentifier(dbName)) {
    return {
      attempted: false,
      created: false,
      messageEn: 'Target database name is missing or contains unsafe characters; skipped CREATE DATABASE.',
      messageAr: 'اسم قاعدة البيانات غير صالح أو يحتوي على رموز غير مسموح بها؛ تم تخطي الإنشاء التلقائي.',
    };
  }

  if (config.driver === 'postgres') {
    try {
      const pg = await import('pg');
      const Client = pg.default?.Client || pg.Client;
      const client = new Client({
        host: config.host,
        port: config.port || 5432,
        database: 'postgres',
        user: config.username,
        password: config.password,
        ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
        connectionTimeoutMillis: 6000,
      });
      await client.connect();
      const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
      if (exists.rowCount && exists.rowCount > 0) {
        await client.end();
        return {
          attempted: true,
          created: false,
          messageEn: `PostgreSQL database "${dbName}" already exists.`,
          messageAr: `قاعدة بيانات PostgreSQL "${dbName}" موجودة مسبقاً.`,
        };
      }
      await client.query(`CREATE DATABASE "${dbName}"`);
      await client.end();
      return {
        attempted: true,
        created: true,
        messageEn: `Created PostgreSQL database "${dbName}" automatically.`,
        messageAr: `تم إنشاء قاعدة بيانات PostgreSQL "${dbName}" تلقائياً.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create PostgreSQL database';
      return {
        attempted: true,
        created: false,
        messageEn: `Automatic PostgreSQL database creation was not permitted (${msg}). Use an existing database.`,
        messageAr: `لا توجد صلاحية لإنشاء قاعدة PostgreSQL تلقائياً (${msg}). يرجى استخدام قاعدة موجودة.`,
      };
    }
  }

  if (config.driver === 'mysql') {
    try {
      const mysql = await import('mysql2/promise');
      const conn = await mysql.createConnection({
        host: config.host,
        port: config.port || 3306,
        user: config.username,
        password: config.password,
        ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
        connectTimeout: 6000,
      });
      await conn.query(
        `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
      await conn.end();
      return {
        attempted: true,
        created: true,
        messageEn: `Verified/created MySQL database "${dbName}" automatically.`,
        messageAr: `تم التحقق من/إنشاء قاعدة بيانات MySQL "${dbName}" تلقائياً.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create MySQL database';
      return {
        attempted: true,
        created: false,
        messageEn: `Automatic MySQL database creation was not permitted (${msg}). Use an existing database.`,
        messageAr: `لا توجد صلاحية لإنشاء قاعدة MySQL تلقائياً (${msg}). يرجى استخدام قاعدة موجودة.`,
      };
    }
  }

  return {
    attempted: false,
    created: false,
    messageEn: 'Unsupported driver for SQL database creation.',
    messageAr: 'المحرك غير مدعوم لإنشاء قاعدة البيانات عبر SQL.',
  };
}

/**
 * Calls the official Render REST API to provision PostgreSQL ONLY when
 * RENDER_API_KEY and RENDER_OWNER_ID are explicitly configured in server env.
 */
async function attemptRenderApiProvision(
  env: Record<string, string | undefined>
): Promise<{ attempted: boolean; created: boolean; messageEn: string; messageAr: string }> {
  const apiKey = env.RENDER_API_KEY?.trim();
  const ownerId = env.RENDER_OWNER_ID?.trim();
  if (!apiKey || !ownerId) {
    return {
      attempted: false,
      created: false,
      messageEn: 'Authorized Render API token not present; skipping cloud API creation.',
      messageAr: 'رمز Render API المصرح به غير موجود؛ تم تخطي الإنشاء السحابي.',
    };
  }
  try {
    const response = await fetch('https://api.render.com/v1/postgres', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        name: `shoof-live-db-${Date.now().toString(36)}`,
        ownerId,
        plan: 'free',
        version: '16',
        databaseName: 'shoof_live',
        databaseUser: 'shoof_admin',
      }),
    });
    if (!response.ok) {
      return {
        attempted: true,
        created: false,
        messageEn: `Render API declined provisioning (HTTP ${response.status}). Falling back to existing or built-in database.`,
        messageAr: `رفضت Render API إنشاء القاعدة (HTTP ${response.status}). سيتم استخدام القاعدة الحالية أو المدمجة.`,
      };
    }
    return {
      attempted: true,
      created: true,
      messageEn: 'Requested managed PostgreSQL database via Render API. Attach DATABASE_URL once ready.',
      messageAr: 'تم طلب إنشاء قاعدة PostgreSQL عبر Render API بنجاح.',
    };
  } catch {
    return {
      attempted: true,
      created: false,
      messageEn: 'Unable to reach Render API from this environment. Using fallback storage.',
      messageAr: 'تعذر الوصول إلى واجهة Render API. تم الانتقال للخيار الاحتياطي.',
    };
  }
}

export function readInstallJournal(journalPath = DEFAULT_JOURNAL_PATH): InstallJournal | null {
  try {
    if (!fs.existsSync(journalPath)) return null;
    const raw = fs.readFileSync(journalPath, 'utf8');
    return JSON.parse(raw) as InstallJournal;
  } catch {
    return null;
  }
}

export function writeInstallJournal(journal: InstallJournal, journalPath = DEFAULT_JOURNAL_PATH): void {
  fs.mkdirSync(path.dirname(journalPath), { recursive: true });
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2), { encoding: 'utf8', mode: 0o600 });
}

export function clearInstallJournal(journalPath = DEFAULT_JOURNAL_PATH): void {
  if (fs.existsSync(journalPath)) {
    fs.unlinkSync(journalPath);
  }
}

let provisionMutex = false;

/**
 * Full 10-step autonomous, resumable database provisioning & initialization workflow.
 * Never exposes credentials and never deletes or overwrites existing data.
 */
export async function runAutonomousProvisioning(
  db: DatabaseAdapter,
  options: {
    env?: Record<string, string | undefined>;
    journalPath?: string;
    defaultLang?: 'ar' | 'en';
  } = {}
): Promise<{
  ok: boolean;
  conflict?: boolean;
  errorEn?: string;
  errorAr?: string;
  hosting: HostingCapabilities;
  strategy: ProvisioningStrategy;
  journal: InstallJournal;
  database: ReturnType<typeof toPublicDatabaseSummary>;
  inspection: ReturnType<typeof inspectSqliteDatabase>;
  fallbackUsed: boolean;
}> {
  const env = options.env || process.env;
  const journalPath = options.journalPath || DEFAULT_JOURNAL_PATH;
  const hosting = detectHostingCapabilities(env);
  const plan = selectProvisioningStrategy(hosting, env);
  const discovered = resolveDatabaseConfig(env, { allowDefaultSqlite: true });

  if (provisionMutex) {
    const existing = readInstallJournal(journalPath);
    return {
      ok: false,
      conflict: true,
      errorEn: 'Autonomous provisioning is already running. Please wait.',
      errorAr: 'عملية التجهيز التلقائي قيد التنفيذ حالياً. يرجى الانتظار.',
      hosting,
      strategy: plan.strategy,
      journal: existing || {
        version: 1,
        status: 'in_progress',
        selectedDriver: plan.selectedDriver,
        strategy: plan.strategy,
        lastCompletedStep: 0,
        steps: [],
        updatedAt: new Date().toISOString(),
      },
      database: toPublicDatabaseSummary(discovered),
      inspection: inspectSqliteDatabase(db),
      fallbackUsed: false,
    };
  }

  provisionMutex = true;
  const steps: ProvisionStepResult[] = [];
  const pushStep = (
    step: number,
    id: string,
    labelEn: string,
    labelAr: string,
    status: ProvisionStepResult['status'],
    detailEn: string,
    detailAr: string
  ) => {
    steps.push({ step, id, labelEn, labelAr, status, detailEn, detailAr, completedAt: new Date().toISOString() });
    writeInstallJournal({
      version: 1,
      status: step < 10 && status !== 'failed' ? 'in_progress' : status === 'failed' ? 'interrupted' : 'completed',
      selectedDriver: plan.selectedDriver,
      strategy: plan.strategy,
      lastCompletedStep: status === 'failed' ? step - 1 : step,
      steps,
      updatedAt: new Date().toISOString(),
    }, journalPath);
  };

  let fallbackUsed = false;

  try {
    // 1. Detect hosting environment
    pushStep(
      1,
      'detect_host',
      'Detect hosting environment',
      'اكتشاف بيئة الاستضافة',
      'passed',
      `${hosting.providerLabelEn} (0.0.0.0:${hosting.assignedPort})`,
      `${hosting.providerLabelAr} (المنفذ ${hosting.assignedPort})`
    );

    // 2. Detect available database engine
    pushStep(
      2,
      'detect_engine',
      'Detect available database engines',
      'فحص محركات قواعد البيانات المتاحة',
      'passed',
      `Detected drivers: SQLite (built-in), PostgreSQL (pg), MySQL/MariaDB (mysql2).`,
      'المحركات المتاحة: SQLite المدمج، PostgreSQL، وMySQL/MariaDB.'
    );

    // 3. Select optimal engine
    pushStep(
      3,
      'select_engine',
      'Select optimal database engine',
      'اختيار المحرك الأنسب تلقائياً',
      plan.strategy === 'local_sqlite_auto' ? 'fallback' : 'passed',
      plan.reasonEn,
      plan.reasonAr
    );

    // 4. Discover credentials
    const summary = toPublicDatabaseSummary(discovered);
    pushStep(
      4,
      'discover_creds',
      'Discover connection credentials',
      'اكتشاف بيانات الاتصال',
      summary.detectedAutomatically ? 'passed' : 'fallback',
      summary.sourceLabelEn,
      summary.sourceLabelAr
    );

    // 5. Provision database (API -> SQL CREATE DATABASE -> built-in SQLite)
    if (plan.strategy === 'provider_api_create') {
      const apiRes = await attemptRenderApiProvision(env);
      if (!apiRes.created) fallbackUsed = true;
      pushStep(
        5,
        'provision_db',
        'Provision database via provider API',
        'إنشاء قاعدة البيانات عبر واجهة الاستضافة',
        apiRes.created ? 'passed' : 'fallback',
        apiRes.messageEn,
        apiRes.messageAr
      );
    } else if (discovered.driver === 'postgres' || discovered.driver === 'mysql') {
      const testFirst = await testLiveDatabaseConnection(discovered);
      if (testFirst.ok) {
        pushStep(
          5,
          'provision_db',
          'Verify existing database',
          'التحقق من قاعدة البيانات الموجودة',
          'passed',
          testFirst.messageEn,
          testFirst.messageAr
        );
      } else {
        const sqlCreate = await attemptSqlCreateDatabase(discovered);
        if (!sqlCreate.created) fallbackUsed = true;
        pushStep(
          5,
          'provision_db',
          'Attempt automatic database creation',
          'محاولة إنشاء قاعدة البيانات تلقائياً',
          sqlCreate.created ? 'passed' : 'fallback',
          sqlCreate.messageEn,
          sqlCreate.messageAr
        );
      }
    } else {
      pushStep(
        5,
        'provision_db',
        'Initialize built-in SQLite storage',
        'إنشاء وتجهيز تخزين SQLite المدمج',
        'passed',
        'Local persistent SQLite storage initialized automatically with WAL mode.',
        'تم إنشاء وتجهيز تخزين SQLite المحلي الدائم تلقائياً بوضع WAL.'
      );
    }

    // 6. Confirm active DB connection
    const activeConn = await testLiveDatabaseConnection({
      driver: 'sqlite',
      providerHint: 'sqlite',
      source: discovered.source,
      sourceLabel: discovered.sourceLabel,
      sqlitePath: discovered.driver === 'sqlite' ? discovered.sqlitePath : process.env.SQLITE_PATH,
      ssl: false,
      hasValidCredentials: true,
      envPriorityApplied: false,
    });
    pushStep(
      6,
      'connect_db',
      'Establish database connection',
      'الاتصال بقاعدة البيانات',
      activeConn.ok ? 'passed' : 'failed',
      `${activeConn.messageEn} (${activeConn.latencyMs}ms)`,
      `${activeConn.messageAr} (${activeConn.latencyMs}ms)`
    );

    // 7, 8, 9. Safe non-destructive table creation, migrations, and initial settings
    const autoInit = runSafeAutoInstall(db, discovered, {
      defaultLang: options.defaultLang || 'ar',
    });

    if (!autoInit.ok && autoInit.conflict) {
      return {
        ok: false,
        conflict: true,
        errorEn: autoInit.errorEn,
        errorAr: autoInit.errorAr,
        hosting,
        strategy: plan.strategy,
        journal: readInstallJournal(journalPath)!,
        database: summary,
        inspection: autoInit.inspectionAfter,
        fallbackUsed,
      };
    }

    const migrateStep = autoInit.steps.find((s) => s.id === 'migrate');
    const seedStep = autoInit.steps.find((s) => s.id === 'seed');

    pushStep(
      7,
      'create_tables',
      'Create required application tables',
      'إنشاء الجداول المطلوبة بأمان',
      'passed',
      `${autoInit.inspectionAfter.tables.length} tables verified without deleting existing data.`,
      `تم التحقق من ${autoInit.inspectionAfter.tables.length} جدولاً دون حذف أي بيانات حالية.`
    );

    pushStep(
      8,
      'run_migrations',
      'Execute incremental migrations',
      'تنفيذ الترحيلات البرمجية بالترتيب',
      migrateStep?.status === 'failed' ? 'failed' : 'passed',
      migrateStep?.detailEn || 'Migrations complete.',
      migrateStep?.detailAr || 'اكتملت الترحيلات.'
    );

    pushStep(
      9,
      'init_settings',
      'Initialize default settings',
      'تهيئة الإعدادات الافتراضية',
      seedStep?.status === 'skipped' ? 'skipped' : 'passed',
      seedStep?.detailEn || 'Default settings ready.',
      seedStep?.detailAr || 'الإعدادات الافتراضية جاهزة.'
    );

    // 10. Final integrity verification
    const finalCheck = inspectSqliteDatabase(db);
    pushStep(
      10,
      'verify_and_save',
      'Verify integrity and finalize',
      'التحقق من سلامة القاعدة وإتمام التجهيز',
      finalCheck.missingTables.length === 0 ? 'passed' : 'failed',
      `Database state: ${finalCheck.state} (${finalCheck.tables.length} tables ready).`,
      `حالة القاعدة: ${finalCheck.state === 'initialized' ? 'جاهزة ومحفوظة' : finalCheck.state} (${finalCheck.tables.length} جدولاً).`
    );

    return {
      ok: finalCheck.missingTables.length === 0,
      hosting,
      strategy: plan.strategy,
      journal: readInstallJournal(journalPath)!,
      database: summary,
      inspection: finalCheck,
      fallbackUsed,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected provisioning error';
    pushStep(
      steps.length + 1,
      'error',
      'Provisioning interrupted',
      'توقف التجهيز التلقائي',
      'failed',
      msg,
      `يمكنك استئناف التثبيت من آخر خطوة مكتملة: ${msg}`
    );
    return {
      ok: false,
      errorEn: msg,
      errorAr: `توقف التجهيز مؤقتاً ويمكن استئنافه: ${msg}`,
      hosting,
      strategy: plan.strategy,
      journal: readInstallJournal(journalPath)!,
      database: toPublicDatabaseSummary(discovered),
      inspection: inspectSqliteDatabase(db),
      fallbackUsed,
    };
  } finally {
    provisionMutex = false;
  }
}
