# All-in-one image for a free Hugging Face Space (Docker SDK, CPU basic: 2 vCPU, 16 GB RAM).
# One container runs whisper.cpp, the backend, the web app and Caddy on port 7860, because a
# Space runs a single container. The translation models are downloaded at build time, so a Space
# waking from sleep starts in seconds instead of downloading 1.5 GB.
#
# .github/workflows/space.yml copies the repository to the Space with this file as its Dockerfile.
# Local test:
#   docker build -f docker/space.Dockerfile -t lt-space .
#   docker run --rm -p 7860:7860 -e SPACE_HOST=localhost:7860 -e ALLOWED_ORIGINS=http://localhost:7860 \
#     -e ACCESS_CODE=choose-a-code lt-space

# ---- whisper.cpp ------------------------------------------------------------------------------
FROM debian:trixie-slim AS whisper
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
ARG WHISPER_CPP_REF=v1.9.5
RUN git clone --depth 1 --branch "${WHISPER_CPP_REF}" https://github.com/ggml-org/whisper.cpp.git /src
WORKDIR /src
# Spaces build on a different machine than they run on, so no -march=native. Every x86 server
# CPU in use has AVX2/FMA; on ARM these flags are ignored.
RUN cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF \
      -DGGML_NATIVE=OFF -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_BMI2=ON \
 && cmake --build build -j"$(nproc)" --target whisper-server
ARG WHISPER_MODEL=ggml-small-q5_1.bin
ARG WHISPER_MODEL_SHA256=ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb
RUN curl -fL -o /model.bin "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${WHISPER_MODEL}" \
 && echo "${WHISPER_MODEL_SHA256}  /model.bin" | sha256sum -c -

# ---- backend, web app and translation models --------------------------------------------------
FROM node:24.22.3-trixie-slim AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter "@lt/server..." --filter "@lt/web..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/web apps/web
ENV NEXT_TELEMETRY_DISABLED=1 API_ORIGIN=http://127.0.0.1:8080
RUN pnpm --filter @lt/server build \
 && pnpm --filter @lt/server deploy --prod --legacy /out/server \
 && NODE_ENV=production pnpm --filter @lt/web build
# NLLB-200 and the common Opus-MT pairs (other pairs download on first use).
RUN LOCAL_MODELS_DIR=/models pnpm --filter @lt/server setup-local-models

# ---- runtime ----------------------------------------------------------------------------------
FROM node:24.22.3-trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgomp1 curl \
 && rm -rf /var/lib/apt/lists/*
COPY --from=caddy:2.11.9-alpine /usr/bin/caddy /usr/local/bin/caddy
COPY --from=whisper /src/build/bin/whisper-server /usr/local/bin/whisper-server
COPY --from=whisper /model.bin /opt/whisper/model.bin
WORKDIR /app
COPY --from=build /out/server/node_modules ./server/node_modules
COPY --from=build /repo/apps/server/dist ./server/dist
COPY --from=build /repo/apps/web/.next/standalone ./web
COPY --from=build /repo/apps/web/.next/static ./web/apps/web/.next/static
COPY --from=build /repo/apps/web/public ./web/apps/web/public
COPY --from=build --chown=node:node /models /models
COPY docker/Caddyfile.space /etc/caddy/Caddyfile
COPY docker/space-start.sh /usr/local/bin/space-start
# Spaces run the container as uid 1000, which is the image's "node" user.
USER node
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    XDG_DATA_HOME=/tmp/caddy-data \
    XDG_CONFIG_HOME=/tmp/caddy-config \
    LOCAL_MODELS_DIR=/models \
    ROUTE_PRIORITY=whisper+opus,whisper+nllb \
    WHISPER_URL=http://127.0.0.1:8178 \
    WHISPER_THREADS=2 \
    WHISPER_PARTIAL_INTERVAL_MS=3000 \
    WHISPER_TIMEOUT_MS=120000 \
    TRANSLATE_TIMEOUT_MS=30000 \
    MAX_CONCURRENT_SESSIONS=2 \
    MAX_CONCURRENT_SESSIONS_PER_IP=2 \
    DAILY_AUDIO_MINUTES_BUDGET=300 \
    COOKIE_SECURE=true \
    TRUST_PROXY_HOPS=2
EXPOSE 7860
CMD ["bash", "/usr/local/bin/space-start"]
