import { required } from "../scripts/test-assertions.mts";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, type TextControl, api, exitPrompt, getEntry, openView, replaceFixture } from "./support/app.ts";

async function basicFields(page: Page, mode: "full" | "partial") {
  const full = mode === "full";
  if (full) await page.locator("#editEntryButton").click();
  else await page.locator('#entryDisplay [data-edit-section="basic"]').click({ button: "right" });
  const form = page.locator(full ? "#entryForm" : ".inline-partial-edit-form");
  await expect(form).toBeVisible();
  return {
    lemma: form.locator(full ? "#lemmaInput" : '[data-field="lemma"]'),
    input: form.locator(full ? "#pronunciationInput" : '[data-field="pronunciation"]'),
    key: form.locator(".ipa-key").first(),
    generate: form.locator(full ? "#autoIpaButton" : '[data-action="partial-auto-ipa"]'),
  };
}

test("full edits keep imported whitespace and tag boundaries outside the edited field", async ({ page, app }) => {
  const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
  const dictionary = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  const entry = required(dictionary.entries.find(item => item.id === id));
  const tableId = dictionary.morphology.slots[0].tables[0].id;
  Object.assign(entry, {
    pronunciation: "  ka  ", tags: ["n", "base,variant", "A，B", "C、D"],
    definitions: [{ id: "sense", meaning: "  a\r\nb  ", note: "  comment  ", tags: ["one、two"] }],
    etymology: { description: "  a root  ", sources: [] },
    morphologyTables: [{ tableId, notes: "  table notes  ", overrides: [] }],
  });
  dictionary.settings.tagListSeparatorStyle = "commaSpace";
  await replaceFixture(page, app, dictionary);
  const before = await getEntry(app, id);
  await basicFields(page, "full");
  expect.soft(await exitPrompt(page)).toBe(false);
  await page.locator("#notesInput").fill("  only this changed  ");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#entryForm")).toBeHidden();
  const after = await getEntry(app, id);
  expect(after).toMatchObject({
    notes: "only this changed", pronunciation: before.pronunciation, tags: before.tags,
    definitions: before.definitions, etymology: before.etymology,
    morphologyTables: [{ tableId, notes: "  table notes  " }],
  });

  await basicFields(page, "partial");
  const tags = page.locator('.inline-partial-edit-form [data-field="tags"]');
  await tags.press("End");
  await page.keyboard.insertText(", fresh");
  await page.keyboard.press("Control+s");
  await expect(tags).toBeHidden();
  expect((await getEntry(app, id)).tags).toEqual([...before.tags, "fresh"].sort());
});

test("partial edits parse new tags but retain untouched imported tags and definition notes", async ({ page, app }) => {
  const entry = {
    id: "sample", lemma: "  root  ", tags: ["a,b"], definitions: [
      { id: "first", meaning: "one", note: "  keep  ", tags: ["noun、verb"] },
      { id: "second", meaning: "two", tags: ["other"] },
    ],
  };
  await replaceFixture(page, app, { id: app.dictionaryId, name: "tags", entries: [entry] });
  const { input } = await basicFields(page, "partial");
  const form = page.locator(".inline-partial-edit-form");
  expect.soft(await exitPrompt(page)).toBe(false);
  await input.fill("  ə  ");
  await page.keyboard.press("Control+s");
  await expect(form).toBeHidden();
  expect.soft(await getEntry(app, entry.id)).toMatchObject({ tags: entry.tags, lemma: entry.lemma, pronunciation: "ə" });

  await page.locator('#entryDisplay [data-edit-section="definitions"]').click({ button: "right" });
  expect.soft(await exitPrompt(page)).toBe(false);
  await form.locator('[data-field="meaning"]').first().fill("  revised  ");
  await form.locator('[data-field="tags"]').last().fill("a，b、c,d ,a");
  await page.keyboard.press("Control+s");
  await expect(form).toBeHidden();
  expect((await getEntry(app, entry.id)).definitions).toMatchObject([
    { ...entry.definitions[0], meaning: "revised" },
    { ...entry.definitions[1], tags: ["a", "b", "c", "d"] },
  ]);
});

for (const mode of ["full", "partial", "quick", "ipa"] as const) {
  test(mode + " single-line fields undo a multiline replacement and preserve the caret", async ({ page }) => {
    let field: Locator;
    if (mode === "quick") {
      await page.keyboard.press("Control+Enter");
      field = page.locator("#quickEntryFields textarea").first();
    } else if (mode === "ipa") {
      await openView(page, "ipa");
      field = page.locator("#ipaSandboxInput");
    } else {
      field = (await basicFields(page, mode)).lemma;
    }
    await field.fill("LEFT right");
    await field.evaluate((node: TextControl) => node.setSelectionRange(2, 7, "backward"));
    await page.keyboard.insertText("ə\r\n\nɲ");
    await expect(field).toHaveValue("LEə ɲght");
    await expect(field).toBeFocused();
    expect(await field.evaluate((node: TextControl) => [node.selectionStart, node.selectionEnd])).toEqual([5, 5]);
    await field.press("Control+z");
    await expect(field).toHaveValue("LEFT right");
    await field.press("Control+y");
    await expect(field).toHaveValue("LEə ɲght");
  });
}

test("single-line paste honors maxlength without moving the caret past the suffix", async ({ page }) => {
  const { lemma } = await basicFields(page, "full");
  const prefix = "a".repeat(await lemma.evaluate((node: HTMLInputElement) => node.maxLength) - 3);
  await lemma.fill(prefix + "zz");
  await lemma.evaluate((node: TextControl) => {
    const start = node.value.length - 2;
    node.setSelectionRange(start, start);
    // Exercise the paste input path without reading or writing the clipboard.
    node.dispatchEvent(new InputEvent("beforeinput", {
      inputType: "insertFromPaste", bubbles: true, cancelable: true, data: "x\r\ny",
    }));
  });
  await expect(lemma).toHaveValue(prefix + "xzz");
  expect(await lemma.evaluate((node: TextControl) => node.selectionStart)).toBe(prefix.length + 1);
  await lemma.press("Control+z");
  await expect(lemma).toHaveValue(prefix + "zz");
});

for (const mode of ["full", "partial"] as const) {
  test(mode + " IPA button replaces the selection as one undoable edit", async ({ page }) => {
    const { input, key } = await basicFields(page, mode);
    const value = "ə̆abcɲ";
    await input.fill(value);
    await input.evaluate((node: TextControl) => node.setSelectionRange(2, 5, "backward"));
    const symbol = required(await key.textContent());
    await key.click();
    const next = "ə̆" + symbol + "ɲ";
    await expect(input).toHaveValue(next);
    await expect(input).toBeFocused();
    expect(await input.evaluate((node: TextControl) => [node.selectionStart, node.selectionEnd])).toEqual([2 + symbol.length, 2 + symbol.length]);
    await input.press("Control+z");
    await expect(input).toHaveValue(value);
    await input.press("Control+y");
    await expect(input).toHaveValue(next);
  });

  test(mode + " automatic pronunciation can be undone without losing the previous transcription", async ({ page }) => {
    const { lemma, input, generate } = await basicFields(page, mode);
    await lemma.fill("šaq");
    await input.fill("ə̆ː");
    await generate.click();
    await expect(input).toHaveValue(/ʃaʔ/);
    await input.press("Control+z");
    await expect(input).toHaveValue("ə̆ː");
    await expect(lemma).toHaveValue("šaq");
  });
}
