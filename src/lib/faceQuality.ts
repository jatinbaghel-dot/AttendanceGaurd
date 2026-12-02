export type HeadPose = 'front' | 'left' | 'right';
export type LivenessChallengeType = 'blink' | 'turn_left' | 'turn_right';

export interface Point2D {
  x: number;
  y: number;
}

export interface QualityThresholds {
  minBoxWidthRatio: number;
  minBoxWidthPx: number;
  minBrightness: number;
  maxBrightness: number;
  minSharpness: number;
}

export const DEFAULT_QUALITY_THRESHOLDS: QualityThresholds = {
  minBoxWidthRatio: 0.2,
  minBoxWidthPx: 110,
  minBrightness: 50,
  maxBrightness: 235,
  minSharpness: 35,
};

export interface FrameQualityMetrics {
  brightness: number;
  sharpness: number;
  boxWidthRatio: number;
  boxWidthPx: number;
  sizeOk: boolean;
  brightnessOk: boolean;
  sharpnessOk: boolean;
  allOk: boolean;
}

/**
 * Computes mean luminance (0-255) and Laplacian variance (sharpness proxy)
 * directly on an in-memory RGBA pixel buffer for a face region.
 * Never persists raw frame pixels.
 */
export function computeBrightnessAndSharpness(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { brightness: number; sharpness: number } {
  const totalPixels = width * height;
  if (totalPixels === 0 || rgba.length < totalPixels * 4) {
    return { brightness: 0, sharpness: 0 };
  }

  const gray = new Float32Array(totalPixels);
  let sumLuma = 0;

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const luma = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    gray[i] = luma;
    sumLuma += luma;
  }

  const brightness = sumLuma / totalPixels;

  if (width < 3 || height < 3) {
    return { brightness, sharpness: 0 };
  }

  // Discrete 4-neighbor Laplacian variance to reject out-of-focus or motion-blurred frames
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const c = y * width + x;
      const lap =
        4 * gray[c] -
        gray[c - 1] -
        gray[c + 1] -
        gray[c - width] -
        gray[c + width];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;
    }
  }

  const meanLap = lapSum / lapCount;
  const sharpness = Math.max(0, lapSqSum / lapCount - meanLap * meanLap);

  return { brightness, sharpness };
}

export function evaluateFrameQuality(
  rgba: Uint8ClampedArray,
  roiWidth: number,
  roiHeight: number,
  frameWidth: number,
  thresholds: QualityThresholds = DEFAULT_QUALITY_THRESHOLDS,
): FrameQualityMetrics {
  const { brightness, sharpness } = computeBrightnessAndSharpness(
    rgba,
    roiWidth,
    roiHeight,
  );
  const boxWidthRatio = frameWidth > 0 ? roiWidth / frameWidth : 0;

  const sizeOk =
    roiWidth >= thresholds.minBoxWidthPx &&
    boxWidthRatio >= thresholds.minBoxWidthRatio;
  const brightnessOk =
    brightness >= thresholds.minBrightness &&
    brightness <= thresholds.maxBrightness;
  const sharpnessOk = sharpness >= thresholds.minSharpness;

  return {
    brightness,
    sharpness,
    boxWidthRatio,
    boxWidthPx: roiWidth,
    sizeOk,
    brightnessOk,
    sharpnessOk,
    allOk: sizeOk && brightnessOk && sharpnessOk,
  };
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Eye Aspect Ratio (EAR) from 6 eye landmarks:
 * (|p2-p6| + |p3-p5|) / (2 * |p1-p4|)
 */
export function computeEyeAspectRatio(eyePoints: Point2D[]): number {
  if (eyePoints.length < 6) return 0;
  const horizontal = dist(eyePoints[0], eyePoints[3]);
  if (horizontal === 0) return 0;
  const vertical1 = dist(eyePoints[1], eyePoints[5]);
  const vertical2 = dist(eyePoints[2], eyePoints[4]);
  return (vertical1 + vertical2) / (2 * horizontal);
}

/**
 * Normalized horizontal yaw ratio from eye centers and nose tip.
 * In raw (unmirrored) camera coordinates:
 * - Facing straight: ~0
 * - Turning head to user's left: positive (> +0.20)
 * - Turning head to user's right: negative (< -0.20)
 */
export function computeYawRatio(
  leftEyeCenter: Point2D,
  rightEyeCenter: Point2D,
  noseTip: Point2D,
): number {
  const eyeSpan = Math.abs(rightEyeCenter.x - leftEyeCenter.x);
  if (eyeSpan < 1e-3) return 0;
  const eyeMidX = (leftEyeCenter.x + rightEyeCenter.x) / 2;
  return (noseTip.x - eyeMidX) / eyeSpan;
}

export function classifyHeadPose(yawRatio: number): HeadPose {
  if (yawRatio >= 0.2) return 'left';
  if (yawRatio <= -0.2) return 'right';
  return 'front';
}

export function pickRandomLivenessChallenge(): LivenessChallengeType {
  const options: LivenessChallengeType[] = ['blink', 'turn_left', 'turn_right'];
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return options[arr[0] % options.length];
}

export function getLivenessPrompt(challenge: LivenessChallengeType): string {
  switch (challenge) {
    case 'blink':
      return 'Blink both eyes naturally once';
    case 'turn_left':
      return 'Slowly turn your head to your LEFT';
    case 'turn_right':
      return 'Slowly turn your head to your RIGHT';
  }
}

export interface LivenessTrackerState {
  challenge: LivenessChallengeType;
  sawOpenEyes: boolean;
  sawClosedEyes: boolean;
  holdFrames: number;
  completed: boolean;
}

export function createLivenessTracker(
  challenge: LivenessChallengeType,
): LivenessTrackerState {
  return {
    challenge,
    sawOpenEyes: false,
    sawClosedEyes: false,
    holdFrames: 0,
    completed: false,
  };
}

/**
 * Advances liveness state based on current frame's EAR and head yaw ratio.
 */
export function stepLivenessTracker(
  state: LivenessTrackerState,
  ear: number,
  yawRatio: number,
): LivenessTrackerState {
  if (state.completed) return state;

  if (state.challenge === 'blink') {
    const next = { ...state };
    if (!next.sawOpenEyes && ear >= 0.22) {
      next.sawOpenEyes = true;
    } else if (next.sawOpenEyes && !next.sawClosedEyes && ear <= 0.19) {
      next.sawClosedEyes = true;
    } else if (next.sawOpenEyes && next.sawClosedEyes && ear >= 0.21) {
      next.completed = true;
    }
    return next;
  }

  const targetMet =
    state.challenge === 'turn_left' ? yawRatio >= 0.22 : yawRatio <= -0.22;
  const holdFrames = targetMet ? state.holdFrames + 1 : 0;

  return {
    ...state,
    holdFrames,
    completed: holdFrames >= 2,
  };
}
