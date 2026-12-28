#!/usr/bin/env bash
# Runs the API and the site side by side. If either stops, so does the container, and the host restarts it.
set -euo pipefail

# Render provides the address it assigned.
export PUBLIC_URL="${PUBLIC_URL:-${RENDER_EXTERNAL_URL:-}}"
trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
trap 'exit 143' TERM INT

alembic upgrade head
# Only the site can reach the API: it listens inside the container.
PORT= uvicorn app.main:app --host 127.0.0.1 --port 8000 --timeout-keep-alive 75 --no-access-log &
api=$!
# The site opens only once the API answers, so visitors never meet a half-started service.
until (exec 3<>/dev/tcp/127.0.0.1/8000) 2>/dev/null; do
  kill -0 "$api" 2>/dev/null || exit 1
  sleep 1
done
HOSTNAME=0.0.0.0 PORT="${PORT:-10000}" NODE_ENV=production NODE_OPTIONS=--max-old-space-size=160 node web/server.js &
wait -n
exit 1
