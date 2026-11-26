# Web: Next.js standalone output.
FROM node:24.22.3-alpine3.24 AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter "@lt/web..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
# Behind Caddy the API and socket are same-origin, so no NEXT_PUBLIC_WS_URL is baked in.
ARG API_ORIGIN=http://server:8080
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production API_ORIGIN=${API_ORIGIN}
RUN pnpm --filter @lt/web build

FROM node:24.22.3-alpine3.24 AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=root:root /repo/apps/web/.next/standalone ./
COPY --from=build --chown=root:root /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=root:root /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
