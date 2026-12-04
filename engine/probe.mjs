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
// v1.4.0 changes (audit against ZeroBounce, NeverBounce, Kickbox, Reacher, AfterShip,
// Truemail; methods rewritten here, no code copied):
// (1) one SMTP session asks the real address AND the made-up control address
//     (EHLO with HELO fallback); a separate control session is only the fallback;
// (2) classifyReply() reads every RCPT rejection: user-unknown (5.1.x, Microsoft
//     365 DBEB 5.4.1 "Recipient address rejected: Access denied", plain-English
//     phrases), disabled account, full mailbox, sender rejection, policy. Policy is
//     checked BEFORE the user-unknown phrases and always stays UNKNOWN;
// (3) INVALID still needs two sender identities, now for user-unknown OR disabled;
//     a full mailbox is RISKY; Gmail's "receiving mail at a rate" means it exists;
// (4) RFC 7505 null MX confirmed by a second resolver -> INVALID;
// (5) disposable list 67k (MIT + CC0), free-mail label list 24k (MIT), larger role
//     list, typo suggestion (misc.did_you_mean, never a verdict);
// (6) bulk runs reuse DNS answers and cap connections per mail server at 2.
// v1.5.0 changes (from the Reacher / AfterShip / LeadPure 100-address comparison):
// (1) a server that refuses OUR greeting or sender (EHLO/HELO/MAIL FROM 5xx, e.g.
//     "Domain not found" for identity A) is asked again as identity B; the second
//     identity used for INVALID confirmation is always "the other one";
// (2) consumer Outlook.com/Hotmail "550 5.5.0 ... mailbox unavailable (S2017062302)"
//     is Microsoft's no-such-mailbox reply: user-unknown (two identities still needed);
// (3) Yahoo/AOL "This user doesn't have a ... account" reads as user-unknown;
// (4) identity A is verify@leadpureai.vercel.app (leadpure.ai has no DNS).
// v1.6.0: no change to how a single check decides. UNKNOWNs are now re-checked up to
// 3 times, and runner-refused ones from a fresh runner after ~10 min (recheck-queue.mjs).
// Usage: node engine/probe.mjs <emails.txt> <result.json>
// Output: JSON array, one Reacher-shaped object per input email.

import { promises as dns, Resolver as DnsResolver } from 'node:dns';
import net from 'node:net';
import fs from 'node:fs';

// v1.5.0: identity A uses the project's own Vercel host. leadpure.ai is not a
// registered domain (NXDOMAIN), so servers that check the sender's domain replied
// "Sender address rejected: Domain not found" and never answered about the mailbox.
// leadpureai.vercel.app resolves and publishes no SPF record of its own. No mail is
// ever sent from it: it is only the name given in MAIL FROM / EHLO while asking.
const FROM_EMAIL = 'verify@leadpureai.vercel.app';
const HELO_HOST = 'leadpureai.vercel.app';
const IDENTITY_A = { helo: HELO_HOST, from: FROM_EMAIL };
const IDENTITY_B = { helo: 'gmail.com', from: 'bssesessional@gmail.com' };
const ENGINE_VERSION = '1.9.0';
// A reply that rejects OUR sender identity (not the target mailbox), e.g. iCloud:
// "450 4.1.8 <verify@leadpure.ai>: Sender address rejected: Domain not found".
// Consumer mailbox providers Reacher never verifies over SMTP (it uses its headless
// method): their RCPT answers do not reliably distinguish live from dead inboxes.
const SMTP_UNVERIFIABLE_MX = [/\.olc\.protection\.outlook\.com\.?$/i, /\.yahoodns\.net\.?$/i];
const SENDER_REJECTED_PATTERN = /\b[45]\.1\.[78]\b|sender address rejected/i;
const CONNECT_TIMEOUT_MS = 20000;
// Port 25 in production. Overridable ONLY so the offline session test can run a fake
// mail server on a high port without root.
const SMTP_PORT = Number(process.env.LEADPURE_TEST_SMTP_PORT || 25);
const SESSION_TIMEOUT_MS = 45000;
const GREYLIST_RETRY_DELAYS_MS = [45000, 120000];
const SINGLE_RUN_DEADLINE_MS = 190000; // Leaves buffer inside 4-min UI watchdog
const BULK_RUN_DEADLINE_MS = 285000; // Leaves buffer inside 6-min per-chunk timeout
const PASS_WAIT_MS = 20000;

