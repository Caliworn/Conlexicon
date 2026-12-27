// Keys go to the top overlay only (APP_SHELL_SPEC.md 5.5): Tab cycles inside it, Esc closes
// or cancels it alone, and the new-entry shortcuts do not reach what lies underneath.
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";

const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
const quickEntry = (page: Page) => page.getByRole("dialog", { name: "快速录入" });

async function expectFocusStaysIn(page: Page, container: Locator, presses: number, key = "Tab") {
  for (let index = 0; index < presses; index += 1) {
    await page.keyboard.press(key);
    expect(await container.evaluate((node) => node.contains(document.activeElement) && document.activeElement !== node)).toBe(true);
  }
}

function countEntryCreations(page: Page) {
  const creations: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/entries$/.test(new URL(request.url()).pathname)) creations.push(request.url());
  });
  return creations;
}

test("a confirmation over quick entry takes the keys from it", async ({ page }) => {
  const creations = countEntryCreations(page);
  await page.getByRole("button", { name: "快速录入" }).click();
  const lemma = quickEntry(page).getByRole("textbox", { name: "词形" });
  await lemma.fill("quickdraft");
  await quickEntry(page).getByRole("button", { name: "关闭" }).click();
  await expect(confirmDialog(page)).toBeVisible();

  await page.keyboard.press("Control+Enter");
  await expect(confirmDialog(page)).toBeVisible();

  // Even with focus put back into the panel underneath, Ctrl+Enter does not submit it.
  await lemma.evaluate((node) => node.focus());
  await page.keyboard.press("Control+Enter");
  await expect(confirmDialog(page)).toBeVisible();
  expect(creations).toEqual([]);

  await confirmDialog(page).getByRole("button", { name: "取消" }).focus();
  await expectFocusStaysIn(page, confirmDialog(page), 5);
  await expectFocusStaysIn(page, confirmDialog(page), 5, "Shift+Tab");

  await page.keyboard.press("Escape");
  await expect(confirmDialog(page)).toBeHidden();
  await expect(quickEntry(page)).toBeVisible();
  await expect(lemma).toHaveValue("quickdraft");
  expect(creations).toEqual([]);
});

test("the lexical network keeps Tab and the new-entry shortcuts", async ({ page }) => {
  await page.getByRole("button", { name: "词汇网络" }).click();
  const network = page.locator("#lexicalNetworkPanel");
  await expect(network).toBeVisible();
  await expect(network).toBeFocused();

  // From the panel itself, Shift+Tab goes to the network's last item.
  await page.keyboard.press("Shift+Tab");
  expect(await network.evaluate((node) => node.contains(document.activeElement) && document.activeElement !== node)).toBe(true);
  await expectFocusStaysIn(page, network, 8);

  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("Control+Shift+Enter");
  await expect(quickEntry(page)).toBeHidden();
  await expect(page.locator("#lemmaInput")).toBeHidden();
  await expect(network).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(network).toBeHidden();
});

test("the shortcut list keeps Tab inside and closes on Esc", async ({ page }) => {
  await page.locator("body").focus();
  await page.keyboard.press("?");
  const dialog = page.locator('[role="dialog"]:visible');
  await expect(dialog).toHaveCount(1);
  await expectFocusStaysIn(page, dialog, 6);
  await page.keyboard.press("Escape");
  await expect(page.locator('[role="dialog"]:visible')).toHaveCount(0);
});
