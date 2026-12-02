export const EXPECTED_EMBEDDING_DIM = 128;

export function isValidEmbeddingVector(
  vec: unknown,
  dim = EXPECTED_EMBEDDING_DIM,
): vec is number[] {
  return (
    Array.isArray(vec) &&
    vec.length === dim &&
    vec.every((v) => typeof v === 'number' && Number.isFinite(v))
  );
}

/**
 * Computes Euclidean (L2) distance between two equal-length embedding vectors.
 */
export function euclideanDistance(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) {
    throw new Error(
      `Embedding dimension mismatch: expected equal non-zero lengths, got ${a.length} and ${b.length}.`,
    );
  }

  let sumSq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sumSq += d * d;
  }
  return Math.sqrt(sumSq);
}

export interface FaceMatchResult {
  matched: boolean;
  bestDistance: number;
  threshold: number;
}

/**
 * Finds the closest Euclidean distance between a live probe embedding and
 * all enrolled template embeddings, returning whether it passes the threshold.
 */
export function findBestFaceMatch(
  probe: readonly number[],
  templates: readonly (readonly number[])[],
  threshold = 0.55,
): FaceMatchResult {
  if (templates.length === 0) {
    throw new Error('Stored face template list is empty.');
  }

  let bestDistance = Number.POSITIVE_INFINITY;
  for (const tpl of templates) {
    const d = euclideanDistance(probe, tpl);
    if (d < bestDistance) {
      bestDistance = d;
    }
  }

  return {
    matched: bestDistance <= threshold,
    bestDistance,
    threshold,
  };
}
