// Abuse protection for POST /api/check. Files under api/_lib are not deployed as
// routes (Vercel skips paths that start with "_").
//
// Three layers, all free:
//  1. Origin allowlist: browsers always send Origin on POST; only LeadPure's own
//     site and its preview deployments may start checks. (Scripts can forge the
//     header, so this is a speed bump, not the main control.)
//  2. Per-IP rate limit on NEW scans (single checks and bulk starts). In-memory per
//     serverless instance: best effort, resets on cold start.
//  3. Global capacity cap: counts queued + running probe workflow runs on GitHub and
//     refuses new scans above the cap, so nobody can flood the owner's account.

const DEFAULT_ALLOWED_HOSTS = [
  /^leadpureai\.vercel\.app$/i,
  /^leadpure(-[a-z0-9-]+)?-ossamamehmoods-projects\.vercel\.app$/i,
  /^localhost(:\d+)?$/i,
  /^127\.0\.0\.1(:\d+)?$/i,
];

export function isAllowedOrigin(originHeader: string | undefined, extraHostsCsv = process.env.LEADPURE_ALLOWED_HOSTS || ''): boolean {
  if (!originHeader) return false;
  let host = '';
  try { host = new URL(originHeader).host; } catch { return false; }
  const extra = extraHostsCsv.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return DEFAULT_ALLOWED_HOSTS.some((re) => re.test(host)) || extra.includes(host.toLowerCase());
}

const WINDOW_MS = 10 * 60 * 1000;
export const MAX_NEW_SCANS_PER_IP = Number(process.env.LEADPURE_MAX_SCANS_PER_IP || 30);
const hits = new Map<string, number[]>();

export function clientIp(req: any): string {
  const fwd = String(req.headers?.['x-forwarded-for'] || '');
  return (fwd.split(',')[0] || req.socket?.remoteAddress || 'unknown').trim();
}

export function takeRateToken(ip: string, nowMs = Date.now()): { ok: boolean; retryAfterSec: number } {
  const list = (hits.get(ip) || []).filter((t) => nowMs - t < WINDOW_MS);
  if (list.length >= MAX_NEW_SCANS_PER_IP) {
    hits.set(ip, list);
    return { ok: false, retryAfterSec: Math.ceil((WINDOW_MS - (nowMs - list[0])) / 1000) };
  }
  list.push(nowMs);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear(); // bound memory
  return { ok: true, retryAfterSec: 0 };
}

export const MAX_ACTIVE_RUNS = Number(process.env.LEADPURE_MAX_ACTIVE_RUNS || 40);

export async function activeProbeRuns(repoOwner: string, repoName: string, workflowFile: string, token: string): Promise<number | null> {
  try {
    let total = 0;
    for (const status of ['queued', 'in_progress']) {
      const r = await fetch(
        `https://api.github.com/repos/${repoOwner}/${repoName}/actions/workflows/${workflowFile}/runs?status=${status}&per_page=1`,
        { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'LeadPure-Guard' } }
      );
      if (!r.ok) return null;
      const j: any = await r.json();
      total += Number(j?.total_count || 0);
    }
    return total;
  } catch {
    return null;
  }
}
