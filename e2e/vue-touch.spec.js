// Real pointer events in Edge's mobile emulation. This exercises the
// production drawers and the SQLite service, without dispatching DOM clicks.
// Physical keyboards and device inertia still need a device check.
const { test, expect } = require("./support/fixtures");
const { getEntry, holdRequests, putSettings } = require("./support/app");

test.use({ hasTouch: true, isMobile: true });

async function narrow(page, width) {
  // Start with the shared fixture's visible list, then test a cold narrow
  // navigation too, where the list starts inside a closed drawer.
  await page.setViewportSize({ width, height: 610 });
  await page.reload();
  await expect(page.locator("#mobileEntryListButton")).toBeEnabled();
  await expect(page.locator("#displayLemma")).toBeVisible();
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches && navigator.maxTouchPoints > 0)).toBe(true);
}

test("touch selection and unsaved confirmation preserve the right entry across drawer changes", async ({ page, app }) => {
  await putSettings(app, { fullEditPageSwitchAction: "prompt" });
  await narrow(page, 375);
  await page.locator("#mobileEntryListButton").tap();
  const next = page.locator("#entryList .entry-card:not(.active)").first();
  const id = await next.getAttribute("data-entry-id");
  const original = await getEntry(app, id);
  await next.tap();
  await expect(page.locator("#entryBrowser")).toBeHidden();
  await expect(page.locator("#displayLemma")).toHaveText(original.lemma);
  await page.locator("#editEntryButton").tap();
  const notes = page.locator("#notesInput");
  const changed = "轻触编辑 · " + original.lemma;
  await notes.tap();
  await notes.fill(changed);
  const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
  async function leave() {
    await page.locator("#mobileNavButton").tap();
    await page.locator('#appNav [data-view="tags"]').tap();
    await expect(page.locator("#confirmDialog")).toBeVisible();
  }
  await leave();
  await page.locator("#confirmCancelButton").tap();
  await expect(page.locator("#confirmDialog")).toBeHidden();
  await expect(notes).toHaveValue(changed);
  expect(writes.count()).toBe(0);
  expect((await getEntry(app, id)).notes).toEqual(original.notes);
  if (await page.locator("#appNav").isVisible()) {
    // The drawer can remain open when cancelling a navigation.
    await page.locator("#mobileDrawerBackdrop").tap({ position: { x: 368, y: 120 } });
  }
  await leave();
  await page.locator("#confirmDialog").getByRole("button", { name: "保存", exact: true }).tap();
  await writes.reach(1);
  await page.setViewportSize({ width: 850, height: 610 });
  await expect(page.locator("#tagsView")).toBeHidden();
  await writes.pass(0);
  await expect(page.locator("#tagsView")).toBeVisible();
  await expect(page.locator("#mobileDrawerBackdrop")).toBeHidden();
  expect(writes.count()).toBe(1);
  expect((await getEntry(app, id)).notes).toBe(changed);
});

test("touch quick entry survives a cancelled close and a resize around the committed reply", async ({ page, app }) => {
  await narrow(page, 320);
  await page.locator("#mobileNewEntryButton").tap();
  const quick = page.locator("#quickEntryDialog");
  const word = quick.getByRole("textbox", { name: "词形", exact: true });
  const pronunciation = quick.getByRole("textbox", { name: "发音", exact: true });
  const meaning = quick.getByRole("textbox", { name: "释义 1", exact: true });
  await word.tap();
  await word.fill("tšala");
  await pronunciation.tap();
  await pronunciation.fill("t͡ʃãla");
  await meaning.tap();
  await meaning.fill("山中");
  await page.locator("#closeQuickEntryButton").tap();
  await page.locator("#confirmCancelButton").tap();
  await expect(quick).toBeVisible();
  await expect(meaning).toHaveValue("山中");
  const writes = await holdRequests(page, "POST", /\/entries$/);
  await page.locator("#quickEntrySubmitButton").tap();
  await writes.reach(1);
  const committed = await writes.route(0).fetch();
  expect(committed.ok()).toBe(true);
  const { entry } = await committed.json();
  await word.tap();
  await word.fill("tšali");
  await page.setViewportSize({ width: 1024, height: 640 });
  await writes.route(0).fulfill({ response: committed });
  await expect(page.locator("#quickEntryRecentList")).toContainText("tšala");
  await expect(word).toHaveValue("tšali");
  await page.locator("#quickEntryFullEditButton").tap();
  await expect(page.locator("#lemmaInput")).toHaveValue("tšali");
  expect(writes.count()).toBe(1);
  expect(await getEntry(app, entry.id)).toMatchObject({
    lemma: "tšala", pronunciation: "t͡ʃãla", definitions: [expect.objectContaining({ meaning: "山中" })],
  });
});
