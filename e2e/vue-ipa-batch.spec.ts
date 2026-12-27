// An IPA preview and an all-entry rewrite use the same path. A preview
// cannot acknowledge the write. Only the original form may follow it.
import { corrupt, omitField } from "../scripts/test-assertions.mts";
import type { ApiResponse, IpaBatch } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, getEntry, holdRequests, openView, reloadApp } from "./support/app.ts";

type BatchResponse = ApiResponse<"POST /api/dictionaries/:id/entries/batch">;
const batch = (page: Page) => holdRequests<IpaBatch>(page, "POST", /\/entries\/batch$/);
const prompt = (page: Page) => page.locator("#confirmDialog");

test.use({ allowedConsoleErrors: [/^Error: Missing or mismatched IPA batch preview\b/] });

test("a damaged preview cannot authorize a pronunciation rewrite", async ({ page }) => {
  await openView(page, "ipa");
  const calls = await batch(page);
  await page.locator("#batchIpaAllButton").click();
  await calls.reach(1);
  expect(calls.body(0).dryRun).toBe(true);
  const preview: BatchResponse = await (await calls.route(0).fetch()).json();
  expect(preview.targetCount).toBeGreaterThan(0);
  await calls.route(0).fulfill({ json: { ...preview, dryRun: false } });
  await expect(page.locator("#toast")).toContainText("无法预览");
  await expect(prompt(page)).toBeHidden();
  expect(calls.count()).toBe(1);
  // A new button press requests a new preview, not a rewrite.
  await page.locator("#batchIpaAllButton").click();
  await calls.reach(2);
  expect(calls.body(1).dryRun).toBe(true);
  await calls.pass(1);
  await expect(prompt(page)).toBeVisible();
  await page.keyboard.press("Escape");
  expect(calls.count()).toBe(2);
});

test.describe("a committed IPA batch with an unreliable receipt", () => {
  test.use({ allowedConsoleErrors: [
    /^HTTP 500 POST .*\/entries\/batch$|^Error: (?:Test failure|Missing or mismatched IPA batch receipt)\b/,
  ] });
  for (const error of ["HTTP 500", "wrong dictionary", "missing version", "preview instead of receipt"]) {
    test(error + " cannot release the first destination or leave stale pronunciations", async ({ page, app }) => {
      const row = page.locator("#entryList .entry-card.active");
      const id = await dataAttribute(row, "data-entry-id");
      const target = await getEntry(app, id);
      const path = `/api/dictionaries/${app.dictionaryId}/entries/${id}` as const;
      const before = "manualIPA";
      await api(app, "PUT", path, { ...target, pronunciation: before });
      await reloadApp(page);
      await expect(page.locator("#displayPronunciation")).toContainText(before);
      const calls = await batch(page);
      await openView(page, "ipa");
      await page.locator("#batchIpaAllButton").click();
      await calls.reach(1);
      await calls.pass(0);
      await prompt(page).getByRole("button", { name: "确认" }).click();
      await calls.reach(2);
      expect(calls.body(1)).toEqual({ operation: "generateIpa", mode: "all" });
      const receipt: Extract<BatchResponse, { id: string }> = await (await calls.route(1).fetch()).json();
      expect(receipt).toMatchObject({ id: app.dictionaryId, dryRun: false });
      const current = await getEntry(app, id);
      expect(current.pronunciation).not.toBe(before);
      expect(current.pronunciation).not.toBe("");
      await openView(page, "tags");
      if (error === "HTTP 500") await calls.fail(1);
      else {
        if (error === "wrong dictionary") receipt.id = "different";
        if (error === "missing version") omitField(receipt, "updatedAt");
        if (error === "preview instead of receipt") corrupt(receipt, "dryRun", true);
        await calls.route(1).fulfill({ json: receipt });
      }
      await expect(page.locator("#ipaForm")).toHaveJSProperty("inert", false);
      await expect.soft(page.locator("#toast")).toContainText("批量生成结果未确认");
      await expect.soft(page.locator("#ipaView")).toBeVisible();
      await openView(page, "editor");
      await expect(row).toHaveAttribute("data-entry-id", id);
      await expect(page.locator("#displayPronunciation")).toContainText(current.pronunciation);
      expect(calls.count()).toBe(2);
    });
  }
});
