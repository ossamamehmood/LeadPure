 // LeadPure own verification engine: probe.mjs v1.3.4
// Reacher's system, rebuilt as LeadPure's own code. Zero dependencies (Node 20 stdlib only).
// Pipeline per address: syntax -> MX -> SMTP RCPT probe across ALL MX candidates ->
// catch-all probe (random local part) -> safe / risky / invalid / unknown.
// v1.2 changes: (1) up to 2 full passes when the first ends in a connection failure,
// (2) greylist retry waits 30s, (3) forwarding-provider MX (ImprovMX / ForwardEmail /
// Cloudflare Email Routing) can never produce INVALID from an RCPT 5xx: the forwarder
// answers for the domain, not the real mailbox, so such results become unknown/risky with
// an explicit forwarding note instead of a false "mailbox does not exist".
// v1.3 changes: adds a 4-worker parallel pool in main() for 100-email chunks.
// v1.3.1 change: INVALID now requires an enhanced status code 5.1.x in the RCPT reply
// (5.1.1 = user unknown). Policy-style 5xx replies (5.7.x etc., common from Proofpoint
// PPE / PrivateEmail hosts rejecting the probe itself) become UNKNOWN, never INVALID.
// v1.3.2 changes: (1) the full RCPT reply line is always recorded in
// debug.rcpt_reply so every verdict carries its evidence; (2) a 5.1.x RCPT
// rejection is CONFIRMED with a second probe under an alternate sender
// identity (B: gmail.com) before INVALID is returned: Proofpoint PPE /
// PrivateEmail hosts reject the leadpure.ai sender identity at RCPT with
// 5.1.x codes for mailboxes that exist (Reacher, probing under a gmail.com
// identity, got 250 for all of them). If identity B is accepted, the mailbox
// exists and normal flow continues under B; if B is also 5.1.x-rejected,
// INVALID stands; any disagreement otherwise = UNKNOWN.
// Proven by test: larissa@suedemedspa.com, mandy@edenhealthrx.com,
// caroline@thefortlauderdalemedspa.com, kelly@kellylynnaesthetics.com.
// Usage: node engine/probe.mjs <emails.txt> <result.json>
// Output: JSON array, one Reacher-shaped object per input email.

import { promises as dns, Resolver as DnsResolver } from 'node:dns';
import net from 'node:net';
import fs from 'node:fs';

const FROM_EMAIL = 'verify@leadpure.ai';
const HELO_HOST = 'leadpure.ai';
const IDENTITY_A = { helo: HELO_HOST, from: FROM_EMAIL };
const IDENTITY_B = { helo: 'gmail.com', from: 'bssesessional@gmail.com' };
const ENGINE_VERSION = '1.3.4';
// A reply that rejects OUR sender identity (not the target mailbox), e.g. iCloud:
// "450 4.1.8 <verify@leadpure.ai>: Sender address rejected: Domain not found".
// Consumer mailbox providers Reacher never verifies over SMTP (it uses its headless
// method): their RCPT answers do not reliably distinguish live from dead inboxes.
const SMTP_UNVERIFIABLE_MX = [/\.olc\.protection\.outlook\.com\.?$/i, /\.yahoodns\.net\.?$/i];
const SENDER_REJECTED_PATTERN = /\b[45]\.1\.[78]\b|sender address rejected/i;
const CONNECT_TIMEOUT_MS = 20000;
const SESSION_TIMEOUT_MS = 45000;
const GREYLIST_RETRY_DELAYS_MS = [45000, 120000];
const SINGLE_RUN_DEADLINE_MS = 190000; // Leaves buffer inside 4-min UI watchdog
const BULK_RUN_DEADLINE_MS = 285000; // Leaves buffer inside 6-min per-chunk timeout
const PASS_WAIT_MS = 20000;

