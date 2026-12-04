#!/usr/bin/env bash
# Starts one of a Paradev workspace's dev servers on the workspace's own ports (.paradev/config.toml's terminals).
#
#   run.sh desktop | web | api
#
# The ports come from .paradev/ports.env, which ports.sh writes. A workspace made before ports.sh existed has none, so
# this claims a slot first. In the main checkout, which has no slot, each server keeps the port it always had.
# ports.env is read line by line, never run as a script: only MANUT_<NAME>=<digits> lines are taken.
set -euo pipefail

cd "$(dirname "$0")/.."

[[ -f .paradev/ports.env ]] || ./.paradev/ports.sh claim
if [[ -f .paradev/ports.env ]]; then
  while IFS= read -r line; do
    [[ "$line" =~ ^(MANUT_[A-Z_]+)=([0-9]+)$ ]] && export "${BASH_REMATCH[1]}=${BASH_REMATCH[2]}"
  done < .paradev/ports.env
fi

case "${1:-}" in
  desktop)
    # vite.config.ts reads MANUT_DESKTOP_PORT, unset in the main checkout, where it stays 5207.
    echo "run: the desktop front end at http://localhost:${MANUT_DESKTOP_PORT:-5207}"
    exec pnpm --filter @manut/desktop dev
    ;;
  web)
    if [[ -n "${MANUT_WEB_DEV_PORT:-}" ]]; then
      echo "run: the web app at http://localhost:$MANUT_WEB_DEV_PORT"
      exec pnpm --filter @manut/web dev --port "$MANUT_WEB_DEV_PORT" --strictPort
    fi
    exec pnpm --filter @manut/web dev
    ;;
  api)
    # Wrangler stops rather than move when its port is taken, and its DevTools port is fixed too, so both are given.
    if [[ -n "${MANUT_API_PORT:-}" ]]; then
      echo "run: the API and web app at http://localhost:$MANUT_API_PORT"
      exec pnpm --filter @manut/api dev --port "$MANUT_API_PORT" --inspector-port "${MANUT_API_INSPECTOR_PORT:?}"
    fi
    exec pnpm --filter @manut/api dev
    ;;
  *)
    echo "usage: run.sh desktop|web|api" >&2
    exit 2
    ;;
esac
