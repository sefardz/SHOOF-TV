import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Globe,
  KeyRound,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Unlock,
} from 'lucide-react';
import type { Lang, User } from '../types.ts';
import { apiRequest, setAuthToken } from '../api.ts';
import { ZelligeBackdrop, ZelligeSectionDivider, ZelligeStarMark } from './ZelligePattern.tsx';

interface InstallerWizardProps {
  lang: Lang;
  onLangChange: (lang: Lang) => void;
  onComplete: (user?: User) => void;
  onExit: () => void;
}

interface DiscoveryResponse {
  database: {
    driver: 'sqlite' | 'postgres' | 'mysql';
    providerHint: string;
    source: string;
    sourceLabelEn: string;
    sourceLabelAr: string;
    hostMasked: string;
    port: number | null;
    databaseName: string;
    usernameMasked: string;
    ssl: boolean;
    hasPassword: boolean;
    hasValidCredentials: boolean;
    detectedAutomatically: boolean;
    envPriorityApplied: boolean;
    missingFields: string[];
  };
  connection: {
    ok: boolean;
    latencyMs: number;
    messageEn: string;
    messageAr: string;
    tablesFound?: number;
    state?: 'empty' | 'partial' | 'initialized';
  };
  inspection: {
    state: 'empty' | 'partial' | 'initialized';
    tables: string[];
    requiredTablesCount: number;
    missingTables: string[];
    appliedMigrations: string[];
    existingData: { movies: number; series: number; episodes: number; users: number; admins: number };
    preservesExistingData: boolean;
    summaryEn: string;
    summaryAr: string;
  };
  environment: {
    edition: string;
    runtime: string;
    platform: string;
    customPort: number;
    bindHost?: string;
    storageWritable: boolean;
    nodeVersionOk: boolean;
    httpsConfigured: boolean;
  };
}

interface InstallStepLog {
  step?: number;
  id: string;
  labelEn: string;
  labelAr: string;
  status: 'passed' | 'skipped' | 'fallback' | 'failed';
  detailEn: string;
  detailAr: string;
}

interface ProvisioningPlanResponse {
  hosting: {
    provider: string;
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
  };
  plan: {
    strategy: string;
    selectedDriver: string;
    reasonEn: string;
    reasonAr: string;
  };
  journal: {
    status: string;
    lastCompletedStep: number;
    steps: InstallStepLog[];
  } | null;
}

