import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Loader2, X, Camera } from 'lucide-react';

interface QrTokenScannerModalProps {
  onDetected: (token: string, fullUrl?: string) => void;
  onClose: () => void;
  acceptRoomUrl?: boolean;
}

/**
 * Extracts roomId and/or token from a scanned QR URL like
 * https://example.com/class/<roomId>?token=ABCDEFGH.
 */
export function extractCheckinTargetFromQr(
  raw: string,
): { roomId?: string; token?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed);
    const match = url.pathname.match(/\/class\/([^/]+)/);
    const roomId = match?.[1];
    const token = url.searchParams.get('token')?.trim().toUpperCase();
    if (roomId || token) {
      return { roomId, token };
    }
  } catch {
    // Not a full URL
  }

  if (/^[A-Za-z0-9]{4,32}$/.test(trimmed)) {
    return { token: trimmed.toUpperCase() };
  }
  return null;
}

/**
 * Extracts a rotating session token from either a full check-in URL
 * (.../class/:roomId?token=ABCDEFGH) or a plain token string.
 */
export function extractTokenFromQrPayload(raw: string): string | null {
  return extractCheckinTargetFromQr(raw)?.token ?? null;
}

export function QrTokenScannerModal({
  onDetected,
  onClose,
  acceptRoomUrl = false,
}: QrTokenScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timerId: number | undefined;

    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Camera API unavailable. Ensure HTTPS or localhost.');
        }

        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setStarting(false);

        const scan = () => {
          if (cancelled || !videoRef.current || !canvasRef.current) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;

          if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imageData.data, imageData.width, imageData.height);
              if (decoded?.data) {
                const target = extractCheckinTargetFromQr(decoded.data);
                if (acceptRoomUrl && target?.roomId) {
                  onDetected(target.token ?? '', decoded.data);
                  return;
                }
                if (target?.token) {
                  onDetected(target.token, decoded.data);
                  return;
                }
              }
            }
          }
          timerId = window.setTimeout(scan, 200);
        };

        timerId = window.setTimeout(scan, 200);
      } catch (err) {
        if (!cancelled) {
          setStarting(false);
          setError(err instanceof Error ? err.message : 'Unable to start QR scanner.');
        }
      }
    }

    void start();

    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [onDetected]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Camera className="h-4 w-4 text-purple-600" />
            <span>Scan Teacher&apos;s Live QR</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            {error}
          </div>
        ) : (
          <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-slate-950">
            <video
              ref={videoRef}
              playsInline
              muted
              className="h-full w-full object-cover"
            />
            {starting && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-900/70 text-white">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            )}
            <div className="pointer-events-none absolute inset-8 rounded-xl border-2 border-purple-400/80" />
            <canvas ref={canvasRef} className="hidden" />
          </div>
        )}

        <p className="mt-3 text-center text-xs text-slate-500">
          Point your camera at the rotating QR displayed on the classroom projector.
        </p>
      </div>
    </div>
  );
}
