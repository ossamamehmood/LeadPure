<div align="center">
  <a href="https://leadpureai.vercel.app/#film"><img src="public/film/leadpure-launch-poster.jpg" alt="LeadPure launch film: send only to inboxes that really exist (32 seconds)" width="100%" /></a>

  <p>
    <strong>Free email verification that shows its evidence.</strong><br />
    LeadPure asks each recipient's own mail server whether the inbox exists, shows you the server's reply,<br />
    and labels anything uncertain instead of guessing. No credits. No email is ever sent to your contacts.
  </p>

  <p>
    <a href="https://leadpureai.vercel.app/"><img src="https://img.shields.io/badge/Live_app-leadpureai.vercel.app-02FEDC?style=for-the-badge&logo=vercel&logoColor=07080F" alt="Live app" /></a>
    <a href="https://github.com/ossamamehmood/LeadPure/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/ossamamehmood/LeadPure/ci.yml?branch=main&style=for-the-badge&label=CI&color=5A5CFF" alt="CI status" /></a>
    <img src="https://img.shields.io/badge/Engine-own_code,_no_dependencies-F502FD?style=for-the-badge" alt="Own engine" />
    <img src="https://img.shields.io/badge/Infra-GitHub_+_Vercel_free-1F2937?style=for-the-badge" alt="Free infrastructure" />
  </p>

  <p>
    <a href="https://leadpureai.vercel.app/">Website</a> &bull;
    <a href="https://leadpureai.vercel.app/dashboard">Open the app</a> &bull;
    <a href="#how-a-verdict-is-decided">How verdicts work</a> &bull;
    <a href="#how-it-compares">Compare</a> &bull;
    <a href="docs/RELIABILITY_PLAN.md">Test evidence</a> &bull;
    <a href="SECURITY.md">Security</a>
  </p>
</div>

---

## The film

<a href="https://leadpureai.vercel.app/#film"><img src="public/film/leadpure-launch-preview.gif" alt="LeadPure launch film preview: click to watch the full film with sound" width="100%"></a>

