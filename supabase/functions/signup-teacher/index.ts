import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  createAdminClient,
  createAnonClient,
  getClientIp,
  writeAuditLog,
} from '../_shared/supabase.ts';

interface TeacherSignupPayload {
  fullName?: string;
  email?: string;
  employeeId?: string;
  department?: string;
  designation?: string;
  password?: string;
  confirmPassword?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const admin = createAdminClient();
  const ip = getClientIp(req);

  try {
    const body = (await req.json()) as TeacherSignupPayload;
    const fullName = (body.fullName ?? '').trim();
    const email = (body.email ?? '').trim().toLowerCase();
    const employeeId = (body.employeeId ?? '').trim().toUpperCase();
    const department = (body.department ?? '').trim();
    const designation = (body.designation ?? '').trim();
    const password = body.password ?? '';
    const confirmPassword = body.confirmPassword ?? '';

    if (!fullName || !email || !employeeId || !department || !designation || !password) {
      return jsonResponse({ error: 'All fields are required.' }, 400);
    }

    if (!EMAIL_RE.test(email)) {
      return jsonResponse({ error: 'Please enter a valid official college email.' }, 400);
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

    // Rate limit registration attempts per IP
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count: recentCount } = await admin
      .from('audit_log')
      .select('id', { count: 'exact', head: true })
      .eq('action', 'teacher_signup')
      .eq('ip_address', ip)
      .gte('created_at', tenMinAgo);

    if ((recentCount ?? 0) >= 10) {
      await writeAuditLog(admin, {
        action: 'teacher_signup',
        outcome: 'blocked',
        reason: 'rate_limit_exceeded',
        metadata: { employee_id: employeeId },
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'Too many registration attempts. Please wait a few minutes.' },
        429,
      );
    }

    // Prevent duplicate employee_id or email
    const { data: existingByEmp } = await admin
      .from('profiles')
      .select('id')
      .ilike('employee_id', employeeId)
      .maybeSingle();

    if (existingByEmp) {
      return jsonResponse(
        { error: 'An account with this Employee ID already exists.' },
        409,
      );
    }

    const { data: existingByEmail } = await admin
      .from('profiles')
      .select('id')
      .eq('email', email)
      .maybeSingle();

    if (existingByEmail) {
      const { data: existingAuth } = await admin.auth.admin.getUserById(
        existingByEmail.id,
      );
      if (existingAuth?.user?.email_confirmed_at) {
        return jsonResponse(
          { error: 'An account with this email address already exists.' },
          409,
        );
      }
      // Clean up unconfirmed stale attempt
      await admin.auth.admin.deleteUser(existingByEmail.id);
    }

    // Trigger Supabase Auth signup so email verification OTP/link is sent
    const anon = createAnonClient();
    const { data: signUpData, error: signUpErr } = await anon.auth.signUp({
      email,
      password,
      options: {
        data: { name: fullName },
      },
    });

    if (signUpErr || !signUpData.user) {
      await writeAuditLog(admin, {
        action: 'teacher_signup',
        outcome: 'failed',
        reason: signUpErr?.message ?? 'auth_signup_failed',
        metadata: { employee_id: employeeId, email },
        ip_address: ip,
      });
      return jsonResponse(
        { error: signUpErr?.message ?? 'Failed to register teacher account.' },
        400,
      );
    }

    // SECURITY: Always register teachers with status='pending'; admin approval required
    // before any teacher dashboard or session management access is granted.
    const { error: profileErr } = await admin.from('profiles').upsert({
      id: signUpData.user.id,
      email,
      name: fullName,
      employee_id: employeeId,
      department,
      designation,
      role: 'teacher',
      status: 'pending',
    });

    if (profileErr) {
      return jsonResponse(
        { error: 'Account created but profile update failed: ' + profileErr.message },
        500,
      );
    }

    await writeAuditLog(admin, {
      user_id: signUpData.user.id,
      action: 'teacher_signup',
      outcome: 'success',
      metadata: { employee_id: employeeId, department, designation },
      ip_address: ip,
    });

    return jsonResponse({
      ok: true,
      email,
      employeeId,
      requiresEmailVerification: !signUpData.session,
      message: signUpData.session
        ? 'Teacher registration submitted and awaiting admin approval.'
        : 'Verification code sent to your official college email.',
    });
  } catch (err) {
    console.error('signup-teacher error:', err);
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }
});
