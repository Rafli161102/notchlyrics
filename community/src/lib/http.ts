export type ErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'validation_failed'
  | 'rate_limited'
  | 'conflict'
  | 'internal';

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}

export const PUBLIC_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, If-None-Match',
  'Access-Control-Max-Age': '86400'
};

export const READ_RATE_LIMIT = { limit: 120, windowMs: 60_000 } as const;

export function errorResponse(
  status: number,
  code: ErrorCode,
  message: string,
  details?: unknown,
  headers?: Record<string, string>
): Response {
  const body: ApiErrorBody = { error: details === undefined ? { code, message } : { code, message, details } };
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(headers ?? {})
    }
  });
}

export function jsonResponse(
  body: unknown,
  { status = 200, headers, etagRevisionId }: { status?: number; headers?: Record<string, string>; etagRevisionId?: string | null } = {}
): Response {
  const finalHeaders = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    ...(headers ?? {})
  });
  if (etagRevisionId) {
    finalHeaders.set('ETag', `"${etagRevisionId}"`);
  }
  return new Response(JSON.stringify(body), { status, headers: finalHeaders });
}

export function withConditionalEtag(
  request: Request,
  responseHeaders: Headers,
  revisionId: string | null
): Response | null {
  if (!revisionId) return null;
  const etag = `"${revisionId}"`;
  responseHeaders.set('ETag', etag);
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: responseHeaders });
  }
  return null;
}

export interface JsonApiResult {
  status: number;
  body: unknown;
  revisionId?: string | null;
}

/**
 * Turns a handler result into an HTTP response with optional ETag/304
 * handling and Cache-Control. CORS/rate-limit headers are added by the route
 * wrapper (`handlePublicGet`).
 */
export function sendApiResult(
  request: Request,
  result: JsonApiResult,
  cacheControl: string
): Response {
  const headers = new Headers({ 'Cache-Control': cacheControl });
  const notModified = withConditionalEtag(request, headers, result.revisionId ?? null);
  if (notModified) return notModified;
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(result.body), { status: result.status, headers });
}

export function withPublicCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(PUBLIC_CORS_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export function publicPreflightResponse(): Response {
  return new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS });
}

// ---------------------------------------------------------------------------
// In-memory fixed-window rate limiter (per server instance).
// On serverless this is best-effort per warm instance; swap for shared
// storage (e.g. Upstash/Postgres) before launch according to PRD API-10.
// ---------------------------------------------------------------------------

interface RateLimitWindow {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, RateLimitWindow>();
let lastCleanup = 0;

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSec: number;
}

export function checkRateLimit(
  key: string,
  options: { limit: number; windowMs: number; now?: number } = READ_RATE_LIMIT
): RateLimitDecision {
  const now = options.now ?? Date.now();
  if (now - lastCleanup > options.windowMs) {
    lastCleanup = now;
    for (const [storedKey, window] of rateLimitStore) {
      if (window.resetAt <= now) rateLimitStore.delete(storedKey);
    }
  }
  const existing = rateLimitStore.get(key);
  let window: RateLimitWindow;
  if (!existing || existing.resetAt <= now) {
    window = { count: 0, resetAt: now + options.windowMs };
    rateLimitStore.set(key, window);
  } else {
    window = existing;
  }
  window.count += 1;
  const allowed = window.count <= options.limit;
  return {
    allowed,
    limit: options.limit,
    remaining: Math.max(0, options.limit - window.count),
    resetAt: window.resetAt,
    retryAfterSec: Math.max(1, Math.ceil((window.resetAt - now) / 1000))
  };
}

export function resetRateLimitStore(): void {
  rateLimitStore.clear();
  lastCleanup = 0;
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

/**
 * Applies the public read rate limit and CORS headers around a GET handler.
 * Unexpected errors are converted to the uniform `internal` error without
 * leaking implementation details.
 */
export async function handlePublicGet(
  request: Request,
  scope: string,
  handler: (request: Request) => Promise<Response>,
  options: { now?: number } = {}
): Promise<Response> {
  try {
    const decision = checkRateLimit(`${scope}:${clientIp(request)}`, {
      ...READ_RATE_LIMIT,
      now: options.now
    });
    const rateHeaders: Record<string, string> = {
      'X-RateLimit-Limit': String(decision.limit),
      'X-RateLimit-Remaining': String(decision.remaining),
      'X-RateLimit-Reset': String(Math.ceil(decision.resetAt / 1000))
    };
    if (!decision.allowed) {
      return withPublicCors(
        errorResponse(429, 'rate_limited', 'Too many requests', undefined, {
          ...rateHeaders,
          'Retry-After': String(decision.retryAfterSec)
        })
      );
    }
    const response = await handler(request);
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(rateHeaders)) {
      if (!headers.has(key)) headers.set(key, value);
    }
    return withPublicCors(
      new Response(response.body, { status: response.status, statusText: response.statusText, headers })
    );
  } catch (error) {
    console.error('[community-api] unhandled error', error instanceof Error ? error.message : 'unknown');
    return withPublicCors(errorResponse(500, 'internal', 'Internal server error'));
  }
}
