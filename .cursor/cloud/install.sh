#!/usr/bin/env bash
# Prepares the cloud agent environment. Safe to rerun. Run from the repo root.
set -euo pipefail

if ! command -v redis-server >/dev/null 2>&1; then
  sudo apt-get update
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y redis-server
fi

# The pinned backend dependencies are tested on Python 3.12.
if [ ! -x .venv/bin/pip ] && ! python3.12 -m venv .venv 2>/dev/null; then
  rm -rf .venv
  export PATH="$HOME/.local/bin:$PATH"
  if ! command -v uv >/dev/null 2>&1; then
    curl -LsSf https://astral.sh/uv/install.sh | sh
  fi
  uv venv --seed --python 3.12 .venv
fi

.venv/bin/python -m pip install -r backend/requirements.txt -c .cursor/cloud/constraints.txt

cd frontend
npm ci
