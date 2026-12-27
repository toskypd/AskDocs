import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  images: { unoptimized: true },
  transpilePackages: ['@docchat/sdk'],
  // Type checking runs separately with `pnpm typecheck` (tsc 7); Next's built-in check is skipped.
  typescript: { ignoreBuildErrors: true },
  outputFileTracingRoot: new URL('../../', import.meta.url).pathname,
};

export default config;
