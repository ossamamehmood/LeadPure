// Offline verdict-logic tests for engine/probe.mjs (no network, no port 25).
// Builds a copy of probe.mjs with DNS and the SMTP transport stubbed, then feeds
// scripted mail-server replies through the real decision code.
// Run: node engine/tests/verdict-logic.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
let src = fs.readFileSync(path.join(here, '..', 'probe.mjs'), 'utf8');
src = src.replace('async function probeAcrossCandidates(', 'async function probeAcrossCandidates_real(');
src = src.replace('async function main()', 'export { probeOnce, DISPOSABLE_DOMAINS, FREE_EMAIL_DOMAINS };\nasync function main_disabled()');
src = src.replace(/^main\(\)\.catch.*$/m, '');
for (const f of ['disposable-domains.json', 'free-email-domains.json']) {
  src = src.replace(`new URL('./data/${f}', import.meta.url)`, 'new URL(' + JSON.stringify(pathToFileURL(path.join(here, '..', 'data', f)).href) + ')');
}
src = src.replace('async function confirmNoMailHost(', 'async function confirmNoMailHost_real(');
src += `\nexport let CONFIRM = { confirmed: true }; export function setConfirm(c){ CONFIRM = c; }\nasync function confirmNoMailHost(){ return CONFIRM; }\n`;
src += `\nlet SCRIPT=[]; export function setScript(s){SCRIPT=s.slice();}\nasync function probeAcrossCandidates(){ const r=SCRIPT.shift(); return {sawConnect:true, connected:true, ...r}; }\n`;
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lp-probe-')), 'probe_test.mjs');
fs.writeFileSync(tmp, src);
import { promises as dns } from 'node:dns';
let MX='mx.example.com'; let MXERR=null; let AERR=null;
const err=(code)=>Object.assign(new Error(code),{code});
dns.resolveMx = async () => { if (MXERR) throw err(MXERR); return [{ exchange: MX, priority: 10 }]; };
dns.resolve4 = async (h) => { if (AERR && !String(h).startsWith('mx')) throw err(AERR); return ['192.0.2.1']; };
const { probeOnce, setScript, setConfirm, DISPOSABLE_DOMAINS, FREE_EMAIL_DOMAINS } = await import(pathToFileURL(tmp).href);
const ok = (code, reply) => ({ code, reply, isTemp: code>=400&&code<500 });
const cases = [
 ['gmail live + control 5.1.1 -> safe','a@gmail.com','gmail-smtp-in.l.google.com',[ok(250,'250 2.1.5 OK'),ok(550,'550 5.1.1 NoSuchUser')],'safe'],
 ['catch-all biz -> risky','a@biz.com','aspmx.l.google.com',[ok(250,'250 OK'),ok(250,'250 OK')],'risky'],
 ['dead: two identities 5.1.1 -> invalid','a@biz.com','mx.biz.com',[ok(550,'550 5.1.1 unknown'),ok(550,'550 5.1.1 unknown')],'invalid'],
 ['A 5.1.8 sender, B 250, ctl 550 -> safe','a@biz.com','mx1.ppe-hosted.com',[ok(550,'550 5.1.8 Sender address rejected'),ok(250,'250 2.1.5 Ok'),ok(550,'550 5.1.1 no')],'safe'],
 ['iCloud A 4.1.8, B 250, ctl 550 -> safe','a@icloud.com','mx01.mail.icloud.com',[ok(450,'450 4.1.8 <verify@leadpure.ai>: Sender address rejected: Domain not found'),ok(250,'250 2.1.5 Ok'),ok(550,'550 5.1.1 unknown')],'safe'],
 ['iCloud A 4.1.8, B 4xx -> unknown','a@icloud.com','mx01.mail.icloud.com',[ok(450,'450 4.1.8 Sender address rejected'),ok(451,'451 try later')],'unknown'],
 ['iCloud A 4.1.8, B 550 5.1.1 -> unknown (never single-identity invalid)','a@icloud.com','mx01.mail.icloud.com',[ok(450,'450 4.1.8 Sender address rejected'),ok(550,'550 5.1.1 unknown')],'unknown'],
 ['plain greylist 451 -> unknown','a@biz.com','mx.biz.com',[ok(451,'451 4.7.1 greylisted')],'unknown'],
 ['hotmail rcpt 250 -> unknown (unverifiable)','a@hotmail.com','hotmail-com.olc.protection.outlook.com',[ok(250,'250 2.1.5 Recipient OK')],'unknown'],
 ['yahoo rcpt 250 -> unknown','a@yahoo.com','mta5.am0.yahoodns.net',[ok(250,'250 recipient ok')],'unknown'],
 ['M365 tenant still verifiable -> safe','a@corp.com','corp-com.mail.protection.outlook.com',[ok(250,'250 OK'),ok(550,'550 5.1.10 RecipientNotFound')],'safe'],
 ['control timeout -> unknown','a@biz.com','mx.biz.com',[ok(250,'250 OK'),{code:null,error:'timeout'}],'unknown'],
 ['control 4xx -> unknown','a@biz.com','mx.biz.com',[ok(250,'250 OK'),ok(451,'451 slow down')],'unknown'],
 ['control policy 5.7.1 -> unknown','a@biz.com','mx.biz.com',[ok(250,'250 OK'),ok(550,'550 5.7.1 blocked using Proofpoint Dynamic Reputation')],'unknown'],
 ['freemail accepts control (icloud) -> unknown','a@icloud.com','mx01.mail.icloud.com',[ok(250,'250 OK'),ok(250,'250 OK')],'unknown'],
 ['policy 5.7.1 on rcpt -> unknown','a@biz.com','mx.biz.com',[ok(550,'550 5.7.1 policy')],'unknown'],
 ['DNS timeout x3 -> unknown (never invalid)','a@biz.com',{mxErr:'ETIMEOUT'},[],'unknown'],
 ['DNS SERVFAIL -> unknown','a@biz.com',{mxErr:'ESERVFAIL'},[],'unknown'],
 ['NXDOMAIN confirmed by 2nd resolver -> invalid','a@nx.invalid',{mxErr:'ENOTFOUND',aErr:'ENOTFOUND',confirm:{confirmed:true}},[],'invalid'],
 ['NXDOMAIN locally but 2nd resolver has MX -> probes -> safe','a@biz.com',{mxErr:'ENOTFOUND',aErr:'ENOTFOUND',confirm:{confirmed:false,records:[{exchange:'mx.biz.com',priority:1}]}},[ok(250,'250 OK'),ok(550,'550 5.1.1 no')],'safe'],
 ['NXDOMAIN locally, 2nd resolver errors -> unknown','a@biz.com',{mxErr:'ENOTFOUND',aErr:'ENOTFOUND',confirm:{confirmed:false,error:'ETIMEOUT'}},[],'unknown'],
 ['no MX but A lookup times out -> unknown','a@biz.com',{mxErr:'ENODATA',aErr:'ETIMEOUT'},[],'unknown'],
 ['disposable domain -> risky, never invalid','a@mailinator.com','mx.mailinator.com',[],'risky'],
 ['disposable from full list (mailshun.com) -> risky','a@mailshun.com','mx.mailshun.com',[],'risky'],
 ['role account live -> risky','info@biz.com','mx.biz.com',[ok(250,'250 OK'),ok(550,'550 5.1.1 no')],'risky'],
 // v1.4.0
 ['M365 DBEB 5.4.1 under both identities -> invalid (m365_not_found)','a@corp.com','corp-com.mail.protection.outlook.com',[ok(550,'550 5.4.1 Recipient address rejected: Access denied. AS(201806281)'),ok(550,'550 5.4.1 Recipient address rejected: Access denied. AS(201806281)')],'invalid',(r)=>r.debug.invalid_kind==='m365_not_found'],
 ['5.4.1 access denied OFF Microsoft 365 -> unknown (policy)','a@biz.com','mx.biz.com',[ok(550,'550 5.4.1 Recipient address rejected: Access denied')],'unknown',(r)=>r.debug.policy_rejection],
 ['M365 A 5.4.1, B 250, control 550 -> safe','a@corp.com','corp-com.mail.protection.outlook.com',[ok(550,'550 5.4.1 Recipient address rejected: Access denied'),ok(250,'250 2.1.5 OK'),ok(550,'550 5.1.10 RecipientNotFound')],'safe'],
 ['M365 A 5.4.1, B 4xx -> unknown (never single-identity invalid)','a@corp.com','corp-com.mail.protection.outlook.com',[ok(550,'550 5.4.1 Recipient address rejected: Access denied'),ok(451,'451 4.7.500 Server busy')],'unknown'],
 ['no enhanced code, "No such user here" x2 -> invalid','a@biz.com','mx.biz.com',[ok(550,'550 No such user here'),ok(550,'550 No such user here')],'invalid',(r)=>r.debug.invalid_kind==='user_unknown'],
 ['generic "mailbox unavailable" -> unknown','a@biz.com','mx.biz.com',[ok(550,'550 Requested action not taken: mailbox unavailable')],'unknown'],
 ['policy words beat user-unknown words -> unknown','a@biz.com','mx.biz.com',[ok(550,'550 Rejected: blocked by spam filter (no such user)')],'unknown'],
 ['disabled account x2 -> invalid, is_disabled','a@gmail.com','gmail-smtp-in.l.google.com',[ok(550,'550 5.2.1 The email account that you tried to reach is disabled'),ok(550,'550 5.2.1 The email account that you tried to reach is disabled')],'invalid',(r)=>r.smtp.is_disabled===true],
 ['disabled under A, B 250 -> not invalid','a@biz.com','mx.biz.com',[ok(550,'550 5.2.1 mailbox disabled'),ok(250,'250 OK'),ok(550,'550 5.1.1 no')],'safe'],
 ['mailbox full 552 5.2.2 -> risky, has_full_inbox','a@biz.com','mx.biz.com',[ok(552,'552 5.2.2 Mailbox full')],'risky',(r)=>r.smtp.has_full_inbox===true],
 ['over quota 452 4.2.2 -> risky','a@biz.com','mx.biz.com',[ok(452,'452 4.2.2 The email account that you tried to reach is over quota')],'risky'],
 ['Gmail "receiving mail at a rate" + control 5.1.1 -> safe','a@gmail.com','gmail-smtp-in.l.google.com',[ok(450,'450 4.2.1 The user you are trying to contact is receiving mail at a rate that prevents additional messages'),ok(550,'550 5.1.1 NoSuchUser')],'safe',(r)=>r.debug.exists_rate_limited===450],
 ['A 5.1.8 sender, B 5.1.1 -> unknown (sender refusal is not user-unknown)','a@biz.com','mx1.ppe-hosted.com',[ok(550,'550 5.1.8 Sender address rejected'),ok(550,'550 5.1.1 unknown')],'unknown'],
 ['same-session control rejected -> safe in ONE connection','a@biz.com','mx.biz.com',[{...ok(250,'250 OK'),control:ok(550,'550 5.1.1 no such user')}],'safe',(r)=>r.debug.control_same_session===true],
 ['same-session control accepted -> risky catch-all','a@biz.com','mx.biz.com',[{...ok(250,'250 OK'),control:ok(250,'250 OK')}],'risky',(r)=>r.smtp.is_catch_all===true],
 ['same-session control 421 -> asks again in new session','a@biz.com','mx.biz.com',[{...ok(250,'250 OK'),control:ok(421,'421 closing')},ok(550,'550 5.1.1 no')],'safe',(r)=>!r.debug.control_same_session],
 ['same-session control policy 5.7.1 -> unknown','a@biz.com','mx.biz.com',[{...ok(250,'250 OK'),control:ok(550,'550 5.7.1 blocked by Spamhaus')}],'unknown'],
 ['control generic 550 after real accepted -> safe (recipient-specific)','a@biz.com','mx.biz.com',[ok(250,'250 OK'),ok(550,'550 Requested action not taken: mailbox unavailable')],'safe'],
 ['RFC 7505 null MX confirmed by 2nd resolver -> invalid','a@nomail.biz','',[],'invalid',(r)=>r.debug.null_mx===true,{confirm:{confirmed:false,records:[{exchange:'',priority:0}]}}],
 ['null MX, 2nd resolver disagrees -> unknown','a@nomail.biz','',[],'unknown',null,{confirm:{confirmed:false,error:'ETIMEOUT'}}],
 ['typo domain gmial.com -> suggestion, probed, not disposable','a@gmial.com','mx.gmial.com',[ok(250,'250 OK'),ok(250,'250 OK')],'risky',(r)=>r.misc.did_you_mean==='a@gmail.com'&&r.misc.is_disposable===false],
 ['real provider ymail.com -> no typo suggestion, free-mail label','a@ymail.com','mta5.am0.yahoodns.net',[ok(250,'250 ok')],'unknown',(r)=>r.misc.did_you_mean===null&&r.misc.is_b2c===true],
 // v1.5.0
 ['A refused at MAIL FROM, B asked: 250 + control 550 -> safe','a@biz.com','mx2.titan.email',[{code:null,error:'mailfrom_550',reply:'550 5.1.8 Sender address rejected: Domain not found'},ok(250,'250 OK'),ok(550,'550 5.1.1 no')],'safe',(r)=>r.debug.identity_a_refused==='mailfrom_550'],
 ['A refused at HELO, B says user unknown, A still refused -> unknown (never one identity)','a@biz.com','mx.biz.com',[{code:null,error:'helo_550',reply:'550 HELO rejected'},ok(550,'550 5.1.1 no such user'),{code:null,error:'helo_550'}],'unknown'],
 ['A refused at MAIL FROM, B user unknown, A then user unknown -> invalid','a@biz.com','mx.biz.com',[{code:null,error:'mailfrom_550'},ok(550,'550 5.1.1 no such user'),ok(550,'550 5.1.1 no such user')],'invalid'],
 ['banner refusal is not retried as B (IP-level) -> unknown','a@biz.com','mx01.ionos.com',[{code:null,error:'banner_554'}],'unknown',(r)=>!r.debug.identity_a_refused],
 ['Outlook.com S2017062302 under both identities -> invalid','zz@outlook.com','outlook-com.olc.protection.outlook.com',[ok(550,'550 5.5.0 Requested action not taken: mailbox unavailable (S2017062302). [X.prod]'),ok(550,'550 5.5.0 Requested action not taken: mailbox unavailable (S2017062302). [Y.prod]')],'invalid'],
 ['Outlook.com S2017062302 once, B 4xx -> unknown','zz@outlook.com','outlook-com.olc.protection.outlook.com',[ok(550,'550 5.5.0 Requested action not taken: mailbox unavailable (S2017062302).'),ok(451,'451 4.7.500 busy')],'unknown'],
 ['same S2017062302 text off Microsoft consumer hosts -> unknown','zz@biz.com','mx.biz.com',[ok(550,'550 5.5.0 Requested action not taken: mailbox unavailable (S2017062302).')],'unknown'],
 ['Yahoo "doesn\'t have a yahoo.com account" x2 -> invalid','zz@yahoo.com','mta5.am0.yahoodns.net',[ok(554,"554 delivery error: dd This user doesn't have a yahoo.com account (zz@yahoo.com) [0] - mta1.mail.yahoo.com"),ok(554,"554 delivery error: dd This user doesn't have a yahoo.com account (zz@yahoo.com) [0]")],'invalid'],
];
let fail=0;
for (const [name,email,mx,script,exp,check,extra] of cases){ const o=typeof mx==='object'?mx:(extra||{}); MX=typeof mx==='string'?mx:'mx.biz.com'; MXERR=o.mxErr||null; AERR=o.aErr||null; setConfirm(o.confirm||{confirmed:false,error:'not_set'}); setScript(script); const r=await probeOnce(email);
  const pass=r.is_reachable===exp && (!check || !!check(r)); if(!pass) fail++;
  console.log(`${pass?'PASS':'FAIL'}  ${name}  => ${r.is_reachable}${pass?'':' '+JSON.stringify(r.debug)}`); }
if (FREE_EMAIL_DOMAINS.size < 20000) { fail++; console.log(`FAIL  free-mail list size ${FREE_EMAIL_DOMAINS.size}`); } else console.log(`PASS  free-mail list loaded: ${FREE_EMAIL_DOMAINS.size} domains`);
if (DISPOSABLE_DOMAINS.size < 60000) { fail++; console.log(`FAIL  disposable list size ${DISPOSABLE_DOMAINS.size} < 60000`); } else console.log(`PASS  disposable list loaded from repo path: ${DISPOSABLE_DOMAINS.size} domains`);
console.log(fail?`${fail} FAILED`:'ALL PASS'); process.exit(fail?1:0);
