// v16.4 live re-checks.
//
// People check a list once and leave, so an UNKNOWN address must get its re-check while the
// page is still open, and the page must show the new answer by itself. The engine (v1.9)
// runs the first re-check ~8-15 min after the check. These pure helpers decide when the page
// asks the server again (only right after a re-check should have finished, so it does not
// poll GitHub all the time), and what changed between two snapshots.

export interface LiveRow {
  email?: string;
  input?: string;
  status?: string;
  verdict?: string;
  recheckStatus?: string;
  recheckNextAt?: string | null;
  recheckAttempts?: number;
  [key: string]: unknown;
}

// Follow re-checks that are due within this window. Later ones (the ~6 h and ~24 h
// attempts) are only shown as a time, not followed.
export const FOLLOW_HORIZON_MS = 45 * 60 * 1000;
// A re-check needs a moment after it is due: the drain starts a runner, the runner checks
// the addresses and saves the answers. Ask the server this long after the due time.
export const SETTLE_MS = 2 * 60 * 1000;
// Then ask every 30 s for a while, then every minute, then stop (GitHub can run late).
export const POLL_MS = 30 * 1000;
export const SLOW_POLL_MS = 60 * 1000;
export const FAST_WINDOW_MS = 20 * 60 * 1000;
export const GIVE_UP_AFTER_DUE_MS = 45 * 60 * 1000;
// Rows saved before the server reported a next time: follow them only shortly after the check.
export const NO_TIME_FOLLOW_MS = 30 * 60 * 1000;

// The verdict of a row. A single check's flat API reply carries `status: 'completed'` (the job
// state) next to `verdict`, while sheet rows carry the verdict in `status`. Take the first field
// that holds a real verdict, `verdict` first because it always comes from the engine.
const VERDICTS = new Set(['SAFE', 'RISKY', 'INVALID', 'UNKNOWN']);
export function pickVerdict(...values: unknown[]): string {
  for (const v of values) {
    const u = String(v || '').toUpperCase();
    if (VERDICTS.has(u)) return u;
  }
  return 'UNKNOWN';
}
export function verdictOfRow(r: LiveRow | null | undefined): string {
  return pickVerdict(r?.verdict, r?.status);
}
const verdictOf = verdictOfRow;

export function isPendingUnknown(r: LiveRow | null | undefined): boolean {
  return !!r && verdictOf(r) === 'UNKNOWN' && r.recheckStatus !== 'exhausted' && !r.isTimedOutMissing;
}

export function nextRecheckMs(rows: LiveRow[]): number | null {
  let best: number | null = null;
  for (const r of rows || []) {
    if (!isPendingUnknown(r)) continue;
    const t = Date.parse(String(r.recheckNextAt || ''));
    if (Number.isFinite(t) && (best === null || t < best)) best = t;
  }
  return best;
}

export interface FollowPlan {
  pending: number;
  nextAtMs: number | null;
  follow: boolean;
  waitMs: number;
  phase: 'none' | 'waiting' | 'checking' | 'later';
}

export function planFollow(rows: LiveRow[], nowMs: number, createdMs?: number): FollowPlan {
  const pending = (rows || []).filter(isPendingUnknown).length;
  if (pending === 0) return { pending, nextAtMs: null, follow: false, waitMs: 0, phase: 'none' };
  const nextAtMs = nextRecheckMs(rows);
  if (nextAtMs === null) {
    const young = Number.isFinite(createdMs) && nowMs - (createdMs as number) < NO_TIME_FOLLOW_MS;
    return { pending, nextAtMs, follow: young, waitMs: SLOW_POLL_MS, phase: young ? 'checking' : 'later' };
  }
  const untilDue = nextAtMs - nowMs;
  if (untilDue > FOLLOW_HORIZON_MS) return { pending, nextAtMs, follow: false, waitMs: 0, phase: 'later' };
  const sinceDue = nowMs - nextAtMs;
  if (sinceDue < SETTLE_MS) {
    return { pending, nextAtMs, follow: true, waitMs: Math.max(5000, SETTLE_MS - sinceDue), phase: sinceDue < 0 ? 'waiting' : 'checking' };
  }
  if (sinceDue < FAST_WINDOW_MS) return { pending, nextAtMs, follow: true, waitMs: POLL_MS, phase: 'checking' };
  if (sinceDue < GIVE_UP_AFTER_DUE_MS) return { pending, nextAtMs, follow: true, waitMs: SLOW_POLL_MS, phase: 'checking' };
  return { pending, nextAtMs, follow: false, waitMs: 0, phase: 'later' };
}

const keyOf = (r: LiveRow, emailKey?: string) =>
  String(r?.email || (emailKey ? (r as any)?.[emailKey] : '') || r?.input || '').trim().toLowerCase();

export interface AnswerDiff {
  newAnswers: number;
  checkedAgain: number;
  stillUnknown: number;
}

// What a re-check changed: UNKNOWN rows that now have an answer, and rows that were checked
// again (attempt count went up) but are still UNKNOWN.
export function diffAnswers(before: LiveRow[], after: LiveRow[], emailKey?: string): AnswerDiff {
  const old = new Map<string, LiveRow>();
  for (const r of before || []) {
    const k = keyOf(r, emailKey);
    if (k) old.set(k, r);
  }
  let newAnswers = 0;
  let checkedAgain = 0;
  let stillUnknown = 0;
  for (const r of after || []) {
    const prev = old.get(keyOf(r, emailKey));
    if (!prev || verdictOf(prev) !== 'UNKNOWN') continue;
    if (verdictOf(r) !== 'UNKNOWN') newAnswers++;
    else {
      stillUnknown++;
      if (Number(r.recheckAttempts || 0) > Number(prev.recheckAttempts || 0)) checkedAgain++;
    }
  }
  return { newAnswers, checkedAgain, stillUnknown };
}

export function formatWait(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 60 * 1000) return 'under a minute';
  const min = Math.round(ms / 60000);
  if (min < 60) return `about ${min} min`;
  const h = Math.round(min / 60);
  return `about ${h} hour${h === 1 ? '' : 's'}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The sentence the page shows (and notifies) after a re-check changed something. '' = nothing new.
export function describeDiff(d: AnswerDiff, nextAtMs: number | null, nowMs: number, single = false): string {
  if (single) {
    if (d.newAnswers > 0) return 'Re-check done: your email now has an answer.';
    if (d.checkedAgain > 0) {
      const next = nextAtMs !== null ? ` We'll try again in ${formatWait(nextAtMs - nowMs)}.` : '';
      return `Re-check done: still no clear answer for your email.${next}`;
    }
    return '';
  }
  if (d.newAnswers > 0) {
    const rest = d.stillUnknown > 0 ? ` ${plural(d.stillUnknown, 'is', 'are')} still unknown.` : ' Your list is ready to download.';
    return `Re-check done: ${plural(d.newAnswers, 'email now has an answer', 'emails now have an answer')}.${rest}`;
  }
  if (d.checkedAgain > 0) {
    const next = nextAtMs !== null ? ` We'll try again in ${formatWait(nextAtMs - nowMs)}.` : '';
    return `Re-check done: ${plural(d.checkedAgain, 'email', 'emails')} still had no clear answer.${next}`;
  }
  return '';
}
