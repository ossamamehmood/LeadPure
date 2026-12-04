// Offline tests for the UNKNOWN re-check queue (engine/recheck-queue.mjs).
// Run: node engine/tests/recheck-queue.test.mjs
import {
  enqueueUnknowns, selectDueBatch, applyBatchResults,
  FIRST_RECHECK_DELAY_MS, SECOND_RECHECK_DELAY_MS, DISPATCH_LEASE_MS,
  FAST_RECHECK_DELAY_MS, GREYLIST_RECHECK_DELAY_MS, MIDDLE_RECHECK_DELAY_MS, MAX_RECHECK_ATTEMPTS,
  recheckKickWaitMinutes,
} from '../recheck-queue.mjs';

let fail = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`); if (!cond) fail++; };
const H = 60 * 60 * 1000;
const T0 = Date.parse('2026-12-01T00:00:00Z');
const unk = (input) => ({ input, is_reachable: 'unknown', debug: { greylisted_or_temp: 451, rcpt_reply: '451 try later' } });
const safe = (input) => ({ input, is_reachable: 'safe', debug: {} });

// enqueue: only UNKNOWN, deduped per scan, idempotent
let { queue } = enqueueUnknowns({ items: [] }, { requestId: 'lp_1_a', results: [unk('a@x.com'), safe('b@x.com'), unk('A@x.com')], nowMs: T0 });
check('enqueue keeps only UNKNOWN and dedupes case-insensitively', queue.items.length === 1, JSON.stringify(queue.items.map(i => i.email)));
({ queue } = enqueueUnknowns(queue, { requestId: 'lp_1_a', results: [unk('a@x.com')], nowMs: T0 }));
check('enqueue is idempotent for the same scan (push retries)', queue.items.length === 1);
const item = queue.items[0];
check('greylisted address: first re-check ~8 min after enqueue (inside the visit)', GREYLIST_RECHECK_DELAY_MS === 8 * 60 * 1000 && Date.parse(item.nextAttemptAt || item.scheduledFor[0]) === T0 + GREYLIST_RECHECK_DELAY_MS);
check('default first re-check is ~15 min, so the person still has the page open', FIRST_RECHECK_DELAY_MS === 15 * 60 * 1000);
check('three attempts planned: first, ~6h, ~24h', item.maxAttempts === 3 && item.scheduledFor.length === 3
  && Date.parse(item.scheduledFor[1]) === T0 + MIDDLE_RECHECK_DELAY_MS && Date.parse(item.scheduledFor[2]) === T0 + SECOND_RECHECK_DELAY_MS);
{
  const blocked = { input: 'z@x.com', is_reachable: 'unknown', debug: { rcpt_reply: '550 5.7.1 Mail from IP 20.14.214.32 was rejected due to listing in Spamhaus SBL.', policy_rejection: { code: 550 } } };
  const banner = { input: 'y@x.com', is_reachable: 'unknown', debug: { connect_error: 'banner_554' } };
  const plain = { input: 'w@x.com', is_reachable: 'unknown', debug: { provider_unverifiable: true, rcpt_reply: '250 2.1.5 Recipient OK' } };
  const q2 = enqueueUnknowns({ items: [] }, { requestId: 'lp_9', results: [blocked, banner, plain], nowMs: T0 }).queue;
  const at = (em) => Date.parse(q2.items.find((i) => i.email === em).nextAttemptAt) - T0;
  check('runner on a blocklist: first re-check ~10 min (fresh runner)', at('z@x.com') === FAST_RECHECK_DELAY_MS);
  check('server refuses every GitHub runner at greeting: normal ~15 min (a fresh runner does not help)', at('y@x.com') === FIRST_RECHECK_DELAY_MS);
  check('anything else: first re-check ~15 min', at('w@x.com') === FIRST_RECHECK_DELAY_MS);
}

// v1.9: one drain after a finished run, timed so every UNKNOWN of that run is due
{
  const blocked = { input: 'z@x.com', is_reachable: 'unknown', debug: { rcpt_reply: '550 5.7.1 listed in Spamhaus SBL' } };
  const grey = unk('g@x.com');
  const plain = { input: 'w@x.com', is_reachable: 'unknown', debug: { rcpt_reply: '421 timeout' } };
  check('kick wait: no UNKNOWN, no drain', recheckKickWaitMinutes([safe('b@x.com')]) === 0);
  check('kick wait: greylist only -> 9 min', recheckKickWaitMinutes([grey, safe('b@x.com')]) === 9);
  check('kick wait: blocklist only -> 11 min', recheckKickWaitMinutes([blocked]) === 11);
  check('kick wait: mixed -> covers the latest (16 min)', recheckKickWaitMinutes([blocked, grey, plain]) === 16);
  check('kick wait stays within the workflow limit (<= 20)', recheckKickWaitMinutes([plain]) <= 20);
  check('kick wait: bad input is 0, never throws', recheckKickWaitMinutes(null) === 0 && recheckKickWaitMinutes([{}]) === 0);
}

// v1.9: the drain a finished check starts takes that check's addresses first, so a backlog
// of older due items cannot push the person who is waiting out of the batch.
{
  let q = { items: [] };
  const old = Array.from({ length: 30 }, (_, i) => unk(`old${i}@x.com`));
  q = enqueueUnknowns(q, { requestId: 'lp_old', results: old, nowMs: T0 - 5 * H }).queue;
  q = enqueueUnknowns(q, { requestId: 'lp_new', results: [unk('new1@x.com'), unk('new2@x.com')], nowMs: T0 }).queue;
  const now = T0 + 20 * 60 * 1000;
  const plain = selectDueBatch(JSON.parse(JSON.stringify(q)), { batchId: 'p0', nowMs: now });
  check('without a preference the backlog fills the batch (the bug)', plain.stats.itemsSelected === 25 && !plain.batch.emails.includes('new1@x.com'));
  const pref = selectDueBatch(JSON.parse(JSON.stringify(q)), { batchId: 'p1', nowMs: now, preferScanId: 'lp_new' });
  check('preferred scan goes first', pref.batch.emails[0] === 'new1@x.com' && pref.batch.emails[1] === 'new2@x.com', JSON.stringify(pref.batch.emails.slice(0, 3)));
  check('the rest of the batch is still filled with older due items', pref.stats.itemsSelected === 25);
  check('remaining due is reported so the drain can continue', pref.stats.itemsDue - pref.stats.itemsSelected === 7);
  const notDue = selectDueBatch(JSON.parse(JSON.stringify(q)), { batchId: 'p2', nowMs: T0 + 60 * 1000, preferScanId: 'lp_new' });
  check('preference never makes an item due early', !notDue.batch.emails.includes('new1@x.com'));
}

// select: not due before the first delay, due after
let sel = selectDueBatch(queue, { batchId: 'b1', nowMs: T0 + 5 * 60 * 1000 });
check('nothing selected before due time', sel.stats.itemsSelected === 0);
sel = selectDueBatch(queue, { batchId: 'b1', nowMs: T0 + FIRST_RECHECK_DELAY_MS + 1000 });
check('due item selected after 1h', sel.stats.itemsSelected === 1 && sel.batch.emails[0] === 'a@x.com');
queue = sel.queue;

// lease: a dispatched item is not re-selected while leased, and is after the lease expires
let again = selectDueBatch(JSON.parse(JSON.stringify(queue)), { batchId: 'b2', nowMs: T0 + FIRST_RECHECK_DELAY_MS + 5 * 60 * 1000 });
check('leased item not re-selected during lease', again.stats.itemsSelected === 0);
again = selectDueBatch(JSON.parse(JSON.stringify(queue)), { batchId: 'b3', nowMs: T0 + FIRST_RECHECK_DELAY_MS + DISPATCH_LEASE_MS + 2000 });
check('stuck lease expires and item is re-selected', again.stats.itemsSelected === 1);

// apply still-UNKNOWN after a long stall: the next attempt keeps its minimum gap
const stallNow = T0 + 7 * 24 * H; // queue stalled for a week
let applied = applyBatchResults(queue, { repoDir: null, batchId: 'b1', probeResults: [unk('a@x.com')], nowMs: stallNow });
let e = applied.queue.items[0];
check('attempt counted', e.attempts === 1 && e.status === 'pending');
check('second attempt not scheduled in the past after a stall (>= 4 h later)',
  Date.parse(e.nextAttemptAt) >= stallNow + 4 * H, e.nextAttemptAt);

// second attempt still UNKNOWN: the final one keeps the 23 h spacing
{
  let s2 = selectDueBatch(JSON.parse(JSON.stringify(applied.queue)), { batchId: 'b5', nowMs: Date.parse(e.nextAttemptAt) + 1000 });
  const t2 = Date.parse(e.nextAttemptAt) + 60000;
  const a2 = applyBatchResults(s2.queue, { repoDir: null, batchId: 'b5', probeResults: [unk('a@x.com')], nowMs: t2 });
  const e2 = a2.queue.items[0];
  check('final (3rd) attempt at least 23 h after the 2nd', e2.attempts === 2 && e2.status === 'pending' && Date.parse(e2.nextAttemptAt) >= t2 + 23 * H, e2.nextAttemptAt);
}

// second attempt resolves
let sel2 = selectDueBatch(applied.queue, { batchId: 'b4', nowMs: Date.parse(e.nextAttemptAt) + 1000 });
check('second attempt selected when due', sel2.stats.itemsSelected === 1);
applied = applyBatchResults(sel2.queue, { repoDir: null, batchId: 'b4', probeResults: [safe('a@x.com')], nowMs: Date.parse(e.nextAttemptAt) + 60000 });
e = applied.queue.items[0];
check('resolved on re-check with final verdict', e.status === 'resolved' && e.resolvedVerdict === 'SAFE');

// exhausted after max attempts
({ queue } = enqueueUnknowns({ items: [] }, { requestId: 'lp_2_b', results: [unk('c@y.com')], nowMs: T0 }));
let s = selectDueBatch(queue, { batchId: 'c1', nowMs: T0 + 2 * H });
let a = applyBatchResults(s.queue, { repoDir: null, batchId: 'c1', probeResults: [unk('c@y.com')], nowMs: T0 + 2 * H });
s = selectDueBatch(a.queue, { batchId: 'c2', nowMs: T0 + 10 * H });
a = applyBatchResults(s.queue, { repoDir: null, batchId: 'c2', probeResults: [unk('c@y.com')], nowMs: T0 + 10 * H });
check('still pending after 2 of 3 attempts', a.queue.items[0].status === 'pending' && a.queue.items[0].attempts === 2);
s = selectDueBatch(a.queue, { batchId: 'c3', nowMs: T0 + 40 * H });
a = applyBatchResults(s.queue, { repoDir: null, batchId: 'c3', probeResults: [unk('c@y.com')], nowMs: T0 + 40 * H });
check(`exhausted after ${MAX_RECHECK_ATTEMPTS} attempts, never re-selected`, a.queue.items[0].status === 'exhausted' && a.queue.items[0].attempts === 3 && selectDueBatch(a.queue, { batchId: 'c4', nowMs: T0 + 100 * H }).stats.itemsSelected === 0);

// legacy entries (queued before v1.6 with maxAttempts 2) keep their two-attempt plan
{
  const legacy = { items: [{ id: 'old::l@z.com', email: 'l@z.com', scanId: 'old', chunkIndex: null, scans: [{ requestId: 'old', chunkIndex: null }], status: 'pending', attempts: 0, maxAttempts: 2,
    createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString(), scheduledFor: [new Date(T0 + H).toISOString(), new Date(T0 + 24 * H).toISOString()], nextAttemptAt: new Date(T0 + H).toISOString(), history: [] }] };
  let ls = selectDueBatch(legacy, { batchId: 'l1', nowMs: T0 + 2 * H });
  let la = applyBatchResults(ls.queue, { repoDir: null, batchId: 'l1', probeResults: [unk('l@z.com')], nowMs: T0 + 2 * H });
  check('legacy entry: next attempt is its final ~24 h one', Date.parse(la.queue.items[0].nextAttemptAt) >= T0 + 24 * H);
  ls = selectDueBatch(la.queue, { batchId: 'l2', nowMs: T0 + 30 * H });
  la = applyBatchResults(ls.queue, { repoDir: null, batchId: 'l2', probeResults: [unk('l@z.com')], nowMs: T0 + 30 * H });
  check('legacy entry: exhausted after its 2 attempts', la.queue.items[0].status === 'exhausted' && la.queue.items[0].attempts === 2);
}

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
