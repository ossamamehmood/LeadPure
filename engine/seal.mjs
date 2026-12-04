// Runner-side sealing (v1.7). Twin of api/_lib/seal.ts: same format, same key labels.
//
// A check run never holds the master key. It asks the LeadPure API for the keys it
// needs (one per request id, plus the re-check queue key), proving who it is with the
// GitHub Actions OIDC token of this run (workflow needs `permissions: id-token: write`).
// The API only answers this repository's own workflows on main. Keys are masked in the
// log and cached for the rest of the job in $RUNNER_TEMP (mode 600).
//
// CLI:
//   node engine/seal.mjs open-input <out.txt>        EMAILS_INPUT (sealed or plain) -> file;
//                                                     prints "sealed" or "plain"
//   node engine/seal.mjs write-result <in> <out> <requestId> <sealed:1|0>
//   node engine/seal.mjs seal-text <requestId> <in.txt>   prints sealed text (for dispatch)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SEAL_PREFIX = 'lp1:';
export const QUEUE_LABEL = 'queue';
export const requestLabel = (id) => `req:${id}`;
const AUDIENCE = 'leadpure-seal';
const ENDPOINT = process.env.LEADPURE_SEAL_ENDPOINT || 'https://leadpureai.vercel.app/api/check?mode=seal-keys';

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export function sealText(key, plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return SEAL_PREFIX + b64url(Buffer.concat([iv, cipher.getAuthTag(), ct]));
}
export function openText(key, sealed) {
  if (!String(sealed).startsWith(SEAL_PREFIX)) throw new Error('not sealed');
  const raw = fromB64url(String(sealed).slice(SEAL_PREFIX.length));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
export const isSealedWrapper = (v) => !!v && typeof v === 'object' && v.lpSealed === 1 && typeof v.data === 'string';
export const wrap = (key, obj) => ({ lpSealed: 1, data: sealText(key, JSON.stringify(obj)) });

// ---- key fetching ----------------------------------------------------------------
const cachePath = () => path.join(process.env.RUNNER_TEMP || '/tmp', 'lp-seal-keys.json');
let memo = null;
function loadCache() {
  if (memo) return memo;
  try { memo = JSON.parse(fs.readFileSync(cachePath(), 'utf8')); } catch { memo = {}; }
  return memo;
}
function saveCache() {
  fs.writeFileSync(cachePath(), JSON.stringify(memo), { mode: 0o600 });
}

// Test hook: tests set globalThis.__LP_SEAL_KEYS__ = { label: Buffer }.
export async function getKeys(labels) {
  if (globalThis.__LP_SEAL_KEYS__) {
    return Object.fromEntries(labels.map((l) => [l, globalThis.__LP_SEAL_KEYS__[l] || null]));
  }
  const cache = loadCache();
  const missing = labels.filter((l) => !cache[l]);
  if (missing.length) {
    const reqUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
    const reqTok = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
    if (!reqUrl || !reqTok) throw new Error('no OIDC token available (workflow needs permissions: id-token: write)');
    const oidc = await fetch(`${reqUrl}&audience=${AUDIENCE}`, { headers: { Authorization: `Bearer ${reqTok}` } });
    if (!oidc.ok) throw new Error(`OIDC token request failed (${oidc.status})`);
    const { value } = await oidc.json();
    const ids = missing.filter((l) => l.startsWith('req:')).map((l) => l.slice(4));
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { Authorization: `Bearer ${value}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids, queue: missing.includes(QUEUE_LABEL) }),
        });
        if (res.status === 503) throw Object.assign(new Error('sealing is not enabled on the API'), { disabled: true });
        if (!res.ok) {
          // The API's reason (e.g. "token refused: wrong repository") holds no secret.
          const why = (await res.text().catch(() => '')).slice(0, 200);
          throw new Error(`seal key request failed (${res.status}) ${why}`);
        }
        const data = await res.json();
        for (const [id, k] of Object.entries(data.keys || {})) cache[requestLabel(id)] = k;
        if (data.queue) cache[QUEUE_LABEL] = data.queue;
        // Workflow commands are read from stderr too; stdout stays reserved for CLI results
        // (open-input's mode, seal-text's sealed block).
        for (const l of missing) if (cache[l]) process.stderr.write(`::add-mask::${cache[l]}\n`);
        saveCache();
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (err.disabled) break;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    if (lastErr) throw lastErr;
  }
  return Object.fromEntries(labels.map((l) => [l, cache[l] ? Buffer.from(cache[l], 'base64') : null]));
}
export async function getKey(label) {
  const k = (await getKeys([label]))[label];
  if (!k) throw new Error(`no key for ${label}`);
  return k;
}

// ---- stored JSON helpers (used by recheck-queue.mjs) -----------------------------
/** Read a stored JSON file. Returns { value, sealed }. Missing/unreadable -> { value: fallback }. */
export async function readStore(filePath, label, fallback = null) {
  let parsed;
  try {
    if (!fs.existsSync(filePath)) return { value: fallback, sealed: false };
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch { return { value: fallback, sealed: false }; }
  if (!isSealedWrapper(parsed)) return { value: parsed, sealed: false };
  // A sealed file that cannot be opened must stop the job: never overwrite it.
  const key = await getKey(label);
  return { value: JSON.parse(openText(key, parsed.data)), sealed: true };
}
export async function writeStore(filePath, obj, label, sealed) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const body = sealed ? wrap(await getKey(label), obj) : obj;
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(body, null, sealed ? 0 : 2));
  fs.renameSync(tmp, filePath);
}

// ---- CLI ---------------------------------------------------------------------------
async function cli() {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === 'open-input') {
    const input = String(process.env.EMAILS_INPUT || '');
    const requestId = String(process.env.REQUEST_ID || '');
    if (input.trim().startsWith(SEAL_PREFIX)) {
      const key = await getKey(requestLabel(requestId));
      fs.writeFileSync(a[0], openText(key, input.trim()) + '\n');
      console.log('sealed');
    } else {
      fs.writeFileSync(a[0], input + '\n');
      console.log('plain');
    }
  } else if (cmd === 'write-result') {
    const [inFile, outFile, requestId, sealedFlag] = a;
    const obj = JSON.parse(fs.readFileSync(inFile, 'utf8'));
    await writeStore(outFile, obj, requestLabel(requestId), sealedFlag === '1');
  } else if (cmd === 'seal-text') {
    const [requestId, inFile] = a;
    process.stdout.write(sealText(await getKey(requestLabel(requestId)), fs.readFileSync(inFile, 'utf8').trim()));
  } else {
    console.error('usage: seal.mjs open-input <out> | write-result <in> <out> <requestId> <0|1> | seal-text <requestId> <in>');
    process.exit(2);
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  cli().catch((e) => { console.error(`seal: ${e.message}`); process.exit(1); });
}
