// Fails if any installed production dependency uses a licence outside the allowed list.
// Exceptions must be explained in THIRD_PARTY_NOTICES.md and listed here with the reason.
import { execFileSync } from 'node:child_process';

const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Unlicense',
  'Python-2.0',
]);

// name -> reason. Keep this short.
const EXCEPTIONS: Record<string, string> = {
  elkjs: 'EPL-2.0. Graph layout used only by Prisma Studio inside the prisma CLI; never loaded by the app.',
  lightningcss: 'MPL-2.0. CSS build tool bundled with Vite and Tailwind; used at build time, not shipped.',
  'lightningcss-linux-x64-gnu': 'MPL-2.0. Platform binary of lightningcss (see above).',
  'caniuse-lite':
    'CC-BY-4.0. Browser support data used by Next.js at build time; attribution in THIRD_PARTY_NOTICES.md.',
};

type Entry = { name: string; versions: string[]; license: string };
const flags = process.argv.includes('--dev') ? ['--dev'] : ['--prod'];
const out = execFileSync('pnpm', ['licenses', 'list', '--json', '-r', ...flags], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const byLicense = JSON.parse(out) as Record<string, Entry[]>;

const isAllowed = (expr: string) => {
  const cleaned = expr
    .replace(/[()]/g, '')
    .replace(/\s+and\s+/gi, ' AND ')
    .replace(/\s+or\s+/gi, ' OR ')
    .trim();
  if (cleaned.includes(' AND ')) return cleaned.split(' AND ').every((p) => ALLOWED.has(p.trim()));
  return cleaned.split(' OR ').some((p) => ALLOWED.has(p.trim()));
};

const bad: string[] = [];
let count = 0;
for (const [license, entries] of Object.entries(byLicense)) {
  for (const e of entries) {
    count++;
    if (
      !isAllowed(license) &&
      !EXCEPTIONS[e.name.replace(/-(linux|darwin|win32)-.*$/, '-linux-x64-gnu')] &&
      !EXCEPTIONS[e.name]
    )
      bad.push(`${e.name}@${e.versions.join(',')}: ${license}`);
  }
}
if (bad.length) {
  console.error(
    `Licence check failed (${bad.length} of ${count} packages):\n${bad.map((b) => `  - ${b}`).join('\n')}`,
  );
  process.exit(1);
}
console.log(
  `Licence check passed: ${count} ${flags[0]?.slice(2)} packages, licences: ${Object.keys(byLicense).sort().join(', ')}`,
);
