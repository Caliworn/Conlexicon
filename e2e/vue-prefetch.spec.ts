// A slow search can return a cursor from before a commit, with the PUT
// receipt still in transit. Do not speculatively send it to the server.
import type { WindowResponse } from "../lib/api-contract.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, getEntry, holdRequests } from "./support/app.ts";

test.use({ entryCount: 1000 });
for (const roots of [false, true]) {
  const name = roots ? "root" : "entry";
  test("the " + name + " list postpones neighbor reads across a real commit until its receipt", async ({ page, app }) => {
    const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
    if (roots) {
      await page.locator("#rootModeToggleButton").click();
      await expect(page.locator("#entryList .root-entry-group").first()).toBeVisible();
    }
    await page.waitForLoadState("networkidle");
    const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    const reads = await holdRequests(page, "GET", roots ? /\/root-groups$/ : /\/entries$/);
    const card = page.locator(roots ? "#entryList .root-entry-group" : "#entryList .entry-card");
    await page.locator("#editEntryButton").click();
    await page.locator("#notesInput").fill("single write");
    await page.locator("#searchInput").fill("a");
    await reads.reach(1);
    const old = await reads.route(0).fetch<WindowResponse<unknown>>();
    const oldCursor = (await old.json()).pageInfo.windowCursor;
    expect(oldCursor).toBeTruthy();
    await page.locator("#notesInput").focus();
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    const committed = await writes.route(0).fetch();
    expect(committed.status()).toBe(200);
    expect((await getEntry(app, id)).notes).toBe("single write");
    await reads.route(0).fulfill({ response: old });
    await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
    await expect(card.first()).toBeInViewport();
    await expect(page.locator("#entryForm")).toHaveAttribute("aria-busy", "true");
    const offset = (index: number) => new URL(reads.route(index).request().url()).searchParams.get("windowOffset");
    await writes.route(0).fulfill({ response: committed });
    await expect.poll(() => reads.count()).toBeGreaterThanOrEqual(2);
    expect(offset(1), "renew the visible window before prefetching").toBeNull();
    const fresh = await reads.route(1).fetch<WindowResponse<unknown>>();
    const cursor = (await fresh.json()).pageInfo.windowCursor;
    expect(cursor).not.toBe(oldCursor);
    await reads.route(1).fulfill({ response: fresh });
    await reads.reach(3);
    expect(offset(2)).toBe(roots ? "100" : "200");
    expect(new URL(reads.route(2).request().url()).searchParams.get("cursor")).toBe(cursor);
    await reads.pass(2);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#displayEntryNotes")).toHaveText("single write");
    expect(writes.count()).toBe(1);
    expect(reads.count()).toBe(3);
  });
}
