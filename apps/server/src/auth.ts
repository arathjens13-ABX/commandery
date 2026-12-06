import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function scryptAsync(pw: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(pw.normalize('NFKC'), salt, 64, SCRYPT_PARAMS, (e, k) => (e ? reject(e) : resolve(k))));
}

/** "scrypt$<salt hex>$<hash hex>" */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(pw, salt);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

const DUMMY = `scrypt$${'00'.repeat(16)}$${'00'.repeat(64)}`;

/** Constant-time verify; pass `null` for an unknown user to burn equal time. */
export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  const s = stored ?? DUMMY;
  const [scheme, saltHex, hashHex] = s.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const key = await scryptAsync(pw, Buffer.from(saltHex, 'hex'));
  const ok = key.length === expected.length && timingSafeEqual(key, expected);
  return ok && stored !== null;
}

export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (t: string): string => createHash('sha256').update(t).digest('hex');

const NAME_RE = /^[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*$/;
const RESERVED_RE = /^(guest\d*|bot( .*)?|system|server|admin|moderator|commandery|lobby)$/i;

/** Returns an error message or null. `forGuest` skips the reserved-pattern check for generated names. */
export function checkName(name: string): string | null {
  if (name.length < 2 || name.length > 18) return 'Name must be 2-18 characters.';
  if (!/^[A-Za-z0-9_ -]+$/.test(name)) return 'Name may contain letters, digits, space, "_" and "-" only.';
  if (!NAME_RE.test(name)) return 'Name cannot start/end with a space or contain double spaces.';
  return null;
}
export const isReservedName = (name: string): boolean => RESERVED_RE.test(name);
