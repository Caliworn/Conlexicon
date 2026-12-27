// An automatic save must not leave editing, clear the draft, reset the selection or move the
// scroll position (AGENTS.md, "编辑与导航").
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, type TextControl, api, loadedCorpusCards, openView, putSettings, reloadApp } from "./support/app.ts";

const savedResponse = (page: Page, method: string, pattern: RegExp) => page.waitForResponse((response) => (
  response.request().method() === method && pattern.test(new URL(response.url()).pathname) && response.ok()
));

const caret = (locator: Locator) => locator.evaluate((node: TextControl) => ({
  start: node.selectionStart,
  end: node.selectionEnd,
  scrollTop: node.scrollTop,
  focused: document.activeElement === node,
}));

test("the docs autosave keeps the caret, both scroll positions and mode", async ({ page, app }) => {
  await openView(page, "docs");
  const input = page.locator("#docsMarkdownInput");
  const lines = Array.from({ length: 200 }, (_, index) => `Line ${index + 1} of the grammar notes.`);
  const firstSave = savedResponse(page, "PUT", /\/docs$/);
  await input.fill(lines.join("\n"));
  await firstSave;

  // Put the caret in the middle of the text with the box scrolled to show it mid-view (a caret
  // on a clipped edge line would make the browser scroll to it), then type there.
  const position = lines.slice(0, 100).join("\n").length;
  await input.evaluate((node: TextControl, at) => {
    node.focus();
    node.setSelectionRange(at, at);
    node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
  }, position);
  const before = await caret(input);
  expect(before.scrollTop).toBeGreaterThan(0);
  // The preview follows the editor in split mode; it stays put through the save.
  const preview = page.locator("#docsPreview");
  await expect.poll(() => preview.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  const previewTop = await preview.evaluate((node) => node.scrollTop);

  const secondSave = savedResponse(page, "PUT", /\/docs$/);
  await page.keyboard.type("!");
  await secondSave;

  expect(await caret(input)).toEqual({
    start: position + 1,
    end: position + 1,
    scrollTop: before.scrollTop,
    focused: true,
  });
  const expected = `${lines.slice(0, 100).join("\n")}!${lines.join("\n").slice(position)}`;
  await expect(input).toHaveValue(expected);
  expect(await preview.evaluate((node) => node.scrollTop)).toBe(previewTop);
  await expect(page.locator('#docsModeControl [data-doc-mode="split"]')).toHaveAttribute("aria-checked", "true");
  const saved = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`);
  expect(saved.docs.markdown).toBe(expected);
});

test("the corpus autosave keeps the item selected and the caret in place", async ({ page, app }) => {
  await putSettings(app, { corpusAutoSave: true });
  await reloadApp(page);
  await openView(page, "corpus");
  const card = loadedCorpusCards(page).first();
  const itemId = await dataAttribute(card, "data-corpus-item-id");
  await card.click();
  const content = page.locator("#corpusContentInput");
  const original = await content.inputValue();

  await content.click();
  await content.press("End");
  const saved = savedResponse(page, "PUT", new RegExp(`/corpus/items/${itemId}$`));
  await page.keyboard.type(" extra");
  await saved;

  await expect(content).toHaveValue(`${original} extra`);
  expect(await caret(content)).toMatchObject({
    start: original.length + 6,
    end: original.length + 6,
    focused: true,
  });
  await expect(page.locator(`#corpusItemList [data-corpus-item-id="${itemId}"]`)).toHaveAttribute("aria-current", "true");
  const stored = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/corpus/items/${itemId}`);
  expect(stored.item.content).toBe(`${original} extra`);
});
