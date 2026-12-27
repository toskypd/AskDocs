// `pnpm dev`: loads .env once and runs the API, the worker and the admin panel together.
// The admin panel's port comes from APP_URL, so changing the port means editing one line.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
const appUrl = new URL(process.env.APP_URL ?? 'http://localhost:3000');
const apiPort = process.env.PORT ?? (new URL(process.env.API_URL ?? 'http://localhost:4000').port || '4000');
const env = { ...process.env, API_URL: `http://localhost:${apiPort}`, PORT: apiPort };

const processes: [string, string, string[], NodeJS.ProcessEnv][] = [
  ['api', process.execPath, ['--watch', 'apps/api/src/server.ts'], env],
  ['worker', process.execPath, ['--watch', 'apps/worker/src/main.ts'], env],
  [
    'web',
    'pnpm',
    ['--filter', '@docchat/web', 'exec', 'next', 'dev', '--port', appUrl.port || '3000'],
    { ...env, PORT: appUrl.port || '3000' },
  ],
];
const colours = { api: 36, worker: 35, web: 32 } as Record<string, number>;
const children: ChildProcess[] = [];

for (const [name, cmd, args, childEnv] of processes) {
  const child = spawn(cmd, args, { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = `\x1b[${colours[name]}m${name.padEnd(6)}\x1b[0m| `;
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (d: Buffer) => process.stdout.write(d.toString().replace(/^(?=.)/gm, prefix)));
  }
  child.on('exit', (code) => {
    console.log(`${prefix}exited with code ${code}`);
    shutdown(code ?? 1);
  });
  children.push(child);
}
console.log(`Admin panel: ${appUrl.origin}  ·  API: http://localhost:${apiPort}`);

let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 2000).unref();
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
