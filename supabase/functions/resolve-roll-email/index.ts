import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  createAdminClient,
  getClientIp,
  writeAuditLog,
} from '../_shared/supabase.ts';

interface ResolvePayload {
  rollNo?: string;
}

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const admin = createAdminClient();
  const ip = getClientIp(req);

  try {
    const body = (await req.json()) as ResolvePayload;
    const rollNo = (body.rollNo ?? '').trim().toUpperCase();

    if (!rollNo) {
      return jsonResponse({ error: 'Roll number is required.' }, 400);
    }

    // SECURITY: Rate-limit roll-number-to-email lookups per IP to mitigate user enumeration.
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { count: recentCount } = await admin
      .from('audit_log')
      .select('id', { count: 'exact', head: true })
      .eq('action', 'resolve_roll_email')
      .eq('ip_address', ip)
      .gte('created_at', fiveMinAgo);

    if ((recentCount ?? 0) >= 20) {
      await writeAuditLog(admin, {
        action: 'resolve_roll_email',
        outcome: 'blocked',
        reason: 'rate_limit_exceeded',
        metadata: { roll_no: rollNo },
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'Too many login lookup attempts. Please wait a few minutes.' },
        429,
      );
    }

    const { data: profile, error } = await admin
      .from('profiles')
      .select('id, email, roll_no')
      .ilike('roll_no', rollNo)
      .maybeSingle();

    if (error) {
      return jsonResponse({ error: 'Failed to look up roll number.' }, 500);
    }

    if (!profile) {
      await writeAuditLog(admin, {
        action: 'resolve_roll_email',
        outcome: 'failed',
        reason: 'roll_not_found',
        metadata: { roll_no: rollNo },
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'No registered account found for that roll number.' },
        404,
      );
    }

    await writeAuditLog(admin, {
      user_id: profile.id,
      action: 'resolve_roll_email',
      outcome: 'success',
      metadata: { roll_no: profile.roll_no },
      ip_address: ip,
    });

    return jsonResponse({ email: profile.email });
  } catch (err) {
    console.error('resolve-roll-email error:', err);
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }
});
