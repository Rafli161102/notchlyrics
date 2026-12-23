import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * The community app is served under https://notchlyrics.mrr.my.id/community.
 * `basePath` makes next/link and next/navigation prefix every route and API
 * path automatically. Use `withBase()` for plain anchors to route handlers.
 */
export const COMMUNITY_BASE_PATH = '/community';

const nextConfig: NextConfig = {
  basePath: COMMUNITY_BASE_PATH,
  poweredByHeader: false,
  turbopack: {
    root: path.resolve(process.cwd())
  }
};

export default nextConfig;
