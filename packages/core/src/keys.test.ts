import { describe, expect, it } from 'vitest';
import { generateApiKey, hashApiKey, parseApiKey } from './keys.ts';

describe('API keys', () => {
  it('generates keys with the right prefix and a stored hash that is not the key', () => {
    const pk = generateApiKey('publishable');
    const sk = generateApiKey('secret');
    expect(pk.plaintext).toMatch(/^pk_live_[0-9A-Za-z]{32}$/);
    expect(sk.plaintext).toMatch(/^sk_live_[0-9A-Za-z]{32}$/);
    expect(pk.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(pk.hash).not.toContain(pk.plaintext.slice(8));
    expect(pk.prefix).toBe(pk.plaintext.slice(0, 12));
  });

  it('hashes deterministically with SHA-256', () => {
    expect(hashApiKey('pk_live_x')).toBe(hashApiKey('pk_live_x'));
    expect(hashApiKey('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('never repeats keys', () => {
    const seen = new Set(Array.from({ length: 500 }, () => generateApiKey('secret').plaintext));
    expect(seen.size).toBe(500);
  });

  it('parses only well-formed keys', () => {
    expect(parseApiKey(generateApiKey('secret').plaintext)).toEqual({ kind: 'secret' });
    expect(parseApiKey('pk_live_short')).toBeNull();
    expect(parseApiKey('Bearer pk_live_x')).toBeNull();
  });
});
