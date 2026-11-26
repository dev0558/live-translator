# Backend. The server code is bundled into one file; the runtime image carries only the
# dependencies esbuild leaves external (transformers.js, ONNX Runtime and sharp), which the local
# Opus-MT and NLLB translators load lazily.
#
# Debian rather than Alpine: onnxruntime-node ships glibc binaries only.
FROM node:24.22.3-trixie-slim AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter "@lt/server..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
RUN pnpm --filter @lt/server build \
 && pnpm --filter @lt/server deploy --prod --legacy /out

FROM node:24.22.3-trixie-slim AS runtime
ENV NODE_ENV=production LOCAL_MODELS_DIR=/models
WORKDIR /app
COPY --from=build --chown=root:root /out/node_modules ./node_modules
COPY --from=build --chown=root:root /repo/apps/server/dist ./dist
# Translation models download here on first use (about 1.5 GB); mount a volume on it.
RUN mkdir -p /models && chown node:node /models
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
