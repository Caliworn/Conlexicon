// Start a second time against the very same generated SQLite server. The
// initial network failure and the retry happen in one navigation.
import type { ApiResponse } from "../lib/api-contract.mts";
import { test, expect } from "./support/fixtures.ts";
import { holdRequests } from "./support/app.ts";

test.describe("recovering the workbench on the first read", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 GET \/api\/(?:state|dictionaries\/[^/]+)$|^Error: Test failure\b/] });

  for (const stage of ["index", "workspace"]) {
    test("a failed " + stage + " offers one retry without reloading or writing", async ({ page, app }) => {
      const endpoint = stage === "index" ? /^\/api\/state$/ : new RegExp("^/api/dictionaries/" + app.dictionaryId + "$");
      const requests = await holdRequests(page, "GET", endpoint);
      const writes: string[] = [], navigations: string[] = [];
      page.on("request", r => {
        if (r.method() !== "GET") writes.push(r.url());
        if (r.isNavigationRequest()) navigations.push(r.url());
      });
      await page.reload();
      await requests.reach(1);
      await requests.fail(0);
      const notice = page.locator("#backendNotice");
      await expect(notice).toBeInViewport();
      const retry = notice.getByRole("button", { name: "重新连接" });
      await expect(retry).toBeInViewport();
      await retry.press("Enter");
      await requests.reach(2);
      await expect(retry).toBeDisabled();
      await expect(notice).toHaveAttribute("aria-busy", "true");
      await requests.pass(1);
      await expect(page.locator("#editEntryButton")).toBeEnabled();
      await expect(page.locator("#entryList .entry-card").first()).toBeInViewport();
      await expect(notice).toBeHidden();
      await expect(page.locator("#emptyDictionaryNotice")).toBeHidden();
      expect(navigations).toHaveLength(1);
      expect(requests.count()).toBe(2);
      expect(writes).toEqual([]);
    });
  }
});

test.describe("distinguishing loading, invalid data and a real empty index", () => {
  test.use({ allowedConsoleErrors: [/^Error: Missing or mismatched dictionary index\b/] });

  test("an invalid empty index cannot advertise dictionary creation over a failed read", async ({ page }) => {
    const reads = await holdRequests(page, "GET", /^\/api\/state$/);
    await page.reload();
    await reads.reach(1);
    await expect(page.getByRole("status").filter({ hasText: "正在连接本地服务" })).toBeVisible();
    await expect(page.locator("#emptyDictionaryNotice")).toBeHidden();
    const response = await reads.route(0).fetch();
    const index: ApiResponse<"GET /api/state"> = await response.json();
    expect(index.activeDictionaryId).not.toBe("");
    await reads.route(0).fulfill({ json: { ...index, dictionaries: [] } });
    const retry = page.getByRole("button", { name: "重新连接" });
    await expect(retry).toBeInViewport();
    await expect(page.locator("#emptyDictionaryNotice")).toBeHidden();
    await retry.click();
    await reads.reach(2);
    await reads.route(1).fulfill({ json: { ...index, activeDictionaryId: "", dictionaries: [] } });
    await expect(page.locator("#emptyDictionaryNotice")).toBeInViewport();
    await expect(retry).toBeHidden();
    await page.locator("#emptyCreateDictionaryButton").click();
    await expect(page.locator("#addDictionaryButton")).toBeEnabled();
    await expect(page.locator("#dictionaryForm")).toBeVisible();
    expect(reads.count()).toBe(2);
  });
});
