import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export type KeyKind = 'publishable' | 'secret';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const KEY_BODY_LENGTH = 32;
const DISPLAY_PREFIX_LENGTH = 12;

export interface GeneratedKey {
  /** Full key. Shown to the owner once, never stored. */
  plaintext: string;
  /** Short start of the key, safe to show in lists, e.g. `pk_live_Ab3d`. */
  prefix: string;
  /** SHA-256 hex of the full key. The only form stored in the database. */
  hash: string;
}

function randomBase62(length: number): string {
  // Rejection sampling keeps every character equally likely.
  let out = '';
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte < 248 && out.length < length) out += ALPHABET[byte % 62];
    }
  }
  return out;
}

export function generateApiKey(kind: KeyKind): GeneratedKey {
  const plaintext = `${kind === 'publishable' ? 'pk' : 'sk'}_live_${randomBase62(KEY_BODY_LENGTH)}`;
  return { plaintext, prefix: plaintext.slice(0, DISPLAY_PREFIX_LENGTH), hash: hashApiKey(plaintext) };
}

export function hashApiKey(plaintext: string): string {
  return createHash('sha256').update(plaintext, 'utf8').digest('hex');
}

/** Cheap shape check before touching the database. */
export function parseApiKey(value: string): { kind: KeyKind } | null {
  const m = /^(pk|sk)_live_[0-9A-Za-z]{32}$/.exec(value);
  if (!m) return null;
  return { kind: m[1] === 'pk' ? 'publishable' : 'secret' };
}

/**
 * Constant-time check of a presented bearer token. Compares bytes, not characters: timingSafeEqual throws on
 * buffers of different byte lengths, which a same-length string with non-ASCII characters would produce.
 */
export function tokenMatches(given: string, expected: string | undefined): boolean {
  if (!expected) return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
