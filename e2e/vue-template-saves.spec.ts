import { omitField } from "../scripts/test-assertions.mts";
import type { MorphologySaveResponse } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { api, exitPrompt, holdRequests, openView } from "./support/app.ts";

const panel = (page: Page) => page.locator("#morphologyTablesPanel");
const view = (page: Page) => page.locator("#morphologyTablesView");
const name = (page: Page) => panel(page).getByRole("textbox", { name: "标题", exact: true });
const stored = async (app: TestServer) => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).morphology.slots[0].tables[0].title;

async function start(page: Page) {
  await openView(page, "morphology-tables");
  await panel(page).locator(".morphology-table-card").first().click();
  await name(page).fill("New table name");
  await expect(view(page).getByRole("button", { name: "保存", exact: true })).toBeEnabled();
  const writes = await holdRequests(page, "PUT", /\/morphology$/);
  await name(page).press("Control+s");
  await writes.reach(1);
  await expect(panel(page)).toHaveJSProperty("inert", true);
  return writes;
}

test("a pending template save consumes just the first destination", async ({ page, app }) => {
  const writes = await start(page);
  await page.keyboard.press("Control+s");
  await openView(page, "tags");
  await openView(page, "docs");
  expect(writes.count()).toBe(1);
  await expect(panel(page)).toBeVisible();
  await writes.pass(0);
  await expect(page.locator(".view.active")).toHaveId("tagsView");
  expect(await stored(app)).toBe("New table name");
  expect(writes.count()).toBe(1);
});

test("a template receipt may return the same cells in a different order", async ({ page }) => {
  const writes = await start(page);
  const response = await writes.route(0).fetch<MorphologySaveResponse>();
  const saved = await response.json();
  const table = saved.morphology.slots[0].tables[0];
  expect(table.cells.length).toBeGreaterThan(1);
  table.cells.reverse();
  await writes.route(0).fulfill({ response, json: saved });
  await expect(panel(page)).toHaveJSProperty("inert", false);
  await expect(name(page)).toHaveValue("New table name");
  expect(await exitPrompt(page)).toBe(false);
});

test.describe("recovering an incomplete template save receipt", () => {
  test.use({ allowedConsoleErrors: [/^Error: Missing or mismatched configuration receipt\b|^HTTP 500 GET \/api\/dictionaries\/[^/]+$|^Error: Test failure\b/] });

  for (const missing of ["morphology", "updatedAt", "a saved cell"] as const) {
    test("a commit without " + missing + " in its receipt keeps the draft until a verified discard", async ({ app, page }) => {
      const writes = await start(page);
      const response = await writes.route(0).fetch<MorphologySaveResponse>();
      const incomplete = await response.json();
      expect(await stored(app)).toBe("New table name");
      if (missing === "a saved cell") {
        expect(incomplete.morphology.slots[0].tables[0].cells.pop()).toBeDefined();
      } else {
        omitField(incomplete, missing);
      }
      await writes.route(0).fulfill({ response, json: incomplete });
      await expect(panel(page)).toHaveJSProperty("inert", false);
      await expect(page.locator(".toast").filter({ hasText: "保存结果未确认" })).toBeVisible();
      await expect(name(page)).toHaveValue("New table name");
      expect(await exitPrompt(page)).toBe(true);
      await name(page).fill("newer notes");
      const reads = await holdRequests(page, "GET", /\/api\/dictionaries\/[^/]+$/);
      await openView(page, "docs");
      const prompt = page.getByRole("dialog", { name: "确认操作" });
      await expect(prompt).toContainText("保存结果未确认");
      await prompt.getByRole("button", { name: "放弃更改" }).click();
      await reads.reach(1);
      await reads.fail(0);
      await expect(panel(page)).toHaveJSProperty("inert", false);
      await expect(view(page)).toBeVisible();
      await expect(name(page)).toHaveValue("newer notes");
      const discard = view(page).getByRole("button", { name: "放弃更改" });
      await discard.click();
      await reads.reach(2);
      await reads.pass(1);
      await expect(name(page)).toHaveValue("New table name");
      await expect(discard).toBeDisabled();
      expect(await exitPrompt(page)).toBe(false);
      expect(writes.count()).toBe(1);
    });
  }
});
