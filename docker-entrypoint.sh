#!/usr/bin/env bash
set -euo pipefail

DIR=/app
SERVE_PORT=4100
OPENCODE_BIN="$DIR/node_modules/@opencode/cli/bin/opencode"

echo "[entrypoint] starting opencode serve on 127.0.0.1:${SERVE_PORT}"
"$OPENCODE_BIN" serve --hostname 127.0.0.1 --port "$SERVE_PORT" > "$DIR/serve.out" 2>&1 &
SERVE_PID=$!

# Wait for the basic-auth password the serve prints at startup.
PW=""
for _ in $(seq 1 90); do
  if ! kill -0 "$SERVE_PID" 2>/dev/null; then
    echo "[entrypoint] FATAL: serve exited early"; cat "$DIR/serve.out"; exit 1
  fi
  PW="$(grep -oE 'server password [^ ]+' "$DIR/serve.out" | head -1 | cut -d' ' -f3 || true)"
  [ -n "$PW" ] && break
  sleep 1
done
if [ -z "$PW" ]; then echo "[entrypoint] FATAL: no password in serve.out"; cat "$DIR/serve.out"; exit 1; fi
echo "[entrypoint] serve ready (password captured)"

# Proxy config (Linux paths; bind Render's injected PORT on all interfaces).
export OPENCODE_SERVER_PASSWORD="$PW"
export PROXY_HOST=0.0.0.0
export PROXY_PORT="${PORT:-10000}"
export OPENCODE_SERVER_URL="http://127.0.0.1:${SERVE_PORT}"
export PROXY_DIR="$DIR"
export PROXY_INBOX="$DIR/.proxy-inbox"
export PROXY_SERVE_LOG="$DIR/serve.out"
export PROXY_WIRE_LOG="/tmp/wire.log"

echo "[entrypoint] starting proxy on 0.0.0.0:${PROXY_PORT}"
exec bun run "$DIR/src/server.ts"
