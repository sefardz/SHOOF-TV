import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ManualDbInput } from './discovery.ts';

const ALGO = 'aes-256-gcm';
const DEFAULT_VAULT_PATH = path.resolve(process.cwd(), 'data', 'runtime-db.enc.json');
const DEFAULT_KEY_PATH = path.resolve(process.cwd(), 'data', '.instance-key');
const DEFAULT_LOCK_PATH = path.resolve(process.cwd(), 'data', '.install.lock');

export interface EncryptedVaultFile {
  version: 1;
  algorithm: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: string;
}

export interface InstallLockRecord {
  version: 1;
  instanceId: string;
  lockedAt: string;
  recoveryCodeHash: string;
}

/**
 * Derives a 32-byte encryption key unique to each customer installation.
 * Uses CONFIG_SECRET_KEY from hosting env when supplied, or creates a CSPRNG
 * per-instance key file stored server-side with 0600 permissions.
 */
function getOrCreateEncryptionKey(keyPath = DEFAULT_KEY_PATH): Buffer {
  const envSecret = process.env.CONFIG_SECRET_KEY?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  if (fs.existsSync(keyPath)) {
    const hex = fs.readFileSync(keyPath, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      return Buffer.from(hex, 'hex');
    }
  }
  const fresh = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, fresh.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return fresh;
}

export function encryptDbCredentials(
  input: ManualDbInput,
  options: { vaultPath?: string; keyPath?: string } = {}
): EncryptedVaultFile {
  const vaultPath = options.vaultPath || DEFAULT_VAULT_PATH;
  const key = getOrCreateEncryptionKey(options.keyPath);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const plaintext = JSON.stringify({
    ...input,
    savedAt: new Date().toISOString(),
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const file: EncryptedVaultFile = {
    version: 1,
    algorithm: ALGO,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt: new Date().toISOString(),
  };

  fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
  fs.writeFileSync(vaultPath, JSON.stringify(file, null, 2), { encoding: 'utf8', mode: 0o600 });
  return file;
}

export function decryptDbCredentials(
  options: { vaultPath?: string; keyPath?: string } = {}
): ManualDbInput | null {
  const vaultPath = options.vaultPath || DEFAULT_VAULT_PATH;
  if (!fs.existsSync(vaultPath)) return null;
  try {
    const raw = fs.readFileSync(vaultPath, 'utf8');
    const file = JSON.parse(raw) as EncryptedVaultFile;
    if (!file || file.algorithm !== ALGO || !file.iv || !file.tag || !file.ciphertext) {
      return null;
    }
    const key = getOrCreateEncryptionKey(options.keyPath);
    const decipher = crypto.createDecipheriv(ALGO, key, Buffer.from(file.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(file.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(file.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(decrypted) as ManualDbInput;
    if (!parsed || !['sqlite', 'postgres', 'mysql'].includes(parsed.driver)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function hashRecoveryCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim()).digest('hex');
}

/**
 * Generates a unique cryptographic installation lock file and returns a
 * one-time recovery code (shown ONCE to the site owner).
 */
export function createInstallLockFile(lockPath = DEFAULT_LOCK_PATH): {
  lock: InstallLockRecord;
  recoveryCode: string;
} {
  const rawBytes = crypto.randomBytes(12).toString('hex').toUpperCase();
  const recoveryCode = `SHOOF-${rawBytes.slice(0, 4)}-${rawBytes.slice(4, 8)}-${rawBytes.slice(8, 12)}`;
  const lock: InstallLockRecord = {
    version: 1,
    instanceId: crypto.randomUUID(),
    lockedAt: new Date().toISOString(),
    recoveryCodeHash: hashRecoveryCode(recoveryCode),
  };
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2), { encoding: 'utf8', mode: 0o600 });
  return { lock, recoveryCode };
}

export function readInstallLockFile(lockPath = DEFAULT_LOCK_PATH): InstallLockRecord | null {
  try {
    if (!fs.existsSync(lockPath)) return null;
    return JSON.parse(fs.readFileSync(lockPath, 'utf8')) as InstallLockRecord;
  } catch {
    return null;
  }
}

export function verifyAndRemoveInstallLock(
  submittedCode: string,
  options: { lockPath?: string; adminPasscodeEnv?: string } = {}
): { ok: boolean; method?: 'recovery_code' | 'admin_passcode' } {
  const lockPath = options.lockPath || DEFAULT_LOCK_PATH;
  const trimmed = submittedCode.trim();
  if (!trimmed) return { ok: false };

  // Optional emergency override via server-side ADMIN_PASSCODE
  const envPass = options.adminPasscodeEnv ?? process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(trimmed);
    const b = Buffer.from(envPass);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
      return { ok: true, method: 'admin_passcode' };
    }
  }

  const lock = readInstallLockFile(lockPath);
  if (!lock?.recoveryCodeHash) return { ok: false };

  const submittedHash = Buffer.from(hashRecoveryCode(trimmed), 'hex');
  const storedHash = Buffer.from(lock.recoveryCodeHash, 'hex');
  if (submittedHash.length === storedHash.length && crypto.timingSafeEqual(submittedHash, storedHash)) {
    fs.unlinkSync(lockPath);
    return { ok: true, method: 'recovery_code' };
  }

  return { ok: false };
}
