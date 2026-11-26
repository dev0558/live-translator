import { expect, test } from "@playwright/test";

// A first-time visitor: no stored tours, consent or access grant.
// Reduced motion shows each sentence at once and skips the walking, which keeps the clicks deterministic.
test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: "reduce" });

test("Bub's tour runs once on the landing page and Launch leads to the access page", async ({ page }) => {
  await page.goto("/");
  const guide = page.getByRole("dialog", { name: "Guide" });
  await expect(guide).toBeVisible();
  await expect(guide).toContainText("I'm Bub");

  for (let i = 1; i <= 5; i++) {
    await expect(guide).toContainText(`${i} of 6`);
    await guide.getByRole("button", { name: "Next" }).click();
  }
  await expect(guide).toContainText("6 of 6");
  await guide.getByRole("button", { name: "Got it" }).click();
  await expect(guide).toBeHidden();

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(guide).toBeHidden();

  // "Show me around" replays it; Escape ends it.
  await page.getByRole("button", { name: "Show me around" }).click();
  await expect(guide).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();

  await expect(page.getByRole("link", { name: "LinkedIn" }).first()).toHaveAttribute("href", /linkedin\.com\/in\//);
  await page.locator("nav").getByRole("link", { name: "Launch translator" }).click();
  await page.waitForURL("**/start");
  await expect(page.getByRole("heading", { name: "Before you start" })).toBeVisible();
  await expect(page.getByText("Made by Bhargav Raj Dutta")).toBeVisible();
});
