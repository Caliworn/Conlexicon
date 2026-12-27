// The menu can ask to start an edit after selecting an entry. Reusing the
// detail request must not extend that instruction to a new visit or click.
import type { Page, Request } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { type HeldRequests, dataAttribute, getEntry, holdRequests, loadedCorpusCards, openView } from "./support/app.ts";

async function askToEdit(page: Page, app: TestServer, shortcut = false) {
  await expect(page.locator("#editEntryButton")).toBeEnabled();
  const card = page.locator("#entryList .entry-card").nth(2);
  const target = await getEntry(app, await dataAttribute(card, "data-entry-id"));
  const reads = await holdRequests(page, "GET", new RegExp("/entries/" + target.id + "$"));
  if (shortcut) {
    await card.click();
    await reads.reach(1);
    await page.keyboard.press("Control+e");
  } else {
    await card.click({ button: "right" });
    await page.getByRole("menu", { name: "词条操作" }).getByRole("menuitem", { name: "编辑词条" }).click();
    await reads.reach(1);
  }
  await expect(page.locator("#entryList .entry-card.active")).toHaveAttribute("data-entry-id", target.id);
  return { card, target, reads };
}

async function settle(page: Page, reads: HeldRequests, fail = false) {
  const done = page.waitForResponse(response => response.request() === reads.route(0).request());
  if (fail) await reads.fail(0);
  else await reads.pass(0);
  await (await done).finished();
  // Wait through fetch, the selection, and the post-render focus transfer.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

for (const action of ["another visit", "a closed quick entry", "a plain selection of the same card"]) {
  test("a menu edit no longer applies after " + action, async ({ page, app }) => {
    const { card, target, reads } = await askToEdit(page, app);
    if (action === "another visit") {
      await openView(page, "docs");
      await expect(page.locator("#docsView")).toBeVisible();
      await openView(page, "editor");
      await expect(page.locator("#editorView")).toBeVisible();
    } else if (action === "a closed quick entry") {
      await page.keyboard.press("Control+Enter");
      await expect(page.locator("#quickEntryPanel").getByRole("textbox", { name: "词形", exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.locator("#quickEntryDialog")).toBeHidden();
    } else await card.press("Enter");
    await settle(page, reads);
    await expect(page.locator("#entryForm")).toBeHidden();
    await expect(page.locator("#displayLemma")).toBeVisible();
    await expect(page.locator("#displayLemma")).toHaveText(target.lemma);
    expect(reads.count()).toBe(1);
    await page.locator("#editEntryButton").click();
    await expect(page.locator("#lemmaInput")).toHaveValue(target.lemma);
    expect(reads.count()).toBe(1);
  });
}

test("a menu edit on a slow first read still opens the requested entry", async ({ page, app }) => {
  const { target, reads } = await askToEdit(page, app);
  await settle(page, reads);
  await expect(page.locator("#entryForm")).toBeVisible();
  await expect(page.locator("#lemmaInput")).toHaveValue(target.lemma);
  expect(reads.count()).toBe(1);
});

test.describe("a failed menu selection", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 GET .*\/entries\/[^/]+$|^Error: Test failure\b/] });

  test("the edit command cannot start another read without an explicit retry", async ({ page, app }) => {
    const { target, reads } = await askToEdit(page, app);
    await settle(page, reads, true);
    await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
    expect(reads.count()).toBe(1);
    await expect(page.locator("#entryForm")).toBeHidden();
    await page.locator("#entryList .entry-card.active").press("Enter");
    await reads.reach(2);
    await reads.pass(1);
    await expect(page.locator("#displayLemma")).toHaveText(target.lemma);
    await expect(page.locator("#entryForm")).toBeHidden();
    expect(reads.count()).toBe(2);
  });
});

test("a menu read must not start a form behind quick entry", async ({ page, app }) => {
  const { target, reads } = await askToEdit(page, app);
  await page.keyboard.press("Control+Enter");
  const input = page.locator("#quickEntryPanel").getByRole("textbox", { name: "词形", exact: true });
  await expect(input).toBeFocused();
  await settle(page, reads);
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#quickEntryDialog")).toBeHidden();
  await expect(page.locator("#entryForm")).toBeHidden();
  await expect(page.locator("#displayLemma")).toHaveText(target.lemma);
});

