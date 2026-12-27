// Entry reads can outlive their selection. Stop the actual HTTP request
// and decide whether to return the response before or after navigating.
import { record } from "../scripts/test-assertions.mts";
import type { EntryDetail } from "../lib/api-contract.mts";
import type { Page, Route } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, type TextControl, api, compositionKey, getEntry, holdRequests, putSettings, reloadApp } from "./support/app.ts";

const cards = (page: Page) => page.locator("#entryList .entry-card");
const selected = (page: Page) => page.locator("#entryList .entry-card.active");
const lemma = (page: Page) => page.locator("#displayLemma");
const holdDetail = (page: Page, id: string) => holdRequests(page, "GET", new RegExp(`/entries/${id}$`));

async function chooseCard(page: Page, app: TestServer, index: number) {
  const card = cards(page).nth(index);
  const target = await getEntry(app, await dataAttribute(card, "data-entry-id"));
  const reads = await holdDetail(page, target.id);
  await card.click();
  await reads.reach(1);
  return { target, reads };
}

// Wait through delivery even when the response has no visible effect.
async function deliver(page: Page, route: Route, respond: () => Promise<void>) {
  const finished = page.waitForEvent("requestfinished", (request) => request === route.request());
  await respond();
  await finished;
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

for (const timing of ["success", "failure", "pending"]) {
  test.describe(`new draft during a detail read (${timing})`, () => {
    if (timing === "failure") test.use({ allowedConsoleErrors: [/HTTP 500 GET .*\/entries\//] });

    test("cancel restores the target, reusing a success or retrying a failed read", async ({ page, app }) => {
      const { target, reads } = await chooseCard(page, app, 2);
      await page.keyboard.press("Control+Shift+Enter");
      const draft = page.locator("#lemmaInput");
      await draft.fill("unfinished");
      if (timing !== "pending") {
        await deliver(page, reads.route(0), () => timing === "success" ? reads.pass(0) : reads.fail(0));
      }
      await expect(draft).toBeFocused();
      await expect(draft).toHaveValue("unfinished");

      await page.locator("#cancelEditButton").click();
      await expect(selected(page)).toHaveAttribute("data-entry-id", target.id);
      if (timing === "failure") {
        await reads.reach(2);
        await reads.pass(1);
      }
      if (timing === "pending") await reads.pass(0);
      await expect(lemma(page)).toHaveText(target.lemma);
      await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", false);
      expect(reads.count()).toBe(timing === "failure" ? 2 : 1);
    });
  });
}

const networkButton = (page: Page) => page.locator("#openLexicalNetworkButton");
const detailPanel = (page: Page) => page.locator("#entryDetailPanel");

test("a late success stays cached without replacing the newer selection", async ({ page, app }) => {
  const initial = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
  await expect(lemma(page)).toHaveText(initial.lemma);
  const a = await chooseCard(page, app, 2);
  const b = await chooseCard(page, app, 4);
  const overlay = page.locator("#entryDetailUpdateOverlay");
  await expect(overlay).toBeVisible();
  await expect(lemma(page)).toHaveText(initial.lemma);
  await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", true);
  await expect(detailPanel(page)).toHaveAttribute("aria-busy", "true");
  await b.reads.pass(0);
  await expect(lemma(page)).toHaveText(b.target.lemma);
  await expect(overlay).toBeHidden();
  await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", false);
  await deliver(page, a.reads.route(0), () => a.reads.pass(0));
  await expect(selected(page)).toHaveAttribute("data-entry-id", b.target.id);
  await expect(lemma(page)).toHaveText(b.target.lemma);
  await expect(detailPanel(page)).toHaveAttribute("aria-busy", "false");
  await cards(page).nth(2).click();
  await expect(lemma(page)).toHaveText(a.target.lemma);
  expect(a.reads.count()).toBe(1);
});

test.describe("a listed entry was removed before navigation", () => {
  test.use({ allowedConsoleErrors: [/HTTP 404 GET .*\/entries\/|Entry not found/] });

  test("a missing target restores the previous card and detail", async ({ page, app }) => {
    const initial = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
    await expect(lemma(page)).toHaveText(initial.lemma);
    const previous = await holdDetail(page, initial.id);
    const { target, reads } = await chooseCard(page, app, 3);
    const url = new URL(`/api/dictionaries/${app.dictionaryId}/entries/${target.id}`, app.url);
    const deleted = await page.request.delete(url.href, { headers: { "Content-Type": "application/json" } });
    expect(deleted.status()).toBe(200);
    await reads.pass(0);
    await expect(page.locator("#toast")).toContainText("词条不存在或已被删除");
    await expect(selected(page)).toHaveAttribute("data-entry-id", initial.id);
    await expect(lemma(page)).toHaveText(initial.lemma);
    await expect(page.locator("#editEntryButton")).toBeEnabled();
    await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", false);
    expect(previous.count()).toBe(0);
  });
});

test("a save during a detail read replaces both the visible result and the cached one", async ({ page, app }) => {
  const { target, reads } = await chooseCard(page, app, 2);
  const old = await reads.route(0).fetch();
  // Change the server's copy, then make an ordinary write from the page
  // so its next detail read sees a distinguishable version of the row.
  await api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/entries/${target.id}`,
    { ...target, notes: "fresh after save" });
  await page.keyboard.press("Control+Enter");
  const field = page.locator("#quickEntryPanel").getByRole("textbox", { name: "词形", exact: true });
  await field.fill("zznewentry");
  await page.keyboard.press("Control+Enter");
  await reads.reach(2);
  await reads.pass(1);
  const notes = page.locator("#displayEntryNotes");
  await expect(notes).toHaveText("fresh after save");
  await deliver(page, reads.route(0), () => reads.route(0).fulfill({ response: old }));
  await expect(notes).toHaveText("fresh after save");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await cards(page).first().click();
  await expect(lemma(page)).not.toHaveText(target.lemma);
  await page.locator(`#entryList [data-entry-id="${target.id}"]`).click();
  await expect(notes).toHaveText("fresh after save");
  expect(reads.count()).toBe(2);
});

for (const mode of ["full", "partial"]) {
  test(`the ${mode} editor shares pending summaries without refilling its inputs`, async ({ page, app }) => {
    const parent = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
    const card = cards(page).nth(3);
    const target = await getEntry(app, await dataAttribute(card, "data-entry-id"));
    const collection = `/api/dictionaries/${app.dictionaryId}/entries` as const;
    await api(app, "PUT", `${collection}/${target.id}`, {
      ...target, etymology: { sources: [{ entryId: parent.id, text: parent.lemma }] },
    });
    await api(app, "POST", collection, {
      lemma: "zzderived", etymology: { sources: [{ entryId: target.id, text: target.lemma }] },
    });
    const reads = await holdRequests(page, "GET", new RegExp(`/entry-relations/${target.id}$`));
    await card.click();
    await reads.reach(1);
    const full = mode === "full";
    if (full) await page.locator("#editEntryButton").click();
    else await page.locator("#displayEtymologySection").click({ button: "right" });
    const input = page.locator(full ? "#sourceEntryInput" : "#partialSourceEntryInput");
    const completion = page.waitForRequest((request) => request.url().endsWith("/source-candidates/query")
      && record(request.postDataJSON()).q === "draftsource");
    await input.fill("draftsource");
    expect((await completion).postDataJSON()).toMatchObject({ ownerEntryId: target.id, excludeEntryIds: [parent.id] });
    await input.evaluate((field: TextControl) => field.setSelectionRange(2, 6));
    const sourceCard = page.locator(full ? "#entryForm .source-reference-card" : ".inline-partial-edit-form .source-reference-card");
    await expect(sourceCard).toHaveAccessibleName(parent.lemma);
    await reads.pass(0);
    await expect(sourceCard).toHaveAttribute("data-app-tooltip-variant", "rich");
    await expect(page.locator(full ? "#fullEditDerived" : "#displayDerived")).toContainText("zzderived");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("draftsource");
    expect(await input.evaluate((field: TextControl) => [field.selectionStart, field.selectionEnd])).toEqual([2, 6]);
    await sourceCard.hover();
    await expect(page.locator("#appTooltip")).toBeVisible();
    await expect(page.locator("#appTooltip")).toContainText(parent.lemma);
    expect(reads.count()).toBe(1);
    await page.keyboard.press("Control+s");
    await reads.reach(2);
    await reads.pass(1);
    await expect(page.getByRole("button", { name: "新建来源词条：draftsource" })).toBeVisible();
    await expect(page.locator("#displayDerived")).toContainText("zzderived");
  });
}

test.describe("a relation failure belongs to its dictionary version", () => {
  test.use({ allowedConsoleErrors: [/HTTP 500 GET .*\/entry-relations\/|Entry relations API unavailable/] });

  test("the network, a language change and re-opening share the same result", async ({ page }) => {
    const card = cards(page).nth(2);
    const id = await dataAttribute(card, "data-entry-id");
    const reads = await holdRequests(page, "GET", new RegExp(`/entry-relations/${id}$`));
    await card.click();
    await reads.reach(1);
    await networkButton(page).click();
    const status = page.locator("#networkStatus");
    await expect(status).toHaveText("正在加载词汇网络");
    await reads.fail(0);
    await expect(status).toHaveText("无法加载词汇网络");
    await page.keyboard.press("Escape");
    await page.locator("#languageToggleButton").click();
    await networkButton(page).click();
    await expect(status).toHaveText("Could not load lexical network");
    expect(reads.count()).toBe(1);
  });
});

async function leaveNetworkForChild(page: Page, app: TestServer) {
  const parent = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
  const { entry } = await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
    lemma: "zznetworkchild", etymology: { sources: [{ entryId: parent.id, text: parent.lemma }] },
  });
  await reloadApp(page);
  await expect(lemma(page)).toHaveText(parent.lemma);
  const target = await holdDetail(page, entry.id);
  await networkButton(page).click();
  const network = page.locator("#lexicalNetworkPanel");
  const child = network.locator('.network-svg-node.derived[data-network-active="true"]')
    .filter({ has: page.locator("text", { hasText: entry.lemma }) });
  await child.focus();
  expect(await compositionKey(child, "Enter", { keyCode: 229 })).toBe(false);
  await expect(child).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(network.locator('.network-svg-node.focus[data-network-active="true"]')).toHaveAccessibleName(/^zznetworkchild/);
  await page.keyboard.press("Escape");
  await expect(network).toBeHidden();
  await target.reach(1);
  return { entry, target };
}

test("closing the network restores focus once the target can be used", async ({ page, app }) => {
  const { entry, target } = await leaveNetworkForChild(page, app);
  await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", true);
  await target.pass(0);
  await expect(lemma(page)).toHaveText(entry.lemma);
  await expect(networkButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#lexicalNetworkPanel")).toBeFocused();
  await page.locator("#closeLexicalNetworkButton").click();
  await expect(networkButton(page)).toBeFocused();
  expect(target.count()).toBe(1);
});

for (const destination of ["search", "quick entry"]) {
  test(`a delayed network destination leaves focus in ${destination}`, async ({ page, app }) => {
    const { entry, target } = await leaveNetworkForChild(page, app);
    const input = destination === "search" ? page.locator("#searchInput")
      : page.locator("#quickEntryPanel").getByRole("textbox", { name: "词形", exact: true });
    if (destination === "quick entry") await page.keyboard.press("Control+Enter");
    await input.focus();
    await deliver(page, target.route(0), () => target.pass(0));
    await expect(lemma(page)).toHaveText(entry.lemma);
    await expect(input).toBeFocused();
    await page.keyboard.type("keep");
    await expect(input).toHaveValue("keep");
  });
}

test.describe("detail recovery failure", () => {
  test.use({ allowedConsoleErrors: [/HTTP 500 GET .*\/entries\/|Test failure/] });

  test("the detail panel keeps focus through a failed read", async ({ page, app }) => {
    const { target } = await leaveNetworkForChild(page, app);
    await expect(detailPanel(page)).toBeFocused();
    await target.fail(0);
    await expect(lemma(page)).toHaveText("无法加载词条详情");
    await expect(detailPanel(page)).toBeFocused();
  });

  test("a failed refresh after partial cancel leaves a retryable selection", async ({ page, app }) => {
    const { entry, reads, section } = await quickSaveOverPartial(page, app);
    await section.getByRole("button", { name: "取消" }).click();
    await reads.reach(1);
    await reads.fail(0);
    await expect(lemma(page)).toHaveText("无法加载词条详情");
    await expect(detailPanel(page)).toBeFocused();
    await expect(selected(page)).toHaveAttribute("data-entry-id", entry.id);
    await selected(page).click();
    await reads.reach(2);
    await reads.pass(1);
    await expect(lemma(page)).toHaveText(entry.lemma);
    await expect(section).not.toContainText("unsaved local draft");
    expect(await getEntry(app, entry.id)).toEqual(entry);
  });
});

// Quick entry commits to the same dictionary without closing an underlying
// edit. A partial cancel normally just removes its form, but the previous
// detail may have been invalidated while the draft was still on screen.
async function quickSaveOverPartial(page: Page, app: TestServer, { dirty = true } = {}) {
  const entry = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
  await expect(lemma(page)).toHaveText(entry.lemma);
  const reads = await holdDetail(page, entry.id);
  const section = page.locator('#entryDisplay [data-edit-section="definitions"]');
  await section.click({ button: "right" });
  const field = section.getByRole("textbox", { name: "释义", exact: true }).first();
  const draft = dirty ? "unsaved local draft" : await field.inputValue();
  if (dirty) await field.fill(draft);
  await page.getByRole("button", { name: "快速录入", exact: true }).click();
  const quick = page.getByRole("dialog", { name: "快速录入" });
  await quick.getByRole("textbox", { name: "词形", exact: true }).fill("zzquickpartial");
  await page.keyboard.press("Control+Enter");
  await expect(quick.locator("#quickEntryRecentList")).toContainText("zzquickpartial");
  await page.keyboard.press("Escape");
  await expect(quick).toBeHidden();
  await expect(field).toHaveValue(draft);
  expect(reads.count()).toBe(0);
  return { entry, reads, section, field };
}

test("cancelling a partial edit after quick entry restores the section and network", async ({ page, app }) => {
  const { entry, reads, section } = await quickSaveOverPartial(page, app);
  await section.getByRole("button", { name: "取消" }).click();
  await reads.reach(1);
  await expect(detailPanel(page)).toBeFocused();
  await reads.pass(0);
  await expect(section).toBeFocused();
  await expect(section).not.toContainText("unsaved local draft");
  await expect(lemma(page)).toHaveText(entry.lemma);
  await networkButton(page).click();
  await expect(page.locator("#lexicalNetworkPanel")).toBeFocused();
  await expect(page.locator("#networkTitle")).toHaveText(entry.lemma);
  await page.keyboard.press("Escape");
  await expect(networkButton(page)).toBeFocused();
  expect(await getEntry(app, entry.id)).toEqual(entry);
  expect(reads.count()).toBe(1);
});

test("discarding a partial edit after quick entry leaves later search focus alone", async ({ page, app }) => {
  const { entry, reads, field } = await quickSaveOverPartial(page, app);
  await field.press("Escape");
  await page.getByRole("button", { name: "放弃更改" }).click();
  await reads.reach(1);
  const search = page.locator("#searchInput");
  await search.focus();
  await deliver(page, reads.route(0), () => reads.pass(0));
  await expect(lemma(page)).toHaveText(entry.lemma);
  await expect(search).toBeFocused();
  await page.keyboard.type("keep");
  await expect(search).toHaveValue("keep");
  expect(reads.count()).toBe(1);
});

test("a language change keeps the partial edit whose detail was invalidated", async ({ page, app }) => {
  const parent = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
  await api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/entries/${parent.id}`, {
    ...parent, notes: "saved notes", etymology: { sources: [], description: "saved etymology" },
  });
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
    lemma: "zzderived", etymology: { sources: [{ entryId: parent.id, text: parent.lemma }] },
  });
  await reloadApp(page);
  await expect(page.locator("#displayDerived")).toContainText("zzderived");
  const { entry, reads, section } = await quickSaveOverPartial(page, app);
  const relations = await holdRequests(page, "GET", /\/entry-relations\//);
  await page.locator("#languageToggleButton").click();
  await expect(section.locator(".partial-edit-status")).toHaveText("Editing");
  const live = section.locator(".inline-partial-edit-form textarea").first();
  await expect(live).toBeVisible();
  await expect(live).toHaveValue("unsaved local draft");
  await expect(lemma(page)).toHaveText(entry.lemma);
  await expect(page.locator("#displayEntryNotes")).toHaveText("saved notes");
  await expect(page.locator("#displayEtymology")).toContainText("saved etymology");
  await expect(page.locator("#displayDerived")).toContainText("zzderived");
  expect(reads.count() + relations.count()).toBe(0);

  await live.focus();
  await page.keyboard.press("Control+z");
  await expect(live).not.toHaveValue("unsaved local draft");
  await live.fill("changed after the switch");
  await page.keyboard.press("Control+s");
  await expect(section.locator(".inline-partial-edit-form")).toHaveCount(0);
  await expect(section).toContainText("changed after the switch");
  const saved = await getEntry(app, entry.id);
  expect(saved.definitions[0].meaning).toBe("changed after the switch");
  expect(saved.notes).toBe("saved notes");
});

for (const section of ["etymology", "morphology", "notes"]) {
  test(`a language change keeps the ${section} edit after quick entry`, async ({ page, app }) => {
    const entry = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
    await putSettings(app, { showEmptyEntrySections: true });
    await reloadApp(page);
    await expect(lemma(page)).toHaveText(entry.lemma);
    const reads = await holdDetail(page, entry.id);
    const host = page.locator(`#entryDisplay [data-edit-section="${section}"]`);
    await host.click({ button: "right" });
    const form = host.locator(".inline-partial-edit-form");
    await expect(form).toBeVisible();
    await page.getByRole("button", { name: "快速录入", exact: true }).click();
    const quick = page.locator("#quickEntryPanel");
    await quick.getByRole("textbox", { name: "词形", exact: true }).fill("zzquickpartial");
    await page.keyboard.press("Control+Enter");
    await expect(quick.locator("#quickEntryRecentList")).toContainText("zzquickpartial");
    await page.keyboard.press("Escape");
    await page.locator("#languageToggleButton").click();
    await expect(form).toBeVisible();
    expect(reads.count()).toBe(0);
    await form.getByRole("button", { name: "Cancel" }).click();
    await reads.reach(1);
    await reads.pass(0);
    await expect(lemma(page)).toHaveText(entry.lemma);
    await expect(host).toBeVisible();
  });
}

for (const cause of ["an unconfirmed quick entry", "a late deletion"]) {
  test.describe("relations dropped under a partial edit", () => {
    test.use({ allowedConsoleErrors: [/^HTTP 500 POST .*\/entries$|Test failure/] });

    test(`${cause} leaves the derived entries on screen`, async ({ page, app }) => {
      const parent = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
      await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
        lemma: "zzderived", etymology: { sources: [{ entryId: parent.id, text: parent.lemma }] },
      });
      await putSettings(app, { showEmptyEntrySections: true });
      await reloadApp(page);
      const derived = page.locator("#displayDerived");
      await expect(derived).toContainText("zzderived");
      const relations: string[] = [];
      page.on("request", (request) => {
        if (request.url().endsWith(`/entry-relations/${parent.id}`)) relations.push(request.url());
      });

      const deletions = await holdRequests(page, "DELETE", /\/entries\/[^/]+$/);
      if (cause === "a late deletion") {
        await cards(page).nth(3).click({ button: "right" });
        await page.getByRole("menu", { name: "词条操作" }).getByRole("menuitem", { name: "删除" }).click();
        await page.getByRole("button", { name: "确认", exact: true }).click();
        await deletions.reach(1);
      }
      const host = page.locator('#entryDisplay [data-edit-section="notes"]');
      await host.click({ button: "right" });
      const notes = host.locator("textarea");
      await notes.fill("unsaved notes");
      if (cause === "a late deletion") {
        await deletions.pass(0);
        await expect(page.locator("#toast")).toContainText("已删除");
      } else {
        const writes = await holdRequests(page, "POST", /\/entries$/);
        await page.getByRole("button", { name: "快速录入", exact: true }).click();
        const quick = page.locator("#quickEntryPanel");
        await quick.getByRole("textbox", { name: "词形", exact: true }).fill("zzuncertain");
        await page.keyboard.press("Control+Enter");
        await writes.reach(1);
        await writes.route(0).fetch();
        await writes.fail(0);
        await expect(page.locator("#quickEntryMessage")).toContainText("保存结果未确认");
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "放弃更改" }).click();
        await expect(quick).toBeHidden();
      }

      await page.locator("#languageToggleButton").click();
      await expect(host.locator(".partial-edit-status")).toHaveText("Editing");
      await expect(notes).toHaveValue("unsaved notes");
      await expect(derived).toContainText("zzderived");
      expect(relations).toHaveLength(0);
      await host.getByRole("button", { name: "Cancel" }).click();
      await expect(notes).toHaveCount(0);
      await expect.poll(() => relations.length).toBe(1);
      await expect(derived).toContainText("zzderived");
    });
  });
}

