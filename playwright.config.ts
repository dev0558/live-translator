import path from "node:path";
import { defineConfig } from "@playwright/test";

// End-to-end tests run against their own stack, independent of whatever `pnpm dev` is running:
//   - backend on :8180 with the echo routes (deterministic captions, no models needed)
//   - a production build of the web app on :3100 (so the strict production CSP is what is tested)
// The access code hash and token secret come from .env; LT_ACCESS_CODE must hold the code.
// Chrome's fake media flags feed a generated WAV as the microphone.
const fakeMic = path.resolve("e2e/.fixtures/fake-mic.wav");
const WEB = 3100;
const API = 8180;

const serverEnv = {
  PORT: String(API),
  HOST: "127.0.0.1",
  LOG_LEVEL: "warn",
  ALLOWED_ORIGINS: `http://localhost:${WEB}`,
  TRUST_PROXY_HOPS: "0",
  ROUTE_PRIORITY: "echo,echo-stt+echo-translator",
  ECHO_LANGUAGES: "ar-AE,zh-CN,ja-JP,hi-IN,es-ES,de-DE,ur-PK,he-IL,th-TH,as-IN",
  ECHO_FAIL_AFTER_FINALS: "0",
  // The suite opens many sessions in a short time from one address.
  ACCESS_ATTEMPTS_PER_MINUTE_PER_IP: "30",
  SESSION_TOKENS_PER_MINUTE_PER_IP: "200",
  WS_CONNECTS_PER_MINUTE_PER_IP: "200",
};

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${WEB}`,
    channel: "chrome",
    permissions: ["microphone"],
    screenshot: "only-on-failure",
    launchOptions: {
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${fakeMic}`,
        "--autoplay-policy=no-user-gesture-required",
      ],
    },
  },
  projects: [
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    {
      name: "chrome",
      dependencies: ["setup"],
      use: { storageState: "e2e/.auth/state.json", viewport: { width: 412, height: 915 } },
    },
  ],
  webServer: [
    {
      // Values set here take precedence over .env (Node's --env-file never overrides the environment).
      command: "pnpm --filter @lt/server exec tsx --env-file-if-exists=../../.env src/index.ts",
      url: `http://127.0.0.1:${API}/api/health`,
      env: serverEnv,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm --filter @lt/web build && pnpm --filter @lt/web exec next start -p ${WEB}`,
      url: `http://localhost:${WEB}`,
      env: {
        NEXT_TELEMETRY_DISABLED: "1",
        NODE_ENV: "production",
        NEXT_PUBLIC_WS_URL: `ws://localhost:${API}/ws`,
        API_ORIGIN: `http://localhost:${API}`,
      },
      reuseExistingServer: false,
      timeout: 300_000,
    },
  ],
});
