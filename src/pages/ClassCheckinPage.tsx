import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Hash,
  KeyRound,
  Loader2,
  MapPin,
  QrCode,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { haversineDistanceMeters, requestBrowserGps, type GpsReading } from '../lib/geo';
import { analyzeVideoFrame, loadFaceModels, type AnalyzedFaceFrame } from '../lib/faceApi';
import {
  createLivenessTracker,
  getLivenessPrompt,
  pickRandomLivenessChallenge,
  stepLivenessTracker,
  type LivenessTrackerState,
} from '../lib/faceQuality';
import { QrTokenScannerModal } from '../components/QrTokenScannerModal';
import type { ClassSessionSafe, Room } from '../types/database';

type CheckinStage =
  | 'ready'
  | 'verifying_liveness'
  | 'capturing_front'
  | 'submitting'
  | 'success';

interface MarkAttendanceResponse {
  ok: boolean;
  attendance: {
    id: string;
    marked_at: string;
    distance_m: number;
    face_score: number;
    status: string;
  };
  room: { code: string; name: string };
  session: { id: string; subject: string };
}

export function ClassCheckinPage() {
  const { roomId } = useParams<{ roomId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, profile, hasFaceTemplate, loading: authLoading, refreshProfile } = useAuth();

  // Inline login state (when opening /class/:roomId unauthenticated)
  const [rollNo, setRollNo] = useState('');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  // Room & open session state
  const [room, setRoom] = useState<Room | null>(null);
  const [openSession, setOpenSession] = useState<ClassSessionSafe | null>(null);
  const [alreadyMarkedAt, setAlreadyMarkedAt] = useState<string | null>(null);
  const [loadingRoom, setLoadingRoom] = useState(false);

  // Check-in inputs & permissions
  const [tokenInput, setTokenInput] = useState(() =>
    (searchParams.get('token') ?? '').trim().toUpperCase(),
  );
  const [scannerOpen, setScannerOpen] = useState(false);
  const [gps, setGps] = useState<GpsReading | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);

  const [stage, setStage] = useState<CheckinStage>('ready');
  const [cameraActive, setCameraActive] = useState(false);
  const [modelsReady, setModelsReady] = useState(false);
  const [lastFrame, setLastFrame] = useState<AnalyzedFaceFrame | null>(null);
  const [livenessState, setLivenessState] = useState<LivenessTrackerState>(() =>
    createLivenessTracker(pickRandomLivenessChallenge()),
  );

  const [result, setResult] = useState<MarkAttendanceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }

  useEffect(() => {
    return () => stopCamera();
  }, []);

  // Keep tokenInput synced if URL query changes
  useEffect(() => {
    const urlTok = (searchParams.get('token') ?? '').trim().toUpperCase();
    if (urlTok) {
      setTokenInput(urlTok);
    }
  }, [searchParams]);

  const loadRoomAndSession = useCallback(async () => {
    if (!user || !roomId) return;
    setLoadingRoom(true);
    setError(null);

    try {
      const [{ data: roomData, error: roomErr }, { data: sessData, error: sessErr }] =
        await Promise.all([
          supabase.from('rooms').select('*').eq('id', roomId).maybeSingle(),
          supabase
            .from('class_sessions')
            .select('id, room_id, teacher_id, subject, started_at, ended_at, is_open, created_at')
            .eq('room_id', roomId)
            .eq('is_open', true)
            .order('started_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);

      if (roomErr) throw new Error(roomErr.message);
      if (sessErr) throw new Error(sessErr.message);

      setRoom((roomData as Room | null) ?? null);
      const activeSess = (sessData as ClassSessionSafe | null) ?? null;
      setOpenSession(activeSess);

      if (activeSess) {
        const { data: existingAtt } = await supabase
          .from('attendance')
          .select('marked_at')
          .eq('session_id', activeSess.id)
          .eq('student_id', user.id)
          .maybeSingle();

        setAlreadyMarkedAt(existingAtt?.marked_at ?? null);
      } else {
        setAlreadyMarkedAt(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load room details.');
    } finally {
      setLoadingRoom(false);
    }
  }, [user, roomId]);

  useEffect(() => {
    void loadRoomAndSession();
  }, [loadRoomAndSession]);

  async function handleInlineLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoggingIn(true);

    try {
      const cleanRoll = rollNo.trim().toUpperCase();
      if (!cleanRoll) throw new Error('Enter your roll number.');

      // SECURITY: Server-side roll_no -> session authentication; never expose email to browser.
      const res = await callEdgeFunction<{
        ok: boolean;
        session: { access_token: string; refresh_token: string };
      }>('student-login', {
        rollNo: cleanRoll,
        password,
      });

      const { error: signInErr } = await supabase.auth.setSession({
        access_token: res.session.access_token,
        refresh_token: res.session.refresh_token,
      });

      if (signInErr) throw new Error(signInErr.message);
      await refreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoggingIn(false);
    }
  }

  async function acquireGps(): Promise<GpsReading> {
    setGpsLoading(true);
    try {
      const reading = await requestBrowserGps();
      setGps(reading);
      return reading;
    } finally {
      setGpsLoading(false);
    }
  }

  async function startCheckinVerification() {
    if (!tokenInput.trim()) {
      setError('Please enter or scan the live session token from your teacher’s screen.');
      return;
    }
    setError(null);

    try {
      // Request GPS + Camera + face-api models
      const gpsReading = await acquireGps();
      setGps(gpsReading);

      await loadFaceModels();
      setModelsReady(true);

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera API unavailable. Ensure HTTPS or localhost.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;

      setLivenessState(createLivenessTracker(pickRandomLivenessChallenge()));
      setStage('verifying_liveness');
      setCameraActive(true);
    } catch (err) {
      stopCamera();
      setStage('ready');
      setError(err instanceof Error ? err.message : 'Unable to start verification.');
    }
  }

  // Attach MediaStream once video element renders
  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play();
    }
  }, [cameraActive]);

  const submitAttendance = useCallback(
    async (embedding: number[]) => {
      if (!roomId || !gps) return;
      setStage('submitting');
      stopCamera();

      try {
        const res = await callEdgeFunction<MarkAttendanceResponse>('mark-attendance', {
          roomId,
          token: tokenInput.trim().toUpperCase(),
          lat: gps.lat,
          lng: gps.lng,
          accuracy: gps.accuracy,
          embedding,
          livenessCompleted: true,
        });
        setResult(res);
        setStage('success');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to mark attendance.');
        setStage('ready');
      }
    },
    [roomId, gps, tokenInput],
  );

  // Run liveness + fresh front-facing embedding capture loop
  useEffect(() => {
    if (
      (stage !== 'verifying_liveness' && stage !== 'capturing_front') ||
      !cameraActive ||
      !modelsReady
    ) {
      return;
    }

    let cancelled = false;
    let timerId: number | undefined;
    const stageEnteredAt = Date.now();

    async function tick() {
      if (cancelled || !videoRef.current || !canvasRef.current) return;

      try {
        const frame = await analyzeVideoFrame(videoRef.current, canvasRef.current);
        if (cancelled) return;
        setLastFrame(frame);

        if (stage === 'verifying_liveness') {
          if (frame.faceCount === 1 && frame.ear !== null && frame.yawRatio !== null) {
            const next = stepLivenessTracker(livenessState, frame.ear, frame.yawRatio);
            if (next !== livenessState) {
              setLivenessState(next);
            }
            if (next.completed) {
              setStage('capturing_front');
              return;
            }
          }
        } else if (stage === 'capturing_front') {
          const waitedMs = Date.now() - stageEnteredAt;
          if (
            frame.status === 'ok' &&
            frame.descriptor &&
            (frame.pose === 'front' || waitedMs > 2500)
          ) {
            await submitAttendance(frame.descriptor);
            return;
          }
        }
      } catch (err) {
        console.error('Check-in frame analysis error:', err);
      }

      if (!cancelled) {
        timerId = window.setTimeout(() => void tick(), 280);
      }
    }

    timerId = window.setTimeout(() => void tick(), 250);

    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [stage, cameraActive, modelsReady, livenessState, submitAttendance]);

  if (authLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-purple-600" />
      </div>
    );
  }

  // 1. Inline login if unauthenticated on /class/:roomId
  if (!user) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-5 text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-purple-600">
            Classroom Check-In
          </p>
          <h1 className="mt-1 text-xl font-bold text-slate-900">Student Sign In</h1>
          <p className="mt-1 text-sm text-slate-600">
            Sign in with your roll number to mark attendance in this room.
          </p>
        </div>

        {tokenInput && (
          <div className="mb-4 rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-center text-xs font-medium text-purple-900">
            Live Token Detected: <span className="font-mono font-bold">{tokenInput}</span>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleInlineLogin} className="space-y-4">
          <div>
            <label
              htmlFor="checkin-roll"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Roll Number
            </label>
            <div className="relative">
              <Hash className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="checkin-roll"
                type="text"
                required
                value={rollNo}
                onChange={(e) => setRollNo(e.target.value)}
                placeholder="e.g. CS2026001"
                className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm uppercase focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="checkin-password"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Password
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="checkin-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Your password"
                className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loggingIn}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-purple-700 disabled:opacity-60"
          >
            {loggingIn && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{loggingIn ? 'Signing in...' : 'Continue to Check-In'}</span>
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-slate-600">
          Not registered?{' '}
          <Link to="/signup" className="font-semibold text-purple-600">
            Sign up here
          </Link>
        </p>
      </div>
    );
  }

  if (loadingRoom) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-purple-600" />
      </div>
    );
  }

  if (profile?.role !== 'student') {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        This check-in page is for student accounts. Use the{' '}
        <Link to="/" className="font-semibold underline">
          dashboard
        </Link>{' '}
        for teacher or admin actions.
      </div>
    );
  }

  if (!hasFaceTemplate) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-purple-200 bg-purple-50 p-6 text-purple-950">
        <h1 className="text-lg font-bold">Face Enrollment Required</h1>
        <p className="mt-1 text-sm text-purple-900">
          You must enroll your face embeddings before marking attendance.
        </p>
        <Link
          to="/enroll"
          className="mt-4 inline-flex rounded-xl bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-700"
        >
          Enroll Now
        </Link>
      </div>
    );
  }

  if (profile.status !== 'active') {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <h1 className="text-lg font-bold">Account Pending Admin Approval</h1>
        <p className="mt-1 text-sm text-amber-800">
          Your face enrollment is complete, but an administrator must activate your account before
          you can mark attendance.
        </p>
      </div>
    );
  }

  if (!room) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
        Classroom not found for ID <code className="rounded bg-rose-100 px-1">{roomId}</code>.
      </div>
    );
  }

  const approxDistance = gps
    ? Math.round(haversineDistanceMeters(gps.lat, gps.lng, room.lat, room.lng))
    : null;

  return (
    <div className="mx-auto max-w-xl space-y-5">
      {/* Room & session header */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-purple-600">
              {room.code} · {room.name}
            </p>
            <h1 className="mt-1 text-xl font-bold text-slate-900">
              {openSession ? openSession.subject : 'No Active Session'}
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              Geofence radius: {room.radius_m}m
              {openSession
                ? ` · Session started ${new Date(openSession.started_at).toLocaleTimeString()}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadRoomAndSession()}
            className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
            title="Refresh session status"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </section>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {alreadyMarkedAt && stage !== 'success' && (
        <section className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
          <div>
            <h2 className="font-bold">Attendance Already Marked</h2>
            <p className="mt-1 text-sm text-emerald-900">
              Your attendance for this session was recorded at{' '}
              {new Date(alreadyMarkedAt).toLocaleTimeString()}.
            </p>
          </div>
        </section>
      )}

      {!openSession && !alreadyMarkedAt && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          No class session is currently open in <strong>{room.name}</strong>. Ask your teacher to
          start the session, then tap refresh above.
        </section>
      )}

      {openSession && !alreadyMarkedAt && stage === 'success' && result && (
        <section className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center text-emerald-950">
          <CheckCircle2 className="mx-auto h-11 w-11 text-emerald-600" />
          <h2 className="text-xl font-bold">Attendance Marked Present</h2>
          <p className="text-sm text-emerald-900">
            {result.session.subject} · {result.room.code}
          </p>
          <div className="mx-auto grid max-w-xs grid-cols-2 gap-2 rounded-xl bg-white/80 p-3 text-xs text-slate-700">
            <div>
              <span className="block text-slate-500">Distance</span>
              <span className="font-semibold">{Math.round(result.attendance.distance_m)} m</span>
            </div>
            <div>
              <span className="block text-slate-500">Face Score</span>
              <span className="font-semibold">{result.attendance.face_score.toFixed(3)}</span>
            </div>
          </div>
          <Link
            to="/"
            className="inline-flex rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Back to Home
          </Link>
        </section>
      )}

      {openSession && !alreadyMarkedAt && stage !== 'success' && (
        <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          {/* Token input + Scan QR */}
          <div>
            <label
              htmlFor="session-token"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Live Rotating Token (from teacher&apos;s screen)
            </label>
            <div className="flex gap-2">
              <input
                id="session-token"
                type="text"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value.toUpperCase())}
                placeholder="e.g. A7K9P2QX"
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2.5 font-mono text-sm uppercase tracking-widest focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
              />
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <QrCode className="h-4 w-4 text-purple-600" />
                <span>Scan QR</span>
              </button>
            </div>
          </div>

          {/* GPS Status */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              <MapPin className="h-4 w-4 text-purple-600" />
              {gps ? (
                <span>
                  GPS locked (±{Math.round(gps.accuracy)}m accuracy
                  {approxDistance !== null ? ` · ~${approxDistance}m from room` : ''})
                </span>
              ) : (
                <span>GPS location will be checked when you start verification</span>
              )}
            </div>
            <button
              type="button"
              disabled={gpsLoading}
              onClick={() => void acquireGps().catch((e) => setError(e.message))}
              className="font-semibold text-purple-600 hover:text-purple-700 disabled:opacity-50"
            >
              {gpsLoading ? 'Locating...' : gps ? 'Refresh GPS' : 'Test GPS'}
            </button>
          </div>

          {stage === 'ready' && (
            <button
              type="button"
              onClick={() => void startCheckinVerification()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-3 text-sm font-semibold text-white hover:bg-purple-700 transition"
            >
              <Camera className="h-4 w-4" />
              <span>Start Liveness &amp; Face Check-In</span>
            </button>
          )}

          {(stage === 'verifying_liveness' || stage === 'capturing_front') && (
            <div className="space-y-4">
              <div className="rounded-xl border border-purple-200 bg-purple-50 p-3.5 text-center">
                {stage === 'verifying_liveness' ? (
                  <>
                    <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-purple-700">
                      <Sparkles className="h-3.5 w-3.5" />
                      Liveness Challenge
                    </p>
                    <p className="mt-0.5 text-base font-bold text-purple-950">
                      {getLivenessPrompt(livenessState.challenge)}
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-bold text-emerald-800">
                    ✓ Liveness passed! Look straight at the camera...
                  </p>
                )}
              </div>

              <div className="relative mx-auto aspect-[4/3] w-full max-w-sm overflow-hidden rounded-2xl bg-slate-900">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="h-full w-full -scale-x-100 object-cover"
                />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="h-52 w-40 rounded-full border-2 border-dashed border-white/70 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
                </div>
                <canvas ref={canvasRef} className="hidden" />
              </div>

              {lastFrame && lastFrame.status !== 'ok' && (
                <p className="text-center text-xs font-medium text-amber-700">
                  {lastFrame.message}
                </p>
              )}

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    setStage('ready');
                  }}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {stage === 'submitting' && (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-purple-600" />
              <p className="mt-3 text-sm font-medium text-slate-700">
                Verifying token, geofence, and face embedding on server...
              </p>
            </div>
          )}
        </section>
      )}

      {scannerOpen && (
        <QrTokenScannerModal
          onDetected={(tok) => {
            setTokenInput(tok);
            setSearchParams({ token: tok }, { replace: true });
            setScannerOpen(false);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
}
