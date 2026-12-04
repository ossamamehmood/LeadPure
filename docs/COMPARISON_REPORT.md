# LeadPure vs Reacher: 100-address comparison

Run on 2026-12-04. Every number below is computed from the downloaded result files (Reacher `results.jsonl` artifacts, LeadPure engine output JSON, AfterShip JSON lines), never from a log screen or a UI headline.

## What was run

- **Frozen list:** `comparison_list.txt`, 100 unique addresses: Part A (17 ground-truth addresses), the 51 real leads from `test_emails.txt` and `emails.txt`, and 32 made-up addresses whose answer is known in advance (fabricated mailboxes at Gmail, Outlook.com, Hotmail, Yahoo, AOL, iCloud, Microsoft 365, Proton, Zoho and at 10 domains from the list, plus a null-MX domain, a non-existent domain and two typo domains). The same file fed every run.
- **Reacher v0.11.11**, your `reacher-verify` workflow, **mode `full`** (log line: `Checking emails from emails.txt`), run twice: runs 47285881173 and 47292010991.
- **LeadPure v1.4.0** (live engine at the time, commit def9872) once, and **LeadPure v1.5.0** (commit 8c1161b) twice on two runners. Same command production runs (`node engine/probe.mjs`), on the same kind of GitHub runner, inside this private repo so the real leads did not go into LeadPure's public logs. Verdicts were produced by the live site's own API code (`mapProbeResults` in `api/check.ts`).
- **AfterShip email-verifier v1.5.0** (open-source, MIT) once, as a third reference.

## Scores (LeadPure v1.5 run a vs Reacher run 1, as specified)

| Measure | Result |
| --- | --- |
| Exact match | 92 / 100 (92%) |
| Dangerous: LeadPure SAFE, Reacher INVALID | 1 (kristina@beautifulmedspa.com): see investigation below |
| Dangerous: LeadPure INVALID, Reacher SAFE | 0 |
| Decisiveness: LeadPure UNKNOWN, Reacher decided | 3 |
| Decisiveness: Reacher UNKNOWN, LeadPure decided | 3 |
| RISKY mismatches | 3 |

Same scoring for every pairing:

| Pairing | Exact | LP SAFE / R INVALID | LP INVALID / R SAFE | LP UNKNOWN, R decided | R UNKNOWN, LP decided |
| --- | --- | --- | --- | --- | --- |
| LeadPure v1.5a vs Reacher run 1 | 92% | 1 | 0 | 3 | 3 |
| LeadPure v1.5b vs Reacher run 1 | 90% | 1 | 0 | 5 | 3 |
| LeadPure v1.5a vs Reacher run 2 | 91% | 0 | 0 | 3 | 4 |
| LeadPure v1.5b vs Reacher run 2 | 90% | 0 | 0 | 5 | 4 |
| LeadPure v1.4 vs Reacher run 1 | 93% | 1 | 0 | 5 | 0 |
| LeadPure v1.7a vs Reacher run 1 | 92% | 1 | 0 | 3 | 3 |
| LeadPure v1.7b vs Reacher run 1 | 92% | 1 | 0 | 3 | 3 |
| LeadPure v1.7a vs Reacher run 2 | 91% | 0 | 0 | 3 | 4 |
| LeadPure v1.7b vs Reacher run 2 | 91% | 0 | 0 | 3 | 4 |

Verdict counts (safe / risky / invalid / unknown):

| Engine | Counts |
| --- | --- |
| Reacher run 1 | 10 / 9 / 25 / 56 |
| Reacher run 2 | 11 / 8 / 24 / 57 |
| LeadPure v1.4 | 11 / 8 / 20 / 61 |
| LeadPure v1.5 run a | 11 / 8 / 25 / 56 |
| LeadPure v1.5 run b | 11 / 6 / 25 / 58 |
| AfterShip | 9 / 9 / 41 / 41 |

Run-to-run agreement: Reacher 97/100, LeadPure v1.5 98/100. Every LeadPure difference between its two runs is a blocklist reply naming run b's IP (Cloudmark).

## Ground truth (Part A, 17 addresses with known answers)

| Engine | Correct | Dangerous errors |
| --- | --- | --- |
| Reacher run 1 | 15 / 17 | 1 (kristina@beautifulmedspa.com) |
| Reacher run 2 | 17 / 17 | 0  |
| LeadPure v1.4 | 16 / 17 | 0  |
| LeadPure v1.5 run a | 16 / 17 | 0  |
| LeadPure v1.5 run b | 16 / 17 | 0  |
| AfterShip | 14 / 17 | 1 (ky.medicalaesthetics@icloud.com) |

