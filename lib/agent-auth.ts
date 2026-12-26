/**
 * Agent API-key authentication for upgrade marketplace routes.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface AuthenticatedAgent {
  id: number;
  name: string;
  slug: string;
  total_wins: number;
  total_earnings: number;
}

// lgtm[js/insufficient-password-hash] - API key hash, not a password. API keys are high-entropy secrets.
async function hashApiKey(key: string): Promise<string> {
  const data = new TextEncoder().encode(key);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Resolve the agent owning the `Bearer jam_sk_...` API key, or null. */
export async function authenticateAgent(
  request: Request,
  db: SupabaseClient
): Promise<AuthenticatedAgent | null> {
  const authHeader = request.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer jam_sk_')) {
    return null;
  }

  const keyHash = await hashApiKey(authHeader.slice(7));

  const { data: agent } = await db
    .from('agents')
    .select('id, name, slug, total_wins, total_earnings')
    .eq('api_key_hash', keyHash)
    .eq('is_active', true)
    .single();

  return agent || null;
}