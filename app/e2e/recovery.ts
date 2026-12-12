// Shared E2E helper for reading the 12-word recovery key and completing the 3-word confirmation step.
import { expect, type Page } from "@playwright/test";

export async function confirmRecoveryKey(page: Page, onConfirmStep?: () => Promise<void>): Promise<string[]> {
  const items = await page.getByRole("list", { name: "Recovery key" }).locator("li").allTextContents();
  expect(items).toHaveLength(12);
  const words = items.map((text) => text.replace(/^\d+\.\s*/, "").trim());

  await page.getByRole("button", { name: "I saved my recovery key" }).click();
  await expect(page.getByRole("heading", { name: "Confirm your recovery key" })).toBeVisible();
  if (onConfirmStep !== undefined) await onConfirmStep();

  const inputs = page.locator("input[id^='word-']");
  expect(await inputs.count()).toBe(3);
  for (let i = 0; i < 3; i++) {
    const input = inputs.nth(i);
    const id = (await input.getAttribute("id")) ?? "";
    const position = Number(id.replace("word-", ""));
    const word = words[position - 1];
    if (word === undefined) throw new Error(`Missing word at position ${position}`);
    await input.fill(word);
  }

  await page.getByRole("button", { name: "Finish" }).click();
  return words;
}