A 32-second launch film: why bounces cost you deals, and how LeadPure fixes it. Every word is on screen, so it works with the sound off and is ready to share anywhere. [Watch it on the site](https://leadpureai.vercel.app/#film) or [download the MP4](public/film/leadpure-launch.mp4). Its source, so it can be changed and re-rendered, is in [`docs/film/`](docs/film/README.md).

## What you get

| | |
|---|---|
| **Four honest verdicts** | `SAFE`, `RISKY`, `INVALID`, `UNKNOWN`. There is no "probably fine" bucket. |
| **Evidence on every result** | The mail server's own reply, word for word, e.g. *Server said: "550 5.1.1 NoSuchUser"; second sender identity got: "550 5.1.1 NoSuchUser".* |
| **No false kills** | An address is `INVALID` only when two separate sender identities both get a "user does not exist" answer. |
| **Bulk lists** | Upload CSV or Excel, up to 5,000 rows per scan, processed in 100-address batches with live progress and resume. |
| **Sheet cleanup** | Names, cities and phone numbers are tidied in the same pass. Those columns never leave your browser. |
| **Automatic re-checks** | `UNKNOWN` results (greylisting, busy servers) are re-checked about 1 hour and 24 hours later, from a fresh server. |
| **Free** | Runs on GitHub Actions and Vercel free tiers. No credits, no third-party verification API. |

## How a verdict is decided

LeadPure's engine (`engine/probe.mjs`) follows the same order as [Reacher](https://github.com/reacherhq/check-if-email-exists), the open-source reference for email verification. It is LeadPure's own code; no Reacher code is used.

```
syntax + typo hint -> MX lookup (null MX, two resolvers) -> disposable / role / free-provider
  -> ONE SMTP session: the real address, then a made-up control address -> reply reader
```

The reply reader (`classifyReply`) sorts every server answer into: accepted, user unknown (a `5.1.x` code, Microsoft 365's `5.4.1 Recipient address rejected: Access denied`, or plain wording such as "no such user"), disabled account, full mailbox, sender refused, policy, or temporary. Policy and blocklist wording is checked first, so a block can never be read as "user unknown".

| Verdict | Only when |
|---|---|
| `SAFE` | The server accepted the address **and** rejected a made-up address on the same domain. |
| `RISKY` | Accepted, but the domain accepts anything (catch-all), or it is a role inbox (`info@`), a disposable domain, or a full mailbox. |
| `INVALID` | Bad syntax; no mail server or a null MX record (confirmed by two independent DNS resolvers); or "user unknown" / "account disabled" from **two** sender identities. |
| `UNKNOWN` | Anything else: timeouts, greylisting, policy blocks, a DNS error, or providers that answer yes to every address (consumer Outlook/Hotmail, Yahoo). |

Rules the engine never breaks (each is covered by `engine/tests/verdict-logic.test.mjs`):

- A DNS **error** is never "no mail server". `INVALID` for missing MX needs NXDOMAIN/NODATA from two resolvers.
- A catch-all test with no clear answer (timeout, 4xx, policy block) makes the result `UNKNOWN`, never `SAFE`.
- A rejection of **our** sender (`x.1.8 Sender address rejected`) is retried with the second identity; it is not a verdict on the mailbox.
- A policy rejection (`5.7.x`, blocklisted checking server, "access denied" off Microsoft 365) is `UNKNOWN`, never `INVALID`.
- A typo suggestion ("did you mean gmail.com?") is shown next to the verdict and never changes it.

## How it compares

Facts from each vendor's own public pricing and documentation pages (checked December 2026). Plans change; check their sites.

| | LeadPure | ZeroBounce | Emailable | Hunter | Reacher |
|---|---|---|---|---|---|
| Free usage | No credits | 100 / month | 250 once | 50 credits / month | Free to self-host (AGPL-3.0) |
| Nothing to install or host | Yes | Yes | Yes | Yes | Needs a server with port 25 |
| Open, auditable code | Yes | No | No | No | Yes |
| Name & phone cleanup in the same sheet | Yes | No | No | No | No |
| Other columns stay with you | In the browser | List uploaded | List uploaded | List uploaded | Your own server |
| High volume & API | No (5,000 per scan) | Yes | Yes | Yes | Yes |

LeadPure is built for people who want to check their own lists for free and see why each address was kept or dropped. If you need millions of checks a day or an API, the paid services are the better fit.

## Architecture

```
Browser (Vite + React)                 parses the sheet in a Web Worker; only the email column is sent
   |  POST /api/check                   single address, bulk start, or next 100-address batch
   v
Vercel function (api/check.ts)         validates input, abuse guard, dispatches the probe, serves results
   |  workflow_dispatch
   v
GitHub Actions (leadpure-check.yml)    fresh runner with outbound port 25 -> engine/probe.mjs
   |  commit
   v
results branch                          results/<requestId>/chunk-N.json + recheck-queue/queue.json
```

Why GitHub Actions: SMTP checks need outbound port 25, which Vercel blocks. Runners have it, cost nothing for a public repository, and start clean every time.

| Path | What it does |
|---|---|
| `engine/probe.mjs` | The verification engine (Node 22, no dependencies). |
| `engine/recheck-queue.mjs` | Queue for `UNKNOWN` re-checks: enqueue, select due items with a lease, apply results. |
| `engine/run-ci-probe.sh` | Runs the probe on a runner and publishes results (first completed write wins). |
| `engine/data/` | 67,397 disposable domains and 23,844 free-mail domains, with their sources and licences in `SOURCES.md`. |
| `api/check.ts` | The only API: dispatch, polling, manifests, evidence lines, plain-language reasons. |
| `api/_lib/guard.ts` | Origin allowlist, per-IP rate limit, global cap on running probes. |
| `.github/workflows/recheck-queue.yml` | Drains due re-checks (cron, plus a kick from the API when the cron is late). |
| `.github/workflows/post-deploy-smoke.yml` | Calls the live API after every production deploy. |
| `src/` | The web app: landing page, single checker, bulk workspace, results dashboard. |

## Run it yourself

```bash
git clone https://github.com/ossamamehmood/LeadPure.git && cd LeadPure
npm ci
npm run dev        # web app only, on http://localhost:5173
npx vercel dev     # web app + /api functions together (needs the env vars below)
npm test           # offline suites: verdict logic, re-check queue, API guard and evidence
npm run lint       # TypeScript
npm run build
```

To deploy your own copy: fork the repository, import it into Vercel, and set the variables in [`.env.example`](.env.example). `LEADPURE_GH_TOKEN` is a fine-grained token for your fork with Actions read/write and Contents read. The workflows need no secrets of their own.

To try the engine directly on a machine with outbound port 25:

```bash
printf 'someone@example.com\n' > emails.txt && node engine/probe.mjs emails.txt result.json
```

## Testing and how changes ship

- **CI** (`ci.yml`): TypeScript, offline test suites, production build, and repository guards (no en/em dashes, ESM import extensions in `api/`).
- **Engine changes** go to a `staging/*` branch first. Its workflow runs the changed engine on the ground-truth set twice, and the change is merged only with zero dangerous errors (a dead mailbox called `SAFE`, or a live one called `INVALID`).
- **Live acceptance suite** and results: [`docs/RELIABILITY_PLAN.md`](docs/RELIABILITY_PLAN.md).

## Known limits

- Consumer Outlook/Hotmail and Yahoo mailboxes come back `UNKNOWN`: those providers answer yes to every address, so a check over SMTP cannot prove anything.
- Some GitHub runner IPs are on spam blocklists. Servers that refuse them produce honest `UNKNOWN`s, which are re-checked later from a different runner.
- Some mail services refuse GitHub runners outright (no reverse DNS on the runner's IP). Those addresses stay `UNKNOWN`; only a paid sending IP would fix that.
- GitHub runs scheduled workflows late on quiet repositories; the API starts overdue re-checks itself when the dashboard is open.

## Security and privacy

See [SECURITY.md](SECURITY.md). Names, phones and other columns stay in your browser. Only email addresses are sent to the checker. Result files are removed from the `results` branch after 7 days, but this is a public repository: until results are encrypted, checked addresses remain visible in that branch's git history and in the Actions logs.

## License

MIT for LeadPure's own code. Reacher is referenced for its method only; its code is not included.
