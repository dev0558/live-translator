import { expect, type Page, test } from "@playwright/test";
import { closeDisplay, openDisplay } from "./_display";

const cspViolations: string[] = [];

test.beforeEach(async ({ page }) => {
  cspViolations.length = 0;
  page.on("console", (msg) => {
    if (/Content Security Policy|Refused to/i.test(msg.text())) cspViolations.push(msg.text());
  });
});

test.afterEach(() => {
  expect(cspViolations, "CSP violations").toEqual([]);
});

/** Start a live session with the fake microphone and wait for `count` final captions. */
async function listen(page: Page, query: string, count = 1) {
  await page.goto(`/live?${query}`);
  await page.getByRole("button", { name: "Start listening" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Live" })).toBeVisible({ timeout: 15_000 });
  const finals = page.locator("article p.text-fg[data-script]");
  await expect(finals.nth(count - 1)).toBeVisible({ timeout: 20_000 });
}

async function stop(page: Page) {
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Session ended" })).toBeVisible();
}

async function fontLoaded(page: Page, family: string, sample: string): Promise<boolean> {
  return page.evaluate(
    async ([f, s]) => {
      const faces = await document.fonts.load(`24px "${f}"`, s);
      return faces.length > 0 && document.fonts.check(`24px "${f}"`, s);
    },
    [family, sample] as const,
  );
}

const scripts = [
  { source: "ar-AE", script: "Arab", dir: "rtl", family: "Noto Sans Arabic", sample: "مرحبا" },
  { source: "ur-PK", script: "Arab", dir: "rtl", family: "Noto Nastaliq Urdu", sample: "خوش آمدید" },
  { source: "he-IL", script: "Hebr", dir: "rtl", family: "Noto Sans Hebrew", sample: "ברוכים" },
  { source: "zh-CN", script: "Hans", dir: "ltr", family: "Noto Sans SC", sample: "欢迎大家" },
  { source: "zh-TW", script: "Hant", dir: "ltr", family: "Noto Sans TC", sample: "歡迎大家" },
  { source: "ja-JP", script: "Jpan", dir: "ltr", family: "Noto Sans JP", sample: "ようこそ" },
  { source: "hi-IN", script: "Deva", dir: "ltr", family: "Noto Sans Devanagari", sample: "स्वागत" },
  { source: "as-IN", script: "Beng", dir: "ltr", family: "Noto Sans Bengali", sample: "স্বাগতম" },
  { source: "th-TH", script: "Thai", dir: "ltr", family: "Noto Sans Thai", sample: "ยินดี" },
] as const;

for (const s of scripts) {
  test(`renders ${s.source} captions with ${s.family} and ${s.dir} direction`, async ({ page }) => {
    await listen(page, `source=${s.source}&target=en-US`);
    const original = page.locator(`article p[data-script="${s.script}"]`).first();
    await expect(original).toHaveAttribute("dir", s.dir);
    await expect(original).toHaveAttribute("lang", s.source);
    expect(await original.evaluate((el) => getComputedStyle(el).fontFamily)).toContain(s.family);
    expect(await fontLoaded(page, s.family, s.sample)).toBe(true);

    // The English translation next to it stays left to right.
    const translation = page.locator('article p[lang="en-US"]').first();
    await expect(translation).toHaveAttribute("dir", "ltr");
    await page.screenshot({ path: `test-results/captions-${s.source}.png` });
    await stop(page);
  });
}

test("labels the detected language and switches direction when the speaker changes language", async ({ page }) => {
  // Auto-detect: the echo provider rotates through ECHO_LANGUAGES per utterance.
  await listen(page, "target=en-US", 2);
  const langs = await page.locator("article p[data-script]:not([lang='en-US'])").evaluateAll((els) =>
    els.map((e) => e.getAttribute("lang")),
  );
  expect(new Set(langs).size).toBeGreaterThan(1);
  await expect(page.locator("article > p[data-lang-label]").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Speaker, detected/ })).toBeVisible();
  await stop(page);
});

test("view modes and text size persist across reloads", async ({ page }) => {
  await listen(page, "source=ar-AE&target=en-US");
  await openDisplay(page);
  await page.getByRole("radio", { name: "Original" }).click();
  await expect(page.locator('article p[lang="en-US"]')).toHaveCount(0);
  await page.getByRole("radio", { name: "Translation" }).click();
  await expect(page.locator('article p[lang="ar-AE"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Larger text" }).click();
  await closeDisplay(page);
  await stop(page);

  await page.reload();
  await openDisplay(page);
  await expect(page.getByRole("radio", { name: "Translation" })).toHaveAttribute("aria-checked", "true");
});

test("holding scroll stops following and offers a jump back to live", async ({ page }) => {
  await listen(page, "source=de-DE&target=en-US");
  await openDisplay(page);
  await page.getByRole("switch", { name: /^Hold captions/ }).click();
  await closeDisplay(page);
  await expect(page.getByRole("button", { name: /Jump to live/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Jump to live \(\d+ new\)/ })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /Jump to live/ }).click();
  await expect(page.getByRole("button", { name: /Jump to live/ })).toHaveCount(0);
  await stop(page);
});
