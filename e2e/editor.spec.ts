// The entry detail and its two edits: the full editor and local edits of one section
// (docs/APP_SHELL_SPEC.md, "词条区"). Saved values are read back through the API. Leaving
// an edit is covered in unsaved-changes.spec.ts.
import { required } from "../scripts/test-assertions.mts";
import type { ApiRequest, CreateSourceResponse, EntryWriteResponse } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, exitPrompt, getEntry, holdRequests, openView, putSettings, reloadApp } from "./support/app.ts";

const entryCards = (page: Page) => page.locator("#entryList .entry-card");
const detailLemma = (page: Page) => page.locator("#displayLemma");
const entryForm = (page: Page) => page.locator("#entryForm");
const partialForm = (page: Page) => page.locator(".inline-partial-edit-form");
const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
const entryMenu = (page: Page) => page.getByRole("menu", { name: "词条操作" });

async function selectedEntryId(page: Page) {
  return dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
}

function waitForEntryWrite(page: Page, method: string) {
  return page.waitForResponse((response) => {
    const { pathname } = new URL(response.url());
    return response.request().method() === method && /\/entries(\/[^/]+)?$/.test(pathname) && response.ok();
  });
}

async function listEntries(app: TestServer) {
  return (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries?limit=200`)).items;
}

// Opens the full editor from the button and waits for its fields.
async function openFullEdit(page: Page) {
  await page.getByRole("button", { name: "编辑词条" }).click();
  await expect(entryForm(page)).toBeVisible();
  await expect(page.locator("#lemmaInput")).toBeVisible();
}

test.describe("saving a new entry", () => {
  test("validation focuses the first missing field without locking the editor", async ({ page, app }) => {
    await putSettings(app, { allowEmptyPronunciation: false, allowEmptyTags: false, allowEmptyDefinitions: false });
    await reloadApp(page);
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await page.keyboard.press("Control+Shift+Enter");
    const fields = [
      [page.locator("#lemmaInput"), "validation"],
      [page.locator("#pronunciationInput"), "val"],
      [page.locator("#tagsInput"), "loan"],
      [page.locator('#definitionFormList [data-field="meaning"]').first(), "meaning"],
    ] as const;
    for (const [field, value] of fields) {
      await page.getByRole("button", { name: "保存词条" }).click();
      await expect(field).toBeFocused();
      await field.fill(value);
    }
    expect(writes.count()).toBe(0);
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    await writes.pass(0);
    await expect(detailLemma(page)).toHaveText("validation");
  });

  test("only the submitted form is locked and examples keep their order and links", async ({ page, app }) => {
    const corpusIds = async () => {
      const { corpus } = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
      return corpus.items.map((item) => item.id).sort();
    };
    const before = await corpusIds();
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await page.keyboard.press("Control+Shift+Enter");
    await page.locator("#lemmaInput").fill("exampleorder");
    const definition = entryForm(page).locator(".definition-form-card").first();
    await definition.locator('[data-field="meaning"]').fill("meaning");
    await definition.locator('[data-optional-definition-field="example"]').click();
    for (const text of ["first example", "second example"]) {
      await definition.locator('[data-action="write-new-example"]').click();
      await definition.locator('[data-field="example-new"]').last().fill(text);
    }

    await page.keyboard.press("Control+s");
    await writes.reach(1);
    await expect(entryForm(page)).toHaveJSProperty("inert", true);
    await expect(page.locator("#entrySaveStatus")).toBeVisible();
    const handles = definition.locator(".definition-example-handle");
    await handles.first().dragTo(handles.last(), { force: true });
    await handles.first().dispatchEvent("keydown", { key: "ArrowDown", altKey: true });
    await definition.locator('[data-action="remove-new-example"]').first().evaluate((button: HTMLElement) => button.click());
    await page.locator("#cancelEditButton").evaluate((button: HTMLElement) => button.click());
    await expect(definition.locator('[data-field="example-new"]')).toHaveCount(2);
    await expect(definition.locator('[data-field="example-new"]').first()).toHaveValue("first example");
    await entryCards(page).first().click({ button: "right" });
    const remove = entryMenu(page).getByRole("menuitem", { name: "删除" });
    await expect(remove).toBeDisabled();
    await remove.hover();
    await expect(page.getByRole("tooltip")).toHaveText("正在保存词条");
    await remove.evaluate((button: HTMLElement) => button.click());
    await expect(confirmDialog(page)).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toBeHidden();
    await page.locator("#searchInput").focus();
    await expect(page.locator("#searchInput")).toBeFocused();
    await writes.pass(0);
    await expect(detailLemma(page)).toHaveText("exampleorder");
    const entryId = await selectedEntryId(page);
    const saved = await getEntry(app, entryId);
    expect(saved.definitions[0].examples.map((example) => example.content)).toEqual(["first example", "second example"]);
    await openFullEdit(page);
    const links = entryForm(page).locator("[data-definition-example][data-item-id]");
    await expect(links).toHaveCount(2);
    const ids = saved.definitions[0].examples.map((example) => example.itemId);
    expect(await links.evaluateAll((rows) => rows.map((row) => row.dataset.itemId))).toEqual(ids);
    expect(await corpusIds()).toEqual([...before, ...ids].sort());

    await page.locator("#notesInput").fill("only the notes changed");
    const updated = waitForEntryWrite(page, "PUT");
    await page.keyboard.press("Control+s");
    await updated;
    await expect(entryForm(page)).toBeHidden();
    const reopened = await getEntry(app, entryId);
    expect(reopened.notes).toBe("only the notes changed");
    expect(reopened.definitions).toEqual(saved.definitions);
    expect(await corpusIds()).toEqual([...before, ...ids].sort());
  });

  test("creating a pending source binds the owner once", async ({ page, app }) => {
    const ownerId = await selectedEntryId(page);
    await openFullEdit(page);
    await page.locator("#sourceEntryInput").fill("pendingorigin");
    await page.keyboard.press("Control+s");
    const pending = page.getByRole("button", { name: "新建来源词条：pendingorigin" });
    await pending.click();
    await expect(page.locator("#lemmaInput")).toHaveValue("pendingorigin");
    const writes = await holdRequests<ApiRequest<"POST /api/dictionaries/:id/entries/create-source">["body"]>(page, "POST", /\/entries(\/create-source)?$/);
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    expect(writes.body(0).sourceBinding.ownerEntryId).toBe(ownerId);
    const response = await writes.route(0).fetch();
    expect(response.status()).toBe(201);
    const { entry }: CreateSourceResponse = await response.json();
    await page.keyboard.press("Control+s");
    await entryForm(page).evaluate((form: HTMLFormElement) => form.requestSubmit());
    await writes.route(0).fulfill({ response });
    await expect(detailLemma(page)).toHaveText("pendingorigin");
    expect(writes.count()).toBe(1);
    const owner = await getEntry(app, ownerId);
    expect(owner.etymology.sources.filter((source) => source.entryId === entry.id)).toHaveLength(1);
    await page.locator("#displayDerived .derived-link").filter({ hasText: owner.lemma }).click();
    await expect(detailLemma(page)).toHaveText(owner.lemma);
    await expect(page.locator("#displayEtymology .source-link").filter({ hasText: "pendingorigin" })).toBeVisible();
    await expect(pending).toHaveCount(0);
  });

  for (const withMeaning of [false, true]) {
    test(`double click and repeated save shortcuts create one entry ${withMeaning ? "with" : "without"} a definition`, async ({ page, app }) => {
      const writes = await holdRequests(page, "POST", /\/entries$/);
      await page.keyboard.press("Control+Shift+Enter");
      await page.locator("#lemmaInput").fill("singlecreation");
      if (withMeaning) {
        await page.locator("#definitionFormList").getByRole("textbox", { name: "释义", exact: true }).first().fill("new meaning");
      }

      await page.getByRole("button", { name: "保存词条" }).dblclick();
      await writes.reach(1);
      await page.keyboard.press("Control+s");
      await page.keyboard.press("Meta+s");
      await page.keyboard.press("Control+Enter");
      await entryForm(page).evaluate((form: HTMLFormElement) => form.requestSubmit());
      await writes.pass(0);

      await expect(detailLemma(page)).toHaveText("singlecreation");
      await expect(entryForm(page)).toBeHidden();
      expect(writes.count()).toBe(1);
      const matches = (await listEntries(app)).filter((entry) => entry.lemma === "singlecreation");
      expect(matches).toHaveLength(1);
      expect(await selectedEntryId(page)).toBe(matches[0].id);
      const saved = await getEntry(app, matches[0].id);
      expect(saved.definitions.map((definition) => definition.meaning)).toEqual(withMeaning ? ["new meaning"] : []);
    });
  }
});

test.describe("a new entry whose save failed on the server", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 POST .*\/entries$|Test failure/] });

  test("a 500 after commit asks before creating the entry again", async ({ page, app }) => {
    const total = (await listEntries(app)).length;
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await page.keyboard.press("Control+Shift+Enter");
    const lemma = page.locator("#lemmaInput");
    await lemma.fill("uncertain");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    expect((await writes.route(0).fetch()).status()).toBe(201);
    await writes.fail(0);
    await expect(page.locator("#toast")).toContainText("保存结果未确认");
    await expect(lemma).toBeFocused();
    expect(await exitPrompt(page)).toBe(true);
    await page.keyboard.press("Control+s");
    await expect(confirmDialog(page)).toContainText("重复创建词条");
    await page.keyboard.press("Escape");
    await expect(lemma).toBeFocused();
    await expect(lemma).toHaveValue("uncertain");
    expect(writes.count()).toBe(1);
    expect((await listEntries(app)).length).toBe(total + 1);
  });
});

test.describe("an unconfirmed save that reached the server", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 (POST|PUT) .*\/entries(\/[^/]+)?$|Test failure/] });

  for (const full of [true, false]) {
    test(`a new example in a ${full ? "full" : "local"} edit can be linked instead of created again`, async ({ page, app }) => {
      const stored = async () => (await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`))
        .corpus.items.filter((item) => item.content === "zzuncertain example");
      const entryId = await selectedEntryId(page);
      const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
      if (full) await openFullEdit(page);
      else await page.locator('#entryDisplay [data-edit-section="definitions"]').click({ button: "right" });
      const definition = (full ? entryForm(page) : partialForm(page)).locator(".definition-form-card").first();
      const optional = definition.locator('[data-optional-definition-field="example"]');
      if (await optional.isVisible()) await optional.click();
      await definition.locator('[data-action="write-new-example"]').click();
      const example = definition.locator('[data-field="example-new"]');
      await example.fill("zzuncertain example");
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      expect((await writes.route(0).fetch()).status()).toBe(200);
      await writes.fail(0);
      await expect(page.locator("#toast")).toContainText("可能重复创建语料");
      expect(await stored()).toHaveLength(1);

      await page.keyboard.press("Control+s");
      await expect(confirmDialog(page)).toContainText("可能重复创建语料");
      await expect(confirmDialog(page).getByRole("button", { name: "仍要保存" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(example).toBeFocused();
      await expect(example).toHaveValue("zzuncertain example");
      expect(writes.count()).toBe(1);

      const [item] = await stored();
      await definition.locator("[data-example-search]").fill("zzuncertain");
      await definition.locator(`[data-action="link-example"][data-item-id="${item.id}"]`).click();
      await definition.locator('[data-action="remove-new-example"]').click();
      await page.keyboard.press("Control+s");
      await writes.reach(2);
      await writes.pass(1);
      await expect(page.locator("#displayDefinitions")).toContainText("zzuncertain example");
      await expect(confirmDialog(page)).toHaveCount(0);
      expect(await stored()).toHaveLength(1);
      const saved = await getEntry(app, entryId);
      expect(saved.definitions[0].examples.map((row) => row.itemId)).toContain(item.id);
    });
  }

  test("the counts agree in the list, header, manager and deletion prompt", async ({ page, app }) => {
    const { summary } = (await api(app, "GET", "/api/state")).dictionaries[0];
    const before = `${summary.entryCount} 个词条 · ${summary.rootCount} 个词根`;
    const after = `${summary.entryCount + 1} 个词条 · ${summary.rootCount + 1} 个词根`;
    await expect(page.locator("#dictionaryMeta")).toContainText(before);
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await page.keyboard.press("Control+Shift+Enter");
    await page.locator("#lemmaInput").fill("uncertain");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    expect((await writes.route(0).fetch()).status()).toBe(201);
    await writes.fail(0);
    await expect(page.locator("#dictionaryMeta")).toContainText(after);
    await expect(page.locator("#lemmaInput")).toHaveValue("uncertain");
    expect(await exitPrompt(page)).toBe(true);

    await openView(page, "manager");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator(".dictionary-manager-card.selected small")).toHaveText(after);
    await page.locator("#deleteDictionaryButton").click();
    await expect(confirmDialog(page)).toContainText(`${summary.entryCount + 1} 个词条`);
    await page.keyboard.press("Escape");
    expect((await listEntries(app)).length).toBe(summary.entryCount + 1);
  });

  // Fail a creation after its commit and hold the reads that would recount.
  async function createWithoutReceipt(page: Page) {
    const release = Promise.withResolvers<void>();
    await page.route((url) => /^\/api\/dictionaries\/[^/]+$/.test(url.pathname), async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      await release.promise;
      await route.fulfill({ response });
    });
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await page.keyboard.press("Control+Shift+Enter");
    await page.locator("#lemmaInput").fill("uncertain");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    expect((await writes.route(0).fetch()).status()).toBe(201);
    await writes.fail(0);
    await expect(page.locator("#toast")).toContainText("保存结果未确认");
    return release;
  }

  test("a settings save during the recount does not lose the new counts", async ({ page, app }) => {
    const { summary } = (await api(app, "GET", "/api/state")).dictionaries[0];
    const release = await createWithoutReceipt(page);
    await openView(page, "settings");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    const settings = page.locator("#settingsForm");
    await expect(settings).toBeVisible();
    await settings.locator("input[type=checkbox]").first().evaluate((input: HTMLElement) => input.click());
    const saved = page.waitForResponse((response) => response.request().method() === "PUT" && /\/settings$/.test(response.url()));
    await page.keyboard.press("Control+s");
    expect((await saved).status()).toBe(200);
    await expect(settings).toHaveJSProperty("inert", false);
    release.resolve();
    await openView(page, "manager");
    await expect(page.locator(".dictionary-manager-card.selected small")).toHaveText(`${summary.entryCount + 1} 个词条 · ${summary.rootCount + 1} 个词根`);
    await openView(page, "editor");
    await expect(page.locator("#dictionaryMeta")).toContainText(`${summary.entryCount + 1} 个词条`);
  });

  test("an open deletion prompt follows the recount", async ({ page, app }) => {
    const { summary } = (await api(app, "GET", "/api/state")).dictionaries[0];
    const release = await createWithoutReceipt(page);
    await openView(page, "manager");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await page.locator("#deleteDictionaryButton").click();
    await expect(confirmDialog(page)).toContainText(`${summary.entryCount} 个词条`);
    release.resolve();
    await expect(confirmDialog(page)).toContainText(`${summary.entryCount + 1} 个词条`);
    await expect(confirmDialog(page).getByRole("button", { name: "确认" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(confirmDialog(page)).toBeHidden();
  });
});

test.describe("full edit", () => {
  test("unchanged full and local edits close without a write", async ({ page }) => {
    const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    await openFullEdit(page);
    await page.keyboard.press("Control+s");
    await expect(entryForm(page)).toBeHidden();
    await page.locator('#entryDisplay [data-edit-section="basic"]').click({ button: "right" });
    await expect(partialForm(page)).toBeVisible();
    await page.keyboard.press("Control+s");
    await expect(partialForm(page)).toHaveCount(0);
    expect(writes.count()).toBe(0);
  });

  test("saving writes every field and shows the saved entry", async ({ page, app }) => {
    const entryId = await selectedEntryId(page);
    await openFullEdit(page);
    await expect(page.locator("#entryDisplay")).toBeHidden();

    await page.locator("#lemmaInput").fill("savedlemma");
    await page.locator("#pronunciationInput").fill("ˈsaːved");
    await page.locator("#tagsInput").fill("n, loan");
    await page.locator("#notesInput").fill("a note");
    await page.locator("#etymologyDescriptionInput").fill("from somewhere");
    const meaning = page.locator("#definitionFormList").getByRole("textbox", { name: "释义", exact: true }).first();
    await meaning.fill("first meaning");
    const saved = waitForEntryWrite(page, "PUT");
    await page.getByRole("button", { name: "保存词条" }).click();
    await saved;

    await expect(entryForm(page)).toBeHidden();
    await expect(detailLemma(page)).toHaveText("savedlemma");
    await expect(page.locator("#entryDisplay")).toContainText("first meaning");
    await expect(page.locator("#displayEntryNotes")).toHaveText("a note");
    await expect(page.locator(`#entryList .entry-card[data-entry-id="${entryId}"]`)).toContainText("savedlemma");
    const entry = await getEntry(app, entryId);
    expect(entry).toMatchObject({
      lemma: "savedlemma",
      pronunciation: "ˈsaːved",
      notes: "a note",
      etymology: { description: "from somewhere" },
    });
    expect([...entry.tags].sort()).toEqual(["loan", "n"]);
    expect(entry.definitions[0].meaning).toBe("first meaning");
  });

  test("Ctrl+E opens it, Ctrl+Enter saves it and Esc closes it unchanged", async ({ page, app }) => {
    const entryId = await selectedEntryId(page);
    await page.locator("body").focus();
    await page.keyboard.press("Control+e");
    await expect(page.locator("#lemmaInput")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(entryForm(page)).toBeHidden();
    await expect(confirmDialog(page)).toHaveCount(0);

    await page.locator("body").focus();
    await page.keyboard.press("Control+e");
    await page.locator("#lemmaInput").fill("keyboardsaved");
    const saved = waitForEntryWrite(page, "PUT");
    await page.keyboard.press("Control+Enter");
    await saved;
    await expect(entryForm(page)).toBeHidden();
    await expect(detailLemma(page)).toHaveText("keyboardsaved");
    expect((await getEntry(app, entryId)).lemma).toBe("keyboardsaved");
  });

  test("an empty lemma is not saved", async ({ page, app }) => {
    const entryId = await selectedEntryId(page);
    const before = await getEntry(app, entryId);
    await openFullEdit(page);
    let writes = 0;
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().includes("/entries/")) writes += 1;
    });

    await page.locator("#lemmaInput").fill("");
    await page.getByRole("button", { name: "保存词条" }).click();
    await expect(page.locator(".toast").filter({ hasText: "请填写词形" })).toBeVisible();
    await expect(page.locator("#lemmaInput")).toBeFocused();
    await expect(page.locator("#lemmaInput")).toBeEditable();
    await expect(entryForm(page)).toHaveJSProperty("inert", false);
    expect(writes).toBe(0);
    expect((await getEntry(app, entryId)).lemma).toBe(before.lemma);
  });

  test("a definition can be added and removed before saving", async ({ page, app }) => {
    const entryId = await selectedEntryId(page);
    const before = await getEntry(app, entryId);
    await openFullEdit(page);
    const cards = page.locator("#definitionFormList .definition-form-card");
    const count = await cards.count();

    await page.getByRole("button", { name: "添加释义", exact: true }).click();
    await expect(cards).toHaveCount(count + 1);
    await cards.last().getByRole("textbox", { name: "释义", exact: true }).fill("added meaning");
    await page.getByRole("button", { name: "添加释义", exact: true }).click();
    await expect(cards).toHaveCount(count + 2);
    await cards.last().getByRole("button", { name: "删除释义" }).click();
    await expect(cards).toHaveCount(count + 1);

    const saved = waitForEntryWrite(page, "PUT");
    await page.getByRole("button", { name: "保存词条" }).click();
    await saved;
    const entry = await getEntry(app, entryId);
    expect(entry.definitions).toHaveLength(before.definitions.length + 1);
    expect(required(entry.definitions.at(-1)).meaning).toBe("added meaning");
  });

  test("auto IPA fills the pronunciation from the lemma", async ({ page }) => {
    await openFullEdit(page);
    await page.locator("#lemmaInput").fill("šaq");
    await page.locator("#pronunciationInput").fill("");
    await page.getByRole("button", { name: "自动 IPA" }).click();
    await expect(page.locator("#pronunciationInput")).toHaveValue(/ʃaʔ/);
  });
});

