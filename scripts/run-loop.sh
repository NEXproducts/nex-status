#!/usr/bin/env bash
# Runs the checker every INTERVAL seconds until shortly before GitHub's 6 h job
# limit. The workflow then starts its own successor (see check.yml), because
# GitHub's cron scheduler currently fires only a few times a day.
# A failed check or push is logged and the loop goes on: a broken chain means
# no data until the cron restarts it, so one bad iteration must not end the run.
set -u

INTERVAL="${INTERVAL:-300}"
RUN_MINUTES="${RUN_MINUTES:-340}"
deadline=$(( $(date +%s) + RUN_MINUTES * 60 ))

git config user.name "nex-status[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

push_data() {
  git add data
  git diff --cached --quiet && return 0
  git commit -q -m "data: check $(date -u +%Y-%m-%dT%H:%MZ)"
  for _ in 1 2 3; do
    git push -q && return 0
    git pull -q --rebase || return 1
  done
  return 1
}

while :; do
  started=$(date +%s)
  # Picks up config and script changes pushed since the last iteration.
  git pull -q --rebase || echo "::warning::git pull failed"
  node scripts/check.mjs || echo "::warning::check failed"
  push_data || echo "::warning::push failed"

  next=$(( started + INTERVAL ))
  if (( next >= deadline )); then break; fi
  wait=$(( next - $(date +%s) ))
  if (( wait > 0 )); then sleep "$wait"; fi
done
