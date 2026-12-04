import fs from 'node:fs';
import path from 'node:path';
import { getKeys, openText, wrap, isSealedWrapper, QUEUE_LABEL, requestLabel } from './seal.mjs';

// v1.6: three re-checks instead of two. The first one depends on WHY the address was
// UNKNOWN: a blocklist refusal of the runner's IP (Spamhaus, Cloudmark...) is retried
// after ~10 min, because the next run gets a different runner and IP; greylisting after
// ~30 min; anything else after ~1 h (v1.9 shortens these, see below). Then ~6 h and ~24 h.
// Evidence (docs/COMPARISON_REPORT.md): blocklist refusals changed from runner to runner
// and cleared on a fresh one; refusals of EVERY GitHub runner (IONOS/Cloudfilter banner
// 554, GoDaddy/Titan "no reverse DNS") cleared on 0 of 21 addresses across two fresh
// runners, so those keep the normal schedule instead of spending a fast re-check.
// v1.9 (live re-checks): people check a list once and leave, so the first re-check has to
// land while the page is still open. Greylisting servers usually accept a retry after ~5
// min (postgrey's default is 300 s), so ~8 min; anything else ~15 min instead of ~1 h.
// The ~6 h and ~24 h attempts are unchanged for servers that stay temporarily unavailable.
export const FIRST_RECHECK_DELAY_MS = 15 * 60 * 1000; // ~15 min (default first re-check)
export const FAST_RECHECK_DELAY_MS = 10 * 60 * 1000; // ~10 min (runner IP refused)
export const GREYLIST_RECHECK_DELAY_MS = 8 * 60 * 1000; // ~8 min (greylisting)
export const MIDDLE_RECHECK_DELAY_MS = 6 * 60 * 60 * 1000; // ~6 hours
export const SECOND_RECHECK_DELAY_MS = 24 * 60 * 60 * 1000; // ~24 hours (final re-check)
export const MAX_RECHECK_ATTEMPTS = 3;
// Minimum gap between an attempt that ran and the next one, so a stalled queue never
// burns several attempts back to back on the same runner conditions.
export const MIN_GAP_AFTER_ATTEMPT_MS = [0, 4 * 60 * 60 * 1000, 12 * 60 * 60 * 1000];

const RUNNER_IP_BLOCKLISTED_PATTERN = /spamhaus|cloudmark|blocked using|blocklist|blacklist|dnsbl|\bSBL\b|\bRBL\b|barracuda|dynamic reputation/i;
export function firstRecheckDelayMs(probeItem) {
  const dbg = (probeItem && probeItem.debug) || {};
  const text = [dbg.rcpt_reply, dbg.confirm_reply, dbg.control_reply, dbg.connect_error].filter(Boolean).join(' | ');
  if (RUNNER_IP_BLOCKLISTED_PATTERN.test(text)) return FAST_RECHECK_DELAY_MS;
  if (dbg.greylisted_or_temp || /greylist|graylist/i.test(text)) return GREYLIST_RECHECK_DELAY_MS;
  return FIRST_RECHECK_DELAY_MS;
}
// v1.9: how long one drain started by a finished run should wait so that every UNKNOWN of
// that run is due when it runs (latest first delay + 1 min). 0 when there is no UNKNOWN.
// The recheck-queue workflow accepts waits up to 20 min. Never throws.
export function recheckKickWaitMinutes(probeResults) {
  if (!Array.isArray(probeResults)) return 0;
  let maxMs = 0;
  for (const r of probeResults) {
    if (String(r?.is_reachable || '').toLowerCase() !== 'unknown') continue;
    maxMs = Math.max(maxMs, firstRecheckDelayMs(r));
  }
  if (maxMs === 0) return 0;
  return Math.min(20, Math.ceil(maxMs / 60000) + 1);
}
export const MAX_DRAIN_BATCH_SIZE = 25;
export const DISPATCH_LEASE_MS = 20 * 60 * 1000;
export const QUEUE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export const QUEUE_RELATIVE_PATH = path.join('recheck-queue', 'queue.json');
export const BATCHES_RELATIVE_DIR = path.join('recheck-queue', 'batches');