const TEMP_REPLY_PATTERN = /\b(450|451|452)\b|greylist|graylist|rate[- ]?limit|too many (requests|connections|messages)|try again( later)?|temporar(il)?y\s+(deferred|rejected|busy|unavailable)|please\s+retry|deferred|come back later/i;
const PERMANENT_POLICY_BLOCK_PATTERN = /Proofpoint Dynamic Reputation|Cloudmark|spamhaus|barracuda|blocklist|blacklisted/i;

function isTemporaryText(text) {
  const s = String(text || '');
  if (!s) return false;
  if (PERMANENT_POLICY_BLOCK_PATTERN.test(s)) return false;
  return TEMP_REPLY_PATTERN.test(s);
}

const ROLE_LOCALPARTS = new Set(('info contact hello admin support sales office bookings booking enquiries inquiries mail team help service services no-reply noreply postmaster webmaster marketing reception frontdesk appointments appointment officeadmin').split(' '));
const DISPOSABLE_SEED = new Set(('mailinator.com guerrillamail.com 10minutemail.com tempmail.com temp-mail.org throwawaymail.com yopmail.com getnada.com trashmail.com fakeinbox.com maildrop.cc dispostable.com mohmal.com sharklasers.com guerrillamailblock.com pokemail.net spam4.me bccto.cc mailnesia.com mailinator.net emailondeck.com tempail.com minuteinbox.com').split(' '));
// v1.3.4: full disposable list loaded from a REPO-RELATIVE path (issue #1: the old
// loader used an absolute Windows path and silently loaded nothing in production).
const DISPOSABLE_LIST_PATH = new URL('../src/lib/disposable-domains.json', import.meta.url);
const DISPOSABLE_DOMAINS = (() => {
  const set = new Set(DISPOSABLE_SEED);
  try {
    const arr = JSON.parse(fs.readFileSync(DISPOSABLE_LIST_PATH, 'utf8'));
    for (const d of arr) if (typeof d === 'string' && d) set.add(d.trim().toLowerCase());
  } catch (err) {
    console.error(`[probe] DISPOSABLE LIST NOT LOADED from ${DISPOSABLE_LIST_PATH.pathname}: ${err && err.message}`);
  }
  if (set.size < 1000) console.error(`[probe] WARNING: disposable list has only ${set.size} domains`);
  else console.log(`[probe] disposable list loaded: ${set.size} domains`);
  return set;
})();
const FREEMAIL_DOMAINS = new Set(('gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com yahoo.co.uk aol.com icloud.com me.com mac.com proton.me protonmail.com gmx.com mail.com zoho.com fastmail.com').split(' '));
const FORWARDING_MX_PATTERNS = [/improvmx/i, /forwardemail/i, /mx\.cloudflare\.net/i, /email-routing/i];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// v1.3.4: an MX lookup ERROR is not "no MX". Only a definitive DNS answer
// (NXDOMAIN / NODATA) may mean the domain cannot receive mail, and that answer must
// be confirmed by a second, independent public resolver before INVALID is allowed.
// Live evidence: kristina@beautifulmedspa.com (Google Workspace MX) came back
// INVALID with debug.no_mx=true during a 500-address run: the lookup had failed.
const DNS_DEFINITIVE_EMPTY = new Set(['ENOTFOUND', 'ENODATA']);
const CONFIRM_RESOLVER_IPS = ['8.8.8.8', '1.1.1.1'];
async function lookupMx(domain, resolveMxFn = (d) => dns.resolveMx(d)) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const recs = await resolveMxFn(domain);
      if (recs && recs.length) return { status: 'ok', records: recs };
      return { status: 'empty' };
    } catch (err) {
      const code = err && err.code;
      if (DNS_DEFINITIVE_EMPTY.has(code)) return { status: 'empty', code };
      if (attempt < 2) await sleep(400 * (attempt + 1));
      else return { status: 'error', code: code || String(err && err.message || err) };
    }
  }
  return { status: 'error', code: 'unreachable' };
}
async function confirmNoMailHost(domain) {
  // Second resolver must agree there is neither an MX nor an A record.
  try {
    const r = new DnsResolver({ timeout: 4000, tries: 2 });
    r.setServers(CONFIRM_RESOLVER_IPS);
    const mx = await new Promise((res) => r.resolveMx(domain, (e, v) => res(e ? { e } : { v })));
    if (mx.v && mx.v.length) return { confirmed: false, records: mx.v };
    if (mx.e && !DNS_DEFINITIVE_EMPTY.has(mx.e.code)) return { confirmed: false, error: mx.e.code };
    const a = await new Promise((res) => r.resolve4(domain, (e, v) => res(e ? { e } : { v })));
    if (a.v && a.v.length) return { confirmed: false, records: [{ exchange: domain, priority: 0 }] };
    if (a.e && !DNS_DEFINITIVE_EMPTY.has(a.e.code)) return { confirmed: false, error: a.e.code };
    return { confirmed: true };
  } catch (err) {
    return { confirmed: false, error: String(err && err.message || err) };
  }
}


