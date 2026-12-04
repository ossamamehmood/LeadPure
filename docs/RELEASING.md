# Releasing LeadPure

**One release, one PR, one merge.** Every merge to `main` is a Vercel production deploy. The free plan allows 100 deploys a day, shared by every project on the account (HourPath too), and skipped or cancelled deploys still count. So:

- Work on one branch per release. Commit as often as you like there. Only pushes to `main` deploy, because `vercel.json` turns off deploys for every other branch.
- Run `npm test` and `npm run build` locally, open one PR, let CI pass, and merge once.
- Bump `package.json`, add `docs/releases/vX.Y.md` in the same PR, then publish the GitHub release from that file.
- Never merge small follow-up PRs one by one on the same day. Collect them into the next release branch.
- The `results` branch never deploys: it has its own `vercel.json`, written by the engine.

If Vercel answers `api-deployments-free-per-day`, wait for the oldest deploy of the last 24 hours to age out. Retrying sooner doesn't help, and every merge in the meantime adds to the count.
