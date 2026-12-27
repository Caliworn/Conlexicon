import type { Locator } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, type TextControl, api, openView, loadedCorpusCards, reloadApp } from "./support/app.ts";

const marked = (preview: Locator, row: string, index: number) => preview.locator('[data-gloss-source="' + row + '"][data-gloss-index="' + index + '"]');
const source = String.raw`Preface <em>literal</em>
\gla Mary @ 's \nogloss{[} book + today
\glb proper POSS noun now
\glc person marker object time
\ft \textbf{This \textit{book}} & more`;

test("Gloss alignment, native source jumps and copied ExPex use the live corpus text", async ({ page, context, app }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(app.url).origin });
  await openView(page, "corpus");
  const card = loadedCorpusCards(page).first();
  const id = await dataAttribute(card, "data-corpus-item-id");
  await card.click();
  const input = page.locator("#corpusContentInput");
  const preview = page.locator("[data-corpus-preview]");
  await input.fill(source);
  await expect(preview.locator(".gloss-columns")).toHaveCount(2);
  await expect(preview.locator(".gloss-column-cluster .gloss-column")).toHaveCount(2);
  await expect(preview.locator(".gloss-column")).toHaveCount(5);
  await expect(preview.locator(".gloss-column").nth(2)).toHaveText("[");
  await expect(preview.locator(".gloss-column").nth(3).locator(".gloss-glb")).toHaveText("noun");
  await expect(preview.locator(".visually-hidden")).toContainText("proper POSS noun now");
  await expect(preview.locator(".gloss-inline-bold .gloss-inline-italic")).toHaveText("book");
  await expect(preview.locator("em")).toHaveCount(0);
  await expect(preview).toContainText("<em>literal</em>");
  await marked(preview, "glb", 2).click({ modifiers: ["Control"] });
  await expect(input).toBeFocused();
  expect(await input.evaluate((node: TextControl) => node.selectionStart)).toBe(source.indexOf("noun"));

  await page.locator('[data-action="copy-corpus-expex"]').click();
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(read).toContain("\\ex<" + id + ">");
  expect(await read()).toContain(String.raw`\gla Mary @ 's \nogloss{[} book + today //`);
  expect(await read()).toContain(String.raw`\glft \textbf{This \textit{book}} \& more //`);

  const malformed = "\\gla a //\nstray <u>text</u>\n\\glb A";
  await input.fill(malformed);
  await expect(preview.locator(".gloss-parse-hint")).toBeVisible();
  await expect(preview.locator("u")).toHaveCount(0);
  await preview.getByText("<u>text</u>", { exact: true }).click({ modifiers: ["Control"] });
  expect(await input.evaluate((node: TextControl) => node.selectionStart)).toBe(malformed.indexOf("<u>"));
  await page.locator('[data-action="copy-corpus-expex"]').click();
  // Windows can return CRLF for the LF text written to the system clipboard.
  await expect.poll(async () => (await read()).replaceAll("\r\n", "\n")).toBe(malformed);
});

test("inline commands, pairing and undo stay inside a corpus draft", async ({ page }) => {
  await openView(page, "corpus");
  await page.locator("#newCorpusItemButton").click();
  const input = page.locator("#corpusContentInput");
  await input.fill("term");
  await input.press("Control+a");
  await input.press("Control+k");
  await expect(input).toHaveValue("\\textsc{term}");
  await expect(page.locator("[data-corpus-preview] .smallcaps")).toHaveText("term");
  await input.press("Control+z");
  await expect(input).toHaveValue("term");
  await input.press("Control+a");
  await page.locator('[data-gloss-command="textit"]').click();
  await expect(input).toHaveValue("\\textit{term}");
  await input.press("End");
  await page.keyboard.type("{");
  await expect(input).toHaveValue("\\textit{term}{}");
  await input.press("Backspace");
  await expect(input).toHaveValue("\\textit{term}");
  await expect(input).toBeFocused();
});

test("brace pairing leaves non-cancellable and previously handled edits to their owner", async ({ page }) => {
  await openView(page, "corpus");
  await page.locator("#newCorpusItemButton").click();
  const input = page.locator("#corpusContentInput");
  await input.focus();
  const edits = await input.evaluate((node: TextControl) => {
    const dispatch = (cancelable: boolean) => {
      const event = new InputEvent("beforeinput", { bubbles: true, inputType: "insertText", data: "{", cancelable });
      if (cancelable) event.preventDefault();
      node.dispatchEvent(event);
      return node.value;
    };
    return [dispatch(false), dispatch(true)];
  });
  expect(edits).toEqual(["", ""]);
  await page.keyboard.type("{");
  await expect(input).toHaveValue("{}");
  await page.keyboard.press("Control+z");
  await expect(input).toHaveValue("");
});

test("a saved example uses the same restricted formatting and alignment as the corpus", async ({ page, app }) => {
  await page.keyboard.press("Control+Shift+Enter");
  await page.locator("#lemmaInput").fill("glosscheck");
  const row = page.locator("#entryForm .definition-form-card").first();
  await row.locator('[data-field="meaning"]').fill("book");
  await row.locator('[data-optional-definition-field="example"]').click();
  await row.locator('[data-action="write-new-example"]').click();
  const example = row.locator('[data-field="example-new"]');
  await example.fill(source);
  const created = page.waitForResponse(item => item.request().method() === "POST" && item.url().endsWith("/entries") && item.ok());
  await example.press("Control+s");
  await created;
  const output = page.locator("#entryDisplay .example-item-content");
  await expect(output.locator(".gloss-column")).toHaveCount(5);
  await expect(output.locator("em")).toHaveCount(0);
  await expect(output.locator(".gloss-inline-italic")).toHaveText("book");
  const stored = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  expect(stored.corpus.items.filter(row => row.content === source)).toHaveLength(1);
  await reloadApp(page);
  await page.locator("#searchInput").fill("glosscheck");
  await page.locator("#entryList .entry-card").filter({ hasText: "glosscheck" }).first().click();
  await expect(page.locator("#displayLemma")).toHaveText("glosscheck");
  await expect(output.locator(".gloss-column-cluster")).toHaveCount(1);
  await expect(output).toContainText("<em>literal</em>");
});
