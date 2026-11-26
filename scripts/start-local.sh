#!/usr/bin/env bash
# Starts the full local stack: whisper-server (speech recognition: a small fast model for live
# partials, plus large-v3-turbo for final captions if it is downloaded), then the web app and
# backend (`pnpm dev`, which loads the translators). Ctrl+C stops all of it.
#
#   ./scripts/start-local.sh           # http://localhost:3000
#   ./scripts/start-local.sh --phone   # also https://<LAN IP>:8443 for a phone on the same Wi-Fi
set -euo pipefail
cd "$(dirname "$0")/.."

WHISPER_BIN=.tools/whisper.cpp/build/bin/whisper-server
WHISPER_MODEL=models/ggml-small-q5_1.bin
# Optional: more accurate for final captions (Hindi especially), about 3x slower.
WHISPER_FINAL_MODEL=models/ggml-large-v3-turbo-q5_0.bin
PHONE=0
[[ "${1:-}" == "--phone" ]] && PHONE=1

for f in "$WHISPER_BIN" "$WHISPER_MODEL" .env; do
  [[ -e "$f" ]] || { echo "Missing $f (see README, 'Local models')." >&2; exit 1; }
done

for port in 3000 8080 8178 8179; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port $port is already in use. Stop whatever is running there first:" >&2
    lsof -nP -iTCP:"$port" -sTCP:LISTEN >&2
    exit 1
  fi
done

WHISPER_PID=""
WHISPER_FINAL_PID=""
cleanup() {
  [[ -n "$WHISPER_PID" ]] && kill "$WHISPER_PID" 2>/dev/null || true
  [[ -n "$WHISPER_FINAL_PID" ]] && kill "$WHISPER_FINAL_PID" 2>/dev/null || true
  if [[ "$PHONE" == 1 ]]; then docker compose --profile phone down >/dev/null 2>&1 || true; fi
  echo "Stopped."
}
trap cleanup EXIT INT TERM

start_whisper() { # model port
  "$WHISPER_BIN" -m "$1" --host 127.0.0.1 --port "$2" -l auto -t 4 \
    --suppress-nst --no-language-probabilities >/dev/null 2>&1 &
}
wait_whisper() { # pid port
  for _ in $(seq 1 90); do
    curl -s -o /dev/null "http://127.0.0.1:$2/" && return 0
    kill -0 "$1" 2>/dev/null || { echo "whisper-server on :$2 exited during startup." >&2; exit 1; }
    sleep 1
  done
}

echo "Starting whisper-server ($WHISPER_MODEL) on 127.0.0.1:8178 ..."
start_whisper "$WHISPER_MODEL" 8178
WHISPER_PID=$!
if [[ -e "$WHISPER_FINAL_MODEL" ]]; then
  echo "Starting whisper-server ($WHISPER_FINAL_MODEL, final captions) on 127.0.0.1:8179 ..."
  start_whisper "$WHISPER_FINAL_MODEL" 8179
  WHISPER_FINAL_PID=$!
  export WHISPER_FINAL_URL=http://127.0.0.1:8179
else
  echo "No $WHISPER_FINAL_MODEL: final captions use the small model too."
fi
wait_whisper "$WHISPER_PID" 8178
[[ -n "$WHISPER_FINAL_PID" ]] && wait_whisper "$WHISPER_FINAL_PID" 8179

if [[ "$PHONE" == 1 ]]; then
  echo "Starting the phone HTTPS proxy on :8443 ..."
  docker compose --profile phone up -d caddy-phone
fi

echo "Starting web (http://localhost:3000) and backend ..."
NEXT_TELEMETRY_DISABLED=1 pnpm dev
