import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLocalStorage, storageKeys } from './index.ts';

describe('local storage', () => {
  const root = mkdtempSync(join(tmpdir(), 'store-'));
  const storage = createLocalStorage(root);

  it('stores, reads and deletes files by prefix, and deleting twice is fine', async () => {
    const src = join(mkdtempSync(join(tmpdir(), 'src-')), 'f');
    writeFileSync(src, 'hello');
    const key = storageKeys.document('p1', 'd1', 1);
    await storage.putFile(key, src);
    expect(await (await storage.get(key)).text()).toBe('hello');
    await storage.deletePrefix(storageKeys.documentPrefix('p1', 'd1'));
    expect(await storage.exists(key)).toBe(false);
    await storage.deletePrefix(storageKeys.documentPrefix('p1', 'd1'));
  });

  it('rejects keys that could escape the storage folder', async () => {
    for (const bad of ['../etc/passwd', 'projects/../../x', '/abs', 'Projects/UPPER', 'a//b']) {
      await expect(storage.get(bad)).rejects.toThrow(/invalid storage key|escapes/);
    }
  });
});
