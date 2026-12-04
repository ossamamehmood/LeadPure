// Offline tests for v1.7 sealed storage.
// Run: npx tsx tests/seal.test.ts
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { execFileSync, execFile } from 'child_process';
import * as api from '../api/_lib/seal.js';
// @ts-ignore engine is plain ESM
import * as engMod from '../engine/seal.mjs';
const eng: any = engMod;
// @ts-ignore engine is plain ESM
import * as rqMod from '../engine/recheck-queue.mjs';
const rq: any = rqMod;

let fail = 0;
const check = (name: string, cond: boolean, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`);
  if (!cond) fail++;
};
const throws = (fn: () => unknown) => { try { fn(); return false; } catch { return true; } };

const master = crypto.randomBytes(32);
const env = { LEADPURE_SEAL_KEY: master.toString('base64') };
const kReq = api.deriveKey(master, api.requestLabel('scan_abc'));
const kQueue = api.deriveKey(master, api.QUEUE_LABEL);

// ---- format ---------------------------------------------------------------------
check('master key read from env', api.masterKey(env)?.equals(master) === true);
check('no env -> sealing off', api.masterKey({}) === null);
check('short key refused', api.masterKey({ LEADPURE_SEAL_KEY: 'c2hvcnQ=' }) === null);
const s1 = api.sealText(kReq, 'a@b.com\nc@d.com');
check('API seal -> engine open', eng.openText(kReq, s1) === 'a@b.com\nc@d.com');
const s2 = eng.sealText(kReq, 'x@y.com');
check('engine seal -> API open', api.openText(kReq, s2) === 'x@y.com');
check('sealed text hides the address', !s1.includes('a@b.com') && s1.startsWith('lp1:'));
check('same text seals differently each time', api.sealText(kReq, 'same') !== api.sealText(kReq, 'same'));
check('wrong key cannot open', throws(() => api.openText(kQueue, s1)));
const tampered = s1.slice(0, -3) + (s1.endsWith('A') ? 'BBB' : 'AAA');
check('tampered text cannot open', throws(() => api.openText(kReq, tampered)));
const wrapped = eng.wrap(kReq, [{ input: 'a@b.com', is_reachable: 'safe' }]);
check('stored wrapper opens on the API', api.openStored(wrapped, api.requestLabel('scan_abc'), master)[0].input === 'a@b.com');
check('plain stored JSON passes through', api.openStored([{ input: 'p@q.com' }], 'x', null)[0].input === 'p@q.com');
check('sealed file without key -> error, not empty', throws(() => api.openStored(wrapped, 'x', null)));

// ---- OIDC verification ------------------------------------------------------------
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: 'jwk' }) as any), kid: 'k1', alg: 'RS256', use: 'sig' };
const b64u = (o: any) => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const goodClaims = {
  iss: 'https://token.actions.githubusercontent.com', aud: 'leadpure-seal', exp: now + 300, nbf: now - 5,
  repository: 'ossamamehmood/LeadPure', ref: 'refs/heads/main', event_name: 'workflow_dispatch',
  job_workflow_ref: 'ossamamehmood/LeadPure/.github/workflows/leadpure-check.yml@refs/heads/main',
};
const sign = (claims: any, kid = 'k1', key = privateKey) => {
  const h = b64u({ alg: 'RS256', kid, typ: 'JWT' }); const p = b64u(claims);
  return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
};
const opts = { repository: 'ossamamehmood/LeadPure', getJwks: async () => [jwk] };
const v = async (claims: any, o: any = opts, kid?: string, key?: any) => api.verifyGithubOidc(sign(claims, kid, key), o);
const reason = (r: any) => (r.ok ? 'ok' : r.reason);

check('oidc: our check workflow on main accepted', (await v(goodClaims)).ok);
check('oidc: re-check drain on schedule accepted', (await v({ ...goodClaims, event_name: 'schedule', job_workflow_ref: 'ossamamehmood/LeadPure/.github/workflows/recheck-queue.yml@refs/heads/main' })).ok);
check('oidc: other workflow refused', reason(await v({ ...goodClaims, job_workflow_ref: 'ossamamehmood/LeadPure/.github/workflows/evil.yml@refs/heads/main' })) === 'workflow not allowed');
check('oidc: other branch refused', reason(await v({ ...goodClaims, ref: 'refs/heads/staging/x' })) === 'not main');
check('oidc: fork / other repo refused', reason(await v({ ...goodClaims, repository: 'someone/LeadPure' })) === 'wrong repository');
check('oidc: pull_request event refused', reason(await v({ ...goodClaims, event_name: 'pull_request' })) === 'event not allowed');
check('oidc: wrong audience refused', reason(await v({ ...goodClaims, aud: 'sts.amazonaws.com' })) === 'wrong audience');
check('oidc: expired refused', reason(await v({ ...goodClaims, exp: now - 600 })) === 'expired');
check('oidc: wrong issuer refused', reason(await v({ ...goodClaims, iss: 'https://evil.example' })) === 'wrong issuer');
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
check('oidc: forged signature refused', reason(await v(goodClaims, opts, 'k1', other)) === 'bad signature');
check('oidc: unknown key id refused', reason(await v(goodClaims, opts, 'k9')) === 'unknown signing key');
check('oidc: garbage refused', !(await api.verifyGithubOidc('not.a.jwt', opts)).ok);

// ---- re-check queue keeps sealed files sealed --------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-seal-'));
fs.mkdirSync(path.join(dir, 'results'), { recursive: true });
fs.mkdirSync(path.join(dir, 'recheck-queue', 'batches'), { recursive: true });
const scanFile = path.join(dir, 'results', 'scan_abc.json');
fs.writeFileSync(scanFile, JSON.stringify(eng.wrap(kReq, [{ input: 'u@slow.test', is_reachable: 'unknown', debug: {} }])));
rq.setSealing({ keys: { queue: kQueue, 'req:scan_abc': kReq }, mode: true });
let q = rq.enqueueUnknowns({ version: 1, items: [] }, {
  requestId: 'scan_abc', results: [{ input: 'u@slow.test', is_reachable: 'unknown', debug: { connect_error: 'timeout' } }],
}).queue;
const sel = rq.selectDueBatch(q, { batchId: 'recheck_1', forceDue: true });
const queuePath = path.join(dir, 'recheck-queue', 'queue.json');
rq.writeJsonAtomic(queuePath, sel.queue, 'queue');
check('queue written sealed', rq.peekSealed(queuePath) && !fs.readFileSync(queuePath, 'utf8').includes('u@slow.test'));
const back = rq.readJsonSafe(queuePath, null, 'queue');
check('sealed queue reads back', back.items[0].email === 'u@slow.test');
const out = rq.applyBatchResults(back, { repoDir: dir, batchId: 'recheck_1', probeResults: [{ input: 'u@slow.test', is_reachable: 'safe', debug: {} }] });
check('re-check resolves the address', out.resolvedCount === 1);
check('scan file stays sealed after re-check', rq.peekSealed(scanFile) && !fs.readFileSync(scanFile, 'utf8').includes('u@slow.test'));
check('scan file now says SAFE', api.openStored(JSON.parse(fs.readFileSync(scanFile, 'utf8')), 'req:scan_abc', master)[0].is_reachable === 'safe');
rq.setSealing({ mode: false });
check('sealed file without key -> error (never overwritten)', throws(() => rq.readJsonSafe(queuePath, { items: [] }, 'queue')));
rq.setSealing({ keys: { queue: kQueue }, mode: false });
const plainPath = path.join(dir, 'plain.json');
rq.writeJsonAtomic(plainPath, { a: 1 }, 'queue');
check('sealing off: plain files stay plain', !rq.peekSealed(plainPath));

// ---- runner end to end: OIDC token -> /api seal-keys -> open input, seal result -----
const server = http.createServer(async (req, res) => {
  if (req.url?.startsWith('/token')) {
    res.end(JSON.stringify({ value: sign(goodClaims) }));
    return;
  }
  let body = '';
  for await (const c of req) body += c;
  const jwt = String(req.headers.authorization || '').slice(7);
  const r = await api.verifyGithubOidc(jwt, opts);
  if (!r.ok) { res.statusCode = 403; res.end('{}'); return; }
  const { ids = [], queue } = JSON.parse(body || '{}');
  const keys: any = {};
  for (const id of ids) keys[id] = api.deriveKey(master, api.requestLabel(id)).toString('base64');
  res.end(JSON.stringify({ keys, ...(queue ? { queue: kQueue.toString('base64') } : {}) }));
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as any).port;
const runnerTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-runner-'));
const runEnv = {
  ...process.env, RUNNER_TEMP: runnerTemp, REQUEST_ID: 'scan_abc',
  ACTIONS_ID_TOKEN_REQUEST_URL: `http://127.0.0.1:${port}/token?x=1`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: 't',
  LEADPURE_SEAL_ENDPOINT: `http://127.0.0.1:${port}/api/check?mode=seal-keys`,
  EMAILS_INPUT: api.sealText(kReq, 'a@b.com\nc@d.com'),
};
let lastStderr = '';
const run = (args: string[], e = runEnv) => new Promise<string>((resolve, reject) =>
  execFile('node', ['engine/seal.mjs', ...args], { env: e }, (err, stdout, stderr) => { lastStderr = stderr; err ? reject(new Error(stderr)) : resolve(stdout); }));
