import { randomBytes, scrypt as scryptCb, type ScryptOptions, timingSafeEqual } from "node:crypto";

const scrypt = (password: string, salt: Buffer, keylen: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) =>
    scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );

// OWASP minimum for scrypt is N=2^17, r=8, p=1. maxmem must cover 128 * N * r bytes.
const DEFAULTS = { N: 2 ** 17, r: 8, p: 1 };
const KEY_LENGTH = 32;
const maxmem = (N: number, r: number) => 128 * N * r * 2;

/** Hash an access code. Output format: scrypt:N:r:p:saltB64:hashB64 (no "$", which Docker Compose would interpolate) */
export async function hashAccessCode(code: string, params = DEFAULTS): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(code.normalize("NFC"), salt, KEY_LENGTH, { ...params, maxmem: maxmem(params.N, params.r) });
  return ["scrypt", params.N, params.r, params.p, salt.toString("base64"), key.toString("base64")].join(":");
}

/** Constant-time verification. Returns false (never throws) for malformed input. */
export async function verifyAccessCode(code: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map(Number) as [number, number, number];
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0) || N > 2 ** 20) return false;
  const salt = Buffer.from(parts[4] as string, "base64");
  const expected = Buffer.from(parts[5] as string, "base64");
  if (expected.length !== KEY_LENGTH) return false;
  // Bound the work an attacker can trigger before hashing.
  if (code.length === 0 || code.length > 256) return false;
  const actual = await scrypt(code.normalize("NFC"), salt, KEY_LENGTH, { N, r, p, maxmem: maxmem(N, r) });
  return timingSafeEqual(actual, expected);
}
