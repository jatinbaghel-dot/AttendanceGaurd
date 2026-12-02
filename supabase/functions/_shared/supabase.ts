import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

function requireEnv(name: string): string {
  const val = Deno.env.get(name);
  if (!val) {
    throw new Error(`Missing required environment secret: ${name}`);
  }
  return val;
}

// SECURITY: service_role client is strictly confined to server-side Edge Functions
// and must never be exposed to frontend code.
export function createAdminClient(): SupabaseClient {
  return createClient(
    requireEnv('SUPABASE_URL'),
    requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    },
  );
}

export function createAnonClient(): SupabaseClient {
  return createClient(
    requireEnv('SUPABASE_URL'),
    requireEnv('SUPABASE_ANON_KEY'),
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    },
  );
}

export function createUserClient(req: Request): SupabaseClient {
  const authHeader = req.headers.get('Authorization') ?? '';
  return createClient(
    requireEnv('SUPABASE_URL'),
    requireEnv('SUPABASE_ANON_KEY'),
    {
      global: {
        headers: { Authorization: authHeader },
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    },
  );
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.headers.get('x-real-ip')?.trim() ?? 'unknown';
}

export interface AuditEntry {
  user_id?: string | null;
  session_id?: string | null;
  room_id?: string | null;
  action: string;
  outcome: 'success' | 'failed' | 'blocked';
  reason?: string | null;
  metadata?: Record<string, unknown>;
  ip_address?: string | null;
}

export async function writeAuditLog(
  adminClient: SupabaseClient,
  entry: AuditEntry,
): Promise<void> {
  const { error } = await adminClient.from('audit_log').insert({
    user_id: entry.user_id ?? null,
    session_id: entry.session_id ?? null,
    room_id: entry.room_id ?? null,
    action: entry.action,
    outcome: entry.outcome,
    reason: entry.reason ?? null,
    metadata: entry.metadata ?? {},
    ip_address: entry.ip_address ?? null,
  });
  if (error) {
    console.error('Failed to write audit_log:', error.message);
  }
}
