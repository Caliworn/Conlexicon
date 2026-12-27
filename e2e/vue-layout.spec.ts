import type { Locator } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { type TextControl, openView } from "./support/app.ts";

test("the IPA sandbox retains focus, selection and native undo across both layouts", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openView(page, "ipa");
  const box = page.locator("#ipaSandboxInput");
  const panel = page.locator("#ipaSandboxPanel");
  const rules = page.locator("#ipaMappingList");
  const step = page.locator("#ipaSandboxToggle");
  await expect(step).toBeHidden();
  const bounds = (node: Locator) => node.evaluate(element => {
    const { top, bottom, left, right } = element.getBoundingClientRect();
    return { top, bottom, left, right };
  });
  expect((await bounds(rules)).right).toBeLessThan((await bounds(panel)).left);
  const original = await box.inputValue();
  await box.focus();
  // One insertion is one undo operation, independent of the pause between keystrokes.
  await page.keyboard.insertText("alphabet");
  await box.evaluate((node: TextControl) => node.setSelectionRange(2, 6, "backward"));
  const selection = () => box.evaluate((node: TextControl) => [node.selectionStart, node.selectionEnd, node.selectionDirection]);
  await page.setViewportSize({ width: 799, height: 720 });
  await expect(step).toBeVisible();
  expect((await bounds(panel)).bottom).toBeLessThan((await bounds(rules)).top);
  await expect(box).toBeFocused();
  expect(await selection()).toEqual([2, 6, "backward"]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(step).toBeHidden();
  await expect(box).toBeFocused();
  expect(await selection()).toEqual([2, 6, "backward"]);
  await box.press("Control+z");
  await expect(box).toHaveValue(original);
  await box.press("Control+y");
  await expect(box).toHaveValue("alphabet");
});

test("entry edge fades follow the actual window and clear when filtering down", async ({ page }) => {
  const list = page.locator("#entryList");
  await expect(list).toHaveAttribute("data-fade-bottom", "");
  await expect(list).not.toHaveAttribute("data-fade-top");
  await list.evaluate(node => { node.scrollTop = node.scrollHeight / 2; });
  await expect(list).toHaveAttribute("data-fade-top", "");
  await expect(list).toHaveAttribute("data-fade-bottom", "");
  await page.locator("#searchInput").fill("never-matches-layout-8888");
  await expect(list.locator(".entry-card")).toHaveCount(0);
  await expect(list).not.toHaveAttribute("data-fade-top");
  await expect(list).not.toHaveAttribute("data-fade-bottom");
});

test("resizing a corpus draft remeasures the same textarea and leaves undo working", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1000 });
  await openView(page, "corpus");
  await page.locator("#newCorpusItemButton").click();
  const content = page.locator("#corpusContentInput");
  const height = () => content.evaluate(node => node.clientHeight);
  const original = await height();
  await page.keyboard.insertText("a sentence in the target language ".repeat(18));
  const wide = await height();
  expect(wide).toBeGreaterThanOrEqual(original);
  await page.setViewportSize({ width: 430, height: 1000 });
  await expect.poll(height).toBeGreaterThan(wide);
  await expect(content).toBeFocused();
  await content.press("Control+z");
  await expect(content).toHaveValue("");
  await expect.poll(height).toBe(original);
});