const inFile = path.join(runnerTemp, 'emails.txt');
const mode = await run(['open-input', inFile]);
check('runner opens sealed input; stdout is exactly "sealed"', mode.trim() === 'sealed' && fs.readFileSync(inFile, 'utf8').trim() === 'a@b.com\nc@d.com');
check('runner masks the key in the log (stderr)', /::add-mask::/.test(lastStderr));
const plainMode = await run(['open-input', inFile], { ...runEnv, EMAILS_INPUT: 'z@z.com' });
check('plain input stays plain', plainMode.trim() === 'plain' && fs.readFileSync(inFile, 'utf8').trim() === 'z@z.com');
const resIn = path.join(runnerTemp, 'result.json');
const resOut = path.join(runnerTemp, 'out.json');
fs.writeFileSync(resIn, JSON.stringify([{ input: 'a@b.com', is_reachable: 'safe' }]));
await run(['write-result', resIn, resOut, 'scan_abc', '1']);
check('runner seals the result; API opens it', api.openStored(JSON.parse(fs.readFileSync(resOut, 'utf8')), 'req:scan_abc', master)[0].input === 'a@b.com');
await run(['write-result', resIn, resOut, 'scan_abc', '0']);
check('unsealed run writes plain result', JSON.parse(fs.readFileSync(resOut, 'utf8'))[0].input === 'a@b.com');
let refused = false;
try { await run(['open-input', inFile], { ...runEnv, RUNNER_TEMP: fs.mkdtempSync(path.join(os.tmpdir(), 'lp-r2-')), ACTIONS_ID_TOKEN_REQUEST_URL: '' }); } catch { refused = true; }
check('no OIDC token -> sealed input fails loudly', refused);
// seal-text output must be only the sealed block (it is written straight into a dispatch)
const stIn = path.join(runnerTemp, 'st.txt'); fs.writeFileSync(stIn, 'q@r.com');
const stOut = await run(['seal-text', 'recheck_9', stIn], { ...runEnv, RUNNER_TEMP: fs.mkdtempSync(path.join(os.tmpdir(), 'lp-st-')) });
check('seal-text prints only the sealed block', /^lp1:[A-Za-z0-9_-]+$/.test(stOut) && api.openText(api.deriveKey(master, 'req:recheck_9'), stOut) === 'q@r.com', stOut.slice(0, 40));
// re-check CLI on a sealed results branch: select then apply, keys fetched by OIDC
const rqRun = (args: string[], e: any = runEnv) => new Promise<string>((resolve, reject) =>
  execFile('node', ['engine/recheck-queue.mjs', ...args, '--repo-dir', dir], { env: e }, (err, stdout, stderr) => (err ? reject(new Error(stderr)) : resolve(stdout))));
