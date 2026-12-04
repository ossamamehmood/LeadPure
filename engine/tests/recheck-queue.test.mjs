// Offline tests for the UNKNOWN re-check queue (engine/recheck-queue.mjs).
// Run: node engine/tests/recheck-queue.test.mjs
import {
  enqueueUnknowns, selectDueBatch, applyBatchResults,
  FIRST_RECHECK_DELAY_MS, SECOND_RECHECK_DELAY_MS, DISPATCH_LEASE_MS,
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
check('first attempt scheduled ~1h after enqueue', Date.parse(item.nextAttemptAt || item.scheduledFor[0]) === T0 + FIRST_RECHECK_DELAY_MS);

// select: not due before 1h, due after
let sel = selectDueBatch(queue, { batchId: 'b1', nowMs: T0 + 30 * 60 * 1000 });
check('nothing selected before due time', sel.stats.itemsSelected === 0);
sel = selectDueBatch(queue, { batchId: 'b1', nowMs: T0 + FIRST_RECHECK_DELAY_MS + 1000 });
check('due item selected after 1h', sel.stats.itemsSelected === 1 && sel.batch.emails[0] === 'a@x.com');
queue = sel.queue;

// lease: a dispatched item is not re-selected while leased, and is after the lease expires
let again = selectDueBatch(JSON.parse(JSON.stringify(queue)), { batchId: 'b2', nowMs: T0 + FIRST_RECHECK_DELAY_MS + 5 * 60 * 1000 });
check('leased item not re-selected during lease', again.stats.itemsSelected === 0);
again = selectDueBatch(JSON.parse(JSON.stringify(queue)), { batchId: 'b3', nowMs: T0 + FIRST_RECHECK_DELAY_MS + DISPATCH_LEASE_MS + 2000 });
check('stuck lease expires and item is re-selected', again.stats.itemsSelected === 1);

// apply still-UNKNOWN after a long stall: final attempt must keep the 1h->24h spacing
const stallNow = T0 + 7 * 24 * H; // queue stalled for a week
let applied = applyBatchResults(queue, { repoDir: null, batchId: 'b1', probeResults: [unk('a@x.com')], nowMs: stallNow });
let e = applied.queue.items[0];
check('attempt counted', e.attempts === 1 && e.status === 'pending');
check('final attempt not scheduled in the past after a stall',
  Date.parse(e.nextAttemptAt) >= stallNow + (SECOND_RECHECK_DELAY_MS - FIRST_RECHECK_DELAY_MS), e.nextAttemptAt);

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
s = selectDueBatch(a.queue, { batchId: 'c2', nowMs: T0 + 40 * H });
a = applyBatchResults(s.queue, { repoDir: null, batchId: 'c2', probeResults: [unk('c@y.com')], nowMs: T0 + 40 * H });
check('exhausted after 2 attempts, never re-selected', a.queue.items[0].status === 'exhausted' && selectDueBatch(a.queue, { batchId: 'c3', nowMs: T0 + 100 * H }).stats.itemsSelected === 0);

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
