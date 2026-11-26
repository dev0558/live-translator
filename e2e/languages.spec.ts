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

const speaker = (page: Page) => page.getByRole("button", { name: /^Speaker/ });
const captionsIn = (page: Page) => page.getByRole("button", { name: /^Captions in/ });

async function pick(page: Page, trigger: ReturnType<typeof speaker>, query: string, option: RegExp) {
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Search languages" }).fill(query);
  await dialog.getByRole("button", { name: option }).first().click();
  await expect(dialog).toBeHidden();
}

async function startAndWaitForFinal(page: Page, count = 1) {
  await page.getByRole("button", { name: "Start listening" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Live" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("article p.text-fg[data-script]").nth(count - 1)).toBeVisible({ timeout: 20_000 });
}

test("defaults to auto-detect and the browser language", async ({ page }) => {
  await page.goto("/live");
  await expect(speaker(page)).toContainText("Auto-detect");
  // CLDR names en-US "American English" in Chrome.
  await expect(captionsIn(page)).toContainText(/English/);
});

test("finds languages by name, by their own name and by code", async ({ page }) => {
  await page.goto("/live");
  await captionsIn(page).click();
  const dialog = page.getByRole("dialog");
  const search = dialog.getByRole("searchbox", { name: "Search languages" });

  await search.fill("deutsch");
  await expect(dialog.getByRole("button", { name: /^German/ })).toBeVisible();
  await search.fill("العربية");
  await expect(dialog.getByRole("button", { name: /^Arabic/ })).toBeVisible();
  await search.fill("zh-tw");
  await expect(dialog.getByRole("button", { name: /^Chinese \(Taiwan\)/ })).toBeVisible();
  await search.fill("");
  await page.screenshot({ path: "test-results/picker.png" });
  await search.fill("klingon");
  await expect(dialog.getByText("No language matches")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("remembers the chosen caption language and lists it under Recent", async ({ page }) => {
  await page.goto("/live");
  await pick(page, captionsIn(page), "japanese", /^Japanese/);
  await expect(captionsIn(page)).toContainText("Japanese");
  await startAndWaitForFinal(page);
  await expect(page.locator('article p[lang="ja-JP"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();

  await page.reload();
  await expect(captionsIn(page)).toContainText("Japanese");
  await captionsIn(page).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Recent" })).toBeVisible();
});

test("switches caption language mid-session without losing earlier captions", async ({ page }) => {
  await page.goto("/live?source=ar-AE&target=en-US");
  await startAndWaitForFinal(page);
  await pick(page, captionsIn(page), "deutsch", /^German/);
  await expect(page.locator('article p[lang="de-DE"]').first()).toBeVisible({ timeout: 20_000 });
  // The caption translated before the switch is still there, in English.
  await expect(page.locator('article p[lang="en-US"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
});

test("routes targets only a separate translator offers through the split path", async ({ page }) => {
  await page.goto("/live?source=he-IL");
  await pick(page, captionsIn(page), "french", /^French/);
  await startAndWaitForFinal(page);
  await expect(page.locator('article p[lang="fr-FR"]').first()).toContainText("[fr-FR]");
  await openDisplay(page);
  await page.getByRole("switch", { name: "Connection details" }).click();
  await closeDisplay(page);
  await expect(page.getByText("split: echo-stt + echo-translator")).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
});

test("a fixed speaker language overrides auto-detect", async ({ page }) => {
  await page.goto("/live");
  await pick(page, speaker(page), "thai", /^Thai/);
  await expect(speaker(page)).toContainText("Thai");
  await startAndWaitForFinal(page, 2);
  const scripts = await page
    .locator("article p[data-script]:not([lang^='en'])")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-script")));
  expect(new Set(scripts)).toEqual(new Set(["Thai"]));
  await page.getByRole("button", { name: "Stop" }).click();
});
