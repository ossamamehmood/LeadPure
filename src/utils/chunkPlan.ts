// How a sheet is split into batches for live checking (v1.8).
// The first batch is small so the first rows show up within ~20 seconds; the rest are
// 40 rows each, run on up to LIVE_PARALLEL_RUNS machines at once. GitHub's free plan
// allows 20 jobs at a time across the whole repository, so 6 per sheet leaves room for
// a few people at once.
//
// Copy of api/_lib/chunkPlan.ts (the server splits the same way); tests/api.test.ts checks they match.
export const CHUNK_PLAN_ID = 'live-10-40';
export const FIRST_CHUNK_SIZE = 10;
export const LIVE_CHUNK_SIZE = 40;
export const LIVE_PARALLEL_RUNS = 6;

/** [start, end) index pairs. Plan ids other than CHUNK_PLAN_ID use fixed-size batches. */
export function planChunks(total: number, planId: string = CHUNK_PLAN_ID, fixedSize = 100): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (planId !== CHUNK_PLAN_ID) {
    for (let i = 0; i < total; i += fixedSize) out.push([i, Math.min(total, i + fixedSize)]);
    return out;
  }
  if (total <= 0) return out;
  let i = Math.min(FIRST_CHUNK_SIZE, total);
  out.push([0, i]);
  while (i < total) {
    out.push([i, Math.min(total, i + LIVE_CHUNK_SIZE)]);
    i += LIVE_CHUNK_SIZE;
  }
  return out;
}