export function InstallerWizard({ lang, onLangChange, onComplete, onExit }: InstallerWizardProps) {
  const isAr = lang === 'ar';
  const [discovering, setDiscovering] = useState(true);
  const [discovery, setDiscovery] = useState<DiscoveryResponse | null>(null);
  const [locked, setLocked] = useState(false);
  const [adminClaimed, setAdminClaimed] = useState(false);

  // Manual customer DB configuration (MySQL / MariaDB / PostgreSQL / SQLite)
  const [showManualForm, setShowManualForm] = useState(true);
  const [manualDriver, setManualDriver] = useState<'mysql' | 'mariadb' | 'postgres' | 'sqlite'>('mysql');
  const [manualUrl, setManualUrl] = useState('');
  const [manualHost, setManualHost] = useState('');
  const [manualPort, setManualPort] = useState('3306');
  const [manualDb, setManualDb] = useState('');
  const [manualUser, setManualUser] = useState('');
  const [manualPass, setManualPass] = useState('');
  const [manualSsl, setManualSsl] = useState(false);
  const [manualTestMsg, setManualTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [remoteInitBusy, setRemoteInitBusy] = useState(false);

  // Auto-install execution state
  const [installing, setInstalling] = useState(false);
  const [stepLogs, setStepLogs] = useState<InstallStepLog[]>([]);
  const [installDone, setInstallDone] = useState(false);
  const [planInfo, setPlanInfo] = useState<ProvisioningPlanResponse | null>(null);

  // Admin account form
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);

  // Site config
  const [siteName, setSiteName] = useState(isAr ? 'شوف لايف' : 'SHOOF LIVE');
  const [siteUrl, setSiteUrl] = useState(window.location.origin);

  // Recovery lock/unlock state
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [unlockInput, setUnlockInput] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleDriverChange = (next: 'mysql' | 'mariadb' | 'postgres' | 'sqlite') => {
    setManualDriver(next);
    setManualTestMsg(null);
    if (next === 'mysql' || next === 'mariadb') {
      setManualPort('3306');
    } else if (next === 'postgres') {
      setManualPort('5432');
    } else {
      setManualPort('');
    }
  };

  const runDiscovery = useCallback(async () => {
    setDiscovering(true);
    setError('');
    try {
      const [statusRes, discRes, provPlan] = await Promise.all([
        apiRequest<any>('/api/installer/status'),
        apiRequest<DiscoveryResponse>('/api/installer/discover'),
        apiRequest<ProvisioningPlanResponse>('/api/installer/provisioning-plan'),
      ]);
      setLocked(Boolean(statusRes.state?.locked));
      setAdminClaimed(Boolean(statusRes.state?.admin_claimed));
      setDiscovery(discRes);
      setPlanInfo(provPlan);
      if (provPlan.journal?.steps?.length) {
        setStepLogs(provPlan.journal.steps);
        if (provPlan.journal.status === 'completed') {
          setInstallDone(true);
        }
      }
      if (
        !discRes.database.hasValidCredentials ||
        !discRes.connection.ok ||
        discRes.database.source === 'default_sqlite' ||
        discRes.database.source === 'none'
      ) {
        setShowManualForm(true);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر فحص بيئة الاستضافة تلقائياً.'
            : 'Failed to inspect hosting environment.'
      );
    } finally {
      setDiscovering(false);
    }
  }, [isAr]);

  useEffect(() => {
    runDiscovery();
  }, [runDiscovery]);

  const handleTestManualDb = async () => {
    setManualTestMsg(null);
    setError('');
    try {
      const res = await apiRequest<any>('/api/installer/test-database', {
        method: 'POST',
        body: JSON.stringify({
          driver: manualDriver,
          connectionUrl: manualUrl.trim() || undefined,
          host: manualHost.trim() || undefined,
          port: manualPort ? Number(manualPort) : undefined,
          database: manualDb.trim() || undefined,
          username: manualUser.trim() || undefined,
          password: manualPass || undefined,
          ssl: manualSsl,
        }),
      });
      setManualTestMsg({ ok: true, text: isAr ? res.messageAr : res.messageEn });
    } catch (err) {
      setManualTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : isAr ? 'فشل الاتصال بقاعدة البيانات.' : 'Connection failed.',
      });
    }
  };

  const handleSaveManualDb = async () => {
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<any>('/api/installer/save-manual-db', {
        method: 'POST',
        body: JSON.stringify({
          driver: manualDriver,
          connectionUrl: manualUrl.trim() || undefined,
          host: manualHost.trim() || undefined,
          port: manualPort ? Number(manualPort) : undefined,
          database: manualDb.trim() || undefined,
          username: manualUser.trim() || undefined,
          password: manualPass || undefined,
          ssl: manualSsl,
        }),
      });
      setNotice(
        res.envPriorityApplied
          ? isAr
            ? 'تم اعتماد بيانات بيئة الاستضافة تلقائياً لأنها ذات أولوية أعلى.'
            : 'Hosting environment credentials were preserved with higher priority.'
          : isAr
            ? 'تم حفظ إعدادات قاعدة البيانات مشفّرة (AES-256-GCM) بأمان على الخادم.'
            : 'Database settings encrypted (AES-256-GCM) and saved securely on the server.'
      );
      await runDiscovery();
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر حفظ الإعدادات.' : 'Unable to save settings.');
    }
  };

  const handleProvisionRemoteDb = async () => {
    setRemoteInitBusy(true);
    setManualTestMsg(null);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<any>('/api/installer/provision-remote', {
        method: 'POST',
        body: JSON.stringify({
          driver: manualDriver,
          connectionUrl: manualUrl.trim() || undefined,
          host: manualHost.trim() || undefined,
          port: manualPort ? Number(manualPort) : undefined,
          database: manualDb.trim() || undefined,
          username: manualUser.trim() || undefined,
          password: manualPass || undefined,
          ssl: manualSsl,
          site_name: siteName,
          default_lang: lang,
        }),
      });
      const text = isAr ? res.messageAr : res.messageEn;
      setManualTestMsg({ ok: true, text });
      setNotice(text);
      setInstallDone(true);
      await runDiscovery();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر إنشاء الجداول على قاعدة البيانات الخارجية.'
            : 'Failed to initialize remote database schema.';
      setManualTestMsg({ ok: false, text: msg });
      setError(msg);
    } finally {
      setRemoteInitBusy(false);
    }
  };

  const handleAutoInstall = async () => {
    setInstalling(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<any>('/api/installer/provision', {
        method: 'POST',
        body: JSON.stringify({ default_lang: lang }),
      });
      setStepLogs(res.journal?.steps || []);
      if (res.ok) {
        setInstallDone(true);
        setNotice(
          res.fallbackUsed
            ? isAr
              ? 'لا توفر بيئة الاستضافة إنشاءً تلقائياً عبر API، لذا تم تفعيل الخيار الاحتياطي الذكي وتهيئة قاعدة البيانات بأمان.'
              : 'Hosting provider does not expose an authorized DB-creation API, so smart fallback provisioning initialized the database safely.'
            : isAr
              ? 'اكتمل التجهيز التلقائي والاتصال والترحيلات والتحقق من سلامة قاعدة البيانات بنجاح.'
              : 'Autonomous provisioning, connection, migrations, and integrity checks completed successfully.'
        );
      } else {
        setError(isAr ? res.errorAr || res.errorEn : res.errorEn || 'Provisioning failed.');
      }
      await runDiscovery();
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'حدث خطأ أثناء التجهيز التلقائي.' : 'Provisioning error.');
    } finally {
      setInstalling(false);
    }
  };

  const handleCreateAdmin = async () => {
    setAdminBusy(true);
    setError('');
    try {
      const res = await apiRequest<any>('/api/installer/create-admin', {
        method: 'POST',
        body: JSON.stringify({
          full_name: adminName || (isAr ? 'مدير النظام' : 'Administrator'),
          email: adminEmail,
          password: adminPassword,
        }),
      });
      if (res.token) {
        setAuthToken(res.token);
        onComplete(res.user);
      }
      setAdminClaimed(true);
      setNotice(isAr ? 'تم إنشاء حساب المدير بنجاح.' : 'Administrator account created.');
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر إنشاء حساب المدير.' : 'Failed to create admin.');
    } finally {
      setAdminBusy(false);
    }
  };

  const handleConfigureAndLock = async () => {
    setError('');
    try {
      await apiRequest('/api/installer/configure-site', {
        method: 'POST',
        body: JSON.stringify({
          site_name: siteName,
          site_url: siteUrl,
          default_lang: lang,
          seo_meta_title: isAr
            ? `${siteName} – منصة بث الأفلام والمسلسلات`
            : `${siteName} – Movies & TV Series Streaming Platform`,
        }),
      });
      const lockRes = await apiRequest<{ ok: boolean; recovery_code?: string }>('/api/installer/lock', {
        method: 'POST',
      });
      setLocked(true);
      if (lockRes.recovery_code) {
        setRecoveryCode(lockRes.recovery_code);
      }
      setNotice(
        isAr
          ? 'اكتمل التثبيت وتم قفل المعالج لحماية بياناتك. يرجى حفظ رمز الاستعادة المعروض أدناه.'
          : 'Installation complete and locked. Please save the one-time recovery code shown below.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر قفل التثبيت.' : 'Unable to lock installer.');
    }
  };

  const handleCopyRecoveryCode = async () => {
    if (!recoveryCode) return;
    try {
      await navigator.clipboard.writeText(recoveryCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const handleUnlockInstaller = async () => {
    setUnlockBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/installer/unlock', {
        method: 'POST',
        body: JSON.stringify({ recovery_code: unlockInput.trim() }),
      });
      setLocked(false);
      setRecoveryCode(null);
      setUnlockInput('');
      setNotice(
        isAr
          ? 'تم التحقق من رمز الاستعادة وإعادة فتح المعالج للصيانة بأمان.'
          : 'Recovery code verified. Installer unlocked for maintenance.'
      );
      await runDiscovery();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'رمز الاستعادة غير صحيح.'
            : 'Invalid recovery code.'
      );
    } finally {
      setUnlockBusy(false);
    }
  };

  const stateLabel = (st?: string) => {
    if (st === 'empty') return isAr ? 'قاعدة فارغة — جاهزة للتهيئة' : 'Empty — ready to initialize';
    if (st === 'partial') return isAr ? 'مهيأة جزئياً — سيتم استكمال النقص بأمان' : 'Partially initialized';
    return isAr ? 'مثبتة مسبقاً — سيتم الحفاظ على البيانات' : 'Initialized — preserving data';
  };

  return (
    <div className="zellige-surface relative min-h-screen overflow-hidden px-5 py-10 text-zinc-100 md:px-8">
      <ZelligeBackdrop />

      <div className="relative z-10 mx-auto max-w-4xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6">
          <div className="flex items-center gap-3">
            <ZelligeStarMark className="h-6 w-6" />
            <div>
              <h1 className="font-display text-2xl font-semibold text-white">
                {isAr ? 'معالج التثبيت التجاري — شوف لايف' : 'SHOOF LIVE Commercial Installer'}
              </h1>
              <p className="mt-0.5 text-xs text-zinc-400">
                {isAr
                  ? 'كل عميل يمتلك قاعدة بياناته المستقلة (MySQL / MariaDB / PostgreSQL) مع تشفير بيانات الاتصال وحماية كاملة للبيانات'
                  : 'Independent customer-owned database setup (MySQL / MariaDB / PostgreSQL) with encrypted credentials and safe lock'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onLangChange(isAr ? 'en' : 'ar')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#111318] px-3 py-2 text-xs text-zinc-200 hover:bg-white/10"
            >
              <Globe className="h-3.5 w-3.5 text-[#E09F3E]" />
              <span>{isAr ? 'English' : 'العربية'}</span>
            </button>
            <button
              type="button"
              onClick={onExit}
              className="rounded-lg border border-white/15 bg-[#111318] px-4 py-2 text-xs text-zinc-200 hover:bg-white/10"
            >
              {isAr ? 'العودة للمنصة' : 'Back to Site'}
            </button>
          </div>
        </div>

        <ZelligeSectionDivider className="mb-8" />

        {locked ? (
          <div className="mb-6 space-y-4 rounded-xl border border-[#2A9D8F]/40 bg-[#2A9D8F]/10 p-5 text-sm text-zinc-100">
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#2A9D8F]" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {isAr ? 'التثبيت مكتمل ومقفل بأمان' : 'Installation is complete and cryptographically locked'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                  {isAr
                    ? 'تم قفل معالج التثبيت وإنشاء ملف حماية لمنع أي إعادة تثبيت غير مصرح بها. لإعادة الفتح للصيانة، استخدم رمز الاستعادة لمرة واحدة.'
                    : 'Reinstallation actions are locked by a server-side lock file to protect existing customer data. Enter your one-time recovery code to unlock for maintenance.'}
                </p>
              </div>
            </div>

            {recoveryCode ? (
              <div className="rounded-lg border border-[#E09F3E]/50 bg-[#09090C] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#E09F3E]">
                  <KeyRound className="h-4 w-4" />
                  <span>
                    {isAr
                      ? 'رمز الاستعادة الخاص بك (يُعرض مرة واحدة فقط — احفظه في مكان آمن)'
                      : 'One-Time Recovery Code (shown once — store safely)'}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <code
                    dir="ltr"
                    className="font-mono-data select-all text-base font-semibold tracking-wider text-white"
                  >
                    {recoveryCode}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyRecoveryCode}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-zinc-100 hover:bg-white/10"
                  >
                    <Copy className="h-3.5 w-3.5 text-[#E09F3E]" />
                    <span>
                      {copiedCode
                        ? isAr ? 'تم النسخ' : 'Copied'
                        : isAr ? 'نسخ الرمز' : 'Copy Code'}
                    </span>
                  </button>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="password"
                dir="ltr"
                value={unlockInput}
                onChange={(e) => setUnlockInput(e.target.value)}
                placeholder="SHOOF-XXXX-XXXX-XXXX"
                className="min-w-[220px] flex-1 rounded-lg border border-white/15 bg-[#09090C] px-3 py-2 font-mono-data text-xs text-white"
              />
              <button
                type="button"
                disabled={unlockBusy || !unlockInput.trim()}
                onClick={handleUnlockInstaller}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-[#111318] px-4 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-45"
              >
                <Unlock className="h-3.5 w-3.5 text-[#E09F3E]" />
                <span>{unlockBusy ? '...' : isAr ? 'فك القفل للصيانة' : 'Unlock Installer'}</span>
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="mb-6 rounded-xl border border-red-500/35 bg-red-500/10 p-4 text-xs leading-relaxed text-red-200">
            {error}
          </div>
        ) : null}

        {notice ? (
          <div className="mb-6 rounded-xl border border-[#2A9D8F]/35 bg-[#2A9D8F]/10 p-4 text-xs leading-relaxed text-emerald-200">
            {notice}
          </div>
        ) : null}

        {/* Card 1: Automatic Detection & Live Inspection */}
        <section className="rounded-xl border border-white/10 bg-[#111318]/95 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Database className="h-5 w-5 text-[#E09F3E]" />
              <h2 className="font-display text-lg font-semibold text-white">
                {isAr ? '1. الاكتشاف التلقائي للبيئة وقاعدة البيانات' : '1. Automatic Environment & Database Discovery'}
              </h2>
            </div>
            <button
              type="button"
              onClick={runDiscovery}
              disabled={discovering}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/10 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'إعادة الفحص' : 'Re-scan'}</span>
            </button>
          </div>

          {planInfo ? (
            <div className="mt-4 rounded-lg border border-white/10 bg-[#09090C]/80 px-4 py-3 text-xs leading-relaxed">
              <div className="flex flex-wrap items-center justify-between gap-2 text-zinc-200">
                <span className="font-medium">
                  {isAr ? planInfo.hosting.providerLabelAr : planInfo.hosting.providerLabelEn}
                </span>
                <span className="font-mono-data text-[11px] text-[#E09F3E]">
                  {planInfo.plan.strategy}
                </span>
              </div>
              <p className="mt-1.5 text-zinc-400">
                {isAr ? planInfo.hosting.apiProvisioningNoteAr : planInfo.hosting.apiProvisioningNoteEn}
              </p>
              <p className="mt-1 text-[#2A9D8F]">
                {isAr ? planInfo.plan.reasonAr : planInfo.plan.reasonEn}
              </p>
            </div>
          ) : null}

          {discovering && !discovery ? (
            <p className="mt-4 text-sm text-zinc-400">
              {isAr ? 'جاري فحص بيئة الاستضافة واكتشاف قاعدة البيانات تلقائياً...' : 'Scanning hosting environment...'}
            </p>
          ) : discovery ? (
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <dl className="divide-y divide-white/[0.08] text-xs">
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-zinc-400">{isAr ? 'مصدر البيانات' : 'Credential Source'}</dt>
                  <dd className="text-end font-medium text-[#E09F3E]">
                    {isAr ? discovery.database.sourceLabelAr : discovery.database.sourceLabelEn}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-zinc-400">{isAr ? 'المحرك المكتشف' : 'Detected Driver'}</dt>
                  <dd className="font-mono-data text-white uppercase">
                    {discovery.database.providerHint}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-zinc-400">{isAr ? 'المضيف / المسار' : 'Host / Path'}</dt>
                  <dd className="font-mono-data text-zinc-200">{discovery.database.hostMasked}</dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-zinc-400">{isAr ? 'المنفذ والـ SSL' : 'Port / SSL'}</dt>
                  <dd className="font-mono-data text-zinc-200">
                    {discovery.database.port ?? 'local'} · {discovery.database.ssl ? 'SSL ON' : 'Default'}
                  </dd>
                </div>
              </dl>

              <dl className="divide-y divide-white/[0.08] text-xs">
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="flex items-center gap-1.5 text-zinc-400">
                    <Server className="h-3.5 w-3.5" />
                    <span>{isAr ? 'بيئة التشغيل' : 'Runtime'}</span>
                  </dt>
                  <dd className="font-mono-data text-white">
                    {discovery.environment.runtime} · :{discovery.environment.customPort}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-zinc-400">{isAr ? 'حالة الاتصال' : 'Connection Status'}</dt>
                  <dd className={discovery.connection.ok ? 'font-medium text-[#2A9D8F]' : 'font-medium text-red-400'}>
                    {discovery.connection.ok
                      ? `${isAr ? 'متصل' : 'Connected'} (${discovery.connection.latencyMs}ms)`
                      : isAr ? 'تعذر الاتصال' : 'Disconnected'}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-zinc-400">{isAr ? 'حالة البنية' : 'Schema State'}</dt>
                  <dd className="text-end text-zinc-100">{stateLabel(discovery.inspection.state)}</dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-zinc-400">{isAr ? 'الجداول الحالية' : 'Existing Tables'}</dt>
                  <dd className="font-mono-data text-zinc-200">
                    {discovery.inspection.tables.length} / {discovery.inspection.requiredTablesCount}
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}

          {discovery ? (
            <p className="mt-4 text-xs leading-relaxed text-zinc-400">
              {isAr ? discovery.inspection.summaryAr : discovery.inspection.summaryEn}
            </p>
          ) : null}

          {/* Action buttons */}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={installing || locked}
              onClick={handleAutoInstall}
              className="inline-flex items-center gap-2 rounded-lg bg-[#E09F3E] px-5 py-2.5 text-sm font-semibold text-[#09090C] transition hover:bg-[#EDB154] disabled:opacity-45"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>
                {installing
                  ? isAr ? 'جاري التهيئة التلقائية...' : 'Installing automatically...'
                  : isAr ? 'تثبيت وتهيئة تلقائية آمنة' : 'Run Safe Automatic Installation'}
              </span>
            </button>

            <button
              type="button"
              disabled={locked}
              onClick={() => setShowManualForm((s) => !s)}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-4 py-2.5 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-45"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>
                {showManualForm
                  ? isAr ? 'إخفاء الإعدادات اليدوية' : 'Hide Manual Settings'
                  : isAr ? 'إدخال بيانات اتصال يدوياً' : 'Configure Manually'}
              </span>
            </button>
          </div>

          {/* Step-by-step live auto-install log */}
          {stepLogs.length > 0 ? (
            <div className="mt-6 divide-y divide-white/[0.08] rounded-lg border border-white/10 bg-[#09090C] px-4">
              {stepLogs.map((log) => (
                <div key={log.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-xs">
                  <div className="flex items-start gap-2.5">
                    <Check
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        log.status === 'passed'
                          ? 'text-[#2A9D8F]'
                          : log.status === 'skipped'
                            ? 'text-[#E09F3E]'
                            : 'text-red-400'
                      }`}
                    />
                    <div>
                      <p className="font-medium text-white">{isAr ? log.labelAr : log.labelEn}</p>
                      <p className="mt-0.5 text-zinc-400">{isAr ? log.detailAr : log.detailEn}</p>
                    </div>
                  </div>
                  <span className="font-mono-data uppercase text-zinc-500">{log.status}</span>
                </div>
              ))}
            </div>
          ) : null}

          {/* Customer-Owned Database Manual Configuration Step */}
          {showManualForm && !locked ? (
            <div className="mt-6 space-y-4 rounded-xl border border-[#E09F3E]/25 bg-[#09090C] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  {isAr
                    ? 'إعداد قاعدة بيانات العميل (MySQL / MariaDB / PostgreSQL)'
                    : 'Customer Database Configuration (MySQL / MariaDB / PostgreSQL)'}
                </h3>
                <span className="font-mono-data text-[11px] text-[#2A9D8F]">
                  AES-256-GCM
                </span>
              </div>
              <p className="text-xs leading-relaxed text-zinc-400">
                {isAr
                  ? 'أدخل بيانات قاعدة البيانات الخاصة بك على استضافتك أو رابط DATABASE_URL. يتم ضبط المنفذ الافتراضي تلقائياً (3306 لـ MySQL/MariaDB و 5432 لـ PostgreSQL)، وتُحفظ بيانات الاتصال مشفّرة بالكامل ولا تُرسل للمتصفح.'
                  : 'Enter your own hosting database credentials or a DATABASE_URL. Default ports auto-populate (3306 for MySQL/MariaDB, 5432 for PostgreSQL). Credentials are encrypted at rest and never exposed to the browser.'}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="block text-[11px] text-zinc-400">
                    {isAr ? 'نوع قاعدة البيانات' : 'Database Engine'}
                  </span>
                  <select
                    value={manualDriver}
                    onChange={(e) => handleDriverChange(e.target.value as 'mysql' | 'mariadb' | 'postgres' | 'sqlite')}
                    className="w-full rounded-lg border border-white/10 bg-[#111318] px-3 py-2 text-xs text-white"
                  >
                    <option value="mysql">MySQL (3306)</option>
                    <option value="mariadb">MariaDB (3306)</option>
                    <option value="postgres">PostgreSQL (5432)</option>
                    <option value="sqlite">SQLite (Local Preview)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="block text-[11px] text-zinc-400">
                    {isAr ? 'رابط الاتصال الكامل (اختياري)' : 'Connection URL (optional)'}
                  </span>
                  <input
                    dir="ltr"
                    placeholder={
                      manualDriver === 'postgres'
                        ? 'postgresql://user:pass@host:5432/dbname'
                        : 'mysql://user:pass@host:3306/dbname'
                    }
                    value={manualUrl}
                    onChange={(e) => setManualUrl(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#111318] px-3 py-2 font-mono-data text-xs text-white"
                  />
                </label>

                {manualDriver !== 'sqlite' ? (
                  <>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-zinc-400">
                        {isAr ? 'مضيف قاعدة البيانات (Host)' : 'Database Host'}
                      </span>
                      <input
                        dir="ltr"
                        placeholder="db.example.com"
                        value={manualHost}
                        onChange={(e) => setManualHost(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#111318] px-3 py-2 text-xs text-white"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-zinc-400">
                        {isAr ? 'المنفذ (تلقائي)' : 'Port (auto-populated)'}
                      </span>
                      <input
                        dir="ltr"
                        placeholder={manualDriver === 'postgres' ? '5432' : '3306'}
                        value={manualPort}
                        onChange={(e) => setManualPort(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#111318] px-3 py-2 font-mono-data text-xs text-white"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-zinc-400">
                        {isAr ? 'اسم قاعدة البيانات' : 'Database Name'}
                      </span>
                      <input
                        dir="ltr"
                        placeholder="shoof_live"
                        value={manualDb}
                        onChange={(e) => setManualDb(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#111318] px-3 py-2 text-xs text-white"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-zinc-400">
                        {isAr ? 'اسم المستخدم' : 'Username'}
                      </span>
                      <input
                        dir="ltr"
                        placeholder="db_user"
                        value={manualUser}
                        onChange={(e) => setManualUser(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#111318] px-3 py-2 text-xs text-white"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-zinc-400">
                        {isAr ? 'كلمة المرور' : 'Password'}
                      </span>
                      <input
                        dir="ltr"
                        type="password"
                        placeholder="••••••••"
                        value={manualPass}
                        onChange={(e) => setManualPass(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#111318] px-3 py-2 text-xs text-white"
                      />
                    </label>
                    <label className="flex items-center gap-2 self-end pb-2 text-xs text-zinc-300">
                      <input
                        type="checkbox"
                        checked={manualSsl}
                        onChange={(e) => setManualSsl(e.target.checked)}
                        className="accent-[#E09F3E]"
                      />
                      <span>
                        {isAr
                          ? 'تفعيل اتصال SSL/TLS المشفّر (لقواعد البيانات السحابية)'
                          : 'Require SSL/TLS connection (for cloud databases)'}
                      </span>
                    </label>
                  </>
                ) : null}
              </div>

              {manualTestMsg ? (
                <p className={`text-xs leading-relaxed ${manualTestMsg.ok ? 'text-[#2A9D8F]' : 'text-red-400'}`}>
                  {manualTestMsg.text}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleTestManualDb}
                  className="rounded-lg border border-white/15 px-4 py-2 text-xs text-white hover:bg-white/10"
                >
                  {isAr ? 'اختبار الاتصال' : 'Test Connection'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveManualDb}
                  className="rounded-lg bg-[#2A9D8F] px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
                >
                  {isAr ? 'حفظ مشفّر' : 'Save Encrypted Config'}
                </button>
                {manualDriver !== 'sqlite' ? (
                  <button
                    type="button"
                    disabled={remoteInitBusy}
                    onClick={handleProvisionRemoteDb}
                    className="rounded-lg bg-[#E09F3E] px-4 py-2 text-xs font-semibold text-[#09090C] hover:bg-[#EDB154] disabled:opacity-45"
                  >
                    {remoteInitBusy
                      ? isAr ? 'جاري تهيئة الجداول...' : 'Initializing...'
                      : isAr ? 'إنشاء قاعدة البيانات والجداول تلقائياً' : 'Initialize Remote DB Schema'}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </section>

        {/* Card 2: Admin Account + Launch */}
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <section className="rounded-xl border border-white/10 bg-[#111318]/95 p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              {isAr ? '2. حساب مدير المنصة' : '2. Administrator Account'}
            </h2>
            {adminClaimed ? (
              <p className="mt-4 rounded-lg border border-[#2A9D8F]/35 bg-[#2A9D8F]/10 p-3.5 text-xs text-emerald-200">
                {isAr
                  ? 'تم إعداد حساب المدير مسبقاً بنجاح.'
                  : 'Administrator account is already configured.'}
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                <input
                  placeholder={isAr ? 'الاسم الكامل' : 'Full Name'}
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#09090C] px-3.5 py-2.5 text-sm text-white"
                />
                <input
                  type="email"
                  placeholder="admin@example.com"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#09090C] px-3.5 py-2.5 text-sm text-white"
                />
                <input
                  type="password"
                  placeholder={isAr ? 'كلمة مرور قوية (8 أحرف على الأقل)' : 'Strong password (8+ chars)'}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#09090C] px-3.5 py-2.5 text-sm text-white"
                />
                <button
                  type="button"
                  disabled={adminBusy || locked}
                  onClick={handleCreateAdmin}
                  className="w-full rounded-lg bg-[#E09F3E] py-2.5 text-sm font-semibold text-[#09090C] hover:bg-[#EDB154] disabled:opacity-45"
                >
                  {adminBusy ? '...' : isAr ? 'إنشاء حساب المدير' : 'Create Administrator'}
                </button>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-white/10 bg-[#111318]/95 p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              {isAr ? '3. الهوية وقفل التثبيت' : '3. Site Identity & Lock'}
            </h2>
            <div className="mt-4 space-y-3">
              <input
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                placeholder={isAr ? 'اسم المنصة' : 'Site Name'}
                className="w-full rounded-lg border border-white/10 bg-[#09090C] px-3.5 py-2.5 text-sm text-white"
              />
              <input
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://example.com"
                className="w-full rounded-lg border border-white/10 bg-[#09090C] px-3.5 py-2.5 font-mono-data text-xs text-white"
              />
              {locked ? (
                <button
                  type="button"
                  onClick={onExit}
                  className="w-full rounded-lg bg-[#2A9D8F] py-2.5 text-sm font-semibold text-white hover:opacity-90"
                >
                  {isAr ? 'الانتقال إلى منصة شوف لايف' : 'Launch SHOOF LIVE'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!adminClaimed && !installDone}
                  onClick={handleConfigureAndLock}
                  className="w-full rounded-lg border border-[#E09F3E]/60 bg-[#E09F3E]/15 py-2.5 text-sm font-semibold text-[#E09F3E] transition hover:bg-[#E09F3E] hover:text-[#09090C] disabled:opacity-40"
                >
                  {isAr ? 'حفظ الإعدادات وقفل التثبيت' : 'Save & Lock Installer'}
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
