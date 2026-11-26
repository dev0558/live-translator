import { mkdir, writeFile } from "node:fs/promises";
import { encodeWav, floatToInt16 } from "@lt/shared/audio";
import { expect, test as setup } from "@playwright/test";

setup("generate fake microphone audio", async () => {
  // Speech-like tone bursts with pauses, looped by Chrome as the microphone input.
  const rate = 48_000;
  const samples: number[] = [];
  for (let b = 0; b < 4; b++) {
    for (let i = 0; i < 1.6 * rate; i++) samples.push(0.3 * Math.sin((2 * Math.PI * 220 * i) / rate));
    for (let i = 0; i < 1.0 * rate; i++) samples.push(0);
  }
  await mkdir("e2e/.fixtures", { recursive: true });
  await writeFile("e2e/.fixtures/fake-mic.wav", Buffer.from(encodeWav(floatToInt16(Float32Array.from(samples)), rate)));
});

setup("accept the notice and redeem the access code", async ({ page }) => {
  const code = process.env.LT_ACCESS_CODE;
  expect(code, "set LT_ACCESS_CODE").toBeTruthy();

  // The guided tours are covered by their own test; mark them seen so they do not cover controls.
  await page.addInitScript(() => localStorage.setItem("lt.guide", JSON.stringify({ entry: true, live: true })));
  await page.goto("/start");
  await expect(page.getByText("Echo test provider (runs on this server)")).toBeVisible();
  await page.getByLabel("I understand that audio is sent to the services listed above.").check();
  await page.getByLabel("Access code").fill(code as string);
  await page.getByRole("button", { name: "Launch translator" }).click();
  await page.waitForURL("**/live");

  await mkdir("e2e/.auth", { recursive: true });
  await page.context().storageState({ path: "e2e/.auth/state.json" });
});