for (const target of ["neighbour", "selected"]) {
  test(`a late deletion reads the relations again for the network's ${target} entry`, async ({ page, app }) => {
    const parent = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
    const create = async (text: string, source: Pick<EntryDetail, "id" | "lemma">) => (await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
      lemma: text, etymology: { sources: [{ entryId: source.id, text: source.lemma }] },
    })).entry;
    const child = await create("zzchild", parent);
    await create("zzfirst", child);
    await create("zzsecond", child);
    await reloadApp(page);
    await expect(page.locator("#displayDerived")).toContainText("zzchild");

    const deletions = await holdRequests(page, "DELETE", /\/entries\/[^/]+$/);
    await cards(page).nth(3).click({ button: "right" });
    await page.getByRole("menu", { name: "词条操作" }).getByRole("menuitem", { name: "删除" }).click();
    await page.getByRole("button", { name: "确认", exact: true }).click();
    await deletions.reach(1);

    await networkButton(page).click();
    const network = page.locator("#lexicalNetworkPanel");
    const derived = network.locator('.network-svg-node.derived[data-network-active="true"]');
    await expect(derived.filter({ has: page.locator("text", { hasText: "zzchild" }) })).toHaveCount(1);
    if (target === "neighbour") {
      await derived.filter({ has: page.locator("text", { hasText: "zzchild" }) }).focus();
      await page.keyboard.press("Enter");
      await expect(derived).toHaveCount(2);
    }
    const count = await derived.count();
    const focus = target === "neighbour" ? child : parent;
    const reads: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith(`/entry-relations/${focus.id}`)) reads.push(request.url());
    });
    await deletions.pass(0);
    await expect(page.locator("#toast")).toContainText("已删除");
    await expect(derived).toHaveCount(count);
    await expect(page.locator("#networkStatus")).toBeHidden();
    await expect(page.locator("#networkTitle")).toHaveText(focus.lemma);
    await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
    expect(reads).toHaveLength(1);
    await expect(derived).toHaveCount(count);
  });
}