function checkSyntax(email) {
  if (typeof email !== 'string' || email.length > 254) return false;
  const re = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
  return re.test(email);
}

function parseAddress(email) {
  const at = email.lastIndexOf('@');
  return { local: email.slice(0, at), domain: email.slice(at + 1).toLowerCase() };
}

function randomLocal() {
  return 'lpchk' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

// One SMTP conversation against one IP. Resolves {connected, code, reply, isTemp}
// where code is numeric (250/251 accept, 5xx reject, 4xx greylist/temp), or null.
function smtpProbe(ip, mxHost, targetEmail, identity) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let stage = 'banner';
    let buf = '';
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; try { socket.destroy(); } catch {} resolve(v); } };
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => done({ connected: stage !== 'banner', code: null, error: 'session_timeout' }));
    socket.once('error', (e) => done({ connected: false, code: null, error: String(e.code || e.message || e) }));
    socket.once('close', () => done({ connected: stage !== 'banner', code: null, error: 'connection_closed' }));
    socket.connect(25, ip, () => {
      socket.setTimeout(SESSION_TIMEOUT_MS);
    });
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!/^\d{3}[ -]/.test(line)) continue;
        if (line[3] === '-') continue; // multiline reply, wait for final line
        const code = parseInt(line.slice(0, 3), 10);
        try {
          if (stage === 'banner') {
            if (code !== 220) {
              const isTemp = (code >= 400 && code < 500) || isTemporaryText(line);
              return done({
                connected: true,
                code: isTemp ? code : null,
                error: 'banner_' + code,
                reply: line,
                isTemp
              });
            }
            stage = 'helo'; socket.write(`HELO ${(identity || IDENTITY_A).helo}\r\n`);
          } else if (stage === 'helo') {
            if (code >= 400) {
              const isTemp = code < 500 || isTemporaryText(line);
              return done({
                connected: true,
                code: isTemp ? code : null,
                error: 'helo_' + code,
                reply: line,
                isTemp
              });
            }
            stage = 'mailfrom'; socket.write(`MAIL FROM:<${(identity || IDENTITY_A).from}>\r\n`);
          } else if (stage === 'mailfrom') {
            if (code >= 400) {
              const isTemp = code < 500 || isTemporaryText(line);
              return done({
                connected: true,
                code: isTemp ? code : null,
                error: 'mailfrom_' + code,
                reply: line,
                isTemp
              });
            }
            stage = 'rcpt'; socket.write(`RCPT TO:<${targetEmail}>\r\n`);
          } else if (stage === 'rcpt') {
            try { socket.write('QUIT\r\n'); } catch {}
            const isTemp = (code >= 400 && code < 500) || isTemporaryText(line);
            return done({ connected: true, code, error: null, reply: line, isTemp });
          }
        } catch (e) { return done({ connected: true, code: null, error: String(e) }); }
      }
    });
  });
}