const TEMP_REPLY_PATTERN = /\b(450|451|452)\b|greylist|graylist|rate[- ]?limit|too many (requests|connections|messages)|try again( later)?|temporar(il)?y\s+(deferred|rejected|busy|unavailable)|please\s+retry|deferred|come back later/i;
const PERMANENT_POLICY_BLOCK_PATTERN = /Proofpoint Dynamic Reputation|Cloudmark|spamhaus|barracuda|blocklist|blacklisted/i;

// v1.4.0 reply reader. Patterns are LeadPure's own, written from RFC 3463 enhanced
// codes, Microsoft's DBEB documentation and replies recorded in our own runs.
const M365_MX_PATTERN = /\.mail\.protection\.outlook\.com\.?$/i;
const OUTLOOK_CONSUMER_MX_PATTERN = /\.olc\.protection\.outlook\.com\.?$/i;
// Microsoft consumer mail's reply for a mailbox that does not exist (seen for made-up
// outlook.com / hotmail.com addresses; real inboxes got 250 in the same run).
const OUTLOOK_CONSUMER_NOT_FOUND_PATTERN = /mailbox unavailable.*S2017062302/i;
const M365_NOT_FOUND_PATTERN = /recipient address rejected:?\s*access denied/i;
const EXISTS_RATE_PATTERN = /receiving mail (at|too) (a )?(rate|fast)/i;
const FULL_PATTERN = /\b[45]\.2\.2\b|mailbox (is )?full|over quota|quota exceeded|exceeded (the )?(storage|quota)|insufficient (system )?storage|out of storage/i;
const POLICY_TEXT_PATTERN = /block(ed|list|-list| list)|black ?list|dnsbl|\brbl\b|reputation|\bspam|banned|relay(ing)? (access )?(denied|not permitted)|not permitted|authenticat|access denied|administrative|prohibited|rate.?limit|too many/i;
const DISABLED_PATTERN = /\b5\.2\.1\b|(account|mailbox|user)( account)? (has been |is )?(disabled|suspended|closed|deactivated|discontinued|inactive)|disabled (user|account|mailbox)/i;
const USER_UNKNOWN_PATTERN = /no such (user|mailbox|recipient|account|person)|does ?n[o']t have an? [\w.-]{0,40} ?account|user(name)? (unknown|not found|does ?n[o']t exist)|unknown (user|recipient|mailbox|local[- ]part)|recipient (unknown|not found|does ?n[o']t exist|invalid)|mailbox (not found|does ?n[o']t exist|unknown)|invalid (recipient|mailbox)|(account|mailbox|address|user) does ?n[o']t exist|not a valid (mailbox|recipient|user)|unrouteable address|no mailbox here/i;

function enhancedCode(reply) {
  return ((String(reply || '')).match(/(?:^|[\s-])([245]\.\d{1,3}\.\d{1,3})\b/) || [])[1] || '';
}

// Returns one of: none | exists | full | sender | user_unknown | disabled | policy | temp | other.
// Order matters: a reply that names a blocklist or policy must never be read as
// "user unknown", even if it also contains words like "recipient rejected".
function classifyReply(code, reply, mxHost = '') {
  if (code === null || code === undefined) return 'none';
  const text = String(reply || '');
  const enh = enhancedCode(text);
  if (code >= 200 && code < 300) return 'accepted';
  if (code === 421) return 'temp';
  if (EXISTS_RATE_PATTERN.test(text)) return 'exists';
  if (FULL_PATTERN.test(text)) return 'full';
  if (SENDER_REJECTED_PATTERN.test(text)) return 'sender';
  if (code >= 500 && M365_MX_PATTERN.test(mxHost) && enh === '5.4.1' && M365_NOT_FOUND_PATTERN.test(text)) return 'user_unknown';
  if (enh.startsWith('5.7.') || PERMANENT_POLICY_BLOCK_PATTERN.test(text)) return 'policy';
  if (code < 500 || isTemporaryText(text)) return 'temp';
  if (DISABLED_PATTERN.test(text)) return 'disabled';
  // An explicit 5.1.x code is the server's own structured answer (v1.3 rule kept).
  if (enh.startsWith('5.1.')) return 'user_unknown';
  if (OUTLOOK_CONSUMER_MX_PATTERN.test(mxHost) && OUTLOOK_CONSUMER_NOT_FOUND_PATTERN.test(text)) return 'user_unknown';
  // Without a 5.1.x code, any policy wording wins over user-unknown wording.
  if (POLICY_TEXT_PATTERN.test(text)) return 'policy';
  if (USER_UNKNOWN_PATTERN.test(text)) return 'user_unknown';
  return 'other';
}

function isTemporaryText(text) {
  const s = String(text || '');
  if (!s) return false;
  if (PERMANENT_POLICY_BLOCK_PATTERN.test(s)) return false;
  return TEMP_REPLY_PATTERN.test(s);
}

const ROLE_LOCALPARTS = new Set(('info contact contacts hello hi hey admin administrator support sales office bookings booking enquiries enquiry inquiries inquiry mail email team help helpdesk service services customerservice customercare care no-reply noreply donotreply do-not-reply postmaster hostmaster webmaster abuse security privacy legal compliance marketing media press pr news newsletter reception frontdesk appointments appointment officeadmin office-admin accounts accounting billing invoices invoice finance payments payroll hr jobs careers recruiting recruitment talent orders order shop store feedback ideas partners partnerships affiliates events ops operations it tech dev developers engineering root sysadmin all everyone staff general enquire welcome').split(' '));
const DISPOSABLE_SEED = new Set(('mailinator.com guerrillamail.com 10minutemail.com tempmail.com temp-mail.org throwawaymail.com yopmail.com getnada.com trashmail.com fakeinbox.com maildrop.cc dispostable.com mohmal.com sharklasers.com guerrillamailblock.com pokemail.net spam4.me bccto.cc mailnesia.com mailinator.net emailondeck.com tempail.com minuteinbox.com').split(' '));
// v1.3.4: full disposable list loaded from a REPO-RELATIVE path (issue #1: the old
// loader used an absolute Windows path and silently loaded nothing in production).
const DISPOSABLE_LIST_PATH = new URL('./data/disposable-domains.json', import.meta.url);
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
// v1.4.0: wide free-mail list. LABEL ONLY (misc.is_b2c): it never changes a verdict.
// FREEMAIL_DOMAINS above stays the small set of big consumer providers whose
// accept-everything behaviour is known; only that set drives provider_accepts_all.
const FREE_EMAIL_LIST_PATH = new URL('./data/free-email-domains.json', import.meta.url);
const FREE_EMAIL_DOMAINS = (() => {
  const set = new Set(FREEMAIL_DOMAINS);
  try {
    for (const d of JSON.parse(fs.readFileSync(FREE_EMAIL_LIST_PATH, 'utf8'))) if (typeof d === 'string' && d) set.add(d.toLowerCase());
  } catch (err) {
    console.error(`[probe] free-mail list not loaded: ${err && err.message}`);
  }
  return set;
})();

// v1.4.0 typo suggestion (AfterShip / Kickbox style "did you mean"). A suggestion
// only: it is reported next to the verdict and never changes it.
const TYPO_TARGETS = ('gmail.com yahoo.com hotmail.com outlook.com icloud.com aol.com live.com msn.com googlemail.com protonmail.com proton.me gmx.com mail.com yandex.com zoho.com me.com mac.com comcast.net verizon.net att.net sbcglobal.net yahoo.co.uk hotmail.co.uk btinternet.com').split(' ');
const TLD_TYPOS = { con: 'com', cmo: 'com', ocm: 'com', vom: 'com', xom: 'com', comm: 'com', cm: 'com', om: 'com', co: 'com', nte: 'net', ner: 'net', ent: 'net', ogr: 'org', prg: 'org' };
function editDistance(a, b) {
  // Optimal string alignment distance (adjacent swaps count as one edit).
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
function suggestDomain(domain) {
  const dom = String(domain || '').toLowerCase();
  if (!dom || TYPO_TARGETS.includes(dom)) return null;
  const lastDot = dom.lastIndexOf('.');
  const tld = dom.slice(lastDot + 1);
  const base = dom.slice(0, lastDot);
  if (TLD_TYPOS[tld]) {
    const fixed = `${base}.${TLD_TYPOS[tld]}`;
    if (TYPO_TARGETS.includes(fixed)) return fixed;
  }
  // Real providers (ymail.com, email.com...) are never "corrected".
  if (FREE_EMAIL_DOMAINS.has(dom) || dom.length < 7) return null;
  let best = null; let bestDist = Infinity;
  for (const t of TYPO_TARGETS) {
    if (t.length < 9) continue; // me.com, aol.com...: too short to fuzzy-match safely
    const dist = editDistance(dom, t);
    if (dist < bestDist) { best = t; bestDist = dist; }
  }
  // Short names need a closer match: one edit under 10 characters, two above.
  const limit = dom.length < 10 ? 1 : 2;
  return bestDist > 0 && bestDist <= limit ? best : null;
}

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

// One SMTP conversation against one IP (v1.4.0: several recipients per session).
// Greets with EHLO and falls back to HELO if EHLO is refused. Asks RCPT for each
// recipient in order and resolves {connected, code, reply, isTemp, error} for the
// FIRST recipient, plus `control` = the same fields for the second recipient when the
// server answered it in the same session. A server that hangs up after the first
// RCPT simply leaves `control` undefined; the caller then asks in a new session.
function smtpProbe(ip, mxHost, recipients, identity) {
  const list = Array.isArray(recipients) ? recipients : [recipients];
  const who = identity || IDENTITY_A;
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let stage = 'banner';
    let buf = '';
    let settled = false;
    let rcptIndex = 0;
    const replies = [];
    const pack = (fallback) => {
      if (!replies.length) return fallback;
      const first = replies[0];
      const out = { connected: true, code: first.code, reply: first.reply, isTemp: first.isTemp, error: null, host: mxHost };
      if (replies[1]) out.control = { ...replies[1], host: mxHost };
      return out;
    };
    const done = (v, graceful = false) => {
      if (settled) return;
      settled = true;
      if (graceful) {
        // Let QUIT reach the server, then close; never wait on it.
        try { socket.end('QUIT\r\n'); } catch {}
        setTimeout(() => { try { socket.destroy(); } catch {} }, 2000).unref();
      } else {
        try { socket.destroy(); } catch {}
      }
      resolve(pack({ host: mxHost, ...v }));
    };
    const fail = (prefix, code, line) => {
      const isTemp = (code >= 400 && code < 500) || isTemporaryText(line);
      return done({ connected: true, code: isTemp ? code : null, error: `${prefix}_${code}`, reply: line, isTemp });
    };
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => done({ connected: stage !== 'banner', code: null, error: 'session_timeout' }));
    socket.once('error', (e) => done({ connected: false, code: null, error: String(e.code || e.message || e) }));
    socket.once('close', () => done({ connected: stage !== 'banner', code: null, error: 'connection_closed' }));
    socket.connect(SMTP_PORT, ip, () => { socket.setTimeout(SESSION_TIMEOUT_MS); });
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
            if (code !== 220) return fail('banner', code, line);
            stage = 'ehlo'; socket.write(`EHLO ${who.helo}\r\n`);
          } else if (stage === 'ehlo') {
            if (code >= 500 && !isTemporaryText(line)) { stage = 'helo'; socket.write(`HELO ${who.helo}\r\n`); continue; }
            if (code >= 400) return fail('ehlo', code, line);
            stage = 'mailfrom'; socket.write(`MAIL FROM:<${who.from}>\r\n`);
          } else if (stage === 'helo') {
            if (code >= 400) return fail('helo', code, line);
            stage = 'mailfrom'; socket.write(`MAIL FROM:<${who.from}>\r\n`);
          } else if (stage === 'mailfrom') {
            if (code >= 400) return fail('mailfrom', code, line);
            stage = 'rcpt'; socket.write(`RCPT TO:<${list[0]}>\r\n`);
          } else if (stage === 'rcpt') {
            const isTemp = (code >= 400 && code < 500) || isTemporaryText(line);
            replies.push({ code, reply: line, isTemp });
            rcptIndex++;
            // 421 = server is closing the session: nothing more can be asked here.
            if (rcptIndex < list.length && code !== 421) { socket.write(`RCPT TO:<${list[rcptIndex]}>\r\n`); continue; }
            return done({}, true);
          }
        } catch (e) { return done({ connected: true, code: null, error: String(e) }); }
      }
    });
  });
}

