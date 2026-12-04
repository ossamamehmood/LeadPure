// Offline tests for the API layer: abuse guard and evidence line.
// Run: npx tsx tests/api.test.ts
import { isAllowedOrigin, takeRateToken, MAX_NEW_SCANS_PER_IP } from '../api/_lib/guard.js';
import { buildEvidence, mapProbeResults, shouldRetryOnFreshRunner } from '../api/check.js';
import * as planApi from '../api/_lib/chunkPlan.js';
import * as planPage from '../src/utils/chunkPlan.js';

let fail = 0;
const check = (name: string, cond: boolean, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`);
  if (!cond) fail++;
};

check('origin: production site allowed', isAllowedOrigin('https://leadpureai.vercel.app', ''));
check('origin: project preview allowed', isAllowedOrigin('https://leadpure-git-engine-133-ossamamehmoods-projects.vercel.app', ''));
check('origin: localhost allowed', isAllowedOrigin('http://localhost:5173', ''));
check('origin: other site refused', !isAllowedOrigin('https://evil.example', ''));
check('origin: look-alike refused', !isAllowedOrigin('https://leadpureai.vercel.app.evil.example', ''));
check('origin: missing header refused', !isAllowedOrigin(undefined, ''));
check('origin: extra host from env allowed', isAllowedOrigin('https://leadpure.example', 'leadpure.example'));

const t0 = 1_800_000_000_000;
let allowed = 0;
for (let i = 0; i < MAX_NEW_SCANS_PER_IP + 5; i++) if (takeRateToken('203.0.113.9', t0 + i).ok) allowed++;
check(`rate limit: ${MAX_NEW_SCANS_PER_IP} new scans per window`, allowed === MAX_NEW_SCANS_PER_IP, String(allowed));
check('rate limit: window resets', takeRateToken('203.0.113.9', t0 + 11 * 60 * 1000).ok);
check('rate limit: per IP', takeRateToken('198.51.100.7', t0).ok);

const ev = buildEvidence({
  input: 'a@b.com', syntax: { domain: 'b.com', is_valid_syntax: true },
  debug: { rcpt_reply: '250 2.1.5 OK d2e1a72fcca58-8de0e34620dsi1681531b3a.13 - gsmtp', control_reply: '550 5.1.1 NoSuchUser' },
});
check('evidence: quotes server reply without tracking id', ev.startsWith('Server said: "250 2.1.5 OK"') && ev.includes('made-up test address got: "550 5.1.1 NoSuchUser"'), ev);
check('evidence: DNS failure is not called invalid', buildEvidence({ input: 'a@b.com', syntax: { domain: 'b.com' }, debug: { mx_lookup_error: 'ETIMEOUT' } }).includes('not treated as invalid'));
check('evidence: confirmed no-MX names both resolvers', buildEvidence({ input: 'a@nx.invalid', syntax: { domain: 'nx.invalid' }, debug: { no_mx: true, no_mx_confirmed_by: '8.8.8.8,1.1.1.1' } }).includes('two independent DNS resolvers'));
check('evidence: never invents a reason', buildEvidence({ input: 'a@b.com', debug: {} }) === '');

// v1.4.0 verdict mapping (engine output -> what the user sees).
const base = (email: string, extra: any) => ({ input: email, syntax: { domain: email.split('@')[1], is_valid_syntax: true }, mx: { accepts_mail: true, records: ['mx.example.'] }, smtp: {}, misc: {}, debug: {}, ...extra });
const mapped = await mapProbeResults([
  base('a@corp.com', { is_reachable: 'invalid', mx: { accepts_mail: true, records: ['corp-com.mail.protection.outlook.com.'] }, debug: { invalid_kind: 'm365_not_found', confirmed_two_identities: true, rcpt_reply: '550 5.4.1 Recipient address rejected: Access denied' } }),
  base('a@nomail.test', { is_reachable: 'invalid', mx: { accepts_mail: false, records: [] }, debug: { null_mx: true } }),
  base('a@full.test', { is_reachable: 'risky', smtp: { has_full_inbox: true }, debug: { full_inbox: 552 } }),
  base('a@gone.test', { is_reachable: 'invalid', smtp: { is_disabled: true }, debug: { invalid_kind: 'disabled' } }),
  base('a@gmial.com', { is_reachable: 'risky', misc: { did_you_mean: 'a@gmail.com' }, smtp: { is_catch_all: true } }),
  base('a@weird.test', { is_reachable: 'unknown', debug: { null_mx_unconfirmed: true, connect_error: 'dns_null_mx_unconfirmed' } }),
  base('a@gmial.com', { is_reachable: 'unknown', debug: { sender_rejected_a: 554, identity_disagreement: { a_code: 554, b_code: 554 } } }),
]);
check('both sender identities refused -> says so, not "conflicting"', /refused both of our sender identities/.test(mapped[6].ui_reason), mapped[6].ui_reason);
check('M365 not-found -> INVALID with Microsoft reason', mapped[0].status === 'INVALID' && /Microsoft 365/.test(mapped[0].ui_reason), mapped[0].ui_reason);
check('null MX -> INVALID does_not_accept_mail', mapped[1].status === 'INVALID' && mapped[1].sub_status === 'does_not_accept_mail' && /null MX/.test(mapped[1].ui_reason), JSON.stringify([mapped[1].sub_status, mapped[1].ui_reason]));
check('null MX evidence names RFC 7505', /RFC 7505/.test(mapped[1].evidence), mapped[1].evidence);
check('full inbox -> RISKY mailbox_full', mapped[2].status === 'RISKY' && mapped[2].sub_status === 'mailbox_full' && /full/i.test(mapped[2].ui_reason), JSON.stringify([mapped[2].sub_status, mapped[2].ui_reason]));
check('disabled -> INVALID mailbox_disabled', mapped[3].status === 'INVALID' && mapped[3].sub_status === 'mailbox_disabled', mapped[3].sub_status);
check('typo suggestion passed through, verdict unchanged', mapped[4].didYouMean === 'a@gmail.com' && mapped[4].status === 'RISKY', String(mapped[4].didYouMean));
check('no suggestion -> field absent', mapped[0].didYouMean === undefined);
check('unconfirmed null MX -> UNKNOWN with honest reason', mapped[5].status === 'UNKNOWN' && /second DNS check/.test(mapped[5].ui_reason), mapped[5].ui_reason);

// v1.8 live sheets: batch plan and instant-retry rule
for (const n of [1, 9, 10, 11, 50, 51, 99, 100, 101, 5000]) {
  const p = planApi.planChunks(n);
  const covered = p.length && p[0][0] === 0 && p[p.length - 1][1] === n && p.every((c, i) => i === 0 || c[0] === p[i - 1][1]);
  check(`plan covers ${n} rows exactly once`, !!covered, JSON.stringify(p.slice(0, 3)));
}
check('first batch is 10 rows', planApi.planChunks(500)[0][1] === 10);
check('later batches are 40 rows', planApi.planChunks(500)[1][1] - planApi.planChunks(500)[1][0] === 40);
check('page and server split sheets the same way', JSON.stringify(planApi.planChunks(777)) === JSON.stringify(planPage.planChunks(777)) && planApi.CHUNK_PLAN_ID === planPage.CHUNK_PLAN_ID && planApi.LIVE_PARALLEL_RUNS === planPage.LIVE_PARALLEL_RUNS);
check('old 100-row scans still resume', planApi.planChunks(250, 'old', 100).length === 3 && planApi.planChunks(250, 'old', 100)[2][0] === 200);
check('retry now: Spamhaus refusal of this machine', shouldRetryOnFreshRunner({ debug: { rcpt_reply: '554 5.7.1 Service unavailable; Client host [4.1.2.3] blocked using zen.spamhaus.org' } }));
check('retry now: connection timed out', shouldRetryOnFreshRunner({ debug: { connect_error: 'session_timeout' } }));
check('no retry: no reverse DNS (refuses every GitHub machine)', !shouldRetryOnFreshRunner({ debug: { connect_error: 'helo_550', rcpt_reply: '550 5.7.1 Client host rejected: cannot find your reverse hostname' } }));
check('no retry: greylisting (needs minutes, not a fresh machine)', !shouldRetryOnFreshRunner({ debug: { greylisted_or_temp: 451, rcpt_reply: '451 4.7.1 Greylisted, try again later' } }));
check('no retry: DNS failure', !shouldRetryOnFreshRunner({ debug: { connect_error: 'dns_ENOTFOUND' } }));
const [rUnknown, rSafe] = await mapProbeResults([
  { input: 'a@blk.test', is_reachable: 'unknown', syntax: { domain: 'blk.test', is_valid_syntax: true }, debug: { rcpt_reply: '554 blocked using zen.spamhaus.org' } },
  { input: 'b@ok.test', is_reachable: 'safe', syntax: { domain: 'ok.test', is_valid_syntax: true }, debug: { rcpt_reply: '250 2.1.5 OK' } },
]);
const greet = { input: 'h@x.test', is_reachable: 'unknown', syntax: { domain: 'x.test', is_valid_syntax: true }, debug: { connect_error: 'helo_550', rcpt_reply: '550 5.7.1 Client host [1.2.3.4] blocked using zen.spamhaus.org' } };
check('greeting refusal: evidence quotes the server, not just a code', /blocked using zen\.spamhaus\.org/.test(buildEvidence(greet)) && !/helo_550/.test(buildEvidence(greet)), buildEvidence(greet));
check('greeting refusal by a blocklist -> instant second try', shouldRetryOnFreshRunner(greet));
check('mapped UNKNOWN carries retryNow', rUnknown.retryNow === true && rSafe.retryNow === false);

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
