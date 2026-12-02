import { describe, expect, it } from 'vitest';
import {
  classifyHeadPose,
  computeBrightnessAndSharpness,
  computeEyeAspectRatio,
  computeYawRatio,
  createLivenessTracker,
  stepLivenessTracker,
} from '../lib/faceQuality';

describe('faceQuality helpers', () => {
  it('detects dark uniform frames as low brightness and zero sharpness', () => {
    const w = 10;
    const h = 10;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 15;
      rgba[i * 4 + 1] = 15;
      rgba[i * 4 + 2] = 15;
      rgba[i * 4 + 3] = 255;
    }

    const { brightness, sharpness } = computeBrightnessAndSharpness(rgba, w, h);
    expect(brightness).toBeCloseTo(15, 1);
    expect(sharpness).toBe(0);
  });

  it('produces high sharpness for high-contrast checkerboard edges', () => {
    const w = 12;
    const h = 12;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const val = (x + y) % 2 === 0 ? 220 : 40;
        const idx = (y * w + x) * 4;
        rgba[idx] = val;
        rgba[idx + 1] = val;
        rgba[idx + 2] = val;
        rgba[idx + 3] = 255;
      }
    }

    const { brightness, sharpness } = computeBrightnessAndSharpness(rgba, w, h);
    expect(brightness).toBeCloseTo(130, 1);
    expect(sharpness).toBeGreaterThan(1000);
  });

  it('computes Eye Aspect Ratio for open vs closed eyes', () => {
    const openEye = [
      { x: 0, y: 0 },
      { x: 2, y: 3 },
      { x: 4, y: 3 },
      { x: 6, y: 0 },
      { x: 4, y: -3 },
      { x: 2, y: -3 },
    ];
    const closedEye = [
      { x: 0, y: 0 },
      { x: 2, y: 0.4 },
      { x: 4, y: 0.4 },
      { x: 6, y: 0 },
      { x: 4, y: -0.4 },
      { x: 2, y: -0.4 },
    ];

    expect(computeEyeAspectRatio(openEye)).toBeGreaterThan(0.5);
    expect(computeEyeAspectRatio(closedEye)).toBeLessThan(0.2);
  });

  it('classifies head pose from yaw ratio', () => {
    const leftEye = { x: 100, y: 100 };
    const rightEye = { x: 200, y: 100 };

    const frontYaw = computeYawRatio(leftEye, rightEye, { x: 150, y: 130 });
    expect(classifyHeadPose(frontYaw)).toBe('front');

    const leftTurnYaw = computeYawRatio(leftEye, rightEye, { x: 185, y: 130 });
    expect(classifyHeadPose(leftTurnYaw)).toBe('left');

    const rightTurnYaw = computeYawRatio(leftEye, rightEye, { x: 115, y: 130 });
    expect(classifyHeadPose(rightTurnYaw)).toBe('right');
  });

  it('completes blink liveness only after open -> closed -> open transition', () => {
    let state = createLivenessTracker('blink');
    state = stepLivenessTracker(state, 0.28, 0);
    expect(state.sawOpenEyes).toBe(true);
    expect(state.completed).toBe(false);

    state = stepLivenessTracker(state, 0.14, 0);
    expect(state.sawClosedEyes).toBe(true);
    expect(state.completed).toBe(false);

    state = stepLivenessTracker(state, 0.27, 0);
    expect(state.completed).toBe(true);
  });
});