// v1.7 sealed storage. Files on the public results branch may be sealed wrappers
// ({ lpSealed: 1, data: "lp1:..." }, see engine/seal.mjs). The CLI loads the keys it
// needs into this keyring before running the (synchronous) queue logic.
//   queue.json, batches/*            -> key "queue"
//   results/<requestId>[/chunk-N]    -> key "req:<requestId>"
// A sealed file is always written back sealed. With sealMode on, plain files are
// sealed when rewritten (this is how existing plain files migrate).
const keyring = new Map();
const sealedPaths = new Set();
let sealMode = false;
export function setSealing({ keys = {}, mode = false } = {}) {
  keyring.clear();
  for (const [label, key] of Object.entries(keys)) if (key) keyring.set(label, key);
  sealedPaths.clear();
  sealMode = !!mode;
}

export function peekSealed(filePath) {
  try {
    return isSealedWrapper(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch {
    return false;
  }
}

export function readJsonSafe(filePath, fallback = null, label = null) {
  let parsed;
  try {
    if (!fs.existsSync(filePath)) return fallback;
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
  if (!isSealedWrapper(parsed)) return parsed;
  // Never fall back for a sealed file: the caller would overwrite it with an empty value.
  const key = label ? keyring.get(label) : null;
  if (!key) throw new Error(`sealed file ${path.basename(filePath)} but no key loaded`);
  sealedPaths.add(path.resolve(filePath));
  return JSON.parse(openText(key, parsed.data));
}

export function writeJsonAtomic(filePath, obj, label = null) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let body = obj;
  if (label && (sealMode || sealedPaths.has(path.resolve(filePath)))) {
    const key = keyring.get(label);
    if (!key) throw new Error(`refusing to write ${path.basename(filePath)} unsealed: no key loaded`);
    body = wrap(key, obj);
  }
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(body, null, body === obj ? 2 : 0));
  fs.renameSync(tmp, filePath);
}

export function normalizeQueue(raw, nowMs = Date.now()) {
  const base = raw && typeof raw === 'object' ? raw : {};
  const rawItems = Array.isArray(base.items) ? base.items : [];
  const items = rawItems.filter((item) => {
    if (!item || !item.email || !item.scanId) return false;
    if (item.status === 'pending') return true;
    const refMs = Date.parse(item.resolvedAt || item.updatedAt || item.createdAt || '');
    if (!Number.isFinite(refMs)) return true;
    return nowMs - refMs <= QUEUE_RETENTION_MS;
  });
  return {
    version: 1,
    updatedAt: base.updatedAt || new Date(nowMs).toISOString(),
    items
  };
}

function getScanRefKey(requestId, chunkIndex) {
  const chunkStr = chunkIndex !== null && chunkIndex !== undefined && chunkIndex !== '' ? String(chunkIndex) : 'single';
  return `${requestId}::${chunkStr}`;
}

export function extractUnknownReason(probeItem) {
  if (!probeItem || typeof probeItem !== 'object') return 'Mail server unreachable or probe inconclusive';
  const dbg = probeItem.debug || {};
  if (dbg.greylisted_or_temp || dbg.greylist_retries?.final_reply) {
    return String(dbg.greylist_retries?.final_reply || dbg.rcpt_reply || `Temporary deferral (${dbg.greylisted_or_temp || '4xx'})`);
  }
  if (dbg.policy_rejection) {
    return String(dbg.rcpt_reply || `Policy rejection (${dbg.policy_rejection.code || '5.7.x'})`);
  }
  if (dbg.identity_disagreement) {
    return String(dbg.confirm_reply || dbg.rcpt_reply || 'Conflicting mail server policy responses');
  }
  if (dbg.connect_error) return String(dbg.connect_error);
  return String(dbg.rcpt_reply || 'Inconclusive mail server reply');
}

/**
 * Enqueue UNKNOWN addresses from a completed probe run (single or bulk chunk).
 * - Deduplicates by exact (requestId, email).
 * - Attaches secondary scan references when the same email already has an active pending entry,
 *   preventing duplicate probe dispatches between overlapping bulk and single checks.
 * - Never enqueues SAFE / RISKY / INVALID results.
 */
export function enqueueUnknowns(queueRaw, { requestId, chunkIndex = null, results = [], nowMs = Date.now() }) {
  const queue = normalizeQueue(queueRaw, nowMs);
  const parsedChunk = chunkIndex !== null && chunkIndex !== undefined && String(chunkIndex).trim() !== ''
    ? Number(chunkIndex)
    : null;
  const nowIso = new Date(nowMs).toISOString();
  const middleAt = new Date(nowMs + MIDDLE_RECHECK_DELAY_MS).toISOString();
  const secondAt = new Date(nowMs + SECOND_RECHECK_DELAY_MS).toISOString();

  let addedCount = 0;
  let linkedCount = 0;
  const seenEmailsInCall = new Set();

  for (const item of Array.isArray(results) ? results : []) {
    if (!item || String(item.is_reachable || '').toLowerCase() !== 'unknown') continue;
    const emailLower = String(item.input || '').trim().toLowerCase();
    if (!emailLower || !emailLower.includes('@') || seenEmailsInCall.has(emailLower)) continue;
    seenEmailsInCall.add(emailLower);

    // Check if this exact scan + email was already recorded (idempotent on push retries)
    const alreadyInThisScan = queue.items.find((entry) => {
      if (entry.email !== emailLower) return false;
      if (entry.scanId === requestId) return true;
      return Array.isArray(entry.scans) && entry.scans.some((s) => s.requestId === requestId);
    });
    if (alreadyInThisScan) continue;

    // If this address already has an active pending re-check entry from another scan, attach scan ref instead of double-queuing
    const activePendingSameEmail = queue.items.find(
      (entry) =>
        entry.email === emailLower &&
        entry.status === 'pending' &&
        Number(entry.attempts || 0) < Number(entry.maxAttempts || MAX_RECHECK_ATTEMPTS)
    );
    if (activePendingSameEmail) {
      if (!Array.isArray(activePendingSameEmail.scans)) {
        activePendingSameEmail.scans = [{ requestId: activePendingSameEmail.scanId, chunkIndex: activePendingSameEmail.chunkIndex }];
      }
      const existingRefs = new Set(activePendingSameEmail.scans.map((s) => getScanRefKey(s.requestId, s.chunkIndex)));
      if (!existingRefs.has(getScanRefKey(requestId, parsedChunk))) {
        activePendingSameEmail.scans.push({ requestId, chunkIndex: parsedChunk });
        activePendingSameEmail.updatedAt = nowIso;
        linkedCount++;
      }
      continue;
    }

    const firstAt = new Date(nowMs + firstRecheckDelayMs(item)).toISOString();
    queue.items.push({
      id: `${requestId}::${emailLower}`,
      email: emailLower,
      scanId: requestId,
      chunkIndex: parsedChunk,
      scans: [{ requestId, chunkIndex: parsedChunk }],
      status: 'pending',
      attempts: 0,
      maxAttempts: MAX_RECHECK_ATTEMPTS,
      createdAt: nowIso,
      updatedAt: nowIso,
      scheduledFor: [firstAt, middleAt, secondAt],
      nextAttemptAt: firstAt,
      dispatchedAt: null,
      pendingBatchId: null,
      resolvedAt: null,
      resolvedVerdict: null,
      lastReason: extractUnknownReason(item),
      history: []
    });
    addedCount++;
  }

  queue.updatedAt = nowIso;
  return { queue, addedCount, linkedCount };
}

export function getEntryDueMs(entry) {
  const attemptIdx = Number(entry?.attempts ?? 0);
  const scheduledFallback = Array.isArray(entry?.scheduledFor)
    ? (entry.scheduledFor[attemptIdx] ?? entry.scheduledFor[0])
    : entry?.scheduledFor;
  const dueValue = entry?.nextAttemptAt ?? scheduledFallback ?? 0;
  if (typeof dueValue === 'number') return Number.isFinite(dueValue) ? dueValue : NaN;
  const ms = Date.parse(String(dueValue));
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * Selects up to MAX_DRAIN_BATCH_SIZE (<= 25) due pending UNKNOWN items and acquires a dispatch lease.
 */
export function selectDueBatch(queueRaw, { batchId, limit = MAX_DRAIN_BATCH_SIZE, nowMs = Date.now(), forceDue = false, targetScanId = '', preferScanId = '' } = {}) {
  const queue = normalizeQueue(queueRaw, nowMs);
  const cappedLimit = Math.min(MAX_DRAIN_BATCH_SIZE, Math.max(1, Number(limit) || MAX_DRAIN_BATCH_SIZE));
  const nowIso = new Date(nowMs).toISOString();
  const scanFilter = String(targetScanId || '').trim();

  const candidates = queue.items.filter((entry) => {
    if (entry.status !== 'pending') return false;
    const attempts = Number(entry.attempts || 0);
    const maxAttempts = Math.min(MAX_RECHECK_ATTEMPTS, Number(entry.maxAttempts || MAX_RECHECK_ATTEMPTS));
    if (attempts >= maxAttempts) return false;

    if (entry.dispatchedAt) {
      const leaseMs = Date.parse(entry.dispatchedAt);
      if (Number.isFinite(leaseMs) && nowMs - leaseMs < DISPATCH_LEASE_MS) return false;
    }

    if (scanFilter) {
      const matchesScan =
        entry.scanId === scanFilter ||
        (Array.isArray(entry.scans) && entry.scans.some((s) => s.requestId === scanFilter));
      if (!matchesScan) return false;
    }

    if (forceDue) return true;
    const dueMs = getEntryDueMs(entry);
    return Number.isFinite(dueMs) && dueMs <= nowMs;
  });

  // v1.9: the drain a finished check starts for itself takes that check's addresses first
  // (the person is waiting on the page), then fills the batch with older due items.
  const prefer = String(preferScanId || '').trim();
  const isPreferred = (entry) => !!prefer && (entry.scanId === prefer ||
    (Array.isArray(entry.scans) && entry.scans.some((s) => s.requestId === prefer)));
  // Oldest due items first (after the preferred scan)
  candidates.sort((a, b) => {
    const pa = isPreferred(a) ? 0 : 1;
    const pb = isPreferred(b) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const aMs = getEntryDueMs(a);
    const bMs = getEntryDueMs(b);
    return (Number.isFinite(aMs) ? aMs : 0) - (Number.isFinite(bMs) ? bMs : 0);
  });

  const selectedItems = [];
  const selectedEmails = [];
  const seenEmails = new Set();

  for (const entry of candidates) {
    if (selectedEmails.length >= cappedLimit) break;
    if (seenEmails.has(entry.email)) continue;
    seenEmails.add(entry.email);
    entry.dispatchedAt = nowIso;
    entry.pendingBatchId = batchId;
    entry.updatedAt = nowIso;
    selectedItems.push(entry);
    selectedEmails.push(entry.email);
  }

  queue.updatedAt = nowIso;
  return {
    queue,
    stats: {
      itemsLoaded: queue.items.length,
      itemsDue: candidates.length,
      itemsSelected: selectedEmails.length
    },
    batch: {
      batchId,
      createdAt: nowIso,
      emails: selectedEmails,
      itemIds: selectedItems.map((i) => i.id)
    }
  };
}

function getScanResultFilePath(repoDir, scanRef) {
  const { requestId, chunkIndex } = scanRef;
  if (chunkIndex !== null && chunkIndex !== undefined && String(chunkIndex).trim() !== '') {
    return path.join(repoDir, 'results', requestId, `chunk-${chunkIndex}.json`);
  }
  return path.join(repoDir, 'results', `${requestId}.json`);
}

function toCanonicalVerdict(isReachable) {
  const v = String(isReachable || 'unknown').toLowerCase();
  if (v === 'safe') return 'SAFE';
  if (v === 'risky') return 'RISKY';
  if (v === 'invalid') return 'INVALID';
  return 'UNKNOWN';
}

/**
 * Applies probe results from a completed re-check batch back into queue.json and updates
 * all linked stored scan files in place on the results branch.
 */
export function applyBatchResults(queueRaw, { repoDir, batchId, probeResults = [], nowMs = Date.now() }) {
  const queue = normalizeQueue(queueRaw, nowMs);
  const nowIso = new Date(nowMs).toISOString();

  const resultByEmail = new Map();
  for (const r of Array.isArray(probeResults) ? probeResults : []) {
    const em = String(r?.input || '').trim().toLowerCase();
    if (em) resultByEmail.set(em, r);
  }

  const batchMetaPath = repoDir ? path.join(repoDir, BATCHES_RELATIVE_DIR, `${batchId}.json`) : null;
  const batchMeta = batchMetaPath ? readJsonSafe(batchMetaPath, null, QUEUE_LABEL) : null;
  const batchItemIds = new Set(Array.isArray(batchMeta?.itemIds) ? batchMeta.itemIds : []);

  let resolvedCount = 0;
  let updatedCount = 0;
  let exhaustedCount = 0;
  const dirtyFiles = new Map(); // filePath -> array

  const loadResultArray = (filePath, label) => {
    if (dirtyFiles.has(filePath)) return dirtyFiles.get(filePath).arr;
    const parsed = readJsonSafe(filePath, null, label);
    if (!parsed) return null;
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    dirtyFiles.set(filePath, { arr, label });
    return arr;
  };

  for (const entry of queue.items) {
    const belongsToBatch = entry.pendingBatchId === batchId || batchItemIds.has(entry.id);
    if (!belongsToBatch) continue;

    // Discipline: never exceed the entry's own attempt budget or mutate resolved/exhausted entries
    if (entry.status !== 'pending' || Number(entry.attempts || 0) >= Math.min(MAX_RECHECK_ATTEMPTS, Number(entry.maxAttempts || MAX_RECHECK_ATTEMPTS))) {
      entry.dispatchedAt = null;
      entry.pendingBatchId = null;
      continue;
    }

    const probeResult = resultByEmail.get(entry.email);
    if (!probeResult) {
      entry.dispatchedAt = null;
      entry.pendingBatchId = null;
      continue;
    }

    const verdict = toCanonicalVerdict(probeResult.is_reachable);
    const isResolved = verdict !== 'UNKNOWN';

    entry.attempts = Number(entry.attempts || 0) + 1;
    entry.dispatchedAt = null;
    entry.pendingBatchId = null;
    entry.updatedAt = nowIso;
    entry.lastReason = isResolved
      ? `Resolved as ${verdict} on automatic re-check #${entry.attempts}`
      : extractUnknownReason(probeResult);

    if (!Array.isArray(entry.history)) entry.history = [];
    entry.history.push({
      attempt: entry.attempts,
      checkedAt: nowIso,
      verdict,
      resolved: isResolved,
      recheckRequestId: batchId,
      reason: entry.lastReason
    });

    if (isResolved) {
      entry.status = 'resolved';
      entry.resolvedAt = nowIso;
      entry.resolvedVerdict = verdict;
      entry.nextAttemptAt = null;
      resolvedCount++;
    } else if (entry.attempts >= Math.min(MAX_RECHECK_ATTEMPTS, Number(entry.maxAttempts || MAX_RECHECK_ATTEMPTS))) {
      entry.status = 'exhausted';
      entry.nextAttemptAt = null;
      exhaustedCount++;
    } else {
      entry.status = 'pending';
      const budget = Math.min(MAX_RECHECK_ATTEMPTS, Number(entry.maxAttempts || MAX_RECHECK_ATTEMPTS));
      const createdMs = Date.parse(entry.createdAt || nowIso);
      // Legacy two-attempt entries: the remaining attempt is the ~24 h one.
      const isFinal = entry.attempts === budget - 1;
      const fallbackMs = createdMs + (isFinal ? SECOND_RECHECK_DELAY_MS : MIDDLE_RECHECK_DELAY_MS);
      const planned = Array.isArray(entry.scheduledFor) ? entry.scheduledFor[entry.attempts] : null;
      const plannedMs = Date.parse(planned || '') || fallbackMs;
      // Never schedule the next attempt sooner than the minimum gap after the attempt that
      // actually ran (a stalled queue must not burn it immediately). The final attempt
      // keeps the v1.3 rule: at least 23 h after the previous one.
      const gapMs = isFinal ? (SECOND_RECHECK_DELAY_MS - FIRST_RECHECK_DELAY_MS) : (MIN_GAP_AFTER_ATTEMPT_MS[entry.attempts] || 0);
      entry.nextAttemptAt = new Date(Math.max(plannedMs, nowMs + gapMs)).toISOString();
    }
    updatedCount++;

    if (repoDir) {
      const scanRefs = Array.isArray(entry.scans) && entry.scans.length > 0
        ? entry.scans
        : [{ requestId: entry.scanId, chunkIndex: entry.chunkIndex }];

      for (const scanRef of scanRefs) {
        const targetPath = getScanResultFilePath(repoDir, scanRef);
        const arr = loadResultArray(targetPath, requestLabel(scanRef.requestId));
        if (!arr) continue;

        for (let i = 0; i < arr.length; i++) {
          const row = arr[i];
          if (String(row?.input || '').trim().toLowerCase() !== entry.email) continue;

          // Never downgrade an already definitive verdict in storage
          const prevReachable = String(row.is_reachable || 'unknown').toLowerCase();
          if (prevReachable !== 'unknown' && !row.recheck?.resolved) continue;

          const recheckMeta = {
            status: entry.status,
            attempts: entry.attempts,
            maxAttempts: entry.maxAttempts,
            resolved: isResolved,
            resolvedAt: entry.resolvedAt,
            initialVerdict: row.recheck?.initialVerdict || 'UNKNOWN',
            verdict,
            nextAttemptAt: entry.nextAttemptAt,
            lastCheckedAt: nowIso,
            recheckRequestId: batchId
          };

          if (isResolved) {
            arr[i] = {
              ...probeResult,
              input: row.input || probeResult.input,
              debug: {
                ...(probeResult.debug || {}),
                initial_verdict: 'unknown',
                resolved_on_recheck: true,
                recheck_resolved_at: nowIso,
                recheck_attempts: entry.attempts
              },
              recheck: recheckMeta
            };
          } else {
            arr[i] = {
              ...row,
              smtp: probeResult.smtp || row.smtp,
              mx: probeResult.mx || row.mx,
              debug: {
                ...(row.debug || {}),
                ...(probeResult.debug || {}),
                recheck_attempts: entry.attempts
              },
              recheck: recheckMeta
            };
          }
        }
      }
    }
  }

  if (repoDir) {
    for (const [filePath, { arr, label }] of dirtyFiles.entries()) {
      writeJsonAtomic(filePath, arr, label);
    }
  }

  queue.updatedAt = nowIso;
  return { queue, updatedCount, resolvedCount, exhaustedCount, updatedFileCount: dirtyFiles.size };
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        args[k] = 'true';
      } else {
        args[k] = next;
        i++;
      }
    }
  }
  return args;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]).endsWith('recheck-queue.mjs');
