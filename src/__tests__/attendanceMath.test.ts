import { describe, expect, it } from 'vitest';
import { haversineDistanceMeters } from '../lib/geo';
import {
  euclideanDistance,
  findBestFaceMatch,
  isValidEmbeddingVector,
} from '../lib/embeddings';

describe('haversineDistanceMeters', () => {
  it('returns 0 for identical coordinates', () => {
    expect(haversineDistanceMeters(28.6139, 77.209, 28.6139, 77.209)).toBeCloseTo(
      0,
      6,
    );
  });

  it('computes ~111.19 km per degree of latitude along a meridian', () => {
    const d = haversineDistanceMeters(0, 0, 1, 0);
    expect(d).toBeGreaterThan(111_000);
    expect(d).toBeLessThan(111_400);
  });

  it('distinguishes points inside and outside a 50m classroom radius', () => {
    const roomLat = 28.6139;
    const roomLng = 77.209;
    // ~22m north
    const inside = haversineDistanceMeters(roomLat, roomLng, roomLat + 0.0002, roomLng);
    // ~111m north
    const outside = haversineDistanceMeters(roomLat, roomLng, roomLat + 0.001, roomLng);

    expect(inside).toBeLessThan(50);
    expect(outside).toBeGreaterThan(50);
  });

  it('throws on non-finite coordinates', () => {
    expect(() => haversineDistanceMeters(NaN, 0, 0, 0)).toThrow();
  });
});

describe('embedding distance and matching', () => {
  it('computes exact Euclidean distance (3-4-5 triangle)', () => {
    expect(euclideanDistance([0, 0], [3, 4])).toBeCloseTo(5, 6);
  });

  it('throws on mismatched embedding lengths', () => {
    expect(() => euclideanDistance([1, 2], [1, 2, 3])).toThrow();
  });

  it('matches when best stored template distance is within threshold', () => {
    const probe = new Array(128).fill(0);
    const farTpl = new Array(128).fill(0.2); // norm = sqrt(128 * 0.04) ~= 2.26
    const nearTpl = new Array(128).fill(0);
    nearTpl[0] = 0.35; // distance = 0.35

    const result = findBestFaceMatch(probe, [farTpl, nearTpl], 0.55);
    expect(result.matched).toBe(true);
    expect(result.bestDistance).toBeCloseTo(0.35, 6);
  });

  it('rejects when all templates exceed threshold', () => {
    const probe = new Array(128).fill(0);
    const impostorTpl = new Array(128).fill(0);
    impostorTpl[0] = 0.72;

    const result = findBestFaceMatch(probe, [impostorTpl], 0.55);
    expect(result.matched).toBe(false);
    expect(result.bestDistance).toBeCloseTo(0.72, 6);
  });

  it('validates 128-D finite numeric embedding vectors', () => {
    expect(isValidEmbeddingVector(new Array(128).fill(0.1))).toBe(true);
    expect(isValidEmbeddingVector(new Array(127).fill(0.1))).toBe(false);
    const withNaN = new Array(128).fill(0.1);
    withNaN[5] = Number.NaN;
    expect(isValidEmbeddingVector(withNaN)).toBe(false);
  });
});
