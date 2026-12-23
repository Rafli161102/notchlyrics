import {
  errorResponse,
  handlePublicGet,
  publicPreflightResponse,
  sendApiResult
} from '../../../../../../lib/http';
import {
  handleGetLyricRevisions,
  PUBLIC_PAGE_CACHE_CONTROL
} from '../../../../../../lib/lyrics-api';
import { createSupabasePublicRepository } from '../../../../../../lib/public-repository';
import { getServerSupabaseClient } from '../../../../../../lib/supabase-server';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  return handlePublicGet(request, 'lyric-revisions', async (req) => {
    const client = getServerSupabaseClient();
    if (!client) return errorResponse(500, 'internal', 'Community database is not configured');
    const { id } = await context.params;
    const repository = createSupabasePublicRepository(client);
    const result = await handleGetLyricRevisions(id, repository);
    return sendApiResult(
      req,
      result,
      result.status === 200 ? PUBLIC_PAGE_CACHE_CONTROL : 'no-store'
    );
  });
}

export function OPTIONS(): Response {
  return publicPreflightResponse();
}
