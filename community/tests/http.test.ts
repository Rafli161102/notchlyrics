import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkRateLimit,
  errorResponse,
  handlePublicGet,
  publicPreflightResponse,
  resetRateLimitStore,
  sendApiResult
} from '../src/lib/http';

beforeEach(() => {
  resetRateLimitStore();
});

describe('public API helpers', () => {
  it('builds the uniform error envelope', async () => {
    const response = errorResponse(404, 'not_found', 'Lyric not found');
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await response.json()).toEqual({
      error: { code: 'not_found', message: 'Lyric not found' }
    });
  });

  it('returns CORS preflight headers without wildcard credentials', () => {
    const response = publicPreflightResponse();
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('access-control-allow-headers')).toContain('If-None-Match');
    expect(response.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('enforces the per-IP rate limit with Retry-After and CORS', async () => {
    const call = () =>
      handlePublicGet(
        new Request('http://localhost/api/test', { headers: { 'x-forwarded-for': '203.0.113.9' } }),
        'unit-test',
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
      );
    for (let i = 0; i < 120; i += 1) {
      const response = await call();
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
      expect(response.headers.get('x-ratelimit-limit')).toBe('120');
    }
    const limited = await call();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    expect(limited.headers.get('access-control-allow-origin')).toBe('*');
    expect(await limited.json()).toEqual({
      error: { code: 'rate_limited', message: 'Too many requests' }
    });
  });

  it('maps unexpected handler errors to a sanitized 500', async () => {
    const response = await handlePublicGet(
      new Request('http://localhost/api/test'),
      'unit-error',
      async () => {
        throw new Error('database password leaked');
      }
    );
    expect(response.status).toBe(500);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    const text = await response.text();
    expect(text).toBe(JSON.stringify({ error: { code: 'internal', message: 'Internal server error' } }));
    expect(text).not.toContain('password');
  });

  it('resets rate-limit windows after the window elapses', () => {
    expect(checkRateLimit('k', { limit: 1, windowMs: 1000, now: 5000 }).allowed).toBe(true);
    expect(checkRateLimit('k', { limit: 1, windowMs: 1000, now: 5500 }).allowed).toBe(false);
    const next = checkRateLimit('k', { limit: 1, windowMs: 1000, now: 6001 });
    expect(next.allowed).toBe(true);
    expect(next.remaining).toBe(0);
  });

  it('returns 304 for a matching If-None-Match revision ETag', async () => {
    const request = new Request('http://localhost/api/test', {
      headers: { 'if-none-match': '"rev-1"' }
    });
    const response = sendApiResult(
      request,
      { status: 200, body: { ok: true }, revisionId: 'rev-1' },
      'public, max-age=0, s-maxage=60'
    );
    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe('"rev-1"');
    expect(response.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=60');
    expect(await response.text()).toBe('');
    const stale = sendApiResult(
      new Request('http://localhost/api/test', { headers: { 'if-none-match': '"rev-old"' } }),
      { status: 200, body: { ok: true }, revisionId: 'rev-1' },
      'no-store'
    );
    expect(stale.status).toBe(200);
  });
});
