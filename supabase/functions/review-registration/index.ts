import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  createAdminClient,
  createUserClient,
  getClientIp,
  writeAuditLog,
} from '../_shared/supabase.ts';

interface ReviewPayload {
  targetUserId?: string;
  action?: 'approve' | 'reject';
  rejectionReason?: string;
}

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const admin = createAdminClient();
  const userClient = createUserClient(req);
  const ip = getClientIp(req);

  try {
    // 1. Verify caller JWT
    const {
      data: { user },
      error: authErr,
    } = await userClient.auth.getUser();

    if (authErr || !user) {
      return jsonResponse({ error: 'Unauthorized: valid session required.' }, 401);
    }

    // 2. SECURITY: Only active admins may approve or reject registrations.
    const { data: callerProfile, error: callerErr } = await admin
      .from('profiles')
      .select('id, role, status')
      .eq('id', user.id)
      .maybeSingle();

    if (
      callerErr ||
      !callerProfile ||
      callerProfile.role !== 'admin' ||
      callerProfile.status !== 'active'
    ) {
      await writeAuditLog(admin, {
        user_id: user.id,
        action: 'admin_review_registration',
        outcome: 'blocked',
        reason: 'unauthorized_non_admin',
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'Forbidden: active administrator privileges required.' },
        403,
      );
    }

    const body = (await req.json()) as ReviewPayload;
    const targetUserId = (body.targetUserId ?? '').trim();
    const action = body.action;
    const rejectionReason = (body.rejectionReason ?? '').trim() || null;

    if (!targetUserId || (action !== 'approve' && action !== 'reject')) {
      return jsonResponse(
        { error: 'targetUserId and action ("approve" | "reject") are required.' },
        400,
      );
    }

    // 3. Prevent self-review
    if (targetUserId === user.id) {
      await writeAuditLog(admin, {
        user_id: user.id,
        action: 'admin_review_registration',
        outcome: 'blocked',
        reason: 'self_review_blocked',
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'Administrators cannot approve or reject their own account.' },
        403,
      );
    }

    // 4. Load target user
    const { data: targetProfile, error: targetErr } = await admin
      .from('profiles')
      .select('id, role, status, roll_no, employee_id, name')
      .eq('id', targetUserId)
      .maybeSingle();

    if (targetErr || !targetProfile) {
      return jsonResponse({ error: 'Target user profile not found.' }, 404);
    }

    // If approving a student, verify they have enrolled face_templates
    if (action === 'approve' && targetProfile.role === 'student') {
      const { data: tpl } = await admin
        .from('face_templates')
        .select('id')
        .eq('user_id', targetUserId)
        .maybeSingle();

      if (!tpl) {
        return jsonResponse(
          { error: 'Student must complete face enrollment before approval.' },
          400,
        );
      }
    }

    const nextStatus = action === 'approve' ? 'active' : 'rejected';
    const reviewedAt = new Date().toISOString();

    const { error: updateErr } = await admin
      .from('profiles')
      .update({
        status: nextStatus,
        reviewed_at: reviewedAt,
        reviewed_by: user.id,
        rejection_reason: action === 'reject' ? rejectionReason : null,
      })
      .eq('id', targetUserId);

    if (updateErr) {
      return jsonResponse(
        { error: 'Failed to update user status: ' + updateErr.message },
        500,
      );
    }

    await writeAuditLog(admin, {
      user_id: targetUserId,
      action: action === 'approve' ? 'admin_approve_user' : 'admin_reject_user',
      outcome: 'success',
      metadata: {
        reviewed_by: user.id,
        target_role: targetProfile.role,
        roll_no: targetProfile.roll_no,
        employee_id: targetProfile.employee_id,
        rejection_reason: action === 'reject' ? rejectionReason : null,
      },
      ip_address: ip,
    });

    return jsonResponse({
      ok: true,
      userId: targetUserId,
      status: nextStatus,
      reviewedAt,
      reviewedBy: user.id,
      rejectionReason: action === 'reject' ? rejectionReason : null,
    });
  } catch (err) {
    console.error('review-registration error:', err);
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }
});
