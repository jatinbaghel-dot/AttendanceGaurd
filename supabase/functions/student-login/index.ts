import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  createAdminClient,
  createAnonClient,
  getClientIp,
  writeAuditLog,
} from '../_shared/supabase.ts';

interface StudentLoginPayload {
  rollNo?: string;
  password?: string;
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
    const body = (await req.json()) as StudentLoginPayload;
    const rollNo = (body.rollNo ?? '').trim().toUpperCase();
    const password = body.password ?? '';

    if (!rollNo || !password) {
      return jsonResponse({ error: 'Roll number and password are required.' }, 400);
    }

    // SECURITY: Rate-limit roll-number login attempts per IP to mitigate brute force & enumeration.
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { count: recentCount } = await admin
      .from('audit_log')
      .select('id', { count: 'exact', head: true })
      .eq('action', 'student_login')
      .eq('ip_address', ip)
      .gte('created_at', fiveMinAgo);

    if ((recentCount ?? 0) >= 20) {
      await writeAuditLog(admin, {
        action: 'student_login',
        outcome: 'blocked',
        reason: 'rate_limit_exceeded',
        metadata: { roll_no: rollNo },
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'Too many login attempts. Please wait a few minutes and try again.' },
        429,
      );
    }

    // SECURITY: Resolve roll_no -> internal Supabase Auth email strictly server-side.
    // Never return the internal email address to the browser.
    const { data: profile, error: profErr } = await admin
      .from('profiles')
      .select('id, email, roll_no, name, role')
      .ilike('roll_no', rollNo)
      .maybeSingle();

    if (profErr) {
      return jsonResponse({ error: 'Unable to process login right now.' }, 500);
    }

    if (!profile || profile.role !== 'student') {
      await writeAuditLog(admin, {
        action: 'student_login',
        outcome: 'failed',
        reason: 'roll_not_found',
        metadata: { roll_no: rollNo },
        ip_address: ip,
      });
      return jsonResponse({ error: 'Invalid roll number or password.' }, 401);
    }

    const anon = createAnonClient();
    const { data: authData, error: signInErr } = await anon.auth.signInWithPassword({
      email: profile.email,
      password,
    });

    if (signInErr || !authData.session) {
      await writeAuditLog(admin, {
        user_id: profile.id,
        action: 'student_login',
        outcome: 'failed',
        reason: 'invalid_password',
        metadata: { roll_no: profile.roll_no },
        ip_address: ip,
      });
      return jsonResponse({ error: 'Invalid roll number or password.' }, 401);
    }

    await writeAuditLog(admin, {
      user_id: profile.id,
      action: 'student_login',
      outcome: 'success',
      metadata: { roll_no: profile.roll_no },
      ip_address: ip,
    });

    return jsonResponse({
      ok: true,
      session: {
        access_token: authData.session.access_token,
        refresh_token: authData.session.refresh_token,
      },
      rollNo: profile.roll_no,
      name: profile.name,
    });
  } catch (err) {
    console.error('student-login error:', err);
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }
});
