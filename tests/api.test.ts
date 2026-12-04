// Offline tests for the API layer: abuse guard and evidence line.
// Run: npx tsx tests/api.test.ts
import { isAllowedOrigin, takeRateToken, MAX_NEW_SCANS_PER_IP } from '../api/_lib/guard.js';
import { buildEvidence } from '../api/check.js';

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

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