// v1.4.0: at most 2 open connections to the same mail server IP at once, so a bulk
// list from one company does not trip that server's rate limit.
const MAX_SESSIONS_PER_IP = 2;
const ipSlots = new Map();
async function withIpSlot(ip, fn) {
  let slot = ipSlots.get(ip);
  if (!slot) { slot = { active: 0, waiters: [] }; ipSlots.set(ip, slot); }
  if (slot.active >= MAX_SESSIONS_PER_IP) await new Promise((r) => slot.waiters.push(r));
  slot.active++;
  try { return await fn(); } finally {
    slot.active--;
    const next = slot.waiters.shift();
    if (next) next();
  }
}

// Try candidates in order until one returns a non-temporary answer for the target
// (2xx or non-temp 5xx). If all candidates give temporary 4xx/greylist answers or
// connection errors, returns the best temporary/error result so greylist backoff can
// re-knock at probeEmail level. `controlEmail` (optional) is asked in the same session.
async function probeAcrossCandidates(candidates, targetEmail, identity, controlEmail) {
  let sawConnect = false;
  let lastError = null;
  let lastReply = null; // v1.8: the server's own words for a refusal before RCPT
  let lastTemp = null;
  const recipients = controlEmail ? [targetEmail, controlEmail] : [targetEmail];
  for (const c of candidates) {
    const r = await withIpSlot(c.ip, () => smtpProbe(c.ip, c.host, recipients, identity));
    if (r.connected) sawConnect = true;
    if (r.error) { lastError = r.error; lastReply = r.reply || lastReply; }
    if (r.code !== null && r.isTemp && classifyReply(r.code, r.reply, c.host) !== 'full' && classifyReply(r.code, r.reply, c.host) !== 'exists') {
      lastTemp = r;
      continue;
    }
    if (r.code !== null) return { ...r, sawConnect };
  }
  if (lastTemp) return { ...lastTemp, sawConnect };
  return { connected: sawConnect, code: null, error: lastError, reply: lastReply || undefined, sawConnect };
}