test.describe("local edit", () => {
  test("each section opens in place and saves only itself", async ({ page, app }) => {
    const entryId = await selectedEntryId(page);
    const before = await getEntry(app, entryId);

    await page.locator('#entryDisplay [data-edit-section="definitions"]').click({ button: "right" });
    await expect(partialForm(page)).toBeVisible();
    await expect(partialForm(page)).toHaveAccessibleName("释义 编辑中");
    await partialForm(page).getByRole("textbox", { name: "释义", exact: true }).first().fill("partial meaning");
    let saved = waitForEntryWrite(page, "PUT");
    await partialForm(page).getByRole("button", { name: "保存", exact: true }).click();
    await saved;
    await expect(partialForm(page)).toHaveCount(0);
    await expect(page.locator("#displayDefinitions")).toContainText("partial meaning");
    await expect(page.locator('#entryDisplay [data-edit-section="definitions"]')).toBeFocused();
    let entry = await getEntry(app, entryId);
    expect(entry.definitions[0].meaning).toBe("partial meaning");
    expect(entry.lemma).toBe(before.lemma);

    // The basic section is the header; Ctrl+Enter saves the open local edit.
    await page.locator('#entryDisplay [data-edit-section="basic"]').click({ button: "right" });
    await expect(partialForm(page)).toHaveAccessibleName("基本信息 编辑中");
    await partialForm(page).locator('[data-field="lemma"]').fill("partiallemma");
    saved = waitForEntryWrite(page, "PUT");
    await partialForm(page).locator('[data-field="lemma"]').press("Control+Enter");
    await saved;
    await expect(partialForm(page)).toHaveCount(0);
    await expect(detailLemma(page)).toHaveText("partiallemma");
    entry = await getEntry(app, entryId);
    expect(entry.lemma).toBe("partiallemma");
    expect(entry.definitions[0].meaning).toBe("partial meaning");
  });

  test("Esc and cancel close a local edit without saving", async ({ page, app }) => {
    const entryId = await selectedEntryId(page);
    const before = await getEntry(app, entryId);

    await page.locator('#entryDisplay [data-edit-section="basic"]').click({ button: "right" });
    await partialForm(page).locator('[data-field="lemma"]').press("Escape");
    await expect(partialForm(page)).toHaveCount(0);
    await expect(confirmDialog(page)).toHaveCount(0);

    await page.locator('#entryDisplay [data-edit-section="definitions"]').click({ button: "right" });
    await partialForm(page).getByRole("button", { name: "取消" }).click();
    await expect(partialForm(page)).toHaveCount(0);
    expect(await getEntry(app, entryId)).toEqual(before);
  });
});

