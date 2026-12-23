import {
  handlePublicGet,
  publicPreflightResponse,
  sendApiResult
} from '../../../../lib/http';
import { getServerSupabaseClient } from '../../../../lib/supabase-server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  return handlePublicGet(request, 'health', async (req) => {
    const client = getServerSupabaseClient();
    let dbOk = false;
    if (client) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        const { error } = await client
          .from('tracks')
          .select('id', { head: true, count: 'exact' })
          .limit(1)
          .abortSignal(controller.signal);
        dbOk = !error;
      } catch {
        dbOk = false;
      } finally {
        clearTimeout(timeout);
      }
    }
    const body = {
      status: dbOk ? 'ok' : 'degraded',
      service: 'notchlyrics-community',
      apiVersion: 'v1',
      version: '0.1.0',
      db: { ok: dbOk },
      supabaseConfigured: Boolean(client),
      time: new Date().toISOString()
    };
    return sendApiResult(req, { status: dbOk ? 200 : 503, body, revisionId: null }, 'no-store');
  });
}

export function OPTIONS(): Response {
  return publicPreflightResponse();
}
