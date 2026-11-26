# Backend: bundled into one file, so the runtime image carries no node_modules.
FROM node:24.22.3-alpine3.24 AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter "@lt/server..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
RUN pnpm --filter @lt/server build

FROM node:24.22.3-alpine3.24 AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=root:root /repo/apps/server/dist ./dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
