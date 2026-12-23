import { withSupabase } from '@supabase/server';
import {
  handlePublicGet,
  publicPreflightResponse,
  sendApiResult
} from '../../../../../lib/http';
import { handleLookupRequest } from '../../../../../lib/lookup';
import { createSupabaseLookupRepository } from '../../../../../lib/supabase-repository';

export const dynamic = 'force-dynamic';

const CACHE_CONTROL = 'public, max-age=0, s-maxage=60, stale-while-revalidate=300';

export async function GET(request: Request): Promise<Response> {
  return handlePublicGet(request, 'lyrics-lookup', async (req) => {
    // Created per request so `next build` succeeds without runtime secrets.
    const handler = withSupabase({ auth: 'none' }, async (innerReq, ctx) => {
      const url = new URL(innerReq.url);
      const repository = createSupabaseLookupRepository(ctx.supabaseAdmin);
      const result = await handleLookupRequest(url.searchParams, repository);
      return sendApiResult(
        innerReq,
        result,
        result.status === 200 ? CACHE_CONTROL : 'no-store'
      );
    });
    return handler(req);
  });
}

export function OPTIONS(): Response {
  return publicPreflightResponse();
}