test("a derived entry starts with its source linked", async ({ page, app }) => {
  const parentCard = entryCards(page).nth(2);
  const parentId = await dataAttribute(parentCard, "data-entry-id");
  const parent = await getEntry(app, parentId);

  await parentCard.click({ button: "right" });
  await entryMenu(page).getByRole("menuitem", { name: "新建衍生条目" }).click();
  await expect(page.locator("#lemmaInput")).toBeVisible();
  await expect(page.locator("#lemmaInput")).toHaveValue("");
  await expect(entryForm(page).locator(".source-reference-card")).toHaveAccessibleName(new RegExp(`^${parent.lemma}`));

  await page.locator("#lemmaInput").fill("derivedlemma");
  const created = waitForEntryWrite(page, "POST");
  await page.getByRole("button", { name: "保存词条" }).click();
  const { entry }: EntryWriteResponse = await (await created).json();

  expect(entry.etymology.sources).toEqual([expect.objectContaining({ entryId: parentId })]);
  await expect(detailLemma(page)).toHaveText("derivedlemma");
  await expect(page.locator("#displayEtymology")).toContainText(parent.lemma);
  expect(await selectedEntryId(page)).toBe(entry.id);
});

test("a source chosen from the suggestions is saved as a link", async ({ page, app }) => {
  const entries = await listEntries(app);
  const entryId = await selectedEntryId(page);
  const target = required(entries.find((item) => item.id !== entryId && item.lemma.length >= 3
    && entries.filter((other) => other.lemma.startsWith(item.lemma)).length === 1));
  await openFullEdit(page);
  const existing = await entryForm(page).locator(".source-reference-card").count();

  const input = page.locator("#sourceEntryInput");
  await input.fill(target.lemma);
  const option = page.locator("#sourceSuggestionBox").getByRole("option").filter({ hasText: target.lemma }).first();
  await expect(option).toBeVisible();
  await option.click();
  await expect(entryForm(page).locator(".source-reference-card")).toHaveCount(existing + 1);
  await expect(input).toHaveValue("");

  const saved = waitForEntryWrite(page, "PUT");
  await page.getByRole("button", { name: "保存词条" }).click();
  await saved;
  const entry = await getEntry(app, entryId);
  expect(entry.etymology.sources.map((source) => source.entryId)).toContain(target.id);
  await expect(page.locator("#displayEtymology")).toContainText(target.lemma);
});

