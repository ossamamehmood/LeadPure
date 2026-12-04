#!/usr/bin/env bash
set -euo pipefail

if ! [[ "$REQUEST_ID" =~ ^[a-zA-Z0-9_-]+$ ]]; then
  echo "Invalid request_id" >&2
  exit 1
fi
if [ -n "${CHUNK_INDEX:-}" ] && ! [[ "$CHUNK_INDEX" =~ ^[0-9]+$ ]]; then
  echo "Invalid chunk_index" >&2
  exit 1
fi

sudo sysctl -w net.ipv6.conf.all.disable_ipv6=1 >/dev/null 2>&1 || true

# v1.7: the API seals the address list when sealing is on (input starts with "lp1:").
# engine/seal.mjs opens it with this request's key, fetched with the run's OIDC token.
# When the input was sealed, every file this run writes is sealed too.
INPUT_MODE=$(node engine/seal.mjs open-input emails.txt | tail -n 1)
if [ "$INPUT_MODE" = "sealed" ]; then
  export LEADPURE_SEALED=1
  echo "Input sealed; results will be stored sealed."
else
  export LEADPURE_SEALED=0
fi
wc -l < emails.txt | sed 's/^/addresses: /'

node engine/probe.mjs emails.txt result.json
if [ ! -s "$GITHUB_WORKSPACE/result.json" ]; then
  echo "Engine did not produce non-empty result.json" >&2
  exit 1
fi

git config --global user.name "leadpure-engine"
git config --global user.email "engine@leadpure.ai"

cd "$RUNNER_TEMP"
git clone --quiet "https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" pub
cd pub

if git ls-remote --exit-code --heads origin results >/dev/null 2>&1; then
  git checkout --quiet results
else
  git checkout --quiet --orphan results
  git rm -rf . >/dev/null 2>&1 || true
  echo "# LeadPure verification results" > README.md
  git add README.md
  git commit --quiet -m "init results branch"
fi

apply_changes() {
  mkdir -p results
  # Every push here would otherwise start a Vercel deployment, and even cancelled ones
  # count toward the free plan's daily cap (this blocked production deploys once).
  if ! grep -q deploymentEnabled vercel.json 2>/dev/null; then
    printf '{\n  "git": { "deploymentEnabled": false },\n  "ignoreCommand": "exit 0"\n}\n' > vercel.json
    git add vercel.json
  fi

  if [ "${IS_RECHECK:-}" = "true" ]; then
    node "$GITHUB_WORKSPACE/engine/recheck-queue.mjs" apply \
      --batch "$REQUEST_ID" \
      --results "$GITHUB_WORKSPACE/result.json" \
      --repo-dir .
    git add -A results recheck-queue
  else
    if [ -n "${CHUNK_INDEX:-}" ]; then
      TARGET_PATH="results/${REQUEST_ID}/chunk-${CHUNK_INDEX}.json"
      mkdir -p "results/${REQUEST_ID}"
    else
      TARGET_PATH="results/${REQUEST_ID}.json"
    fi

    if [ -f "$TARGET_PATH" ]; then
      # First completed write wins: a duplicate run for the same chunk must never
      # replace results the user may already have seen or exported.
      echo "Result already published at ${TARGET_PATH} by an earlier run; keeping it (duplicate run discarded)."
      return 0
    fi
    node "$GITHUB_WORKSPACE/engine/seal.mjs" write-result \
      "$GITHUB_WORKSPACE/result.json" "$TARGET_PATH" "$REQUEST_ID" "$LEADPURE_SEALED"
    node "$GITHUB_WORKSPACE/engine/recheck-queue.mjs" enqueue \
      --request-id "$REQUEST_ID" \
      --chunk-index "${CHUNK_INDEX:-}" \
      --results "$GITHUB_WORKSPACE/result.json" \
      --repo-dir .
    git add "$TARGET_PATH"
    if [ -d recheck-queue ]; then
      git add -A recheck-queue
    fi
  fi

  if ! git diff --cached --quiet; then
    if [ "${IS_RECHECK:-}" = "true" ]; then
      git commit --quiet -m "recheck apply ${REQUEST_ID}"
    else
      git commit --quiet -m "result ${REQUEST_ID}${CHUNK_INDEX:+ chunk-${CHUNK_INDEX}}"
    fi
  fi
}

apply_changes

# v1.9: if this run has UNKNOWNs, start one re-check drain now, timed so all of them are
# due (greylist ~8 min, runner blocklisted ~10 min, anything else ~15 min). This keeps the
# first re-check inside the person's visit instead of depending on GitHub's (often late)
# cron schedule. The page follows these re-checks live while it stays open.
kick_fast_recheck() {
  if [ "${IS_RECHECK:-}" = "true" ] || [[ "$REQUEST_ID" == stage_* ]]; then return 0; fi
  local wait
  wait=$(node "$GITHUB_WORKSPACE/engine/recheck-queue.mjs" kick-wait --results "$GITHUB_WORKSPACE/result.json" 2>/dev/null || echo 0)
  if [ "${wait:-0}" -gt 0 ] 2>/dev/null; then
    echo "UNKNOWN address(es) in this run; first re-check runs in ~${wait} min."
    gh api -X POST "repos/${GITHUB_REPOSITORY}/actions/workflows/recheck-queue.yml/dispatches" \
      -f ref=main -f "inputs[wait_minutes]=${wait}" -f "inputs[prefer_scan]=${REQUEST_ID}" >/dev/null 2>&1 \
      || echo "::warning title=Re-check not started::the cron drain will pick these up later"
  fi
}

for attempt in 1 2 3 4 5; do
  if git push --quiet origin results; then
    if [ "${IS_RECHECK:-}" = "true" ]; then
      echo "Applied recheck batch ${REQUEST_ID}"
    else
      echo "Published ${TARGET_PATH}"
      kick_fast_recheck
    fi
    exit 0
  fi
  sleep $((attempt * 2))
  git fetch --quiet origin results || true
  if git ls-remote --exit-code --heads origin results >/dev/null 2>&1; then
    git reset --hard origin/results --quiet
  fi
  apply_changes
done

echo "Failed to push results" >&2
exit 1
