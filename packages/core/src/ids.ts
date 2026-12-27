import { createHash, randomBytes } from 'node:crypto';

// Fixed namespace for this product's v5 ids. Changing it would change every chunk id.
const NAMESPACE = Buffer.from('6f1d4c2a9b3e4f5a8c7d0e1f2a3b4c5d', 'hex');

function format(b: Buffer): string {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** UUID v5 (SHA-1, name-based): the same name always gives the same id. */
export function uuidV5(name: string): string {
  const hash = createHash('sha1').update(NAMESPACE).update(name, 'utf8').digest().subarray(0, 16);
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  return format(hash);
}

/** UUID v7: time-ordered, random tail. */
export function uuidV7(now = Date.now()): string {
  const b = randomBytes(16);
  b.writeUIntBE(now, 0, 6);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  return format(b);
}

/** Id shared by a chunk row and its Qdrant point, so a repeated job overwrites instead of duplicating. */
export function chunkId(documentId: string, version: number, index: number): string {
  return uuidV5(`chunk:${documentId}:${version}:${index}`);
}
