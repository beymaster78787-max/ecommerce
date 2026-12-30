import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DATA_DIR } from './paths';
import { decryptText, encryptText, writeJsonAtomic } from './secrets';

const TWO_STEP_PATH = path.join(DATA_DIR, 'admin-two-step.json');
const STEP_SECONDS = 30;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

interface TwoStepState {
  secret: string;
  /** Last accepted time step, so a code cannot be used twice. */
  lastStep: number;
  /** SHA-256 of the unused backup codes. */
  backupCodes: string[];
}

/** Throws if the file is damaged, so login is refused rather than skipping the second step. */
function readState(): TwoStepState | null {
  if (!fs.existsSync(TWO_STEP_PATH)) return null;
  return JSON.parse(fs.readFileSync(TWO_STEP_PATH, 'utf8')) as TwoStepState;
}

const hashCode = (code: string) => crypto.createHash('sha256').update(code).digest('hex');

export function generateTotpSecret(): string {
  return Array.from(crypto.randomBytes(32), (b) => BASE32[b % 32]).join('');
}

export function totpCode(secret: string, step: number): string {
  let bits = '';
  for (const ch of secret) bits += BASE32.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Returns the matching time step (allowing one step of clock drift), or null. */
function matchTotp(secret: string, code: string, afterStep: number): number | null {
  const now = Math.floor(Date.now() / 1000 / STEP_SECONDS);
  for (const step of [now, now - 1, now + 1]) {
    if (
      step > afterStep &&
      crypto.timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))
    ) {
      return step;
    }
  }
  return null;
}

export function isTwoStepEnabled(): boolean {
  return fs.existsSync(TWO_STEP_PATH);
}

/** Turns two-step login on if the code proves the app is set up. Returns the backup codes. */
export function enableTwoStep(secret: string, code: string): string[] | null {
  if (!/^[A-Z2-7]{32}$/.test(secret) || !/^\d{6}$/.test(code)) return null;
  const step = matchTotp(secret, code, 0);
  if (step === null) return null;
  const backupCodes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex'));
  writeJsonAtomic(TWO_STEP_PATH, {
    secret: encryptText(secret),
    lastStep: step,
    backupCodes: backupCodes.map(hashCode),
  } satisfies TwoStepState);
  return backupCodes;
}

export function disableTwoStep(): void {
  fs.rmSync(TWO_STEP_PATH, { force: true });
}

/** Checks an app code or a backup code, and uses it up. */
export function consumeTwoStepCode(input: string): boolean {
  const state = readState();
  if (!state) return true;
  const code = input.replace(/[\s-]/g, '').toLowerCase();

  if (/^\d{6}$/.test(code)) {
    const step = matchTotp(decryptText(state.secret), code, state.lastStep);
    if (step === null) return false;
    writeJsonAtomic(TWO_STEP_PATH, { ...state, lastStep: step });
    return true;
  }

  const hashed = hashCode(code);
  if (!state.backupCodes.includes(hashed)) return false;
  writeJsonAtomic(TWO_STEP_PATH, {
    ...state,
    backupCodes: state.backupCodes.filter((c) => c !== hashed),
  });
  return true;
}
