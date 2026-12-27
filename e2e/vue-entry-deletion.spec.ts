import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, exitPrompt, getEntry, holdRequests } from "./support/app.ts";

const notice = (page: Page) => page.locator("#toast");
const dialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
const form = (page: Page) => page.locator("#entryForm");
const selectedId = (page: Page) => dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
const dictionary = (app: TestServer) => api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);

async function start(page: Page) {
  const id = await selectedId(page);
  const writes = await holdRequests(page, "DELETE", /\/entries\/[^/]+$/);
  await page.locator("#editEntryButton").click();
  const notes = page.locator("#notesInput");
  await notes.fill("keep if not deleted");
  await page.getByRole("button", { name: "删除词条" }).click();
  await dialog(page).getByRole("button", { name: "确认", exact: true }).click();
  await writes.reach(1);
  return { writes, notes, id };
}

test.describe("deleting an entry under edit", () => {
  test.use({ allowedConsoleErrors: [/^HTTP (?:500 DELETE|404 GET|400 DELETE) \/api\/dictionaries\/[^/]+\/entries\/[^/]+$|^Error: (?:Test failure|test refusal|Missing or mismatched entry deletion receipt)\b/] });

  test("a damaged delete reply with the entry still on disk protects the current draft", async ({ page, app }) => {
    const { writes, notes, id } = await start(page);
    await writes.route(0).fulfill({ json: {} });
    await expect(notice(page)).toContainText("删除结果未确认");
    await expect(form(page)).toHaveJSProperty("inert", false);
    await expect(notes).toHaveValue("keep if not deleted");
    expect(await selectedId(page)).toBe(id);
    expect(await exitPrompt(page)).toBe(true);
    await notes.press("Control+s");
    await expect(notice(page)).toContainText("词条已保存");
    expect((await getEntry(app, id)).notes).toBe("keep if not deleted");
    expect(writes.count()).toBe(1);
  });

  test("a 500 after a committed deletion recovers selection and counts with reads only", async ({ page, app }) => {
    const total = (await dictionary(app)).entries.length;
    const { writes, id } = await start(page);
    expect((await writes.route(0).fetch()).ok()).toBe(true);
    await writes.fail(0);
    await expect(notice(page)).toContainText("删除结果未确认");
    await expect(form(page)).toBeHidden();
    await expect(page.locator("#dictionaryMeta")).toContainText((total - 1) + " 个词条");
    await expect(page.locator("#entryList .entry-card.active")).toBeVisible();
    expect(await selectedId(page)).not.toBe(id);
    expect((await dictionary(app)).entries.some(row => row.id === id)).toBe(false);
    expect(await exitPrompt(page)).toBe(false);
    expect(writes.count()).toBe(1);
  });

  test("while a deletion is pending the same form cannot save or confirm another delete", async ({ page, app }) => {
    const updates = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    const { writes, notes, id } = await start(page);
    await expect(form(page)).toHaveJSProperty("inert", true);
    await page.keyboard.press("Control+s");
    await form(page).evaluate((node: HTMLFormElement) => node.requestSubmit());
    expect(await exitPrompt(page)).toBe(true);
    await writes.refuse(0);
    await expect(form(page)).toHaveJSProperty("inert", false);
    await expect(notes).toHaveValue("keep if not deleted");
    expect(updates.count()).toBe(0);
    expect(writes.count()).toBe(1);
    expect((await getEntry(app, id)).notes).not.toBe("keep if not deleted");
    await notes.press("Control+s");
    await updates.reach(1);
    await updates.pass(0);
    await expect(notice(page)).toContainText("词条已保存");
    expect((await getEntry(app, id)).notes).toBe("keep if not deleted");
  });
});