fs.writeFileSync(scanFile, JSON.stringify(eng.wrap(kReq, [{ input: 'w@slow.test', is_reachable: 'unknown', debug: {} }])));
rq.setSealing({ keys: { queue: kQueue }, mode: true });
rq.writeJsonAtomic(queuePath, rq.enqueueUnknowns({ version: 1, items: [] }, { requestId: 'scan_abc', results: [{ input: 'w@slow.test', is_reachable: 'unknown', debug: {} }] }).queue, 'queue');
const cliTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-cli-'));
const cliEnv = { ...runEnv, RUNNER_TEMP: cliTemp, LEADPURE_SEALED: '0' };
const emailsOut = path.join(cliTemp, 'batch.txt');
await rqRun(['select', '--batch', 'recheck_2', '--force-due', 'true', '--out-emails', emailsOut], cliEnv);
check('CLI select opens the sealed queue', fs.readFileSync(emailsOut, 'utf8').trim() === 'w@slow.test');
const batchMeta = path.join(dir, 'recheck-queue', 'batches', 'recheck_2.json');
check('CLI select writes batch file sealed', rq.peekSealed(batchMeta) && rq.peekSealed(queuePath));
const probeOut = path.join(cliTemp, 'r.json');
fs.writeFileSync(probeOut, JSON.stringify([{ input: 'w@slow.test', is_reachable: 'invalid', debug: {} }]));
await rqRun(['apply', '--batch', 'recheck_2', '--results', probeOut], cliEnv);
check('CLI apply keeps scan file sealed and updated', rq.peekSealed(scanFile) &&
  api.openStored(JSON.parse(fs.readFileSync(scanFile, 'utf8')), 'req:scan_abc', master)[0].is_reachable === 'invalid');
check('CLI apply writes batch result sealed', rq.peekSealed(path.join(dir, 'recheck-queue', 'batches', 'recheck_2-result.json')));
server.close();
void execFileSync;

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
