#!/bin/zsh

set -euo pipefail

ROOT="/Users/utsavmehta/PersonalProjects/command-center"
LOG_DIR="$ROOT/logs"
PORT="${PORT:-3211}"
BUN="/Users/utsavmehta/.bun/bin/bun"

mkdir -p "$LOG_DIR"
cd "$ROOT"

exec env PORT="$PORT" "$BUN" src/server.ts
