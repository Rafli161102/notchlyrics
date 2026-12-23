import {
  errorResponse,
  handlePublicGet,
  publicPreflightResponse
} from '../../../../../../lib/http';
import {
  handleExportLyric,
  PUBLIC_PAGE_CACHE_CONTROL
} from '../../../../../../lib/lyrics-api';
import { createSupabasePublicRepository } from '../../../../../../lib/public-repository';
import { getServerSupabaseClient } from '../../../../../../lib/supabase-server';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  return handlePublicGet(request, 'lyric-export', async (req) => {
    const client = getServerSupabaseClient();
    if (!client) return errorResponse(500, 'internal', 'Community database is not configured');
    const url = new URL(req.url);
    const { id } = await context.params;
    const repository = createSupabasePublicRepository(client);
    const result = await handleExportLyric(id, url.searchParams.get('format'), repository);
    if (!result.ok) return errorResponse(result.status, result.code, result.message);

    const headers = new Headers({
      'Content-Type': result.contentType,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'Cache-Control': PUBLIC_PAGE_CACHE_CONTROL,
      ETag: `"${result.revisionId}"`
    });
    if (req.headers.get('if-none-match') === headers.get('ETag')) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(result.content, { status: 200, headers });
  });
}

export function OPTIONS(): Response {
  return publicPreflightResponse();
}