test.describe("deleting an entry", () => {
  test("from the editor asks first, then shows a neighbor", async ({ page, app }) => {
    const entryId = await selectedEntryId(page);
    const entry = await getEntry(app, entryId);
    const total = (await listEntries(app)).length;
    await openFullEdit(page);

    await page.getByRole("button", { name: "删除词条" }).click();
    await expect(confirmDialog(page)).toContainText(`删除词条 “${entry.lemma}”?`);
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    await expect(page.locator("#lemmaInput")).toBeVisible();

    await page.getByRole("button", { name: "删除词条" }).click();
    const deleted = waitForEntryWrite(page, "DELETE");
    await confirmDialog(page).getByRole("button", { name: "确认" }).click();
    await deleted;
    await expect(page.locator(".toast").filter({ hasText: "词条已删除" })).toBeVisible();
    await expect(entryForm(page)).toBeHidden();
    await expect(page.locator(`#entryList .entry-card[data-entry-id="${entryId}"]`)).toHaveCount(0);
    expect(await selectedEntryId(page)).not.toBe(entryId);
    await expect(detailLemma(page)).not.toHaveText(entry.lemma);
    expect((await listEntries(app)).length).toBe(total - 1);
  });

  test("another entry deleted from its menu keeps the shown entry", async ({ page, app }) => {
    const shownId = await selectedEntryId(page);
    // The heading says that the detail is loading until it arrives.
    const { lemma: shownLemma } = await getEntry(app, shownId);
    await expect(detailLemma(page)).toHaveText(shownLemma);
    const otherCard = entryCards(page).nth(3);
    const otherId = await dataAttribute(otherCard, "data-entry-id");

    await otherCard.click({ button: "right" });
    await entryMenu(page).getByRole("menuitem", { name: "删除" }).click();
    const deleted = waitForEntryWrite(page, "DELETE");
    await confirmDialog(page).getByRole("button", { name: "确认" }).click();
    await deleted;
    await expect(page.locator(`#entryList .entry-card[data-entry-id="${otherId}"]`)).toHaveCount(0);
    expect(await selectedEntryId(page)).toBe(shownId);
    await expect(detailLemma(page)).toHaveText(shownLemma);
    expect((await listEntries(app)).map((item) => item.id)).not.toContain(otherId);
  });
});