// Loads the keys a CLI command needs. Sealing is on when this run's input was sealed
// (LEADPURE_SEALED=1, set by run-ci-probe.sh) or the stored queue already is.
async function loadSealKeys(cmd, queuePath, repoDir, opts) {
  const mode = process.env.LEADPURE_SEALED === '1' || peekSealed(queuePath);
  const labels = new Set();
  if (mode) labels.add(QUEUE_LABEL);
  if (cmd === 'enqueue' && (mode || peekSealed(path.join(repoDir, 'results', `${opts['request-id']}.json`)))) {
    labels.add(requestLabel(opts['request-id']));
  }
  if (labels.size) setSealing({ keys: await getKeys([...labels]), mode });
  else setSealing({ mode: false });
  if (cmd === 'apply') {
    // Result files of every scan linked to this batch.
    const queue = readJsonSafe(queuePath, { items: [] }, QUEUE_LABEL);
    const batchMetaPath = path.join(repoDir, BATCHES_RELATIVE_DIR, `${opts.batch}.json`);
    const meta = readJsonSafe(batchMetaPath, null, QUEUE_LABEL);
    const metaIds = new Set(Array.isArray(meta?.itemIds) ? meta.itemIds : []);
    const files = [];
    for (const e of Array.isArray(queue?.items) ? queue.items : []) {
      if (e?.pendingBatchId !== opts.batch && !metaIds.has(e?.id)) continue;
      const refs = Array.isArray(e.scans) && e.scans.length ? e.scans : [{ requestId: e.scanId, chunkIndex: e.chunkIndex }];
      for (const r of refs) if (r?.requestId) files.push([r.requestId, getScanResultFilePath(repoDir, r)]);
    }
    const need = [...new Set(files.filter(([, f]) => mode || peekSealed(f)).map(([id]) => requestLabel(id)))]
      .filter((l) => !keyring.has(l));
    if (need.length) {
      const extra = await getKeys(need);
      setSealing({ keys: { ...Object.fromEntries(keyring), ...extra }, mode });
    }
  }
}

