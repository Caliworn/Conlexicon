import type { EntryDetail } from "../lib/api-contract.mts";
import { required } from "../scripts/test-assertions.mts";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, compositionKey, exitPrompt, getEntry, holdRequests, openView, reloadApp, replaceFixture } from "./support/app.ts";

const queryPath = /\/source-candidates\/query$/;
const collection = (app: TestServer) => `/api/dictionaries/${app.dictionaryId}/entries` as const;
async function origins(app: TestServer) {
  const values: EntryDetail[] = [];
  for (const lemma of ["xvfirst", "xvsecond"]) {
    const { entry } = await api(app, "POST", collection(app), { lemma });
    values.push(entry);
  }
  return values;
}

test("a notes edit keeps each imported free source intact and does not start dirty", async ({ page, app }) => {
  const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
  const dictionary = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  const entry = required(dictionary.entries.find(item => item.id === id));
  const targets = dictionary.entries.filter(item => item.id !== id).slice(0, 2);
  const links = targets.map(item => ({ entryId: item.id, text: item.lemma }));
  const free = ["West, East", "北，南、北", "West, East"].map(text => ({ entryId: "", text }));
  entry.etymology.sources = [free[0], links[0], free[1], links[1], free[2]];
  await replaceFixture(page, app, dictionary);
  await page.locator("#editEntryButton").click();
  await expect(page.locator("#sourceEntryInput")).toHaveValue("West, East，北，南、北，West, East");
  expect(await exitPrompt(page)).toBe(false);
  await page.locator("#notesInput").fill("only the notes changed");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#entryForm")).toBeHidden();
  const saved = await getEntry(app, id);
  expect(saved.notes).toBe("only the notes changed");
  expect(saved.etymology.sources).toEqual([...links, ...free]);

  await page.locator("#displayEtymologySection").click({ button: "right" });
  const form = page.locator(".inline-partial-edit-form");
  const cards = form.locator(".source-reference-card");
  await expect(cards).toHaveCount(2);
  await cards.last().press("Alt+ArrowLeft");
  await expect(cards.first()).toContainText(targets[1].lemma);
  const input = page.locator("#partialSourceEntryInput");
  await input.press("End");
  await page.keyboard.insertText("，third, fourth、fifth");
  await page.keyboard.press("Control+s");
  await expect(form).toBeHidden();
  expect((await getEntry(app, id)).etymology.sources).toEqual([
    links[1], links[0], ...free, ...["third", "fourth", "fifth"].map(text => ({ entryId: "", text })),
  ]);
});

test("a late trial detail cannot replace a newer choice or the editor selection", async ({ page, app }) => {
  const [a, b] = await origins(app);
  await reloadApp(page);
  const selected = page.locator("#entryList .entry-card.active");
  const original = await dataAttribute(selected, "data-entry-id");
  await openView(page, "morphology-tables");
  await page.getByRole("radio", { name: "选择词条" }).click();
  const input = page.locator("#morphologyTrialEntryInput");
  const name = page.locator(".morphology-trial-entry-name");
  const requests = await holdRequests(page, "GET", /\/entries\/[^/]+$/);
  for (const [index, entry] of [a, b].entries()) {
    await input.fill(entry.lemma);
    await expect(page.locator(".morphology-trial-entry [role=option]").first()).toContainText(entry.lemma);
    await input.press("ArrowDown");
    await input.press("Enter");
    await requests.reach(index + 1);
  }
  await requests.pass(1);
  await expect(name).toHaveText(b.lemma);
  const done = page.waitForEvent("requestfinished", request => request === requests.route(0).request());
  await requests.pass(0);
  await done;
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(name).toHaveText(b.lemma);
  await expect(input).toHaveValue(b.lemma);
  await openView(page, "editor");
  await expect(selected).toHaveAttribute("data-entry-id", original);
});

for (const mode of ["full", "partial"]) {
  test(mode + " source completion ignores composition and stale choices and saves the reordered references", async ({ page, app }) => {
    const [a, b] = await origins(app);
    await reloadApp(page);
    const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
    if (mode === "full") await page.locator("#editEntryButton").click();
    else await page.locator("#displayEtymologySection").click({ button: "right" });
    const input = page.locator(mode === "full" ? "#sourceEntryInput" : "#partialSourceEntryInput");
    const box = page.locator(mode === "full" ? "#sourceSuggestionBox" : ".inline-partial-edit-form .source-suggestions");
    const cards = page.locator((mode === "full" ? "#entryForm" : ".inline-partial-edit-form") + " .source-reference-card");
    await input.focus();
    const before = await cards.count();
    const candidates = await holdRequests(page, "POST", queryPath);
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await input.dispatchEvent("compositionstart");
    await page.keyboard.insertText("xv");
    await page.clock.runFor(250);
    expect(candidates.count()).toBe(0);
    await input.dispatchEvent("compositionend");
    await page.clock.runFor(120);
    await candidates.reach(1);
    expect(candidates.body(0)).toMatchObject({ q: "xv", ownerEntryId: id });
    await candidates.pass(0);
    await page.clock.resume();
    const options = box.getByRole("option");
    await expect(options.first()).toContainText(a.lemma);
    await input.press("ArrowDown");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await input.fill(b.lemma);
    await candidates.reach(2);
    await expect(box).toHaveClass(/is-stale/);
    await input.press("Enter");
    await expect(cards).toHaveCount(before);
    await expect(input).toHaveValue(b.lemma);
    await candidates.pass(1);
    await expect(options.first()).toContainText(b.lemma);
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(cards.last()).toContainText(b.lemma);
    await input.fill(a.lemma);
    await candidates.reach(3);
    expect(candidates.body(2).excludeEntryIds).toContain(b.id);
    await candidates.pass(2);
    await expect(options.first()).toContainText(a.lemma);
    await options.first().click();
    await expect(cards).toHaveCount(before + 2);
    const moved = await cards.last().elementHandle();
    expect(await compositionKey(cards.last(), "ArrowLeft", { altKey: true })).toBe(false);
    await expect(cards.last()).toContainText(a.lemma);
    await cards.last().press("Alt+ArrowLeft");
    await expect(cards.nth(before)).toContainText(a.lemma);
    expect(await moved.evaluate(item => item === document.activeElement)).toBe(true);
    const written = page.waitForResponse(response => response.request().method() === "PUT"
      && response.url().endsWith(collection(app) + "/" + id) && response.ok());
    await page.keyboard.press("Control+s");
    await written;
    const saved = await getEntry(app, id);
    expect(saved.etymology.sources.filter(row => row.entryId).slice(-2).map(row => row.entryId)).toEqual([a.id, b.id]);
  });
}

test("a trial choice is read-only and Escape closes only its candidate list", async ({ page, app }) => {
  const [a, b] = await origins(app);
  await reloadApp(page);
  await openView(page, "morphology-tables");
  await page.getByRole("radio", { name: "选择词条" }).click();
  const input = page.locator("#morphologyTrialEntryInput");
  const writes = await holdRequests(page, "PUT", /\/morphology$/);
  await input.fill(a.lemma);
  await expect(input).toHaveAttribute("aria-expanded", "true");
  await input.press("Escape");
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await expect(input).toBeFocused();
  await input.fill(b.lemma);
  await expect(page.locator(".morphology-trial-entry [role=option]").first()).toContainText(b.lemma);
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page.locator(".morphology-trial-entry-name")).toHaveText(b.lemma);
  await expect(page.locator("#morphologyTablesView").getByRole("button", { name: "放弃更改" })).toBeDisabled();
  expect(writes.count()).toBe(0);
});
