// Real pointer events in Edge's mobile emulation. This exercises the
// production drawers and the SQLite service, without dispatching DOM clicks.
// Physical keyboards and device inertia still need a device check.
import type { ApiResponse, EntryWriteResponse } from "../lib/api-contract.mts";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, getEntry, holdRequests, putSettings } from "./support/app.ts";

test.use({ hasTouch: true, isMobile: true });

async function narrow(page: Page, width: number, height = 610) {
  // Start with the shared fixture's visible list, then test a cold narrow
  // navigation too, where the list starts inside a closed drawer.
  await page.setViewportSize({ width, height });
  await page.reload();
  await expect(page.locator("#mobileEntryListButton")).toBeEnabled();
  await expect(page.locator("#displayLemma")).toBeVisible();
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches && navigator.maxTouchPoints > 0)).toBe(true);
}

async function openTool(page: Page, name: string) {
  await page.locator("#mobileNavButton").tap();
  await page.locator('#appNav [data-view="' + name + '"]').tap();
  await expect(page.locator("#appNav")).toBeHidden();
}

test("a narrow manager offers both creation and import by touch", async ({ page, app }) => {
  const file = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  Reflect.deleteProperty(file, "id");
  file.name = "Imported by touch";
  await narrow(page, 320);
  await openTool(page, "manager");
  const create = page.locator("#addDictionaryButton");
  const upload = page.locator("label.file-trigger:has(#importInput)");
  await expect(create).toBeVisible();
  await expect(upload).toBeVisible();
  await create.tap();
  await page.locator("#dictionaryNameInput").fill("Created by touch");
  await page.locator("#dictionaryForm button[type=submit]").tap();
  await expect(page.locator("#dictionaryManagerList")).toContainText("Created by touch");
  const chooser = page.waitForEvent("filechooser");
  await upload.tap();
  await (await chooser).setFiles({
    name: "test.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page.locator("#dictionaryManagerList")).toContainText(file.name);
  expect((await api(app, "GET", "/api/state")).dictionaries.map(row => row.name)).toEqual(
    expect.arrayContaining(["Created by touch", file.name]));
});

test("a narrow IPA header can preview and confirm both batch modes by touch", async ({ page, app }) => {
  const collection = `/api/dictionaries/${app.dictionaryId}/entries` as const;
  await api(app, "POST", collection, { lemma: "mama" });
  await narrow(page, 320);
  await openTool(page, "ipa");
  for (const [mode, button] of [["missing", "#batchIpaMissingButton"], ["all", "#batchIpaAllButton"]]) {
    const next = () => page.waitForResponse(response => response.url().endsWith(collection + "/batch"));
    await expect(page.locator(button)).toBeVisible();
    const preview = next();
    await page.locator(button).tap();
    const result = await preview;
    expect(result.request().postDataJSON()).toMatchObject({ mode, dryRun: true });
    const { targetCount }: ApiResponse<"POST /api/dictionaries/:id/entries/batch"> = await result.json();
    expect(targetCount).toBeGreaterThan(0);
    const write = next();
    await page.locator("#confirmAcceptButton").tap();
    const saved = await write;
    expect(saved.ok()).toBe(true);
    expect(saved.request().postDataJSON()).toEqual({ operation: "generateIpa", mode });
    await expect(page.locator("#ipaForm")).toHaveJSProperty("inert", false);
  }
});

test("the expanded IPA steps scroll without covering the toggle or the form save action", async ({ page, app }) => {
  await narrow(page, 320, 568);
  await openTool(page, "ipa");
  await page.locator("#ipaVowelsInput").fill("a e y");
  await page.locator("#ipaSandboxInput").fill("ma".repeat(80));
  const toggle = page.locator("#ipaSandboxToggle");
  await toggle.tap();
  const steps = page.locator("#ipaSandboxSteps");
  await expect(steps).toBeVisible();
  const save = page.locator("#ipaForm button[type=submit]");
  await save.evaluate(node => node.scrollIntoView({ block: "end" }));
  const reachable = (target: Locator) => target.evaluate(node => {
    const { left, top, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
  await expect.poll(() => reachable(toggle)).toBe(true);
  await expect.poll(() => reachable(save)).toBe(true);
  await steps.evaluate(node => { node.scrollTop = node.scrollHeight; });
  expect(await steps.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  const written = page.waitForResponse(r => r.url().endsWith("/settings/ipa") && r.ok());
  await save.tap();
  await written;
  expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).settings.ipa?.syllable.vowels).toEqual(["a", "e", "y"]);
  await toggle.tap();
  await expect(steps).toBeHidden();
});

test("touch selection and unsaved confirmation preserve the right entry across drawer changes", async ({ page, app }) => {
  await putSettings(app, { fullEditPageSwitchAction: "prompt" });
  await narrow(page, 375);
  await page.locator("#mobileEntryListButton").tap();
  const next = page.locator("#entryList .entry-card:not(.active)").first();
  const id = await dataAttribute(next, "data-entry-id");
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
  const { entry }: EntryWriteResponse = await committed.json();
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
