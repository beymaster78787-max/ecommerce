import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DATA_DIR } from './paths';

/** Payment and email credentials entered in the admin dashboard. */
export interface StoreSecrets {
  razorpay?: { keyId: string; keySecret: string; webhookSecret: string };
  smtp?: { host: string; port: number; user: string; pass: string; from: string };
}

const SECRETS_PATH = path.join(DATA_DIR, 'store-secrets.json');

function encryptionKey(): Buffer {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('ADMIN_SESSION_SECRET must be set and at least 32 characters long.');
  }
  return Buffer.from(crypto.hkdfSync('sha256', secret, '', 'kala-store-secrets', 32));
}

/** AES-256-GCM, so a copied data folder does not reveal the keys. */
export function encryptText(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}

export function decryptText(encrypted: string): string {
  const [iv, tag, body] = encrypted.split('.').map((p) => Buffer.from(p, 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv, {
    authTagLength: 16,
  });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

export function writeJsonAtomic(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

/** `unreadable` means the saved keys cannot be decrypted, e.g. ADMIN_SESSION_SECRET changed. */
export function readStoreSecrets(): { secrets: StoreSecrets; unreadable: boolean } {
  if (!fs.existsSync(SECRETS_PATH)) return { secrets: {}, unreadable: false };
  try {
    const { data } = JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8')) as { data: string };
    return { secrets: JSON.parse(decryptText(data)) as StoreSecrets, unreadable: false };
  } catch {
    console.error('Saved payment/email keys cannot be read. Enter them again in /admin.');
    return { secrets: {}, unreadable: true };
  }
}

export function updateStoreSecrets(patch: StoreSecrets): void {
  const next = { ...readStoreSecrets().secrets, ...patch };
  writeJsonAtomic(SECRETS_PATH, { data: encryptText(JSON.stringify(next)) });
}
