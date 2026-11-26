import { expect, type Page } from "@playwright/test";

/** Open the Display panel (view, text size, hold, read aloud, connection details). */
export async function openDisplay(page: Page) {
  await page.getByRole("button", { name: "Display" }).click();
  await expect(page.getByRole("dialog", { name: "Display" })).toBeVisible();
}

export async function closeDisplay(page: Page) {
  await page.getByRole("dialog", { name: "Display" }).getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog", { name: "Display" })).toBeHidden();
}