// Try candidates in order until one returns a non-temporary answer (2xx or non-temp 5xx).
// If all candidates give temporary 4xx/greylist answers or connection errors, returns the
// best temporary/error result so greylist backoff retries can re-knock at probeEmail level.
async function probeAcrossCandidates(candidates, targetEmail, identity) {
  let sawConnect = false;
  let lastError = null;
  let lastTemp = null;
  for (const c of candidates) {
    const r = await smtpProbe(c.ip, c.host, targetEmail, identity);
    if (r.connected) sawConnect = true;
    if (r.error) lastError = r.error;
    if (r.code !== null && r.isTemp) {
      lastTemp = r;
      continue;
    }
    if (r.code !== null) return { ...r, sawConnect };
  }
  if (lastTemp) return { ...lastTemp, sawConnect };
  return { connected: sawConnect, code: null, error: lastError, sawConnect };
}

async function probeOnce(email) {
  const { local, domain } = parseAddress(email);
  const lowerLocal = local.toLowerCase();
  const probeTarget = `${lowerLocal}@${domain}`;
  const out = {
    input: email,
    is_reachable: 'unknown',
    misc: { is_disposable: DISPOSABLE_DOMAINS.has(domain), is_role_account: ROLE_LOCALPARTS.has(lowerLocal) },
    mx: { accepts_mail: false, records: [] },
    smtp: {
      can_connect_smtp: false, has_full_inbox: false, is_catch_all: false,
      is_deliverable: false, is_disabled: false,
    },
    syntax: { address: email, domain, is_valid_syntax: checkSyntax(email), username: local },
    debug: { backend_name: 'leadpure-own-engine', engine_version: ENGINE_VERSION },
  };
  if (!out.syntax.is_valid_syntax) { out.is_reachable = 'invalid'; return out; }
  // Disposable domain: RISKY (Reacher is_reachable rules), never INVALID. A listed
  // domain proves the inbox is throwaway, not that it does not exist; with a 9k list
  // a single bad entry must not be able to produce a false INVALID.
  if (out.misc.is_disposable) { out.is_reachable = 'risky'; out.debug.disposable_domain = true; return out; }

  let mxRecords = [];
  const mxLookup = await lookupMx(domain);
  if (mxLookup.status === 'error') {
    // Reacher: MX lookup internal error -> unknown. Never invalid.
    out.debug.mx_lookup_error = mxLookup.code;
    out.debug.connect_error = `dns_${mxLookup.code}`;
    return out;
  }
  if (mxLookup.status === 'ok') mxRecords = mxLookup.records.slice().sort((a, b) => a.priority - b.priority);
  if (!mxRecords.length) {
    try {
      const a = await dns.resolve4(domain);
      if (a.length) mxRecords = [{ exchange: domain, priority: 0 }];
    } catch (err) {
      if (!DNS_DEFINITIVE_EMPTY.has(err && err.code)) {
        out.debug.mx_lookup_error = `a_${(err && err.code) || 'error'}`;
        out.debug.connect_error = `dns_${(err && err.code) || 'error'}`;
        return out;
      }
    }
  }
  if (!mxRecords.length) {
    const second = await confirmNoMailHost(domain);
    if (second.records) {
      mxRecords = second.records.slice().sort((a, b) => a.priority - b.priority);
      out.debug.mx_from_confirm_resolver = true;
    } else if (!second.confirmed) {
      out.debug.mx_lookup_error = `confirm_${second.error || 'inconclusive'}`;
      out.debug.connect_error = `dns_confirm_${second.error || 'inconclusive'}`;
      return out;
    }
  }
  out.mx.records = mxRecords.map((m) => m.exchange);
  out.mx.accepts_mail = mxRecords.length > 0;
  if (!mxRecords.length) {
    out.is_reachable = 'invalid'; out.debug.no_mx = true; out.debug.no_mx_confirmed_by = CONFIRM_RESOLVER_IPS.join(',');
    return out;
  }

  const isForwarding = mxRecords.some((m) => FORWARDING_MX_PATTERNS.some((p) => p.test(m.exchange)));
  if (isForwarding) out.debug.forwarding_provider = true;

  // Build candidate list: up to 4 MX hosts x up to 2 IPv4 each (max 6).
  const candidates = [];
  for (const mx of mxRecords.slice(0, 4)) {
    try {
      const ips = await dns.resolve4(mx.exchange);
      for (const ip of ips.slice(0, 2)) candidates.push({ host: mx.exchange, ip });
    } catch {}
    if (candidates.length >= 6) break;
  }
  if (!candidates.length) { out.debug.no_mx_ips = true; return out; }

  let activeIdentity = IDENTITY_A;
  let rcpt = await probeAcrossCandidates(candidates, probeTarget, activeIdentity);
  out.smtp.can_connect_smtp = !!rcpt.sawConnect;
  if (rcpt.reply) out.debug.rcpt_reply = String(rcpt.reply).slice(0, 200);
  if (rcpt.code === null) {
    out.debug.connect_error = rcpt.error || 'no_rcpt_code';
    if (isTemporaryText(rcpt.reply || rcpt.error)) out.debug.greylisted_or_temp = 'temp_text';
    return out;
  }
  if (rcpt.isTemp || (rcpt.code >= 400 && rcpt.code < 500)) {
    if (SENDER_REJECTED_PATTERN.test(rcpt.reply || '')) {
      // v1.3.3: a temporary rejection of identity A's SENDER says nothing about the
      // mailbox. Ask again under identity B. Only B's 2xx is used (mailbox accepted);
      // a B rejection alone never yields INVALID (that needs two 5.1.x identities).
      const conf = await probeAcrossCandidates(candidates, probeTarget, IDENTITY_B);
      if (conf.reply) out.debug.confirm_reply = String(conf.reply).slice(0, 200);
      out.debug.sender_rejected_a = rcpt.code;
      if (conf.code !== null && conf.code >= 200 && conf.code < 300) {
        out.debug.identity_disagreement = { a_code: rcpt.code, b_code: conf.code };
        activeIdentity = IDENTITY_B;
        rcpt = conf;
      } else {
        out.debug.greylisted_or_temp = rcpt.code;
        return out;
      }
    } else {
      out.debug.greylisted_or_temp = rcpt.code;
      return out;
    }
  }
  if (rcpt.code >= 500) {
    const enhanced = ((rcpt.reply || '').match(/(?:^|\s)(5\.\d+\.\d+)/) || [])[1] || '';
    if (enhanced) out.debug.rcpt_enhanced = enhanced;
    if (!enhanced.startsWith('5.1.')) {
      // Policy rejection of the probe itself (5.7.x etc.): the server refused the
      // conversation, it did not prove the mailbox is gone. Stay honest: unknown.
      out.debug.policy_rejection = { code: rcpt.code, enhanced: enhanced || null };
      if (isTemporaryText(rcpt.reply)) out.debug.greylisted_or_temp = rcpt.code;
      return out;
    }
    if (isForwarding) {
      // The forwarder rejected at RCPT, but it answers for the domain, not the real
      // mailbox: this cannot prove the mailbox does not exist. Stay honest: unknown.
      out.debug.forwarding_rcpt_rejected = rcpt.code;
      return out; // remains unknown
    }
    // 5.1.x rejection under identity A. Some hosts (Proofpoint PPE, PrivateEmail)
    // reject by SENDER identity with 5.1.x codes for mailboxes that exist:
    // confirm under identity B before calling this mailbox non-existent.
    const conf = await probeAcrossCandidates(candidates, probeTarget, IDENTITY_B);
    if (conf.reply) out.debug.confirm_reply = String(conf.reply).slice(0, 200);
    if (conf.code !== null && conf.code >= 200 && conf.code < 300) {
      // Identity B accepted: the mailbox exists; A's rejection was sender policy.
      out.debug.identity_disagreement = { a_code: rcpt.code, b_code: conf.code };
      activeIdentity = IDENTITY_B;
      rcpt = conf;
    } else if (conf.code !== null && conf.code >= 500 && !conf.isTemp) {
      const confEnhanced = ((conf.reply || '').match(/(?:^|\s)(5\.\d+\.\d+)/) || [])[1] || '';
      if (confEnhanced.startsWith('5.1.')) {
        // Two independent sender identities rejected as user-unknown: INVALID stands.
        out.is_reachable = 'invalid';
        out.debug.rcpt_code = rcpt.code;
        out.debug.confirmed_two_identities = true;
        return out;
      }
      out.debug.identity_disagreement = { a_code: rcpt.code, b_code: conf.code };
      return out; // unknown: B was policy-rejected instead
    } else {
      out.debug.identity_disagreement = { a_code: rcpt.code, b_code: conf.code };
      if (conf.isTemp || (conf.code !== null && conf.code >= 400 && conf.code < 500)) {
        out.debug.greylisted_or_temp = conf.code;
      }
      return out; // unknown: confirmation inconclusive (4xx / connect failure)
    }
  }
  // RCPT accepted (2xx).
  out.smtp.is_deliverable = true;
  if (isForwarding) {
    // Forwarder accepted the alias, but the final mailbox behind it is unverifiable.
    out.is_reachable = 'risky';
    out.debug.forwarding_alias_accepted = true;
    return out;
  }
  if (mxRecords.some((m) => SMTP_UNVERIFIABLE_MX.some((p) => p.test(m.exchange)))) {
    // v1.3.3: consumer Outlook/Hotmail and Yahoo accept at RCPT inconsistently (live
    // evidence: the same hotmail.com control address was accepted on one run and not
    // on the next). An accepted RCPT there is not proof: UNKNOWN, with the reason.
    out.smtp.is_deliverable = false;
    out.debug.provider_unverifiable = true;
    return out;
  }
  const ca = await probeAcrossCandidates(candidates, `${randomLocal()}@${domain}`, activeIdentity);
  if (ca.reply) out.debug.control_reply = String(ca.reply).slice(0, 200);
  if (ca.code === null || ca.isTemp || ca.code < 500) {
    if (!(ca.code !== null && ca.code >= 200 && ca.code < 300)) {
      // v1.3.3: the catch-all control did not get a definitive answer (timeout, 4xx
      // deferral). Not-catch-all is unproven, so SAFE is unproven: stay UNKNOWN.
      out.smtp.is_deliverable = false;
      out.debug.control_inconclusive = ca.code === null ? (ca.error || 'no_reply') : ca.code;
      if (ca.isTemp || (ca.code !== null && ca.code >= 400)) out.debug.greylisted_or_temp = ca.code;
      return out;
    }
  }
  if (ca.code !== null && ca.code >= 500) {
    const caEnh = ((ca.reply || '').match(/(?:^|\s)(5\.\d+\.\d+)/) || [])[1] || '';
    if (caEnh.startsWith('5.7.') || PERMANENT_POLICY_BLOCK_PATTERN.test(ca.reply || '')) {
      // Control refused by POLICY (reputation block etc.), not as an unknown user.
      out.smtp.is_deliverable = false;
      out.debug.control_inconclusive = ca.code;
      return out;
    }
  }
  if (ca.code !== null && ca.code >= 200 && ca.code < 300) {
    if (FREEMAIL_DOMAINS.has(domain)) {
      // v1.3.3 (Reacher parity): consumer mail providers (hotmail.com, yahoo.com...)
      // are not catch-all domains; they accept ANY address at RCPT and bounce later.
      // An accepted RCPT there proves nothing about this mailbox: stay UNKNOWN.
      out.smtp.is_deliverable = false;
      out.debug.provider_accepts_all = true;
      return out;
    }
    out.smtp.is_catch_all = true;
    out.is_reachable = 'risky';
    return out;
  }
  if (out.misc.is_role_account) { out.is_reachable = 'risky'; return out; }
  if (FREEMAIL_DOMAINS.has(domain)) out.debug.freemail = true;
  out.is_reachable = 'safe';
  return out;
}

