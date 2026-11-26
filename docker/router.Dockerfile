# Same-origin router for platforms that terminate TLS themselves (Coolify, Railway, a load
# balancer). The Caddyfile is baked in so the platform needs no bind mount.
FROM caddy:2.11.9-alpine
COPY docker/Caddyfile.router /etc/caddy/Caddyfile
