import { loadConfig } from "./config";
import { buildServer } from "./server";

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const app = await buildServer(config);
await app.listen({ host: config.HOST, port: config.PORT });
app.log.info({ routes: config.ROUTE_PRIORITY, origins: config.allowedOrigins }, "server ready");

let shuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "shutting down");
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    void app.close().then(() => process.exit(0));
  });
}
