# LeadPure reliability plan (Section 8.3 checkpoint)

Written 2026-12-04 after the testing phase. Every number below was derived from a
result file on the `results` branch, not from the UI or from a summary. Engine at
time of writing: v1.3.4 (`engine/probe.mjs`), deployed from `main`. Engine v1.4.0 and its
staging results are in section 5.

## 1. What was found

| # | Defect | Severity | How it showed up (evidence) |
|---|---|---|---|
| A | Re-check drain dispatch sent no `request_id` (422) | Blocker | recheck-queue runs #11, #12 failed. `BATCH_ID=...` was a trailing argv entry, not an env var. |
| B | Consumer Hotmail/Outlook/Yahoo: an accepted RCPT treated as proof | Wrong verdicts | gloria_keller@hotmail.com: RISKY on single path (control accepted), SAFE on bulk (control not accepted). RCPT reply `250 2.1.5 Recipient OK` both times. |
| C | Catch-all control with no definitive answer counted as "not catch-all", so SAFE | Wrong verdicts | Same address as B. Control reply was never recorded. |
| D | iCloud `450 4.1.8 Sender address rejected` (rejects OUR sender) treated as greylisting | Lost decisiveness | ky.medicalaesthetics@icloud.com (Reacher SAFE) stuck UNKNOWN. |
| E | DNS lookup error treated as "no MX", so INVALID | **Dangerous** | 500-address run 1: kristina@beautifulmedspa.com (Google Workspace, Reacher SAFE) returned INVALID with `debug.no_mx: true`. |
| F | Resume re-dispatched a chunk that was still running | Data integrity | Run `lp_1796348192250_8fbf6d`: two chunk-0 runs, last write won; dashboard showed 9 SAFE, file had 6. |
| G | Definitive rate rounded up | Honesty | 498/500 shown as "100%". |
| H | Re-check spacing: final attempt could fire immediately after a stall | Decisiveness | 4 queue items had `nextAttemptAt` in the past after attempt 1. |
| I | Scheduled drain unreliable | Decisiveness | `*/15` cron fired about once a day (#11 Dec 2, #12 Dec 3). |
| J | Disposable list: only 25 hardcoded domains active | Coverage | 9,226-domain list in repo was never loaded (issue #1 legacy). |
| K | Hand-typed version label | Staleness | Footer said "Engine 1.3.2 Active". |

## 2. What was fixed (all merged and live)

| Fix | Commit / PR | Verified by |
|---|---|---|
| A | `4b316ce` | recheck-queue run #13: `items selected = 9` then `items dispatched = 9`; leadpure-check run 47240336548; `queue.json` attempts 0 -> 1, 5 resolved. |
| B, C, D, H | PR #27 (v1.3.3) | 17 offline verdict tests; staging x2 identical, 16/17 exact, 0 dangerous. |
| E, F, G, K | PR #28 (v1.3.4) | 6 DNS tests; staging x2 with 81 NX domains, all `no_mx_confirmed_by: 8.8.8.8,1.1.1.1`; live 500 run 2. |
| I, J, honest reasons, evidence line, verdict memory | PR #29 | Staging 16/17, 0 dangerous; runner log `disposable list loaded: 9226 domains`; live drain run 47247759878 dispatched 4. |

Rules added to the engine (all covered by `engine/tests/verdict-logic.test.mjs`, 26 checks, run by `npm test` in CI):

- INVALID for "no mail server" requires NXDOMAIN/NODATA locally **and** from a second public resolver. Any DNS error is UNKNOWN.
- SAFE requires the made-up control address to get a definitive 5xx user-unknown. Timeout, 4xx or policy (5.7.x, reputation) on the control is UNKNOWN.
- Consumer Outlook/Hotmail (`*.olc.protection.outlook.com`) and Yahoo (`*.yahoodns.net`) are UNKNOWN when RCPT is accepted. Microsoft 365 tenants are still verified.
- A rejection of identity A's sender (x.1.7/x.1.8) asks identity B; only B's acceptance is used. INVALID still needs two 5.1.x identities.
- Disposable domains are RISKY, never INVALID.

## 3. Live acceptance results (Section 8.2)

| Test | Result | Evidence |
|---|---|---|
| 1. Single 7 | 7/7 | requestIds `lp_1796348710634_f53fe6` ... `lp_1796348720060_90371d` |
| 2. Bulk ground truth (17 + 2) | 16/17 exact, 0 dangerous (v1.3.2 baseline: 14/17) | `results/lp_1796349307633_1a73f0/` |
| 3. Bulk 100 at >= 95% definitive | **Not run: needs the owner's real 100-address list** | n/a |
| 4. Re-check drain | Pass | runs #13 and 47247759878 |
| 5. Scale 500 with mid-run reload + Resume | 500/500 rows, 500 unique, 5 runs for 5 chunks, dashboard = file (9/33/455/3), every synthetic row in its expected bucket | `results/lp_1796349307633_1a73f0/` |
| 6. Determinism | Identical except runner-IP blocklisting (Spamhaus SBL, Cloudmark): those addresses went UNKNOWN with the block reply recorded | `staging/stage_v134_a` vs `_b` |
| 7. Cancel / watchdog | Both end cleanly, no verdict, honest message | watchdog forced by stubbing polls in the page |

The 500 set is synthetic by design (200 fabricated Gmail -> INVALID, 30 at a known
catch-all -> RISKY, 251 at reserved `.invalid` domains -> INVALID, plus the 19 real
addresses), so the expected final counts were known before the run.

## 4. What remains uncertain

- **nelly@azuremedspaboca.com** (Reacher INVALID): returns RISKY (Proofpoint accepts any address under identity B) or UNKNOWN (runner IP reputation-blocked). Never dangerous; not resolvable without a sender domain with real DNS.
- **Runner IP reputation.** Some GitHub runner IPs are on Spamhaus/Cloudmark/Proofpoint lists. Those addresses become honest UNKNOWNs and go to the re-check queue, which runs later on a different runner.
- **Watchdog timing in background tabs.** The 4-minute watchdog uses a timer; a hidden tab throttles it, so it fired at about 5 minutes there. Still ends cleanly.
- **Bulk-100 definitive rate** needs the owner's real list (test 3).

## 5. Proposed next steps (Section 9, remaining)

1. Real DNS (A + MX + SPF) for `leadpure.ai`. Identity A would stop being rejected by strict hosts, which removes the main source of identity-disagreement UNKNOWNs. This needs the owner's decision: it depends on who controls that domain.
2. Fresh-runner retry inside a run for blocklisted-IP replies, before waiting for the 1h re-check.
3. Per-provider fault-rate tracking surfaced on a status view (Section 9.6).
4. Make the watchdog deadline-based (`Date.now()` checked on visibility change) so it is on time in background tabs.

## 5. Engine v1.4.0 (audit against ZeroBounce, NeverBounce, Reacher and others)

What changed, and the proof. Methods were rewritten from public docs and open-source
code; no code was copied.

| Change | Test |
|---|---|
| Real address and made-up control address asked in ONE SMTP session (EHLO, HELO fallback, a QUIT the server receives) | `engine/tests/smtp-session.test.mjs` (8 checks, fake mail server) |
| Reply reader: `5.1.x`, Microsoft 365 `5.4.1` DBEB, plain "no such user" wording, disabled, full, sender, policy (policy first) | `verdict-logic.test.mjs` (48 checks) |
| INVALID still needs two identities; full inbox is RISKY; RFC 7505 null MX needs a second resolver | `verdict-logic.test.mjs` |
| Disposable list 67,397 (MIT + CC0), free-mail label list 23,844 (MIT), wider role list, typo hint | `verdict-logic.test.mjs`, `engine/data/SOURCES.md` |
| Bulk: DNS reused per run, at most 2 sessions per mail server IP, 12 workers | `smtp-session.test.mjs` |
| API: new reasons and sub-statuses, `didYouMean`; export gains Evidence and Did_You_Mean | `tests/api.test.ts` (22 checks) |

Staging, same 23 addresses (19 ground truth + 1 `.invalid` + 3 new probes), twice each:

| Address | v1.3.4 | v1.4.0 (both runs) |
|---|---|---|
| 19 ground-truth addresses | baseline | identical to baseline |
| made-up address at microsoft.com | UNKNOWN | INVALID: `550 5.4.1 Recipient address rejected: Access denied` from both identities |
| nobody@example.com (null MX) | UNKNOWN | INVALID: null MX confirmed by 8.8.8.8 / 1.1.1.1 |
| address at gmial.com | RISKY (on the old disposable list) | UNKNOWN (server refused our sender) with "did you mean gmail.com" |

Probe step: 24 s and 36 s on v1.3.4, 23 s and 27 s on v1.4.0. Every accepted address
got its control answer in the same session (`debug.control_same_session`), so each one
used one SMTP connection instead of two. Files: `staging/stage_v140_a`, `_b`,
`staging/stage_v134bench_a`, `_b` on the `results` branch.

## 6. Engine v1.5.0 and the 100-address comparison with Reacher

The full method and numbers are in [`COMPARISON_REPORT.md`](COMPARISON_REPORT.md) (real
leads masked; the unmasked report is in the owner's private Reacher repo). Summary:

| Measure | Result |
|---|---|
| Exact match, LeadPure v1.5 vs Reacher (4 pairings) | 90 to 92 / 100 |
| LeadPure INVALID where Reacher said SAFE | 0 in every pairing |
| LeadPure SAFE where Reacher said INVALID | 1, a Reacher error (no MX found, check skipped; Reacher's own second run said SAFE) |
| Ground truth (17 known addresses) | LeadPure 16/17 in both runs, 0 dangerous; Reacher 15/17 and 17/17 |
| Same verdict on two runs | LeadPure 98/100, Reacher 97/100 |
| Time for 100 addresses | LeadPure about 190 s, Reacher about 10 min |

What v1.5.0 changed, from that evidence:

- Identity A was `verify@leadpure.ai`, but `leadpure.ai` does not exist (NXDOMAIN), so servers
  that check the sender's domain answered "Domain not found". It is now
  `verify@leadpureai.vercel.app`, which resolves and publishes no SPF of its own. Next step 1
  in section 5 is done this way, at no cost.
- A refusal of our greeting or sender (EHLO/HELO/MAIL FROM 5xx) is retried as identity B, and
  INVALID confirmation always uses "the other" identity.
- Outlook.com/Hotmail `550 5.5.0 ... mailbox unavailable (S2017062302)` and Yahoo/AOL "doesn't
  have a ... account" count as user-unknown (still two identities). Three made-up Outlook.com
  and Hotmail addresses went from UNKNOWN to INVALID; Reacher left all three UNKNOWN.
- Tests: 56 verdict checks (8 new), 8 session checks, 23 API checks.
