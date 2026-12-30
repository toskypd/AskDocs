import type { NextConfig } from 'next';

const dev = process.env.NODE_ENV !== 'production';

// The panel loads nothing from other origins. Next.js needs inline scripts for hydration (and eval and a
// websocket for hot reload in development). frame-ancestors 'none' stops other sites framing the panel
// (clickjacking on actions such as delete).
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  output: 'standalone',
  poweredByHeader: false,
  images: { unoptimized: true },
  transpilePackages: ['@askdocs/sdk'],
  // Type checking runs separately with `pnpm typecheck` (tsc 7); Next's built-in check is skipped.
  typescript: { ignoreBuildErrors: true },
  outputFileTracingRoot: new URL('../../', import.meta.url).pathname,
};

export default config;
