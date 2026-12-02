import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  createAdminClient,
  createAnonClient,
  getClientIp,
  writeAuditLog,
} from '../_shared/supabase.ts';

interface SignupPayload {
  fullName?: string;
  rollNo?: string;
  password?: string;
  confirmPassword?: string;
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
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
    const body = (await req.json()) as SignupPayload;
    const fullName = (body.fullName ?? '').trim().replace(/\s+/g, ' ');
    const rollNo = (body.rollNo ?? '').trim().toUpperCase();
    const password = body.password ?? '';
    const confirmPassword = body.confirmPassword ?? password;

    if (!fullName || !rollNo || !password) {
      return jsonResponse(
        { error: 'Full name, roll number, and password are required.' },
        400,
      );
    }

    if (password.length < 8) {
      return jsonResponse(
        { error: 'Password must be at least 8 characters long.' },
        400,
      );
    }

    if (password !== confirmPassword) {
      return jsonResponse({ error: 'Passwords do not match.' }, 400);
    }

    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count: recentAttempts } = await admin
      .from('audit_log')
      .select('id', { count: 'exact', head: true })
      .eq('action', 'student_signup')
      .eq('ip_address', ip)
      .gte('created_at', tenMinAgo);

    if ((recentAttempts ?? 0) >= 15) {
      await writeAuditLog(admin, {
        action: 'student_signup',
        outcome: 'blocked',
        reason: 'rate_limit_exceeded',
        metadata: { roll_no: rollNo },
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'Too many signup attempts. Please wait a few minutes and try again.' },
        429,
      );
    }

    // SECURITY: Verify roll number exists in admin-uploaded students_master.
    const { data: master, error: masterErr } = await admin
      .from('students_master')
      .select('roll_no, name, college_email, department')
      .ilike('roll_no', rollNo)
      .maybeSingle();

    if (masterErr) {
      return jsonResponse({ error: 'Unable to validate student roster.' }, 500);
    }

    if (!master) {
      await writeAuditLog(admin, {
        action: 'student_signup',
        outcome: 'failed',
        reason: 'roll_not_in_master',
        metadata: { roll_no: rollNo },
        ip_address: ip,
      });
      return jsonResponse(
        {
          error:
            'Roll number not found in college master list. Contact your administrator.',
        },
        403,
      );
    }

    // Verify submitted Full Name matches official college master list name
    if (normalizeName(master.name) !== normalizeName(fullName)) {
      await writeAuditLog(admin, {
        action: 'student_signup',
        outcome: 'failed',
        reason: 'name_mismatch',
        metadata: { roll_no: master.roll_no },
        ip_address: ip,
      });
      return jsonResponse(
        {
          error:
            'Full name does not match the official college master record for this roll number.',
        },
        403,
      );
    }

    const internalEmail = master.college_email.trim().toLowerCase();

    const { data: existingProfile } = await admin
      .from('profiles')
      .select('id')
      .or(`roll_no.eq.${master.roll_no},email.eq.${internalEmail}`)
      .maybeSingle();

    if (existingProfile) {
      return jsonResponse(
        { error: 'An account is already registered for this roll number.' },
        409,
      );
    }

    // Create auth user with internal email identity; Supabase hashes password securely.
    const { data: createdData, error: createErr } = await admin.auth.admin.createUser({
      email: internalEmail,
      password,
      email_confirm: true,
      user_metadata: { name: master.name },
    });

    if (createErr || !createdData.user) {
      await writeAuditLog(admin, {
        action: 'student_signup',
        outcome: 'failed',
        reason: createErr?.message ?? 'auth_signup_failed',
        metadata: { roll_no: master.roll_no },
        ip_address: ip,
      });
      return jsonResponse(
        { error: createErr?.message ?? 'Failed to create account.' },
        400,
      );
    }

    const { error: profileErr } = await admin.from('profiles').upsert({
      id: createdData.user.id,
      roll_no: master.roll_no,
      email: internalEmail,
      name: master.name,
      department: master.department ?? null,
      role: 'student',
      status: 'pending',
    });

    if (profileErr) {
      return jsonResponse(
        { error: 'Account created but profile binding failed: ' + profileErr.message },
        500,
      );
    }

    const anon = createAnonClient();
    const { data: authData, error: signInErr } = await anon.auth.signInWithPassword({
      email: internalEmail,
      password,
    });

    if (signInErr || !authData.session) {
      return jsonResponse(
        { error: 'Account created, but automatic login failed. Please sign in.' },
        500,
      );
    }

    await writeAuditLog(admin, {
      user_id: createdData.user.id,
      action: 'student_signup',
      outcome: 'success',
      metadata: { roll_no: master.roll_no },
      ip_address: ip,
    });

    return jsonResponse({
      ok: true,
      session: {
        access_token: authData.session.access_token,
        refresh_token: authData.session.refresh_token,
      },
      rollNo: master.roll_no,
      name: master.name,
    });
  } catch (err) {
    console.error('signup-student error:', err);
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }
});