// A failed detail load shows an error only while that entry is selected.
// Rendering and repeated navigation share the same handled result.
const detailHttpError = /HTTP 500 GET \/api\/dictionaries\/[^/]+\/entries\//;

test.describe("a failed detail load for the selected entry", () => {
  test.use({ allowedConsoleErrors: [new RegExp(`${detailHttpError.source}|Test failure`)] });

  test("reports one failure and loads again on explicit selection", async ({ page, app }) => {
    const card = entryCards(page).nth(4);
    const target = await getEntry(app, await dataAttribute(card, "data-entry-id"));
    const reads = await holdRequests(page, "GET", new RegExp(`/entries/${target.id}$`));
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().includes("Test failure")) errors.push(message.text());
    });
    await card.click();
    await reads.reach(1);
    await card.click();
    await reads.fail(0);
    await expect(detailLemma(page)).toHaveText("无法加载词条详情");
    expect(reads.count()).toBe(1);
    expect(errors).toHaveLength(1);
    await card.click();
    await reads.reach(2);
    await reads.pass(1);
    await expect(detailLemma(page)).toHaveText(target.lemma);
    expect(errors).toHaveLength(1);
  });
});

// Once another entry is selected the failure is dropped: no error state and no console error.
test.describe("a failed detail load for an entry no longer selected", () => {
  test.use({ allowedConsoleErrors: [detailHttpError] });

  test("is dropped", async ({ page, app }) => {
    const card = entryCards(page).nth(4);
    const first = await holdRequests(page, "GET", new RegExp(`/entries/${await dataAttribute(card, "data-entry-id")}$`));
    const otherCard = entryCards(page).nth(5);
    const other = await getEntry(app, await dataAttribute(otherCard, "data-entry-id"));
    const second = await holdRequests(page, "GET", new RegExp(`/entries/${other.id}$`));
    await card.click();
    await first.reach(1);
    await otherCard.click();
    await second.reach(1);
    const failed = page.waitForEvent("requestfinished", (request) => request === first.route(0).request());
    await first.fail(0);
    await failed;
    await second.pass(0);
    await expect(detailLemma(page)).toHaveText(other.lemma);
    await expect(page.locator("#entryDetailPanel")).not.toContainText("无法加载词条详情");
  });
});
