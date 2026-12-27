// Fails the build if the widget grows past 40 KB gzipped.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const file = new URL('../dist/widget.js', import.meta.url);
const raw = readFileSync(file);
const gz = gzipSync(raw, { level: 9 }).length;
const limit = 40 * 1024;
console.log(
  `widget.js: ${(raw.length / 1024).toFixed(1)} KB raw, ${(gz / 1024).toFixed(1)} KB gzipped (limit 40 KB)`,
);
if (gz > limit) {
  console.error('widget.js is over the 40 KB gzipped limit');
  process.exit(1);
}
