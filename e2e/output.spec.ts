import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { closeDisplay, openDisplay } from "./_display";

const cspViolations: string[] = [];
test.beforeEach(async ({ page }) => {
  cspViolations.length = 0;
  page.on("console", (msg) => {
    if (/Content Security Policy|Refused to/i.test(msg.text())) cspViolations.push(msg.text());
  });
});
test.afterEach(() => expect(cspViolations, "CSP violations").toEqual([]));

const ENGLISH = [
  "Welcome everyone to this year's developer conference.",
  "Today we will talk about running language models on small devices.",
  "Please ask your questions at the end of the session.",
];

/** Replace the browser's speech engine with a recorder that has one on-device English voice. */
async function fakeSpeech(page: Page) {
  await page.addInitScript(() => {
    const voices = [
      { name: "Test English", lang: "en-US", localService: true, default: true, voiceURI: "test-en" },
      { name: "Network Thai", lang: "th-TH", localService: false, default: false, voiceURI: "net-th" },
    ];
    const spoken: { text: string; voice: string | null; volume: number }[] = [];
    const listeners = new Set<() => void>();
    const fake = {
      getVoices: () => voices,
      speak(u: SpeechSynthesisUtterance) {
        spoken.push({ text: u.text, voice: (u.voice as { name?: string } | null)?.name ?? null, volume: u.volume });
        setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 30);
      },
      cancel() {},
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
    Object.defineProperty(window, "speechSynthesis", { value: fake, configurable: true });
    // Plain utterances: real ones only accept genuine SpeechSynthesisVoice objects.
    class FakeUtterance {
      lang = "";
      voice: unknown = null;
      rate = 1;
      volume = 1;
      onend: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      constructor(public text: string) {}
    }
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: FakeUtterance, configurable: true });
    (window as unknown as { __spoken: typeof spoken }).__spoken = spoken;
  });
}

async function startAndWaitForFinals(page: Page, count: number) {
  await page.getByRole("button", { name: "Start listening" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Live" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("article p.text-fg[data-script]").nth(count - 1)).toBeVisible({ timeout: 20_000 });
}

test("reads final translations aloud with an on-device voice, never partials", async ({ page }) => {
  await fakeSpeech(page);
  await page.goto("/live?source=ar-AE&target=en-US");
  await openDisplay(page);
  const toggle = page.getByRole("switch", { name: /Read translations aloud/ });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText("On-device voice: Test English")).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await closeDisplay(page);

  await startAndWaitForFinals(page, 2);
  await expect(page.getByText("Use earphones")).toBeVisible();
  await expect
    .poll(async () => (await page.evaluate(() => (window as unknown as { __spoken: { text: string }[] }).__spoken)).length)
    .toBeGreaterThanOrEqual(3);
  const spoken = await page.evaluate(() => (window as unknown as { __spoken: { text: string; voice: string | null; volume: number }[] }).__spoken);
  await page.getByRole("button", { name: "Stop" }).click();

  // First the silent primer from the tap, then whole sentences only.
  expect(spoken[0]).toMatchObject({ text: " ", volume: 0 });
  for (const s of spoken.slice(1)) {
    expect(ENGLISH).toContain(s.text);
    expect(s.voice).toBe("Test English");
  }
  expect(spoken[1]?.text).toBe(ENGLISH[0]);
});

test("explains when there is no on-device voice for the caption language", async ({ page }) => {
  await fakeSpeech(page);
  await page.goto("/live?target=th-TH");
  await openDisplay(page);
  await expect(page.getByText(/no on-device voice for Thai/)).toBeVisible();
  await expect(page.getByRole("switch", { name: /Read translations aloud/ })).toHaveCount(0);
});

test("exports the session as .txt and .md after it ends", async ({ page }) => {
  await page.goto("/live?source=ar-AE&target=en-US");
  await startAndWaitForFinals(page, 2);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Session ended" })).toBeVisible();

  const [txt] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export .txt" }).click()]);
  expect(txt.suggestedFilename()).toMatch(/^transcript-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.txt$/);
  const text = (await readFile(await txt.path(), "utf8")).replace(/^﻿/, "");
  expect(text).toMatch(/^Live Translator transcript\n/);
  expect(text).toContain("Speaker: Arabic");
  expect(text).toMatch(/\[00:00:\d\d\] Arabic \(United Arab Emirates\) \(ar-AE\)\nمرحبا بكم جميعا/);
  expect(text).toContain(`: ${ENGLISH[0]}`);

  const [md] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export .md" }).click()]);
  const markdown = await readFile(await md.path(), "utf8");
  expect(markdown).toContain("# Live Translator transcript");
  expect(markdown).toMatch(/### 00:00:\d\d - Arabic/);
});