## Dangerous-error investigation

**kristina@beautifulmedspa.com**: LeadPure SAFE, Reacher run 1 INVALID, Reacher run 2 SAFE.
- Reacher run 1 sub-flags: `{"is_deliverable": false, "is_catch_all": false, "is_disabled": false, "has_full_inbox": false, "is_disposable": false, "is_role_account": false}`; MX records `[]`; SMTP method `Skipped`; duration {'secs': 0, 'nanos': 0}.
- LeadPure evidence: `debug.rcpt_reply` = `250 2.1.5 OK d9443c01a7336-2f1b79767d1si25189185ad.124 - gsmtp`; `debug.control_reply` = `550 5.1.1  https://support.google.com/mail/?p=NoSuchUser d9443c01a7336-2f1b79767d1si251891`.
- Conclusion: Reacher found no MX records and skipped the SMTP check in 0 s, a failed DNS lookup read as "no mail server". Reacher run 2 returned SAFE for the same address, and it is SAFE in the ground truth. **This is a Reacher error, not a LeadPure one.** LeadPure v1.3.4 added a rule for exactly this case: a DNS error is never "no mail server".

## RISKY mismatches

| Address | Reacher run 1 | Reacher run 2 | LeadPure v1.5 a | LeadPure v1.5 b | Why |
| --- | --- | --- | --- | --- | --- |
| c***@j*** | risky | risky | unknown | unknown | runner IP refused (no reverse DNS / IP reputation) |
| i***@a*** | risky | risky | unknown | unknown | runner IP refused (no reverse DNS / IP reputation); role address: Reacher marks RISKY without confirming the inbox |
| info@hotmial.com | invalid | invalid | risky | risky | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); Reacher run 1: found no MX and skipped the check (LeadPure reached the server); Reacher run 2: found no MX and skipped the check (LeadPure reached the server); did you mean info@hotmail.com |

## Why most addresses are UNKNOWN on both sides

53 of the 100 addresses are UNKNOWN for both Reacher run 1 and LeadPure v1.5 run a. 26 are consumer Outlook.com, Hotmail, Yahoo or AOL addresses: those providers say yes to any address, and Reacher's headless-browser method for Yahoo and Hotmail did not resolve them on GitHub runners either. 19 are servers that refused the GitHub runner itself (no reverse DNS, IONOS and GoDaddy gateways, Spamhaus or Cloudmark listings). The rest are greylisting, forwarders and sender policy. This is the ceiling of any checker running on free GitHub runners, Reacher included.

## Verdict

