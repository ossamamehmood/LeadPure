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
src = src.replace('async function main()', 'export { probeOnce, DISPOSABLE_DOMAINS };\nasync function main_disabled()');
src = src.replace(/^main\(\)\.catch.*$/m, '');
src = src.replace("new URL('../src/lib/disposable-domains.json', import.meta.url)", JSON.stringify(pathToFileURL(path.join(here, '..', '..', 'src', 'lib', 'disposable-domains.json')).href).replace(/^/, 'new URL(') + ')');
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
const { probeOnce, setScript, setConfirm, DISPOSABLE_DOMAINS } = await import(pathToFileURL(tmp).href);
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
];
let fail=0;
for (const [name,email,mx,script,exp] of cases){ const o=typeof mx==='object'?mx:{}; MX=typeof mx==='string'?mx:'mx.biz.com'; MXERR=o.mxErr||null; AERR=o.aErr||null; setConfirm(o.confirm||{confirmed:false,error:'not_set'}); setScript(script); const r=await probeOnce(email);
  const pass=r.is_reachable===exp; if(!pass) fail++;
  console.log(`${pass?'PASS':'FAIL'}  ${name}  => ${r.is_reachable}${pass?'':' '+JSON.stringify(r.debug)}`); }
if (DISPOSABLE_DOMAINS.size < 9000) { fail++; console.log(`FAIL  disposable list size ${DISPOSABLE_DOMAINS.size} < 9000`); } else console.log(`PASS  disposable list loaded from repo path: ${DISPOSABLE_DOMAINS.size} domains`);
console.log(fail?`${fail} FAILED`:'ALL PASS'); process.exit(fail?1:0);
