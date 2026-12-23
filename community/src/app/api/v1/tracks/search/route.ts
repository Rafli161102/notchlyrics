import {
  errorResponse,
  handlePublicGet,
  publicPreflightResponse,
  sendApiResult
} from '../../../../../lib/http';
import { createSupabasePublicRepository } from '../../../../../lib/public-repository';
import { handleTracksSearchResult } from '../../../../../lib/search';
import { getServerSupabaseClient } from '../../../../../lib/supabase-server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  return handlePublicGet(request, 'tracks-search', async (req) => {
    const client = getServerSupabaseClient();
    if (!client) return errorResponse(500, 'internal', 'Community database is not configured');
    const repository = createSupabasePublicRepository(client);
    const result = await handleTracksSearchResult(
      new URL(req.url).searchParams,
      repository
    );
    return sendApiResult(
      req,
      result,
      result.status === 200
        ? 'public, max-age=0, s-maxage=30, stale-while-revalidate=120'
        : 'no-store'
    );
  });
}

export function OPTIONS(): Response {
  return publicPreflightResponse();
}
