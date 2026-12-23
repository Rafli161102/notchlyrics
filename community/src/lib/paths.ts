/**
 * Client-safe URL helpers for paths that are NOT routed through next/link or
 * next/navigation (for example plain anchors to Route Handlers or fetch).
 * next/link already prepends the basePath configured in next.config.ts.
 */
export const BASE_PATH = '/community';

export function withBase(path: string): string {
  if (!path || path === '/') return BASE_PATH;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${BASE_PATH}${normalized}`;
}

export function apiPath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return withBase(`/api/v1${normalized}`);
}
