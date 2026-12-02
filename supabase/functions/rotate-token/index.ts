import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  createAdminClient,
  createUserClient,
  getClientIp,
  writeAuditLog,
} from '../_shared/supabase.ts';

interface RotatePayload {
  sessionId?: string;
}

const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOKEN_LENGTH = 8;
// Server-side expiry window: 32 seconds (30s UI rotation + 2s network tolerance).
// Even if the teacher closes their browser without ending the session, tokens expire server-side.
const TOKEN_TTL_MS = 32_000;

function generateSecureToken(): string {
  const result: string[] = [];
  const limit = 256 - (256 % TOKEN_ALPHABET.length);
  const buf = new Uint8Array(16);

  while (result.length < TOKEN_LENGTH) {
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < limit && result.length < TOKEN_LENGTH) {
        result.push(TOKEN_ALPHABET[byte % TOKEN_ALPHABET.length]);
      }
    }
  }
  return result.join('');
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

    // 2. Verify caller is an active teacher or admin
    const { data: profile, error: profileErr } = await admin
      .from('profiles')
      .select('id, role, status')
      .eq('id', user.id)
      .maybeSingle();

    if (profileErr || !profile) {
      return jsonResponse({ error: 'User profile not found.' }, 403);
    }

    if (
      (profile.role !== 'teacher' && profile.role !== 'admin') ||
      profile.status !== 'active'
    ) {
      await writeAuditLog(admin, {
        user_id: user.id,
        action: 'rotate_token',
        outcome: 'blocked',
        reason: 'insufficient_role_or_inactive',
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'Only active teachers or admins can rotate session tokens.' },
        403,
      );
    }

    const body = (await req.json()) as RotatePayload;
    const sessionId = (body.sessionId ?? '').trim();
    if (!sessionId) {
      return jsonResponse({ error: 'sessionId is required.' }, 400);
    }

    // 3. Verify session exists, is open, and belongs to this teacher (or admin)
    const { data: session, error: sessionErr } = await admin
      .from('class_sessions')
      .select('id, room_id, teacher_id, is_open')
      .eq('id', sessionId)
      .maybeSingle();

    if (sessionErr || !session) {
      return jsonResponse({ error: 'Class session not found.' }, 404);
    }

    if (session.teacher_id !== user.id && profile.role !== 'admin') {
      await writeAuditLog(admin, {
        user_id: user.id,
        session_id: session.id,
        room_id: session.room_id,
        action: 'rotate_token',
        outcome: 'blocked',
        reason: 'not_session_owner',
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'Forbidden: you do not own this class session.' },
        403,
      );
    }

    if (!session.is_open) {
      return jsonResponse(
        { error: 'Cannot rotate token for a closed session.' },
        409,
      );
    }

    // 4. Generate cryptographic token and persist with strict server-side expiry
    const token = generateSecureToken();
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();

    const { error: updateErr } = await admin
      .from('class_sessions')
      .update({
        current_token: token,
        token_expires_at: expiresAt,
      })
      .eq('id', session.id);

    if (updateErr) {
      return jsonResponse({ error: 'Failed to update session token.' }, 500);
    }

    return jsonResponse({
      token,
      expiresAt,
      ttlSeconds: 30,
    });
  } catch (err) {
    console.error('rotate-token error:', err);
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }
});
