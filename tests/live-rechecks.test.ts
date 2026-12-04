// Offline tests for src/utils/liveRechecks.ts (v16.4 live re-checks).
// Run: tsx tests/live-rechecks.test.ts
import { readFileSync } from 'node:fs';
import {
  planFollow, diffAnswers, verdictOfRow, isPendingUnknown, pickVerdict, describeDiff, formatWait, nextRecheckMs,
  SETTLE_MS, POLL_MS, SLOW_POLL_MS, FOLLOW_HORIZON_MS
} from '../src/utils/liveRechecks';

let fail = 0;
const check = (name: string, cond: boolean, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`);
  if (!cond) fail++;
};
const MIN = 60 * 1000;
const T = Date.parse('2026-12-04T13:00:00Z');
const at = (ms: number) => new Date(ms).toISOString();
const unk = (email: string, nextAt: number | null, attempts = 0) => ({ email, status: 'UNKNOWN', recheckStatus: 'pending', recheckNextAt: nextAt === null ? null : at(nextAt), recheckAttempts: attempts });
const safe = (email: string) => ({ email, status: 'SAFE' });

{
  const p = planFollow([safe('a@x.com')], T);
  check('nothing pending: no follow', !p.follow && p.pending === 0 && p.phase === 'none');
}
{
  const p = planFollow([unk('a@x.com', T + 8 * MIN), safe('b@x.com')], T);
  check('re-check due in 8 min: follow, wait until due + settle (no polling before)', p.follow && p.phase === 'waiting' && p.waitMs === 8 * MIN + SETTLE_MS, String(p.waitMs));
}
{
  const p = planFollow([unk('a@x.com', T - 5 * MIN)], T);
  check('due 5 min ago: poll every 30 s', p.follow && p.phase === 'checking' && p.waitMs === POLL_MS);
}
{
  const p = planFollow([unk('a@x.com', T - 30 * MIN)], T);
  check('due 30 min ago (GitHub late): slower polling', p.follow && p.waitMs === SLOW_POLL_MS);
}
{
  const p = planFollow([unk('a@x.com', T - 50 * MIN)], T);
  check('due 50 min ago: stop following', !p.follow && p.phase === 'later');
}
{
  const p = planFollow([unk('a@x.com', T + 6 * 60 * MIN, 1)], T);
  check('next try in ~6 h: shown, not followed', !p.follow && p.phase === 'later' && p.nextAtMs === T + 6 * 60 * MIN);
  check('horizon is 45 min', FOLLOW_HORIZON_MS === 45 * MIN);
}
{
  const p1 = planFollow([unk('a@x.com', null)], T, T - 5 * MIN);
  const p2 = planFollow([unk('a@x.com', null)], T, T - 3 * 60 * MIN);
  check('no next time yet, fresh check: follow every minute', p1.follow && p1.waitMs === SLOW_POLL_MS);
  check('no next time, old check: do not poll forever', !p2.follow);
}
{
  const exhausted = { email: 'a@x.com', status: 'UNKNOWN', recheckStatus: 'exhausted' };
  check('exhausted rows are not pending', planFollow([exhausted], T).pending === 0);
  check('earliest pending time wins', nextRecheckMs([unk('a@x.com', T + 15 * MIN), unk('b@x.com', T + 8 * MIN), safe('c@x.com')]) === T + 8 * MIN);
}
{
  const before = [unk('a@x.com', T), unk('b@x.com', T), unk('c@x.com', T), safe('d@x.com')];
  const after = [{ email: 'A@x.com', status: 'SAFE' }, { email: 'b@x.com', status: 'INVALID' }, unk('c@x.com', T + 6 * 60 * MIN, 1), safe('d@x.com')];
  const d = diffAnswers(before, after);
  check('diff: two new answers (case-insensitive match)', d.newAnswers === 2, JSON.stringify(d));
  check('diff: one checked again, still unknown', d.checkedAgain === 1 && d.stillUnknown === 1, JSON.stringify(d));
  check('diff: already-answered rows are ignored', diffAnswers([safe('d@x.com')], [{ email: 'd@x.com', status: 'INVALID' }]).newAnswers === 0);
  const msg = describeDiff(d, T + 6 * 60 * MIN, T);
  check('message names the new answers and what is left', msg === 'Re-check done: 2 emails now have an answer. 1 is still unknown.', msg);
  const msg2 = describeDiff({ newAnswers: 0, checkedAgain: 1, stillUnknown: 1 }, T + 6 * 60 * MIN, T);
  check('message when nothing resolved says when we try again', msg2 === "Re-check done: 1 email still had no clear answer. We'll try again in about 6 hours.", msg2);
  check('no change: no message', describeDiff({ newAnswers: 0, checkedAgain: 0, stillUnknown: 3 }, null, T) === '');
  check('all answered: ready to download', describeDiff({ newAnswers: 1, checkedAgain: 0, stillUnknown: 0 }, null, T).endsWith('ready to download.'));
}
{
  const bulkBefore = [{ Email: 'a@x.com', status: 'UNKNOWN' }];
  const bulkAfter = [{ Email: 'a@x.com', status: 'SAFE' }];
  check('diff uses the sheet email column when rows have no email field', diffAnswers(bulkBefore, bulkAfter, 'Email').newAnswers === 1);
}
{
  // A single check's flat API reply has status 'completed' (the job state) next to the verdict.
  const flat = { email: 'a@x.com', status: 'completed', verdict: 'UNKNOWN', recheckStatus: 'pending', recheckNextAt: at(T + 15 * MIN) };
  check('verdict: job state "completed" is never taken as the verdict', verdictOfRow(flat) === 'UNKNOWN');
  check('verdict: flat single reply is followed as a pending UNKNOWN', isPendingUnknown(flat) && planFollow([flat], T).follow);
  check('verdict: bulk row with status = verdict still works', verdictOfRow({ status: 'SAFE' }) === 'SAFE' && verdictOfRow({ status: 'invalid' }) === 'INVALID');
  check('verdict: verdict field wins over a stale status', verdictOfRow({ status: 'UNKNOWN', verdict: 'SAFE' }) === 'SAFE');
  check('verdict: nothing usable means UNKNOWN', verdictOfRow({ status: 'pending' }) === 'UNKNOWN' && verdictOfRow(null) === 'UNKNOWN');
  check('pickVerdict keeps the old answer when the fresh reply has none', pickVerdict(undefined, 'completed', undefined, 'INVALID') === 'INVALID');
  const d = diffAnswers([flat], [{ ...flat, verdict: 'SAFE' }]);
  check('verdict: diff sees a flat reply turn SAFE', d.newAnswers === 1);
}
check('single email message', describeDiff({ newAnswers: 1, checkedAgain: 0, stillUnknown: 0 }, null, T, true) === 'Re-check done: your email now has an answer.');
check('single email, still unknown', describeDiff({ newAnswers: 0, checkedAgain: 1, stillUnknown: 1 }, T + 6 * 60 * MIN, T, true) === "Re-check done: still no clear answer for your email. We'll try again in about 6 hours.");
check('wait text: 8 min', formatWait(8 * MIN) === 'about 8 min');
check('wait text: under a minute', formatWait(20 * 1000) === 'under a minute' && formatWait(-5) === 'under a minute');
check('wait text: 6 hours', formatWait(6 * 60 * MIN) === 'about 6 hours');

{
  // The timed wait must not hold the drain lock, or a second check's re-check slips to ~30 min.
  const yml = readFileSync(new URL('../.github/workflows/recheck-queue.yml', import.meta.url), 'utf8');
  const jobs = yml.slice(yml.indexOf('\njobs:'));
  const waitJob = jobs.slice(jobs.indexOf('\n  wait:'), jobs.indexOf('\n  drain:'));
  const drainJob = jobs.slice(jobs.indexOf('\n  drain:'));
  check('workflow: no workflow-level lock', !/^concurrency:/m.test(yml));
  check('workflow: wait job sleeps and has no lock', /sleep \$\(\(WAIT_MINUTES \* 60\)\)/.test(waitJob) && !/concurrency:/.test(waitJob));
  check('workflow: drain waits for it and holds the lock', /needs: wait/.test(drainJob) && /group: recheck-queue-drain/.test(drainJob) && !/sleep \$\(\(WAIT_MINUTES/.test(drainJob));
}

if (fail) { console.error(`${fail} live re-check test(s) failed`); process.exit(1); }
console.log('live re-check tests passed');