function isTemporaryOutcome(out) {
  if (!out || out.is_reachable !== 'unknown') return false;
  const dbg = out.debug || {};
  if (dbg.greylisted_or_temp) return true;
  if (dbg.identity_disagreement && dbg.identity_disagreement.b_code >= 400 && dbg.identity_disagreement.b_code < 500) {
    return true;
  }
  return isTemporaryText(dbg.rcpt_reply || dbg.confirm_reply || dbg.connect_error);
}

async function probeEmail(emailRaw, runDeadlineMs = Date.now() + SINGLE_RUN_DEADLINE_MS) {
  const email = String(emailRaw || '').trim();
  let out = await probeOnce(email);

  // Second full pass when initial failure was purely connection trouble (not greylisting).
  if (out.is_reachable === 'unknown' && !out.smtp.can_connect_smtp && !isTemporaryOutcome(out)) {
    const remainingMs = runDeadlineMs - Date.now() - 12000;
    if (remainingMs >= 10000) {
      await sleep(Math.min(PASS_WAIT_MS, remainingMs));
      const retry = await probeOnce(email);
      if (retry.is_reachable !== 'unknown' || retry.smtp.can_connect_smtp || isTemporaryOutcome(retry)) {
        out = retry;
      }
    }
  }

  // Greylist patience: re-knock (~45s, then ~120s) whenever response indicates temporary deferral,
  // capped strictly within the run deadline so single checks stay under 4m and bulk under 6m.
  if (isTemporaryOutcome(out)) {
    let retryCount = 0;
    const delaysMs = [];
    let finalReply = String(
      out.debug?.rcpt_reply || out.debug?.confirm_reply || out.debug?.connect_error || out.debug?.greylisted_or_temp || ''
    );

    for (const targetDelayMs of GREYLIST_RETRY_DELAYS_MS) {
      if (!isTemporaryOutcome(out)) break;
      const availableMs = runDeadlineMs - Date.now() - 12000;
      if (availableMs < 8000) break;

      const waitMs = Math.min(targetDelayMs, availableMs);
      await sleep(waitMs);
      retryCount++;
      delaysMs.push(waitMs);

      const retried = await probeOnce(email);
      finalReply = String(
        retried.debug?.rcpt_reply || retried.debug?.confirm_reply || retried.debug?.connect_error || retried.is_reachable || finalReply
      );
      out = retried;

      if (out.is_reachable !== 'unknown') break;
    }

    out.debug.greylist_retries = {
      count: retryCount,
      delays_ms: delaysMs,
      final_reply: finalReply
    };
  }

  return out;
}

async function main() {
  const [, , inFile, outFile] = process.argv;
  if (!inFile || !outFile) { console.error('usage: probe.mjs <emails.txt> <result.json>'); process.exit(2); }
  const emails = fs.readFileSync(inFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const results = new Array(emails.length);
  const WORKER_COUNT = emails.length > 20 ? 8 : Math.min(4, Math.max(1, emails.length));
  const runDeadlineMs = Date.now() + (emails.length > 3 ? BULK_RUN_DEADLINE_MS : SINGLE_RUN_DEADLINE_MS);
  let cursor = 0;

  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= emails.length) break;
      const e = emails[idx];
      try {
        results[idx] = await probeEmail(e, runDeadlineMs);
      } catch (err) {
        results[idx] = { input: e, is_reachable: 'unknown', debug: { backend_name: 'leadpure-own-engine', engine_version: ENGINE_VERSION, error: String(err && err.message || err) } };
      }
    }
  };

  await Promise.all(Array.from({ length: WORKER_COUNT }, () => worker()));
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2));
  console.log(`probed ${results.length} emails (${WORKER_COUNT} workers)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