test("a menu read cannot move a new caret out of search", async ({ page, app }) => {
  const { target, reads } = await askToEdit(page, app);
  const input = page.locator("#searchInput");
  await input.focus();
  await settle(page, reads);
  await expect(input).toBeFocused();
  await expect(page.locator("#entryForm")).toBeHidden();
  await expect(page.locator("#displayLemma")).toHaveText(target.lemma);
});

for (const command of ["menu", "Ctrl+E"]) {
  test(command + " edit stays cancelled when search loses focus before the detail arrives", async ({ page, app }) => {
    const { target, reads } = await askToEdit(page, app, command === "Ctrl+E");
    const input = page.locator("#searchInput");
    await input.fill(target.lemma);
    await input.blur();
    await settle(page, reads);
    await expect(page.locator("#entryForm")).toBeHidden();
    await expect(page.locator("#displayLemma")).toHaveText(target.lemma);
    await expect(input).toHaveValue(target.lemma);
    expect(reads.count()).toBe(1);
  });
}

test("Ctrl+E on a loading entry opens it once if the command is still current", async ({ page, app }) => {
  const { target, reads } = await askToEdit(page, app, true);
  await settle(page, reads);
  await expect(page.locator("#lemmaInput")).toHaveValue(target.lemma);
  expect(reads.count()).toBe(1);
});

test("Ctrl+E on a loading entry cannot start an edit after leaving and returning", async ({ page, app }) => {
  const { target, reads } = await askToEdit(page, app, true);
  await openView(page, "docs");
  await expect(page.locator("#docsView")).toBeVisible();
  await openView(page, "editor");
  await expect(page.locator("#editorView")).toBeVisible();
  await settle(page, reads);
  await expect(page.locator("#entryForm")).toBeHidden();
  await expect(page.locator("#displayLemma")).toHaveText(target.lemma);
  expect(reads.count()).toBe(1);
});

test("the detail arriving on another page defers its relation until the user returns", async ({ page, app }) => {
  const { target, reads } = await askToEdit(page, app);
  const relations: Request[] = [];
  page.on("request", item => {
    if (item.url().endsWith("/entry-relations/" + target.id)) relations.push(item);
  });
  await openView(page, "docs");
  await expect(page.locator("#docsView")).toBeVisible();
  await settle(page, reads);
  await page.waitForLoadState("networkidle");
  expect(relations).toHaveLength(0);
  await openView(page, "editor");
  await expect(page.locator("#displayLemma")).toHaveText(target.lemma);
  await expect.poll(() => relations.length).toBe(1);
  expect(reads.count()).toBe(1);
});

test("cancelling a link from an edited corpus item keeps the entry filter until a successful jump", async ({ page }) => {
  const menu = page.locator("#entryFilterMenu");
  const chip = page.locator("#activeFilterLabel");
  await page.locator("#entryFilterButton").click();
  await menu.getByRole("radio", { name: "noun", exact: true }).click();
  await menu.getByRole("button", { name: "应用" }).click();
  await expect(chip).toContainText("noun");
  await expect(page.locator("#entryListStatusCount")).toHaveText(/^\d+ 条$/);
  const active = page.locator("#entryList .entry-card.active");
  const id = await dataAttribute(active, "data-entry-id");
  await openView(page, "corpus");
  await loadedCorpusCards(page).first().click();
  const link = page.locator("#corpusEditor [data-corpus-open-entry]").first();
  const target = await dataAttribute(link, "data-corpus-open-entry");
  const input = page.locator("#corpusContentInput");
  await input.fill("a draft with a link");
  await link.click();
  const dialog = page.getByRole("dialog", { name: "确认操作" });
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(input).toHaveValue("a draft with a link");
  await openView(page, "editor");
  await dialog.getByRole("button", { name: "放弃更改" }).click();
  await expect(page.locator("#editorView")).toBeVisible();
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("noun");
  await expect(active).toHaveAttribute("data-entry-id", id);
  await openView(page, "corpus");
  await link.click();
  await expect(page.locator("#editorView")).toBeVisible();
  await expect(active).toHaveAttribute("data-entry-id", target);
  await expect(chip).toBeHidden();
});
