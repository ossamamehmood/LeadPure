// Offline test of the real SMTP conversation in engine/probe.mjs (v1.4.0):
// EHLO with HELO fallback, two recipients in one session, a server that hangs up
// after the first RCPT, a 421 mid-session, and the 2-connections-per-IP cap.
// Runs a fake mail server on 127.0.0.1 (high port, no root needed).
// Run: node engine/tests/smtp-session.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let src = fs.readFileSync(path.join(here, '..', 'probe.mjs'), 'utf8');
for (const f of ['disposable-domains.json', 'free-email-domains.json']) {
  src = src.replace(`new URL('./data/${f}', import.meta.url)`, 'new URL(' + JSON.stringify(pathToFileURL(path.join(here, '..', 'data', f)).href) + ')');
}
src = src.replace(/^main\(\)\.catch.*$/m, '');
src += '\nexport { smtpProbe, probeAcrossCandidates };\n';
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lp-smtp-')), 'probe_session.mjs');
fs.writeFileSync(tmp, src);

// Scripted fake server: `mode` decides how it answers.
let mode = 'normal';
let open = 0; let maxOpen = 0; let log = [];
const server = net.createServer((sock) => {
  // A session counts as open from connect until QUIT (or the socket closing),
  // which is exactly the window the client holds its per-IP slot.
  open++; maxOpen = Math.max(maxOpen, open);
  let counted = true;
  const release = () => { if (counted) { counted = false; open--; } };
  sock.on('close', release);
  let rcpts = 0; let buf = '';
  const say = (l) => sock.write(l + '\r\n');
  setTimeout(() => say('220 fake.test ESMTP'), mode === 'slow' ? 150 : 0);
  sock.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      log.push(line.split(' ')[0]);
      if (/^EHLO/i.test(line)) { if (mode === 'noehlo' || mode === 'refusehelo') say('502 5.5.2 Command not recognized'); else { say('250-fake.test'); say('250 PIPELINING'); } }
      else if (/^HELO/i.test(line)) say(mode === 'refusehelo' ? '550 5.7.1 Client host [1.2.3.4] blocked using zen.spamhaus.org' : '250 fake.test');
      else if (/^MAIL FROM/i.test(line)) say('250 2.1.0 Ok');
      else if (/^RCPT TO/i.test(line)) {
        rcpts++;
        if (rcpts === 1) say('250 2.1.5 Ok');
        else if (mode === 'hangup') { sock.destroy(); return; }
        else if (mode === 'close421') say('421 4.7.0 closing connection');
        else say('550 5.1.1 <x>: Recipient address rejected: User unknown');
        if (rcpts === 2) release();
      } else if (/^QUIT/i.test(line)) { say('221 Bye'); sock.end(); }
    }
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
process.env.LEADPURE_TEST_SMTP_PORT = String(server.address().port);
const { smtpProbe, probeAcrossCandidates } = await import(pathToFileURL(tmp).href);

let fail = 0;
const check = (name, cond, extra) => { if (!cond) fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)}`); };
const ID = { helo: 'leadpure.ai', from: 'verify@leadpure.ai' };

mode = 'normal'; log = [];
let r = await smtpProbe('127.0.0.1', 'fake.test', ['a@biz.com', 'ctl@biz.com'], ID);
check('EHLO, target 250 and control 550 in ONE session', r.code === 250 && r.control && r.control.code === 550 && log.filter((c) => /^EHLO$/i.test(c)).length === 1 && log.filter((c) => /^RCPT$/i.test(c)).length === 2, { r, log });

mode = 'noehlo'; log = [];
r = await smtpProbe('127.0.0.1', 'fake.test', ['a@biz.com', 'ctl@biz.com'], ID);
check('EHLO refused -> HELO fallback still gets both answers', r.code === 250 && r.control && r.control.code === 550 && log.includes('HELO'), { r, log });

mode = 'hangup';
r = await smtpProbe('127.0.0.1', 'fake.test', ['a@biz.com', 'ctl@biz.com'], ID);
check('server hangs up after first RCPT -> target kept, control undefined', r.code === 250 && r.control === undefined, r);

mode = 'normal'; log = [];
r = await smtpProbe('127.0.0.1', 'fake.test', ['a@biz.com', 'ctl@biz.com'], ID);
await new Promise((res) => setTimeout(res, 100));
check('session ends with a QUIT the server actually receives', log.includes('QUIT'), { log });

mode = 'close421';
r = await smtpProbe('127.0.0.1', 'fake.test', ['a@biz.com', 'ctl@biz.com'], ID);
check('421 on control -> reported as temporary, no further commands', r.code === 250 && r.control && r.control.code === 421 && r.control.isTemp === true, r);

mode = 'normal';
r = await smtpProbe('127.0.0.1', 'fake.test', 'a@biz.com', ID);
check('single recipient still works (confirm sessions)', r.code === 250 && r.control === undefined, r);

await new Promise((r) => setTimeout(r, 300));
mode = 'slow'; maxOpen = 0;
const cands = [{ host: 'fake.test', ip: '127.0.0.1' }];
await Promise.all(Array.from({ length: 6 }, (_, i) => probeAcrossCandidates(cands, `u${i}@biz.com`, ID, `c${i}@biz.com`)));
check('6 parallel checks to one server never exceed 2 open connections', maxOpen <= 2 && maxOpen >= 1, { maxOpen });

// v1.8: when every candidate refuses at the greeting, the server's own words must reach
// the result (evidence line, instant second try and fast re-check all read them).
await new Promise((res) => setTimeout(res, 100));
mode = 'refusehelo';
const refused = await probeAcrossCandidates(cands, 'a@biz.com', ID, 'ctl@biz.com');
check('greeting refused -> error code AND the server\'s reply are kept', refused.code === null && refused.error === 'helo_550' && /spamhaus/i.test(refused.reply || ''), refused);

server.close();
console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