for (const moved of [false, true]) {
  test(`opening the network directly from a partial edit after quick entry ${moved ? "respects new focus" : "waits for the entry"}`, async ({ page, app }) => {
    const { entry, reads } = await quickSaveOverPartial(page, app, { dirty: false });
    await networkButton(page).click();
    await reads.reach(1);
    await expect(detailPanel(page)).toBeFocused();
    const search = page.locator("#searchInput");
    if (moved) await search.focus();
    await deliver(page, reads.route(0), () => reads.pass(0));
    await expect(lemma(page)).toHaveText(entry.lemma);
    const network = page.locator("#lexicalNetworkPanel");
    if (moved) {
      await expect(network).toBeHidden();
      await expect(search).toBeFocused();
    } else {
      await expect(network).toBeFocused();
      await expect(page.locator("#networkTitle")).toHaveText(entry.lemma);
    }
    expect(reads.count()).toBe(1);
  });
}

test("ordinary partial cancel uses the displayed detail without another read", async ({ page, app }) => {
  const entry = await getEntry(app, await dataAttribute(selected(page), "data-entry-id"));
  await expect(lemma(page)).toHaveText(entry.lemma);
  const reads = await holdDetail(page, entry.id);
  const section = page.locator('#entryDisplay [data-edit-section="definitions"]');
  await section.click({ button: "right" });
  await section.getByRole("button", { name: "取消" }).click();
  await expect(section).toBeFocused();
  await networkButton(page).click();
  await expect(page.locator("#lexicalNetworkPanel")).toBeFocused();
  expect(reads.count()).toBe(0);
});