// v1.4.0: bulk runs reuse DNS answers for the whole run (enabled in main()).
const dnsCache = { enabled: false, map: new Map() };
function cachedDns(kind, key, fn) {
  if (!dnsCache.enabled) return fn();
  const k = `${kind}:${key}`;
  if (!dnsCache.map.has(k)) dnsCache.map.set(k, fn());
  return dnsCache.map.get(k);
}
const isNullMx = (records) => Array.isArray(records) && records.length > 0
  && records.every((m) => !m.exchange || m.exchange === '.');

async function probeOnce(email) {
  const { local, domain } = parseAddress(email);
  const lowerLocal = local.toLowerCase();
  const probeTarget = `${lowerLocal}@${domain}`;
  const didYouMean = suggestDomain(domain);
  const out = {
    input: email,
    is_reachable: 'unknown',
    misc: {
      // A typo domain (gmial.com) sits on disposable lists; the typo is the useful
      // answer, so it is reported as a suggestion and the address is still probed.
      is_disposable: DISPOSABLE_DOMAINS.has(domain) && !didYouMean,
      is_role_account: ROLE_LOCALPARTS.has(lowerLocal),
      is_b2c: FREE_EMAIL_DOMAINS.has(domain),
      did_you_mean: didYouMean ? `${local}@${didYouMean}` : null,
    },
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
  // domain proves the inbox is throwaway, not that it does not exist; with a big list
  // a single bad entry must not be able to produce a false INVALID.
  if (out.misc.is_disposable) { out.is_reachable = 'risky'; out.debug.disposable_domain = true; return out; }

  let mxRecords = [];
  const mxLookup = await cachedDns('mx', domain, () => lookupMx(domain));
  if (mxLookup.status === 'error') {
    // Reacher: MX lookup internal error -> unknown. Never invalid.
    out.debug.mx_lookup_error = mxLookup.code;
    out.debug.connect_error = `dns_${mxLookup.code}`;
    return out;
  }
  if (mxLookup.status === 'ok') mxRecords = mxLookup.records.slice().sort((a, b) => a.priority - b.priority);
  if (isNullMx(mxRecords)) {
    // RFC 7505: the domain publishes "MX 0 ." = it accepts no mail at all. INVALID only
    // when a second, independent resolver returns the same null MX.
    const second = await cachedDns('confirm', domain, () => confirmNoMailHost(domain));
    if (second.records && isNullMx(second.records)) {
      out.mx.records = [];
      out.is_reachable = 'invalid';
      out.debug.null_mx = true;
      out.debug.no_mx_confirmed_by = CONFIRM_RESOLVER_IPS.join(',');
      return out;
    }
    out.debug.null_mx_unconfirmed = true;
    out.debug.connect_error = 'dns_null_mx_unconfirmed';
    return out;
  }
  if (!mxRecords.length) {
    try {
      const a = await cachedDns('a', domain, () => dns.resolve4(domain));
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
    const second = await cachedDns('confirm', domain, () => confirmNoMailHost(domain));
    if (second.records && !isNullMx(second.records)) {
      mxRecords = second.records.filter((m) => m.exchange && m.exchange !== '.').sort((a, b) => a.priority - b.priority);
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
  const primaryHost = mxRecords[0].exchange;

  // Build candidate list: up to 4 MX hosts x up to 2 IPv4 each (max 6).
  const candidates = [];
  for (const mx of mxRecords.slice(0, 4)) {
    try {
      const ips = await cachedDns('a', mx.exchange, () => dns.resolve4(mx.exchange));
      for (const ip of ips.slice(0, 2)) candidates.push({ host: mx.exchange, ip });
    } catch {}
    if (candidates.length >= 6) break;
  }
  if (!candidates.length) { out.debug.no_mx_ips = true; return out; }

  const controlEmail = `${randomLocal()}@${domain}`;
  const kindOf = (r) => classifyReply(r.code, r.reply, r.host || primaryHost);
  let activeIdentity = IDENTITY_A;
  let rcpt = await probeAcrossCandidates(candidates, probeTarget, activeIdentity, controlEmail);
  out.smtp.can_connect_smtp = !!rcpt.sawConnect;
  if (rcpt.reply) out.debug.rcpt_reply = String(rcpt.reply).slice(0, 200);
  if (rcpt.code === null && /^(ehlo|helo|mailfrom)_5\d\d$/.test(rcpt.error || '')) {
    // v1.5.0: the server refused OUR greeting or sender before any mailbox was asked.
    // That says nothing about the mailbox; ask again as identity B.
    out.debug.identity_a_refused = rcpt.error;
    if (rcpt.reply) out.debug.identity_a_reply = String(rcpt.reply).slice(0, 200);
    const retry = await probeAcrossCandidates(candidates, probeTarget, IDENTITY_B, controlEmail);
    if (retry.sawConnect) out.smtp.can_connect_smtp = true;
    if (retry.reply) out.debug.rcpt_reply = String(retry.reply).slice(0, 200);
    activeIdentity = IDENTITY_B;
    rcpt = retry;
  }
  const otherIdentity = () => (activeIdentity === IDENTITY_A ? IDENTITY_B : IDENTITY_A);
  if (rcpt.code === null) {
    out.debug.connect_error = rcpt.error || 'no_rcpt_code';
    if (isTemporaryText(rcpt.reply || rcpt.error)) out.debug.greylisted_or_temp = 'temp_text';
    return out;
  }
  let kind = kindOf(rcpt);
  out.debug.rcpt_kind = kind;
  if (kind === 'full') {
    // The mailbox exists but cannot take mail right now: it would bounce today.
    out.smtp.has_full_inbox = true;
    out.is_reachable = 'risky';
    out.debug.full_inbox = rcpt.code;
    return out;
  }
  if (kind === 'exists') {
    // Gmail "receiving mail at a rate...": the server named this as a live user that is
    // getting too much mail. Treated like an accepted RCPT; the control check still runs.
    out.debug.exists_rate_limited = rcpt.code;
  } else if (kind === 'sender' || rcpt.isTemp || (rcpt.code >= 400 && rcpt.code < 500)) {
    if (kind === 'sender') {
      // A rejection of identity A's SENDER says nothing about the mailbox. Ask again
      // under identity B. Only B's 2xx is used (mailbox accepted); a B rejection alone
      // never yields INVALID (that needs two user-unknown answers).
      const confIdentity = otherIdentity();
      const conf = await probeAcrossCandidates(candidates, probeTarget, confIdentity, controlEmail);
      if (conf.reply) out.debug.confirm_reply = String(conf.reply).slice(0, 200);
      out.debug.sender_rejected_a = rcpt.code;
      if (conf.code !== null && conf.code >= 200 && conf.code < 300) {
        out.debug.identity_disagreement = { a_code: rcpt.code, b_code: conf.code };
        activeIdentity = confIdentity;
        rcpt = conf;
        kind = 'accepted';
      } else {
        if (conf.code === null || conf.isTemp || (conf.code >= 400 && conf.code < 500)) out.debug.greylisted_or_temp = conf.code ?? rcpt.code;
        else out.debug.identity_disagreement = { a_code: rcpt.code, b_code: conf.code };
        return out;
      }
    } else {
      out.debug.greylisted_or_temp = rcpt.code;
      return out;
    }
  }
  if (rcpt.code >= 500 && kind !== 'accepted') {
    const enhanced = enhancedCode(rcpt.reply);
    if (enhanced) out.debug.rcpt_enhanced = enhanced;
    if (kind !== 'user_unknown' && kind !== 'disabled') {
      // Policy rejection of the probe itself (5.7.x, blocklists, "access denied" off
      // Microsoft 365, unparseable wording): the server refused the conversation, it did
      // not prove the mailbox is gone. Stay honest: unknown.
      out.debug.policy_rejection = { code: rcpt.code, enhanced: enhanced || null, kind };
      return out;
    }
    if (isForwarding) {
      // The forwarder rejected at RCPT, but it answers for the domain, not the real
      // mailbox: this cannot prove the mailbox does not exist. Stay honest: unknown.
      out.debug.forwarding_rcpt_rejected = rcpt.code;
      return out;
    }
    // User-unknown or disabled under identity A. Some hosts (Proofpoint PPE,
    // PrivateEmail) reject by SENDER identity with 5.1.x codes for mailboxes that
    // exist: confirm under identity B before calling this mailbox non-existent.
    const confIdentity = otherIdentity();
    const conf = await probeAcrossCandidates(candidates, probeTarget, confIdentity, controlEmail);
    if (conf.reply) out.debug.confirm_reply = String(conf.reply).slice(0, 200);
    const confKind = conf.code === null ? 'none' : kindOf(conf);
    if (conf.code !== null && conf.code >= 200 && conf.code < 300) {
      // The other identity was accepted: the mailbox exists; the first rejection was
      // sender policy.
      out.debug.identity_disagreement = { a_code: rcpt.code, b_code: conf.code };
      activeIdentity = confIdentity;
      rcpt = conf;
    } else if (confKind === 'user_unknown' || confKind === 'disabled') {
      // Two independent sender identities rejected this mailbox: INVALID stands.
      out.is_reachable = 'invalid';
      out.debug.rcpt_code = rcpt.code;
      out.debug.confirmed_two_identities = true;
      out.debug.invalid_kind = (kind === 'disabled' || confKind === 'disabled') ? 'disabled'
        : (M365_MX_PATTERN.test(rcpt.host || primaryHost) && enhanced === '5.4.1' ? 'm365_not_found' : 'user_unknown');
      if (out.debug.invalid_kind === 'disabled') out.smtp.is_disabled = true;
      return out;
    } else {
      out.debug.identity_disagreement = { a_code: rcpt.code, b_code: conf.code };
      if (conf.isTemp || (conf.code !== null && conf.code >= 400 && conf.code < 500)) {
        out.debug.greylisted_or_temp = conf.code;
      }
      return out; // unknown: B was policy-rejected, inconclusive, or unreachable
    }
  }
  // RCPT accepted (2xx, or the "exists" rate reply).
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
  // Catch-all control: use the same session's answer when the server gave a final one;
  // otherwise ask again in a fresh session (v1.3 behaviour).
  let ca = rcpt.control;
  const sameSessionFinal = ca && ca.code !== null && !ca.isTemp && ca.code !== 421;
  if (sameSessionFinal) out.debug.control_same_session = true;
  else ca = await probeAcrossCandidates(candidates, controlEmail, activeIdentity);
  if (ca.reply) out.debug.control_reply = String(ca.reply).slice(0, 200);
  if (ca.code === null || ca.isTemp || ca.code < 500) {
    if (!(ca.code !== null && ca.code >= 200 && ca.code < 300)) {
      // The catch-all control did not get a definitive answer (timeout, 4xx deferral).
      // Not-catch-all is unproven, so SAFE is unproven: stay UNKNOWN.
      out.smtp.is_deliverable = false;
      out.debug.control_inconclusive = ca.code === null ? (ca.error || 'no_reply') : ca.code;
      if (ca.isTemp || (ca.code !== null && ca.code >= 400)) out.debug.greylisted_or_temp = ca.code;
      return out;
    }
  }
  if (ca.code !== null && ca.code >= 500) {
    const caKind = classifyReply(ca.code, ca.reply, ca.host || primaryHost);
    if (caKind === 'policy' || caKind === 'sender' || caKind === 'full' || caKind === 'exists') {
      // Control refused by POLICY (reputation block, sender rejection), not as a
      // recipient: not-catch-all is unproven. A plain 5xx on the made-up address right
      // after the real one was accepted IS recipient-specific, so it still counts.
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
  const WORKER_COUNT = emails.length > 20 ? 12 : Math.min(4, Math.max(1, emails.length));
  dnsCache.enabled = emails.length > 1;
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