if (isCli) {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    await runCli(cmd, rest);
  } catch (err) {
    console.error(`recheck-queue ${cmd}: ${err.message}`);
    process.exit(1);
  }
}

async function runCli(cmd, rest) {
  const opts = parseCliArgs(rest);
  const repoDir = path.resolve(opts['repo-dir'] || '.');
  const queuePath = path.join(repoDir, QUEUE_RELATIVE_PATH);
  if (cmd === 'enqueue' || cmd === 'select' || cmd === 'apply') {
    await loadSealKeys(cmd, queuePath, repoDir, opts);
  }

  if (cmd === 'enqueue') {
    const requestId = opts['request-id'];
    const chunkIndex = opts['chunk-index'] || '';
    const resultsFile = opts.results;
    if (!requestId || !resultsFile) {
      console.error('usage: recheck-queue.mjs enqueue --request-id <id> [--chunk-index <n>] --results <result.json> [--repo-dir <dir>]');
      process.exit(2);
    }
    const probeResults = readJsonSafe(resultsFile, []);
    const currentQueue = readJsonSafe(queuePath, { version: 1, items: [] }, QUEUE_LABEL);
    const { queue, addedCount, linkedCount } = enqueueUnknowns(currentQueue, {
      requestId,
      chunkIndex,
      results: probeResults
    });
    if (addedCount > 0 || linkedCount > 0 || fs.existsSync(queuePath)) {
      writeJsonAtomic(queuePath, queue, QUEUE_LABEL);
    }
    console.log(`recheck-queue enqueue: added=${addedCount} linked=${linkedCount} total=${queue.items.length}`);
  } else if (cmd === 'fast-count') {
    // v1.6: how many UNKNOWNs in a finished run were blocklist refusals of the runner's
    // IP (worth a re-check from a fresh runner in ~10 min). Prints a number, never fails.
    const probeResults = readJsonSafe(opts.results, []);
    const n = (Array.isArray(probeResults) ? probeResults : []).filter((r) =>
      String(r?.is_reachable || '').toLowerCase() === 'unknown' && firstRecheckDelayMs(r) === FAST_RECHECK_DELAY_MS).length;
    console.log(String(n));
  } else if (cmd === 'kick-wait') {
    // v1.9: minutes the follow-up drain should wait (0 = no UNKNOWN, no drain). Never fails.
    console.log(String(recheckKickWaitMinutes(readJsonSafe(opts.results, []))));
  } else if (cmd === 'select') {
    const batchId = opts.batch;
    if (!batchId) {
      console.error('usage: recheck-queue.mjs select --batch <batchId> [--limit 25] [--force-due true] [--scan-id <id>] [--repo-dir <dir>] [--out-emails <file>]');
      process.exit(2);
    }
    const currentQueue = readJsonSafe(queuePath, { version: 1, items: [] }, QUEUE_LABEL);
    const { queue, stats, batch } = selectDueBatch(currentQueue, {
      batchId,
      limit: Number(opts.limit || MAX_DRAIN_BATCH_SIZE),
      forceDue: opts['force-due'] === 'true',
      targetScanId: opts['scan-id'] || '',
      preferScanId: opts['prefer-scan'] || ''
    });
    // v1.9: how many due items did not fit in this batch, so the drain can continue.
    if (opts['out-remaining']) {
      fs.writeFileSync(opts['out-remaining'], String(Math.max(0, stats.itemsDue - stats.itemsSelected)));
    }
    if (batch.emails.length > 0) {
      writeJsonAtomic(queuePath, queue, QUEUE_LABEL);
      writeJsonAtomic(path.join(repoDir, BATCHES_RELATIVE_DIR, `${batchId}.json`), batch, QUEUE_LABEL);
    }
    if (opts['out-emails']) {
      fs.writeFileSync(opts['out-emails'], batch.emails.join('\n'));
    }
    console.log(
      `items loaded = ${stats.itemsLoaded}, items due = ${stats.itemsDue}, items selected = ${stats.itemsSelected}`
    );
    console.log(`recheck-queue select: batch=${batchId} selected=${batch.emails.length}`);
  } else if (cmd === 'apply') {
    const batchId = opts.batch;
    const resultsFile = opts.results;
    if (!batchId || !resultsFile) {
      console.error('usage: recheck-queue.mjs apply --batch <batchId> --results <result.json> [--repo-dir <dir>]');
      process.exit(2);
    }
    const probeResults = readJsonSafe(resultsFile, []);
    const currentQueue = readJsonSafe(queuePath, { version: 1, items: [] }, QUEUE_LABEL);
    const summary = applyBatchResults(currentQueue, {
      repoDir,
      batchId,
      probeResults
    });
    writeJsonAtomic(queuePath, summary.queue, QUEUE_LABEL);
    if (fs.existsSync(resultsFile)) {
      writeJsonAtomic(path.join(repoDir, BATCHES_RELATIVE_DIR, `${batchId}-result.json`), probeResults, QUEUE_LABEL);
    }
    console.log(
      `recheck-queue apply: updated=${summary.updatedCount} resolved=${summary.resolvedCount} exhausted=${summary.exhaustedCount} files=${summary.updatedFileCount}`
    );
  } else {
    console.error('Unknown command. Expected enqueue | fast-count | kick-wait | select | apply');
    process.exit(2);
  }
}
