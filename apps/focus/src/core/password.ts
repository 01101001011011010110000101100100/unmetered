/**
 * Optional settings password, stored only as a salted PBKDF2-SHA-256 hash
 * (WebCrypto). The password itself is never stored.
 */

export interface PasswordRecord {
  algorithm: "PBKDF2-SHA-256";
  iterations: number;
  salt: string;
  hash: string;
}

export const ITERATIONS = 210_000;
export const MIN_PASSWORD = 4;
export const MAX_PASSWORD = 128;

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export function validatePassword(password: unknown): string | null {
  if (typeof password !== "string") return "Enter a password.";
  if (password.length < MIN_PASSWORD)
    return `Use at least ${MIN_PASSWORD} characters.`;
  if (password.length > MAX_PASSWORD)
    return `Use at most ${MAX_PASSWORD} characters.`;
  return null;
}

export async function hashPassword(
  password: string,
  iterations = ITERATIONS,
): Promise<PasswordRecord> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, iterations);
  return {
    algorithm: "PBKDF2-SHA-256",
    iterations,
    salt: toBase64(salt),
    hash: toBase64(hash),
  };
}

export function parsePasswordRecord(raw: unknown): PasswordRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (
    r.algorithm !== "PBKDF2-SHA-256" ||
    typeof r.iterations !== "number" ||
    !Number.isInteger(r.iterations) ||
    r.iterations < 10_000 ||
    r.iterations > 5_000_000 ||
    typeof r.salt !== "string" ||
    typeof r.hash !== "string"
  )
    return null;
  try {
    if (fromBase64(r.salt).length < 8 || fromBase64(r.hash).length !== 32)
      return null;
  } catch {
    return null;
  }
  return {
    algorithm: r.algorithm,
    iterations: r.iterations,
    salt: r.salt,
    hash: r.hash,
  };
}

export async function verifyPassword(
  password: unknown,
  record: PasswordRecord,
): Promise<boolean> {
  if (typeof password !== "string" || password.length > MAX_PASSWORD)
    return false;
  const actual = await derive(
    password,
    fromBase64(record.salt),
    record.iterations,
  );
  const expected = fromBase64(record.hash);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i]! ^ expected[i]!;
  return diff === 0;
}
