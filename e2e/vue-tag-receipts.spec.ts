// Separate malformed reads from ambiguous writes. The latter have committed
// in the temporary SQLite database before we replace just the HTTP reply.
import type { ApiResponse, SettingsSaveResponse, TagRegistryChangeResponse } from "../lib/api-contract.mts";
import { omitField, required } from "../scripts/test-assertions.mts";
import type { TestServer } from "../scripts/test-server.mts";
import type { Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { type TextControl, api, holdRequests, openView, reloadApp } from "./support/app.ts";

const current = (app: TestServer) => api(app, "GET", `/api/dictionaries/${app.dictionaryId}`);
const label = (page: Page) => page.getByRole("textbox", { name: "loan 的显示名", exact: true });

test.describe("a malformed tag window", () => {
  test.use({ allowedConsoleErrors: [/^Error: Invalid tag usage response\b/] });
  for (const kind of ["wrong owner", "missing count"]) {
    test("rejects " + kind + " before caching and retries only on request", async ({ page, app }) => {
      const reads = await holdRequests(page, "GET", /\/tag-registry$/);
      await reloadApp(page);
      await reads.reach(1);
      const response = await reads.route(0).fetch();
      const json: ApiResponse<"GET /api/dictionaries/:id/tag-registry"> = await response.json();
      expect(json.id).toBe(app.dictionaryId);
      if (kind === "wrong owner") json.id += "-different";
      else omitField(json.tags[0], "entryCount");
      await reads.route(0).fulfill({ response, json });
      await openView(page, "tags");
      const retry = page.locator("#tagManagerZones").getByRole("button", { name: "重试" });
      await expect(retry).toBeVisible();
      await expect(page.locator("#tagManagerZones [data-tag]")).toHaveCount(0);
      await openView(page, "docs");
      await openView(page, "tags");
      await expect(retry).toBeVisible();
      expect(reads.count()).toBe(1);
      await retry.click();
      await reads.reach(2);
      await reads.pass(1);
      await expect(label(page)).toBeVisible();
      await expect(retry).toBeHidden();
      await expect(page.locator("#tagManagerZones [data-tag]")).toHaveCount(json.tags.length);
    });
  }
});

test.describe("confirmation after a committed tag write", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 POST \/api\/dictionaries\/[^/]+\/tag-registry\/changes$/] });

  for (const kind of ["500", "missing timestamp"]) {
    test(kind + " refreshes the accepted label once and preserves the next edit", async ({ page, app }) => {
      await openView(page, "tags");
      const writes = await holdRequests(page, "POST", /\/tag-registry\/changes$/);
      const field = label(page);
      await field.fill("saved before reply");
      await field.press("Enter");
      await writes.reach(1);
      const response = await writes.route(0).fetch();
      expect(response.ok()).toBe(true);
      const json: TagRegistryChangeResponse = await response.json();
      expect(required((await current(app)).tagRegistry.find(row => row.tag === "loan")).displayLabel).toBe("saved before reply");
      await field.fill("more typing");
      await field.selectText();
      const reads = await holdRequests(page, "GET", /\/tag-registry$/);
      if (kind === "500") await writes.fail(0);
      else {
        omitField(json, "updatedAt");
        await writes.route(0).fulfill({ response, json });
      }
      await expect(page.locator("#toast")).toContainText("保存结果未确认");
      await reads.reach(1);
      const restored = page.waitForResponse(item => item.ok() && item.url().endsWith("/tag-registry"));
      await reads.pass(0);
      await restored;
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("more typing");
      expect(await field.evaluate((node: TextControl) => [node.selectionStart, node.selectionEnd])).toEqual([0, 11]);
      await field.press("Escape");
      await expect(field).toHaveValue("saved before reply");
      await openView(page, "docs");
      await expect(page.locator("#docsView")).toBeVisible();
      expect(writes.count()).toBe(1);
      expect(reads.count()).toBe(1);
    });
  }

  test("a settings receipt from another dictionary cannot confirm or replace this preference", async ({ page, app }) => {
    await openView(page, "tags");
    const writes = await holdRequests(page, "PUT", /\/settings$/);
    const toggle = page.getByRole("switch", { name: "点击标签时筛选" });
    await toggle.uncheck();
    await writes.reach(1);
    const response = await writes.route(0).fetch();
    const json: SettingsSaveResponse = await response.json();
    expect((await current(app)).settings.entryListTagFiltering).toBe(false);
    json.id += "-different";
    json.settings.entryListTagFiltering = true;
    await writes.route(0).fulfill({ response, json });
    await expect(page.locator("#toast")).toContainText("保存结果未确认");
    await openView(page, "docs");
    await expect(page.locator("#docsView")).toBeVisible();
    await openView(page, "tags");
    await expect(toggle).not.toBeChecked();
    expect(writes.count()).toBe(1);
  });
});

test("a second queued move uses the reconciled order before counts return", async ({ page, app }) => {
  await openView(page, "tags");
  const rows = page.locator('#tagManagerZones [data-tag-zone="part"] [data-tag]');
  const names = () => rows.evaluateAll(items => items.map(item => item.dataset.tag));
  await expect(rows.first()).toBeVisible();
  const [first, second, third, ...others] = await names();
  expect(third).toBeTruthy();
  const changes = await holdRequests(page, "POST", /\/tag-registry\/changes$/);
  const counts = await holdRequests(page, "GET", /\/tag-registry$/);
  await rows.first().press("Alt+ArrowDown");
  await changes.reach(1);
  const saved = await changes.route(0).fetch();
  const json: TagRegistryChangeResponse = await saved.json();
  omitField(json, "updatedAt");
  await page.keyboard.press("Alt+ArrowDown");
  expect(changes.count()).toBe(1);
  await changes.route(0).fulfill({ response: saved, json });
  await changes.reach(2);
  expect(changes.body(0)).toEqual({ op: "move", tag: first, partOfSpeech: true, before: third });
  expect(changes.body(1)).toEqual({ op: "move", tag: first, partOfSpeech: true, before: others[0] ?? null });
  await counts.reach(1);
  const stale = await counts.route(0).fetch();
  await changes.pass(1);
  const order = [second, third, first, ...others];
  await expect.poll(names).toEqual(order);
  await counts.route(0).fulfill({ response: stale });
  await openView(page, "docs");
  await openView(page, "tags");
  await expect.poll(names).toEqual(order);
  expect(changes.count()).toBe(2);
  const registry = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/tag-registry`);
  expect(registry.tags.filter(row => row.partOfSpeech).map(row => row.tag)).toEqual(order);
});