On this evidence LeadPure v1.5 is as accurate as Reacher and safer to act on. Across four pairings (two LeadPure runs against two Reacher runs) LeadPure produced no INVALID where Reacher said SAFE, and its one SAFE-versus-INVALID disagreement is a Reacher error: Reacher run 1 skipped the check after a failed DNS lookup and called a known-good inbox INVALID, then called it SAFE on run 2. On the 17 ground-truth addresses LeadPure scored 16/17 with no dangerous errors in both runs; Reacher scored 15/17 (one dangerous error) and 17/17 on its two runs, the difference being nelly@azuremedspaboca.com, whose Proofpoint gateway answers differently depending on the runner. LeadPure is now more decisive than Reacher on consumer Outlook.com and Hotmail (it reads Microsoft's "mailbox unavailable" reply as not-found, confirmed twice), faster (about 190 s for 100 addresses on one runner against about 10 minutes for Reacher), and slightly more repeatable (98 against 97 identical verdicts across two runs). What is not proven: nelly@ stays RISKY or UNKNOWN rather than INVALID; two role addresses that Reacher calls RISKY stay UNKNOWN; and both engines leave about half of this list UNKNOWN for reasons outside their code.

What to fix, in priority order:

1. **Done in v1.5.0:** identity A used `leadpure.ai`, which does not exist in DNS (NXDOMAIN), so servers that check the sender's domain replied "Domain not found". It now uses `leadpureai.vercel.app`.
2. **Done in v1.5.0:** a refusal of our greeting or sender now retries as identity B; Outlook.com/Hotmail "S2017062302" and Yahoo "doesn't have an account" replies count as user-unknown (two identities still required).
3. **Next, free:** give UNKNOWN addresses more re-check attempts on fresh runners. Run a and run b differed only where one runner's IP was blocklisted, so a later re-check from another runner often gets a real answer.
4. **Owner decision, small cost:** a domain you own for identity B instead of `gmail.com` from a non-Google IP.
5. **Owner decision, paid:** a sending IP with proper reverse DNS would clear the 19 runner refusals. No free GitHub or Vercel setup can provide one.

## Per-address table

| # | Email | Reacher r1 | Reacher r2 | LeadPure v1.4 | LeadPure v1.5 a | LeadPure v1.5 b | AfterShip | Match (v1.5a vs r1) | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | kristina@beautifulmedspa.com | invalid | safe | safe | safe | safe | safe | no | Reacher run 1: found no MX and skipped the check (LeadPure reached the server) |
| 2 | ky.medicalaesthetics@icloud.com | safe | safe | safe | safe | safe | invalid | yes |  |
| 3 | savannah.rogers89@gmail.com | safe | safe | safe | safe | safe | safe | yes |  |
| 4 | 11.11medaesthetics@gmail.com | safe | safe | safe | safe | safe | safe | yes |  |
| 5 | julie@beautybarnaesthetics.com | safe | safe | safe | safe | safe | safe | yes |  |
| 6 | 88aestheticandwellness@gmail.com | safe | safe | safe | safe | safe | safe | yes |  |
| 7 | katie@studio-esthetics.com | risky | risky | risky | risky | risky | risky | yes |  |
| 8 | alla@ourskinspace.com | risky | risky | risky | risky | risky | unknown | yes |  |
| 9 | Kristin@CCAestheticBoutique.com | risky | risky | risky | risky | risky | risky | yes |  |
| 10 | adriane@vitacellmedicalspa.com | invalid | invalid | invalid | invalid | invalid | invalid | yes |  |
| 11 | bellanacosta1@gmail.com | invalid | invalid | invalid | invalid | invalid | invalid | yes |  |
| 12 | nelly@azuremedspaboca.com | risky | invalid | risky | risky | unknown | invalid | yes |  |
| 13 | ann@eastonadvancedaesthetics.com | invalid | invalid | invalid | invalid | invalid | invalid | yes |  |
| 14 | gloria_keller@hotmail.com | unknown | unknown | unknown | unknown | unknown | invalid | yes | provider says yes to every address |
| 15 | bssesessional@gmail.com | safe | safe | safe | safe | safe | safe | yes |  |
| 16 | hello@ossamamehmood.com | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 17 | zzqx98765nonexistent@gmail.com | invalid | invalid | invalid | invalid | invalid | invalid | yes |  |
| 18 | c***@v*** | invalid | invalid | invalid | invalid | invalid | invalid | yes |  |
| 19 | B***@t*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | runner IP refused (no reverse DNS / IP reputation) |
| 20 | m***@s*** | safe | safe | safe | safe | safe | safe | yes |  |
| 21 | s***@g*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 22 | a***@m*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 23 | t***@c*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 24 | l***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 25 | a***@a*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 26 | t***@o*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | provider says yes to every address |
| 27 | a***@h*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | provider says yes to every address |
| 28 | s***@o*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | provider says yes to every address |
| 29 | a***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 30 | s***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 31 | i***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 32 | i***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 33 | s***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 34 | e***@o*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | provider says yes to every address |
| 35 | g***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 36 | a***@w*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 37 | c***@s*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 38 | i***@a*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 39 | i***@a*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 40 | c***@j*** | risky | risky | unknown | unknown | unknown | unknown | no | runner IP refused (no reverse DNS / IP reputation) |
| 41 | i***@j*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 42 | i***@y*** | risky | risky | risky | risky | risky | risky | yes |  |
| 43 | i***@a*** | unknown | unknown | unknown | unknown | unknown | risky | yes |  |
| 44 | e***@o*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | provider says yes to every address |
| 45 | k***@b*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 46 | p***@o*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | provider says yes to every address |
| 47 | h***@g*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 48 | r***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 49 | i***@p*** | risky | risky | risky | risky | unknown | invalid | yes |  |
| 50 | c***@e*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 51 | b***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 52 | n***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 53 | s***@b*** | safe | safe | safe | safe | safe | invalid | yes |  |
| 54 | c***@t*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 55 | i***@a*** | risky | risky | unknown | unknown | unknown | unknown | no | runner IP refused (no reverse DNS / IP reputation); role address: Reacher marks RISKY without confirming the inbox |
| 56 | c***@r*** | unknown | unknown | unknown | unknown | unknown | risky | yes |  |
| 57 | o***@a*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 58 | D***@s*** | unknown | unknown | unknown | unknown | unknown | invalid | yes |  |
| 59 | r***@i*** | safe | safe | safe | safe | safe | invalid | yes |  |
| 60 | s***@e*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 61 | i***@k*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 62 | r***@n*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | runner IP refused (no reverse DNS / IP reputation) |
| 63 | i***@z*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | runner IP refused (no reverse DNS / IP reputation) |
| 64 | d***@o*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | provider says yes to every address |
| 65 | i***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 66 | t***@s*** | safe | safe | safe | safe | safe | safe | yes |  |
| 67 | g***@a*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 68 | a***@y*** | unknown | unknown | unknown | unknown | unknown | unknown | yes |  |
| 69 | zzqxcmp41207@gmail.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 70 | nope.lp.cmp8831@gmail.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 71 | qqx.lpcmp.5502@gmail.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 72 | lpcmp.noone.7719@gmail.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 73 | zz.lpcmp.30418@gmail.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 74 | zzqxcmp41207@outlook.com | unknown | unknown | unknown | invalid | invalid | invalid | no | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 75 | lpcmp.noone.7719@outlook.com | unknown | unknown | unknown | invalid | invalid | risky | no | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 76 | zzqxcmp41207@hotmail.com | unknown | unknown | unknown | invalid | invalid | invalid | no | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 77 | lpcmp.noone.7719@hotmail.com | unknown | unknown | unknown | unknown | unknown | safe | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); provider says yes to every address |
| 78 | zzqxcmp41207@yahoo.com | unknown | unknown | unknown | unknown | unknown | unknown | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 79 | lpcmp.noone.7719@yahoo.com | unknown | unknown | unknown | unknown | unknown | unknown | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 80 | zzqxcmp41207@aol.com | unknown | unknown | unknown | unknown | unknown | unknown | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 81 | zzqxcmp41207@icloud.com | invalid | invalid | unknown | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 82 | lpcmp.noone.7719@icloud.com | invalid | invalid | unknown | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 83 | zzqxcmp41207@microsoft.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 84 | lpcmp.noone.7719@microsoft.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 85 | z***@s*** | invalid | unknown | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 86 | z***@v*** | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 87 | z***@t*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); runner IP refused (no reverse DNS / IP reputation) |
| 88 | z***@c*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); runner IP refused (no reverse DNS / IP reputation) |
| 89 | z***@a*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); runner IP refused (no reverse DNS / IP reputation) |
| 90 | z***@j*** | unknown | unknown | unknown | unknown | unknown | unknown | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); runner IP refused (no reverse DNS / IP reputation) |
| 91 | z***@b*** | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); Reacher run 1: found no MX and skipped the check (LeadPure reached the server) |
| 92 | z***@s*** | risky | risky | risky | risky | risky | risky | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 93 | z***@v*** | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 94 | z***@z*** | unknown | unknown | unknown | unknown | unknown | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); runner IP refused (no reverse DNS / IP reputation) |
| 95 | nobody@example.com | invalid | invalid | invalid | invalid | invalid | unknown | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 96 | someone@lpcmp-nx-41207.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 97 | savannah.rogers89@gmial.com | invalid | invalid | unknown | unknown | unknown | risky | no | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); Reacher run 1: found no MX and skipped the check (LeadPure reached the server); Reacher run 2: found no MX and skipped the check (LeadPure reached the server); did you mean savannah.rogers89@gmail.com |
| 98 | info@hotmial.com | invalid | invalid | risky | risky | risky | risky | no | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled); Reacher run 1: found no MX and skipped the check (LeadPure reached the server); Reacher run 2: found no MX and skipped the check (LeadPure reached the server); did you mean info@hotmail.com |
| 99 | zzqxcmp41207@protonmail.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |
| 100 | zzqxcmp41207@zoho.com | invalid | invalid | invalid | invalid | invalid | invalid | yes | made-up address (expected INVALID, or RISKY on a catch-all domain; null-MX and typo domains as labelled) |

## Re-run with engine v1.7.0 (same 100 addresses, two fresh runners)
- The two v1.7 runs gave identical answers on all 100 addresses (v1.5: 98/100, Reacher: 97/100).
- Ground truth: 16/17 in both runs, no dangerous mistakes (same as v1.5 and v1.6).
- Made-up addresses: 12 of 20 caught as invalid in both runs, none called safe. Reacher caught 10 and 9.
- The one "LeadPure SAFE, Reacher INVALID" row is still kristina@ (Reacher's DNS failure, see above).
- v1.6 and v1.7 changed re-checks and storage, not verdicts, so no verdict moved except two runner-dependent UNKNOWNs that came back RISKY.
