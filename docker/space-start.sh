#!/usr/bin/env bash
# Entry point of the all-in-one Space image: starts whisper-server, the backend, the web app and
# Caddy, and stops the container if any of them exits (the Space then restarts it).
#
# Space secrets: ACCESS_CODE (the code listeners type; hashed here, never stored). Optional:
# ACCESS_CODE_HASH instead of ACCESS_CODE, and TOKEN_SECRET. Without TOKEN_SECRET a random key is
# made at each start, which only means visitors enter the code again after the Space restarts.
set -euo pipefail

# Hugging Face sets SPACE_HOST to the Space's own hostname (user-space.hf.space).
export ALLOWED_ORIGINS="${ALLOWED_ORIGINS:-https://${SPACE_HOST:?SPACE_HOST is not set; set ALLOWED_ORIGINS instead}}"

if [[ -z "${ACCESS_CODE_HASH:-}" ]]; then
  if [[ -z "${ACCESS_CODE:-}" ]]; then
    echo "Add a secret named ACCESS_CODE in the Space settings (at least 8 characters)." >&2
    exit 1
  fi
  hash_line=$(printf '%s' "$ACCESS_CODE" | node /app/server/dist/hash-code.mjs)
  export ACCESS_CODE_HASH="${hash_line#ACCESS_CODE_HASH=}"
fi
unset ACCESS_CODE
if [[ -z "${TOKEN_SECRET:-}" ]]; then
  TOKEN_SECRET=$(node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64'))")
  export TOKEN_SECRET
fi

pids=()
stop() { kill "${pids[@]}" 2>/dev/null || true; }
trap stop EXIT INT TERM

whisper-server -m /opt/whisper/model.bin --host 127.0.0.1 --port 8178 -l auto -t "${WHISPER_THREADS:-2}" \
  --suppress-nst --no-language-probabilities >/dev/null 2>&1 &
pids+=($!)
for _ in $(seq 1 60); do curl -fs -o /dev/null http://127.0.0.1:8178/ && break; sleep 1; done

(cd /app/server && HOST=127.0.0.1 PORT=8080 exec node --enable-source-maps dist/index.mjs) &
pids+=($!)
(cd /app/web && HOSTNAME=127.0.0.1 PORT=3000 exec node apps/web/server.js) &
pids+=($!)
caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
pids+=($!)

echo "Live Translator is starting on port 7860 (origin ${ALLOWED_ORIGINS})."
wait -n
echo "A process exited; stopping the container." >&2
exit 1
