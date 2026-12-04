# Testing & Quality Gate Requirements

Every change to `main` must clear all static guards, verification assertions, deterministic tests, and production bundle checks (`ci.yml`).

---

## Required Checks

| Check | Command | Acceptance Criteria |
| :--- | :--- | :--- |
| **Engine Syntax & CI Guards** | `node --check engine/probe.mjs` | Zero syntax errors, zero `\u2013` / `\u2014` dashes, zero banned release strings (`ci.yml`). |
| **TypeScript Verification** | `npm run lint` | Zero `tsc --noEmit` compilation or type errors. |
| **Offline Suites** | `npm test` | Verdict logic (stubbed DNS + SMTP), re-check queue, API guard and evidence tests all pass. |
| **Live Acceptance** | see `docs/RELIABILITY_PLAN.md` | Engine changes go to a `staging/*` branch first; ground-truth set run twice with zero dangerous errors before merge. |
| **Production Build** | `npm run build` | Clean Vite 8 production bundle with split chunks and zero asset errors. |
| **Live Browser QA** | `https://leadpureai.vercel.app/` | Zero console errors, zero horizontal overflow across `1440px` desktop & `360px` mobile, verified Dark/Light contrast & interactive workspace flow. |
