import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { loadFaceModels, analyzeVideoFrame, type AnalyzedFaceFrame } from '../lib/faceApi';
import {
  createLivenessTracker,
  getLivenessPrompt,
  pickRandomLivenessChallenge,
  stepLivenessTracker,
  type HeadPose,
  type LivenessTrackerState,
} from '../lib/faceQuality';

const POSE_TARGETS: { pose: HeadPose; label: string; count: number }[] = [
  { pose: 'front', label: 'Look straight ahead', count: 2 },
  { pose: 'left', label: 'Turn head slightly LEFT', count: 2 },
  { pose: 'right', label: 'Turn head slightly RIGHT', count: 2 },
];

const TOTAL_REQUIRED_FRAMES = POSE_TARGETS.reduce((sum, p) => sum + p.count, 0);

export function EnrollFacePage() {
  const { profile, hasFaceTemplate, refreshProfile } = useAuth();

  const [consentAccepted, setConsentAccepted] = useState(false);
  const [stage, setStage] = useState<'consent' | 'capture' | 'liveness' | 'saving' | 'done'>(
    'consent',
  );
  const [modelsReady, setModelsReady] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [captured, setCaptured] = useState<Record<HeadPose, number[][]>>({
    front: [],
    left: [],
    right: [],
  });
  const [lastFrame, setLastFrame] = useState<AnalyzedFaceFrame | null>(null);
  const [livenessState, setLivenessState] = useState<LivenessTrackerState>(() =>
    createLivenessTracker(pickRandomLivenessChallenge()),
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastCaptureAtRef = useRef<number>(0);

  const totalCaptured =
    captured.front.length + captured.left.length + captured.right.length;

  const currentTarget =
    POSE_TARGETS.find((item) => captured[item.pose].length < item.count) ?? null;

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  }

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  async function startEnrollmentCamera() {
    setError(null);
    setStage('capture');

    try {
      await loadFaceModels();
      setModelsReady(true);

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          'Camera API unavailable. Ensure you are using HTTPS or localhost.',
        );
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraReady(true);
    } catch (err) {
      stopCamera();
      setStage('consent');
      setError(
        err instanceof Error
          ? err.message
          : 'Could not access camera or load face models.',
      );
    }
  }

  // Run periodic frame analysis during capture and liveness stages
  useEffect(() => {
    if ((stage !== 'capture' && stage !== 'liveness') || !modelsReady || !cameraReady) {
      return;
    }

    let cancelled = false;
    let timerId: number | undefined;

    async function tick() {
      if (cancelled || !videoRef.current || !canvasRef.current) return;

      try {
        const result = await analyzeVideoFrame(videoRef.current, canvasRef.current);
        if (cancelled) return;
        setLastFrame(result);

        if (stage === 'capture' && currentTarget) {
          const now = Date.now();
          if (
            result.status === 'ok' &&
            result.descriptor &&
            result.pose === currentTarget.pose &&
            now - lastCaptureAtRef.current >= 700
          ) {
            lastCaptureAtRef.current = now;
            setCaptured((prev) => {
              if (prev[currentTarget.pose].length >= currentTarget.count) {
                return prev;
              }
              return {
                ...prev,
                [currentTarget.pose]: [
                  ...prev[currentTarget.pose],
                  result.descriptor!,
                ],
              };
            });
          }
        } else if (
          stage === 'liveness' &&
          result.faceCount === 1 &&
          result.ear !== null &&
          result.yawRatio !== null
        ) {
          setLivenessState((prev) =>
            stepLivenessTracker(prev, result.ear!, result.yawRatio!),
          );
        }
      } catch (err) {
        console.error('Frame analysis error:', err);
      }

      if (!cancelled) {
        timerId = window.setTimeout(() => void tick(), 320);
      }
    }

    timerId = window.setTimeout(() => void tick(), 300);

    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [stage, modelsReady, cameraReady, currentTarget]);

  // Transition from multi-pose capture to liveness once all pose frames are collected
  useEffect(() => {
    if (stage === 'capture' && totalCaptured >= TOTAL_REQUIRED_FRAMES) {
      setLivenessState(createLivenessTracker(pickRandomLivenessChallenge()));
      setStage('liveness');
    }
  }, [stage, totalCaptured]);

  // Submit embeddings automatically once liveness challenge completes
  useEffect(() => {
    if (stage !== 'liveness' || !livenessState.completed || !profile) return;

    const allEmbeddings = [
      ...captured.front,
      ...captured.left,
      ...captured.right,
    ];

    setStage('saving');
    stopCamera();

    // SECURITY: Store ONLY 128-D numerical embeddings (no raw photos or video frames).
    supabase
      .from('face_templates')
      .insert({
        user_id: profile.id,
        embeddings: allEmbeddings,
        frame_count: allEmbeddings.length,
        consent_accepted_at: new Date().toISOString(),
      })
      .then(async ({ error: insertErr }) => {
        if (insertErr) {
          setError(insertErr.message);
          setStage('consent');
          return;
        }
        await refreshProfile();
        setStage('done');
      });
  }, [stage, livenessState.completed, profile, captured, refreshProfile]);

  if (!profile) return null;

  if (hasFaceTemplate && stage !== 'done') {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Face Template Already Enrolled
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              {profile.status === 'pending'
                ? 'Your biometric embeddings are saved and awaiting administrator approval. If you need to re-enroll, ask an administrator to reset your enrollment.'
                : 'Your account is active and your face template is ready for attendance verification.'}
            </p>
            <Link
              to="/"
              className="mt-5 inline-flex rounded-xl bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-700"
            >
              Go to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-purple-600">
            Student Onboarding · Step 2 of 2
          </p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">Face Enrollment</h1>
          <p className="mt-1 text-sm text-slate-600">
            Capture {TOTAL_REQUIRED_FRAMES} clear frames (front, left, right) and pass a quick
            liveness check.
          </p>
        </div>

        {error && (
          <div className="mb-5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {stage === 'consent' && (
          <div className="space-y-5">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 space-y-2">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-purple-600" />
                <span>Biometric Data & Privacy Notice</span>
              </div>
              <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm text-slate-600">
                <li>
                  Your browser extracts mathematical 128-dimensional face descriptors (embeddings)
                  locally using <code className="rounded bg-slate-200 px-1">face-api</code>.
                </li>
                <li>
                  <strong>No raw photos or videos</strong> are ever uploaded or stored on the
                  server.
                </li>
                <li>
                  Your account stays <strong>pending</strong> until an administrator reviews and
                  approves your registration.
                </li>
                <li>
                  An administrator can delete and reset your face template for re-enrollment at any
                  time.
                </li>
              </ul>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 hover:bg-slate-50">
              <input
                type="checkbox"
                checked={consentAccepted}
                onChange={(e) => setConsentAccepted(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-purple-600 focus:ring-purple-500"
              />
              <span className="text-sm text-slate-700">
                I understand that only mathematical face embeddings (not photos or video) will be
                stored in <code className="rounded bg-slate-100 px-1">face_templates</code> for
                attendance verification, and I consent to enroll.
              </span>
            </label>

            <button
              type="button"
              disabled={!consentAccepted}
              onClick={() => void startEnrollmentCamera()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-3 text-sm font-semibold text-white hover:bg-purple-700 disabled:cursor-not-allowed disabled:opacity-50 transition"
            >
              <Camera className="h-4 w-4" />
              <span>Start Camera & Enrollment</span>
            </button>
          </div>
        )}

        {(stage === 'capture' || stage === 'liveness') && (
          <div className="space-y-5">
            {/* Progress pills */}
            <div className="grid grid-cols-3 gap-2 text-center text-xs font-medium">
              {POSE_TARGETS.map((item) => {
                const doneCount = captured[item.pose].length;
                const active = stage === 'capture' && currentTarget?.pose === item.pose;
                const complete = doneCount >= item.count;
                return (
                  <div
                    key={item.pose}
                    className={`rounded-xl border px-2 py-2 ${
                      complete
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : active
                          ? 'border-purple-300 bg-purple-50 text-purple-900'
                          : 'border-slate-200 bg-slate-50 text-slate-500'
                    }`}
                  >
                    <div className="uppercase">{item.pose}</div>
                    <div className="mt-0.5 text-sm font-bold">
                      {doneCount}/{item.count}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Guidance Banner */}
            <div className="rounded-xl border border-purple-200 bg-purple-50 p-4 text-center">
              {!modelsReady || !cameraReady ? (
                <div className="flex items-center justify-center gap-2 text-sm font-medium text-purple-900">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Loading face recognition models & camera...</span>
                </div>
              ) : stage === 'capture' && currentTarget ? (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-purple-700">
                    Frame {totalCaptured + 1} of {TOTAL_REQUIRED_FRAMES}
                  </p>
                  <p className="mt-0.5 text-base font-bold text-purple-950">
                    {currentTarget.label}
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-purple-700">
                    <Sparkles className="h-3.5 w-3.5" />
                    Liveness Challenge
                  </p>
                  <p className="text-base font-bold text-purple-950">
                    {getLivenessPrompt(livenessState.challenge)}
                  </p>
                </div>
              )}
            </div>

            {/* Mirrored video preview with oval guide */}
            <div className="relative mx-auto aspect-[4/3] w-full max-w-md overflow-hidden rounded-2xl bg-slate-900">
              <video
                ref={videoRef}
                playsInline
                muted
                className="h-full w-full -scale-x-100 object-cover"
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-56 w-44 rounded-full border-2 border-dashed border-white/70 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
              </div>
              <canvas ref={canvasRef} className="hidden" />
            </div>

            {/* Real-time quality telemetry */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                <QualityBadge
                  label="1 Face"
                  ok={lastFrame?.faceCount === 1}
                />
                <QualityBadge
                  label="Size"
                  ok={Boolean(lastFrame?.metrics?.sizeOk)}
                />
                <QualityBadge
                  label="Lighting"
                  ok={Boolean(lastFrame?.metrics?.brightnessOk)}
                />
                <QualityBadge
                  label="Sharpness"
                  ok={Boolean(lastFrame?.metrics?.sharpnessOk)}
                />
                {lastFrame?.pose && (
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                    Pose: {lastFrame.pose}
                  </span>
                )}
              </div>

              {lastFrame && lastFrame.status !== 'ok' && (
                <p className="text-center text-xs font-medium text-amber-700">
                  {lastFrame.message}
                </p>
              )}

              {stage === 'liveness' && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      setLivenessState(createLivenessTracker(pickRandomLivenessChallenge()))
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>New Liveness Challenge</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {stage === 'saving' && (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-purple-600" />
            <p className="mt-3 text-sm font-medium text-slate-700">
              Saving encrypted biometric embeddings...
            </p>
          </div>
        )}

        {stage === 'done' && (
          <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
            <h2 className="text-lg font-bold text-emerald-950">
              Face Enrollment Complete
            </h2>
            <p className="text-sm text-emerald-900">
              {TOTAL_REQUIRED_FRAMES} face embeddings have been saved to{' '}
              <code className="rounded bg-emerald-100 px-1">face_templates</code> without storing
              any images. Your account status remains <strong>pending</strong> until an
              administrator approves it.
            </p>
            <Link
              to="/"
              className="inline-flex rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Return to Dashboard
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

function QualityBadge({ label, ok }: { label: string; ok: boolean }) {
  return (
    <span
      className={`rounded-full px-2.5 py-1 font-medium ${
        ok ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
      }`}
    >
      {ok ? '✓' : '○'} {label}
    </span>
  );
}
