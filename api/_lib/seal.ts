// Sealed storage for checked addresses (v1.7).
//
// The LeadPure repository is public, so anything written to the `results` branch or
// passed as a workflow input is public. When LEADPURE_SEAL_KEY is set (Vercel env,
// 32 random bytes, base64), the API seals:
//   - the email list it sends to a check run (workflow input `emails`),
// and runners seal everything they write (result files, re-check queue, batches).
//
// Format: "lp1:" + base64url(iv[12] | tag[16] | AES-256-GCM ciphertext).
// Stored files are JSON wrappers: { "lpSealed": 1, "data": "lp1:..." }.
// Keys never leave Vercel except as per-request keys handed to this repository's own
// workflows on `main`, which prove who they are with a GitHub Actions OIDC token:
//   key(requestId) = HMAC-SHA256(master, "req:" + requestId)
//   key(queue)     = HMAC-SHA256(master, "queue")
// No secret is stored in GitHub. Removing LEADPURE_SEAL_KEY turns sealing off again
// (new runs are written in plain JSON; already sealed files can no longer be opened).
//
// engine/seal.mjs is the runner-side twin of this file; tests/api.test.ts checks that
// both produce and open the same format.
import crypto from 'crypto';

export const SEAL_PREFIX = 'lp1:';
export const OIDC_AUDIENCE = 'leadpure-seal';
const GITHUB_OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
const GITHUB_OIDC_JWKS = `${GITHUB_OIDC_ISSUER}/.well-known/jwks`;
// Only these workflows, on main, may receive keys.
const ALLOWED_WORKFLOWS = ['leadpure-check.yml', 'recheck-queue.yml'];

const b64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export function masterKey(env: Record<string, string | undefined> = process.env): Buffer | null {
  const raw = env.LEADPURE_SEAL_KEY;
  if (!raw) return null;
  const buf = Buffer.from(raw, 'base64');
  return buf.length >= 32 ? buf : null;
}

export function deriveKey(master: Buffer, label: string): Buffer {
  return crypto.createHmac('sha256', master).update(label).digest();
}
export const requestLabel = (requestId: string) => `req:${requestId}`;
export const QUEUE_LABEL = 'queue';

export function sealText(key: Buffer, plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return SEAL_PREFIX + b64url(Buffer.concat([iv, cipher.getAuthTag(), ct]));
}

export function openText(key: Buffer, sealed: string): string {
  if (!sealed.startsWith(SEAL_PREFIX)) throw new Error('not sealed');
  const raw = fromB64url(sealed.slice(SEAL_PREFIX.length));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

export const isSealedWrapper = (v: any) => !!v && typeof v === 'object' && v.lpSealed === 1 && typeof v.data === 'string';

/** Open a stored JSON value that may be a sealed wrapper. Plain values pass through. */
export function openStored(value: any, label: string, master: Buffer | null): any {
  if (!isSealedWrapper(value)) return value;
  if (!master) throw new Error('sealed file but LEADPURE_SEAL_KEY is not set');
  return JSON.parse(openText(deriveKey(master, label), value.data));
}

// ---------------------------------------------------------------------------
// GitHub Actions OIDC verification (RS256, no dependencies).
// ---------------------------------------------------------------------------
let jwksCache: { at: number; keys: any[] } | null = null;
async function defaultJwks(): Promise<any[]> {
  if (jwksCache && Date.now() - jwksCache.at < 60 * 60 * 1000) return jwksCache.keys;
  const res = await fetch(GITHUB_OIDC_JWKS);
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  const data: any = await res.json();
  jwksCache = { at: Date.now(), keys: Array.isArray(data?.keys) ? data.keys : [] };
  return jwksCache.keys;
}

export type OidcCheck = { ok: true; claims: any } | { ok: false; reason: string };

export async function verifyGithubOidc(
  jwt: string,
  opts: { repository: string; nowMs?: number; getJwks?: () => Promise<any[]> }
): Promise<OidcCheck> {
  const parts = String(jwt || '').split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed token' };
  let header: any; let claims: any;
  try {
    header = JSON.parse(fromB64url(parts[0]).toString('utf8'));
    claims = JSON.parse(fromB64url(parts[1]).toString('utf8'));
  } catch { return { ok: false, reason: 'unreadable token' }; }
  if (header.alg !== 'RS256') return { ok: false, reason: 'unexpected algorithm' };
  const keys = await (opts.getJwks || defaultJwks)();
  const jwk = keys.find((k: any) => k.kid === header.kid);
  if (!jwk) return { ok: false, reason: 'unknown signing key' };
  const pub = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const valid = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), pub, fromB64url(parts[2]));
  if (!valid) return { ok: false, reason: 'bad signature' };

  const now = Math.floor((opts.nowMs ?? Date.now()) / 1000);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const repo = String(opts.repository).toLowerCase();
  if (claims.iss !== GITHUB_OIDC_ISSUER) return { ok: false, reason: 'wrong issuer' };
  if (!aud.includes(OIDC_AUDIENCE)) return { ok: false, reason: 'wrong audience' };
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) return { ok: false, reason: 'expired' };
  if (typeof claims.nbf === 'number' && claims.nbf > now + 60) return { ok: false, reason: 'not yet valid' };
  if (String(claims.repository || '').toLowerCase() !== repo) return { ok: false, reason: 'wrong repository' };
  if (claims.ref !== 'refs/heads/main') return { ok: false, reason: 'not main' };
  const wfRef = String(claims.job_workflow_ref || '').toLowerCase();
  const allowed = ALLOWED_WORKFLOWS.some((wf) => wfRef === `${repo}/.github/workflows/${wf}@refs/heads/main`);
  if (!allowed) return { ok: false, reason: 'workflow not allowed' };
  if (claims.event_name && !['workflow_dispatch', 'schedule'].includes(claims.event_name)) {
    return { ok: false, reason: 'event not allowed' };
  }
  return { ok: true, claims };
}
