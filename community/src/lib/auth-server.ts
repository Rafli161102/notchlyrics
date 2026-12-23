import { createServerClient } from '@supabase/ssr';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { cache } from 'react';

/**
 * Cookie-based Supabase auth client for Server Components, Server Actions and
 * Route Handlers. Uses the publishable key (never the secret key) so all
 * session operations run with the user's own privileges.
 */
export function isAuthConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY);
}

export async function createAuthServerClient(): Promise<SupabaseClient | null> {
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) return null;
  const cookieStore = await cookies();
  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot write cookies; middleware refreshes the
          // session before rendering instead.
        }
      }
    }
  });
}

/**
 * Returns the authenticated user for the current request, or null. Avoids the
 * Auth network call when the request carries no Supabase session cookie.
 */
export const getAuthUser = cache(async (): Promise<User | null> => {
  const cookieStore = await cookies();
  const hasSessionCookie = cookieStore
    .getAll()
    .some((cookie) => cookie.name.includes('-auth-token'));
  if (!hasSessionCookie) return null;
  const supabase = await createAuthServerClient();
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return null;
    return data.user;
  } catch {
    return null;
  }
});
