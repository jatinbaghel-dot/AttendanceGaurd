import * as faceapi from '@vladmandic/face-api';
import {
  classifyHeadPose,
  computeEyeAspectRatio,
  computeYawRatio,
  evaluateFrameQuality,
  type FrameQualityMetrics,
  type HeadPose,
  type Point2D,
} from './faceQuality';

let modelsLoaded = false;
let modelsLoadingPromise: Promise<void> | null = null;

/**
 * Loads face-api models from local /models directory (zero external CDN requests).
 */
export async function loadFaceModels(): Promise<void> {
  if (modelsLoaded) return;
  if (modelsLoadingPromise) return modelsLoadingPromise;

  modelsLoadingPromise = (async () => {
    const modelBaseUrl = '/models';
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(modelBaseUrl),
      faceapi.nets.faceLandmark68Net.loadFromUri(modelBaseUrl),
      faceapi.nets.faceRecognitionNet.loadFromUri(modelBaseUrl),
    ]);
    modelsLoaded = true;
  })();

  try {
    await modelsLoadingPromise;
  } catch (err) {
    modelsLoadingPromise = null;
    throw err;
  }
}

export type FaceFrameStatus =
  | 'no_face'
  | 'multiple_faces'
  | 'too_small'
  | 'too_dark'
  | 'too_bright'
  | 'too_blurry'
  | 'ok';

export interface AnalyzedFaceFrame {
  status: FaceFrameStatus;
  message: string;
  faceCount: number;
  metrics: FrameQualityMetrics | null;
  pose: HeadPose | null;
  ear: number | null;
  yawRatio: number | null;
  descriptor: number[] | null;
}

function averagePoint(pts: Point2D[]): Point2D {
  const sum = pts.reduce(
    (acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }),
    { x: 0, y: 0 },
  );
  return { x: sum.x / pts.length, y: sum.y / pts.length };
}

/**
 * Analyzes a live HTMLVideoElement frame in-memory and extracts quality metrics,
 * landmarks (pose + blink EAR), and a 128-D face embedding descriptor.
 * SECURITY: Canvas pixel buffers remain strictly ephemeral in memory and are never saved.
 */
export async function analyzeVideoFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
): Promise<AnalyzedFaceFrame> {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return {
      status: 'no_face',
      message: 'Waiting for camera stream...',
      faceCount: 0,
      metrics: null,
      pose: null,
      ear: null,
      yawRatio: null,
      descriptor: null,
    };
  }

  const detections = await faceapi
    .detectAllFaces(
      video,
      new faceapi.TinyFaceDetectorOptions({
        inputSize: 320,
        scoreThreshold: 0.5,
      }),
    )
    .withFaceLandmarks()
    .withFaceDescriptors();

  if (detections.length === 0) {
    return {
      status: 'no_face',
      message: 'No face detected. Center your face inside the frame.',
      faceCount: 0,
      metrics: null,
      pose: null,
      ear: null,
      yawRatio: null,
      descriptor: null,
    };
  }

  if (detections.length > 1) {
    return {
      status: 'multiple_faces',
      message: 'Multiple faces detected. Ensure only you are in the frame.',
      faceCount: detections.length,
      metrics: null,
      pose: null,
      ear: null,
      yawRatio: null,
      descriptor: null,
    };
  }

  const single = detections[0];
  const box = single.detection.box;

  // Draw the current frame to an offscreen canvas strictly to evaluate ROI brightness & blur
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context.');
  }
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  const roiX = Math.max(0, Math.floor(box.x));
  const roiY = Math.max(0, Math.floor(box.y));
  const roiW = Math.min(canvas.width - roiX, Math.max(1, Math.floor(box.width)));
  const roiH = Math.min(canvas.height - roiY, Math.max(1, Math.floor(box.height)));

  const imageData = ctx.getImageData(roiX, roiY, roiW, roiH);
  const metrics = evaluateFrameQuality(
    imageData.data,
    roiW,
    roiH,
    canvas.width,
  );

  // Landmarks: pose + blink EAR
  const leftEyePts = single.landmarks.getLeftEye();
  const rightEyePts = single.landmarks.getRightEye();
  const nosePts = single.landmarks.getNose();
  const leftEyeCenter = averagePoint(leftEyePts);
  const rightEyeCenter = averagePoint(rightEyePts);
  // Landmark 30 (index 3 in getNose()) is the nose tip
  const noseTip = nosePts[3] ?? averagePoint(nosePts);

  const yawRatio = computeYawRatio(leftEyeCenter, rightEyeCenter, noseTip);
  const pose = classifyHeadPose(yawRatio);
  const ear =
    (computeEyeAspectRatio(leftEyePts) + computeEyeAspectRatio(rightEyePts)) / 2;

  if (!metrics.sizeOk) {
    return {
      status: 'too_small',
      message: 'Face is too far away. Move closer to the camera.',
      faceCount: 1,
      metrics,
      pose,
      ear,
      yawRatio,
      descriptor: null,
    };
  }

  if (!metrics.brightnessOk) {
    const tooDark = metrics.brightness < 50;
    return {
      status: tooDark ? 'too_dark' : 'too_bright',
      message: tooDark
        ? 'Lighting is too dark. Face a light source.'
        : 'Lighting is too bright/overexposed. Reduce direct glare.',
      faceCount: 1,
      metrics,
      pose,
      ear,
      yawRatio,
      descriptor: null,
    };
  }

  if (!metrics.sharpnessOk) {
    return {
      status: 'too_blurry',
      message: 'Image is blurry. Hold still and let the camera focus.',
      faceCount: 1,
      metrics,
      pose,
      ear,
      yawRatio,
      descriptor: null,
    };
  }

  return {
    status: 'ok',
    message: 'Quality checks passed.',
    faceCount: 1,
    metrics,
    pose,
    ear,
    yawRatio,
    descriptor: Array.from(single.descriptor),
  };
}
