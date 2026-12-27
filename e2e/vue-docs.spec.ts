import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { api, openView, holdRequests, reloadApp, exitPrompt } from "./support/app.ts";

const editor = (page: Page) => page.locator("#docsMarkdownInput");
const saved = async (app: TestServer) => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown;

test("only the first destination follows an automatic document save and its follow-up", async ({ page, app }) => {
  await openView(page, "docs");
  const input = editor(page);
  const writes = await holdRequests(page, "PUT", /\/docs$/);
  await input.fill("version 1");
  await input.press("Control+s");
  await writes.reach(1);
  const receipt = await writes.route(0).fetch();
  expect(await saved(app)).toBe("version 1");
  await openView(page, "ipa");
  await input.fill("version 2");
  await openView(page, "settings");
  await expect(page.locator("#docsView")).toBeVisible();
  expect(writes.count()).toBe(1);
  await writes.route(0).fulfill({ response: receipt });
  await writes.reach(2);
  await expect(input).toHaveValue("version 2");
  await openView(page, "manager");
  await writes.pass(1);
  await expect(page.locator("#ipaView")).toBeVisible();
  expect(writes.count()).toBe(2);
  expect(await saved(app)).toBe("version 2");
  await reloadApp(page);
  await openView(page, "docs");
  await expect(input).toHaveValue("version 2");
  expect(await exitPrompt(page)).toBe(false);
});

test("replacing a dictionary with the same version retires both document scroll anchors", async ({ page, app }) => {
  const dictionary = `/api/dictionaries/${app.dictionaryId}` as const;
  const text = Array.from({ length: 180 }, (_, i) => "Line " + i + " of the old language.").join("\n\n");
  await api(app, "PUT", `${dictionary}/docs`, { markdown: text });
  await reloadApp(page);
  await openView(page, "docs");
  const preview = page.locator("#docsPreview");
  const input = editor(page);
  await expect(input).toHaveValue(text);
  await input.evaluate(node => { node.scrollTop = node.scrollHeight / 2; });
  await expect.poll(() => preview.evaluate(node => node.scrollTop)).toBeGreaterThan(800);
  const copy = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  copy.docs.markdown = text.replaceAll("old", "new");
  await openView(page, "manager");
  await page.locator("#importInput").setInputFiles({
    name: "replacement.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(copy)),
  });
  await page.getByRole("button", { name: "导入并覆盖" }).click();
  await expect(page.locator(".toast").filter({ hasText: "数据已导入" })).toBeVisible();
  expect((await api(app, "GET", dictionary)).updatedAt).toBe(copy.updatedAt);
  await openView(page, "docs");
  await expect(input).toHaveValue(copy.docs.markdown);
  await expect(preview).toContainText("Line 0 of the new language.");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await input.evaluate(node => node.scrollTop)).toBe(0);
  expect(await preview.evaluate(node => node.scrollTop)).toBe(0);
});

test("the Markdown preview limits HTML and link protocols and preserves unaffected blocks", async ({ page }) => {
  await openView(page, "docs");
  const input = editor(page);
  const preview = page.locator("#docsPreview");
  const source = [
    "# Notes", "<em>literal markup</em>", "[local](file:///invalid)", "[inline](data:text/plain,abc)",
    "[relative](../unintended)", "[safe](https://example.com/letter)", "last paragraph",
  ].join("\n\n");
  await input.fill(source);
  await expect(preview.locator("em")).toHaveCount(0);
  await expect(preview).toContainText("<em>literal markup</em>");
  await expect(preview.locator("a")).toHaveCount(1);
  const link = preview.getByRole("link", { name: "safe" });
  await expect(link).toHaveAttribute("href", "https://example.com/letter");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noreferrer");
  const same = await link.elementHandle();
  await input.press("Control+End");
  await page.keyboard.insertText(" edited");
  await expect(preview).toContainText("last paragraph edited");
  expect(await same.evaluate(node => node.isConnected)).toBe(true);
  await input.press("Control+z");
  await expect(input).toHaveValue(source);
});
