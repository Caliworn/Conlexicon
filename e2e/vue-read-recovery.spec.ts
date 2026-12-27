import { omitField, required } from "../scripts/test-assertions.mts";
import type { ApiResponse, EntryDetail } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, type TextControl, api, getEntry, holdRequests } from "./support/app.ts";

const cards = (page: Page) => page.locator("#entryList .entry-card");
const retryList = (page: Page) => page.getByRole("button", { name: "重新读取列表" });

test.describe("list failure recovery by explicit intent", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 GET .*\/(?:root-groups|entries)$|^Error: (?:Test failure|Invalid list window)\b/] });
  for (const roots of [false, true]) {
    for (const corrupt of [false, true]) {
      test((roots ? "root" : "ordinary") + " query after " + (corrupt ? "an unusable cursor" : "500") + " keeps the edit on retry", async ({ page }) => {
        await page.locator("#editEntryButton").click();
        const field = page.locator("#lemmaInput");
        await field.fill("unsaved input");
        const handle = await field.elementHandle();
        const requests = await holdRequests(page, "GET", roots ? /\/root-groups$/ : /\/entries$/);
        if (roots) await page.locator("#rootModeToggleButton").click();
        else await page.locator("#searchInput").fill("a");
        await requests.reach(1);
        if (corrupt) {
          const result: ApiResponse<"GET /api/dictionaries/:id/entries" | "GET /api/dictionaries/:id/root-groups"> =
            await (await requests.route(0).fetch()).json();
          expect(result.items.length).toBeGreaterThan(0);
          result.pageInfo.windowCursor = "";
          await requests.route(0).fulfill({ json: result });
        } else {
          await requests.fail(0);
        }
        const frame = page.locator("#entryListUpdateFrame");
        await expect(retryList(page)).toBeInViewport();
        await expect(frame).toHaveAttribute("aria-busy", "false");
        await page.setViewportSize({ width: 1100, height: 750 });
        await expect(retryList(page)).toBeInViewport();
        expect(requests.count()).toBe(1);
        await retryList(page).press("Enter");
        await requests.reach(2);
        await expect(frame).toHaveAttribute("aria-busy", "true");
        await expect(retryList(page)).toHaveCount(0);
        expect(requests.route(1).request().url()).toBe(requests.route(0).request().url());
        await field.focus();
        await field.selectText();
        await requests.pass(1);
        await expect(cards(page).first()).toBeInViewport();
        await expect(frame).toHaveAttribute("aria-busy", "false");
        await expect(field).toBeFocused();
        await expect(field).toHaveValue("unsaved input");
        expect(await handle.evaluate((node: TextControl) => node.isConnected && node.selectionEnd! - node.selectionStart!)).toBe(13);
        expect(requests.count()).toBe(2);
      });
    }
  }
});

test.describe("detail recovery", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 GET .*\/entries\/[^/]+$|^Error: Test failure\b/] });
  test("retries the selected detail once without losing a later selection", async ({ page, app }) => {
    const card = cards(page).nth(2);
    const id = await dataAttribute(card, "data-entry-id");
    const requests = await holdRequests(page, "GET", new RegExp("/entries/" + id + "$"));
    await card.click();
    await requests.reach(1);
    await requests.fail(0);
    const retry = page.getByRole("button", { name: "重新读取详情" });
    await expect(retry).toBeInViewport();
    await retry.press("Enter");
    await requests.reach(2);
    await expect(retry).toHaveCount(0);
    const next = cards(page).nth(1);
    const nextId = await dataAttribute(next, "data-entry-id");
    const lemma = page.locator("#displayLemma");
    const target = await getEntry(app, nextId);
    await next.click();
    await expect(lemma).toHaveText(target.lemma);
    const done = page.waitForResponse(r => r.request() === requests.route(1).request());
    await requests.pass(1);
    await (await done).finished();
    await expect(lemma).toHaveText(target.lemma);
    await card.click();
    await expect(lemma).toHaveText((await getEntry(app, id)).lemma);
    expect(requests.count()).toBe(2);
  });
});

test.describe("morphology detail recovery", () => {
  test.use({ allowedConsoleErrors: [/^Error: Missing or mismatched entry detail\b/] });
  test("incomplete morphology cannot become a baseline for a notes edit", async ({ page, app }) => {
    const card = cards(page).nth(2);
    const id = await dataAttribute(card, "data-entry-id");
    const dictionary = `/api/dictionaries/${app.dictionaryId}` as const;
    const table = (await api(app, "GET", dictionary)).morphology.slots[0].tables[0];
    const cell = { rowId: required(table.rows)[0].id, columnId: required(table.columns)[0].id, kind: "form", value: "kept" } as const;
    await api(app, "PUT", `${dictionary}/entries/${id}`, {
      ...await getEntry(app, id), morphologyMode: "manual",
      morphologyTables: [{ tableId: table.id, notes: "table note", overrides: [cell] }],
    });
    const before = await getEntry(app, id);
    const reads = await holdRequests(page, "GET", new RegExp("/entries/" + id + "$"));
    const retry = page.getByRole("button", { name: "重新读取详情" });
    await card.click();
    const defects: ((table: EntryDetail["morphologyTables"][number]) => void)[] = [
      table => omitField(table, "notes"),
      table => {
        const cell = table.overrides[0];
        if (cell.kind !== "form") throw new Error("Expected a form override");
        omitField(cell, "value");
      },
    ];
    for (const [index, remove] of defects.entries()) {
      await reads.reach(index + 1);
      const route = reads.route(index);
      const response = await route.fetch();
      const json: EntryDetail = await response.json();
      remove(json.morphologyTables[0]);
      await route.fulfill({ response, json });
      await expect(retry).toBeVisible();
      await retry.click();
    }
    await reads.reach(3);
    await reads.pass(2);
    await page.locator("#editEntryButton").click();
    await page.locator("#notesInput").fill("updated notes");
    await page.keyboard.press("Control+s");
    await expect(page.locator("#entryForm")).toBeHidden();
    const saved = await getEntry(app, id);
    expect(saved.notes).toBe("updated notes");
    expect(saved.morphologyTables[0]).toMatchObject({ notes: "table note", overrides: before.morphologyTables[0].overrides });
  });
});
