import { handleCors, jsonResponse } from '../_shared/cors.ts';
import {
  createAdminClient,
  createUserClient,
  getClientIp,
  writeAuditLog,
} from '../_shared/supabase.ts';
import { haversineDistanceMeters } from '../_shared/geo.ts';
import {
  findBestFaceMatch,
  isValidEmbeddingVector,
} from '../_shared/embeddings.ts';

interface MarkAttendancePayload {
  roomId?: string;
  token?: string;
  lat?: number;
  lng?: number;
  accuracy?: number;
  embedding?: unknown;
  livenessCompleted?: boolean;
}

function parseNumericEnv(name: string, fallback: number): number {
  const raw = Deno.env.get(name);
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// Constant-time string comparison to avoid timing side-channels on rotating tokens
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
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

  const faceThreshold = parseNumericEnv('FACE_MATCH_THRESHOLD', 0.55);
  const maxGpsAccuracyM = parseNumericEnv('MAX_GPS_ACCURACY_M', 100);
  const rateLimitMax = parseNumericEnv('ATTENDANCE_RATE_LIMIT_MAX', 8);
  const rateLimitWindowMin = parseNumericEnv('ATTENDANCE_RATE_LIMIT_WINDOW_MIN', 5);

  try {
    // 1. Verify caller JWT
    const {
      data: { user },
      error: authErr,
    } = await userClient.auth.getUser();

    if (authErr || !user) {
      return jsonResponse(
        { error: 'Unauthorized: please sign in before marking attendance.' },
        401,
      );
    }

    // 2. Verify caller is an active student
    const { data: profile, error: profileErr } = await admin
      .from('profiles')
      .select('id, roll_no, name, role, status')
      .eq('id', user.id)
      .maybeSingle();

    if (profileErr || !profile) {
      return jsonResponse({ error: 'Student profile not found.' }, 403);
    }

    if (profile.role !== 'student') {
      return jsonResponse(
        { error: 'Only student accounts can mark attendance.' },
        403,
      );
    }

    if (profile.status !== 'active') {
      return jsonResponse(
        {
          error:
            profile.status === 'pending'
              ? 'Your account is pending admin approval.'
              : 'Your account is not active. Contact an administrator.',
        },
        403,
      );
    }

    // 3. Parse and validate request payload
    const body = (await req.json()) as MarkAttendancePayload;
    const roomId = (body.roomId ?? '').trim();
    const providedToken = (body.token ?? '').trim().toUpperCase();
    const lat = body.lat;
    const lng = body.lng;
    const accuracy = body.accuracy;

    if (!roomId || !providedToken) {
      return jsonResponse(
        { error: 'Room ID and live session token are required.' },
        400,
      );
    }

    if (body.livenessCompleted !== true) {
      return jsonResponse(
        { error: 'Liveness challenge must be completed before submitting.' },
        400,
      );
    }

    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      typeof accuracy !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      !Number.isFinite(accuracy) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      accuracy < 0
    ) {
      return jsonResponse({ error: 'Valid GPS coordinates and accuracy are required.' }, 400);
    }

    if (!isValidEmbeddingVector(body.embedding)) {
      return jsonResponse(
        { error: 'Valid 128-dimensional face embedding is required.' },
        400,
      );
    }
    const probeEmbedding = body.embedding;

    // 4. Server-side rate limiting backed by audit_log (per user and per IP)
    const windowStart = new Date(
      Date.now() - rateLimitWindowMin * 60 * 1000,
    ).toISOString();
    const [{ count: userAttempts }, { count: ipAttempts }] = await Promise.all([
      admin
        .from('audit_log')
        .select('id', { count: 'exact', head: true })
        .eq('action', 'mark_attendance')
        .eq('user_id', user.id)
        .gte('created_at', windowStart),
      admin
        .from('audit_log')
        .select('id', { count: 'exact', head: true })
        .eq('action', 'mark_attendance')
        .eq('ip_address', ip)
        .gte('created_at', windowStart),
    ]);

    if (
      (userAttempts ?? 0) >= rateLimitMax ||
      (ipAttempts ?? 0) >= rateLimitMax * 2
    ) {
      await writeAuditLog(admin, {
        user_id: user.id,
        room_id: roomId,
        action: 'mark_attendance',
        outcome: 'blocked',
        reason: 'rate_limit_exceeded',
        metadata: { user_attempts: userAttempts, ip_attempts: ipAttempts },
        ip_address: ip,
      });
      return jsonResponse(
        {
          error: `Too many attendance attempts. Wait ${rateLimitWindowMin} minutes and try again.`,
        },
        429,
      );
    }

    // 5. Verify room exists
    const { data: room, error: roomErr } = await admin
      .from('rooms')
      .select('id, code, name, lat, lng, radius_m')
      .eq('id', roomId)
      .maybeSingle();

    if (roomErr || !room) {
      return jsonResponse({ error: 'Classroom not found.' }, 404);
    }

    // 6. Verify an open session exists for this room
    const { data: session, error: sessErr } = await admin
      .from('class_sessions')
      .select('id, room_id, subject, is_open, current_token, token_expires_at')
      .eq('room_id', room.id)
      .eq('is_open', true)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (sessErr || !session) {
      await writeAuditLog(admin, {
        user_id: user.id,
        room_id: room.id,
        action: 'mark_attendance',
        outcome: 'failed',
        reason: 'no_open_session',
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'No open class session found for this room right now.' },
        409,
      );
    }

    // 7. Verify rotating token matches and has NOT expired server-side
    const expectedToken = (session.current_token ?? '').trim().toUpperCase();
    const expiresAtMs = session.token_expires_at
      ? Date.parse(session.token_expires_at)
      : 0;
    const tokenExpired = !expiresAtMs || Date.now() > expiresAtMs;
    const tokenMatches =
      expectedToken.length > 0 && constantTimeEqual(providedToken, expectedToken);

    if (!tokenMatches || tokenExpired) {
      await writeAuditLog(admin, {
        user_id: user.id,
        session_id: session.id,
        room_id: room.id,
        action: 'mark_attendance',
        outcome: 'failed',
        reason: tokenExpired ? 'token_expired' : 'invalid_token',
        ip_address: ip,
      });
      return jsonResponse(
        {
          error: tokenExpired
            ? 'Session QR token has expired. Scan or enter the latest code from your teacher’s screen.'
            : 'Invalid session token. Scan the live QR code on your teacher’s screen.',
        },
        401,
      );
    }

    // 8. Check duplicate attendance early (backed by UNIQUE(session_id, student_id))
    const { data: existingAttendance } = await admin
      .from('attendance')
      .select('id, marked_at')
      .eq('session_id', session.id)
      .eq('student_id', user.id)
      .maybeSingle();

    if (existingAttendance) {
      await writeAuditLog(admin, {
        user_id: user.id,
        session_id: session.id,
        room_id: room.id,
        action: 'mark_attendance',
        outcome: 'blocked',
        reason: 'duplicate_attendance',
        ip_address: ip,
      });
      return jsonResponse(
        { error: 'Your attendance is already marked for this session.' },
        409,
      );
    }

    // 9. Verify GPS accuracy and Haversine geofence distance
    if (accuracy > maxGpsAccuracyM) {
      await writeAuditLog(admin, {
        user_id: user.id,
        session_id: session.id,
        room_id: room.id,
        action: 'mark_attendance',
        outcome: 'failed',
        reason: 'gps_accuracy_too_low',
        metadata: { accuracy_m: accuracy, max_allowed_m: maxGpsAccuracyM },
        ip_address: ip,
      });
      return jsonResponse(
        {
          error: `GPS accuracy is too poor (±${Math.round(accuracy)}m; max allowed ±${maxGpsAccuracyM}m). Enable high-accuracy location and retry.`,
        },
        400,
      );
    }

    const distanceM = haversineDistanceMeters(lat, lng, room.lat, room.lng);
    if (distanceM > room.radius_m) {
      await writeAuditLog(admin, {
        user_id: user.id,
        session_id: session.id,
        room_id: room.id,
        action: 'mark_attendance',
        outcome: 'failed',
        reason: 'outside_geofence',
        metadata: {
          distance_m: Math.round(distanceM * 100) / 100,
          radius_m: room.radius_m,
          accuracy_m: accuracy,
        },
        ip_address: ip,
      });
      return jsonResponse(
        {
          error: `Outside classroom geofence: you are ${Math.round(distanceM)}m away from ${room.name} (allowed radius: ${room.radius_m}m).`,
        },
        403,
      );
    }

    // 10. Load stored face embeddings and verify Euclidean distance <= threshold
    const { data: templateRow, error: tplErr } = await admin
      .from('face_templates')
      .select('embeddings')
      .eq('user_id', user.id)
      .maybeSingle();

    if (tplErr || !templateRow || !Array.isArray(templateRow.embeddings)) {
      return jsonResponse(
        { error: 'No enrolled face template found. Complete enrollment first.' },
        403,
      );
    }

    const storedEmbeddings = templateRow.embeddings.filter((e: unknown) =>
      isValidEmbeddingVector(e),
    );

    if (storedEmbeddings.length === 0) {
      return jsonResponse(
        { error: 'Stored face template is invalid. Ask an admin to reset enrollment.' },
        403,
      );
    }

    const match = findBestFaceMatch(probeEmbedding, storedEmbeddings, faceThreshold);
    if (!match.matched) {
      await writeAuditLog(admin, {
        user_id: user.id,
        session_id: session.id,
        room_id: room.id,
        action: 'mark_attendance',
        outcome: 'failed',
        reason: 'face_mismatch',
        metadata: {
          face_score: Number(match.bestDistance.toFixed(4)),
          threshold: faceThreshold,
        },
        ip_address: ip,
      });
      return jsonResponse(
        {
          error: `Face verification failed (distance ${match.bestDistance.toFixed(3)} exceeds ${faceThreshold.toFixed(2)}). Ensure good lighting and face the camera directly.`,
        },
        403,
      );
    }

    // 11. SECURITY: Insert attendance record exclusively via service_role
    const { data: inserted, error: insertErr } = await admin
      .from('attendance')
      .insert({
        session_id: session.id,
        student_id: user.id,
        lat,
        lng,
        accuracy_m: accuracy,
        distance_m: distanceM,
        face_score: match.bestDistance,
        status: 'present',
      })
      .select('id, session_id, student_id, marked_at, distance_m, face_score, status')
      .single();

    if (insertErr) {
      if (insertErr.code === '23505') {
        return jsonResponse(
          { error: 'Your attendance is already marked for this session.' },
          409,
        );
      }
      return jsonResponse(
        { error: 'Failed to record attendance: ' + insertErr.message },
        500,
      );
    }

    await writeAuditLog(admin, {
      user_id: user.id,
      session_id: session.id,
      room_id: room.id,
      action: 'mark_attendance',
      outcome: 'success',
      metadata: {
        distance_m: Math.round(distanceM * 100) / 100,
        accuracy_m: accuracy,
        face_score: Number(match.bestDistance.toFixed(4)),
      },
      ip_address: ip,
    });

    return jsonResponse({
      ok: true,
      attendance: inserted,
      room: { code: room.code, name: room.name },
      session: { id: session.id, subject: session.subject },
    });
  } catch (err) {
    console.error('mark-attendance error:', err);
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }
});
