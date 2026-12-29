#!/usr/bin/env bash
# Runs each time a cloud agent starts. Run from the repo root.
set -euo pipefail

: "${GEE_CREDENTIALS_B64:?GEE_CREDENTIALS_B64 is not set in Cloud Agents secrets}"

# Written at startup so the key is not stored in the saved build.
creds=backend/api/g_credentials.json
(
  umask 077
  printf '%s' "$GEE_CREDENTIALS_B64" | tr -d '[:space:]' | base64 -d > "$creds"
)
.venv/bin/python -c "import json, sys; json.load(open(sys.argv[1]))" "$creds"

if ! redis-cli ping >/dev/null 2>&1; then
  redis-server --daemonize yes --bind 127.0.0.1 --dir /tmp --save ""
fi

for _ in 1 2 3 4 5; do
  redis-cli ping >/dev/null 2>&1 && exit 0
  sleep 1
done
echo "Redis failed to start" >&2
exit 1
