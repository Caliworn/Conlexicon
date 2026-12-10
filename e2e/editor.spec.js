// The entry detail and its two edits: the full editor and local edits of one section
// (docs/APP_SHELL_SPEC.md, "词条区"). Saved values are read back through the API. Leaving
// an edit is covered in unsaved-changes.spec.js.
const { test, expect } = require("./support/fixtures");
const { api, getEntry } = require("./support/app");

const entryCards = (page) => page.locator("#entryList .entry-card");
const detailLemma = (page) => page.locator("#displayLemma");
const entryForm = (page) => page.locator("#entryForm");
const partialForm = (page) => page.locator(".inline-partial-edit-form");
const confirmDialog = (page) => page.getByRole("dialog", { name: "确认操作" });
const entryMenu = (page) => page.getByRole("menu", { name: "词条操作" });

async function selectedEntryId(page) {
  return page.locator("#entryList .entry-card.active").getAttribute("data-entry-id");
}

function waitForEntryWrite(page, method) {
  return page.waitForResponse((response) => {
    const { pathname } = new URL(response.url());
    return response.request().method() === method && /\/entries(\/[^/]+)?$/.test(pathname) && response.ok();
  });
}

async function listEntries(app) {
  return (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries?limit=200`)).items;
}

// Opens the full editor from the button and waits for its fields.
async function openFullEdit(page) {
  await page.getByRole("button", { name: "编辑词条" }).click();
  await expect(entryForm(page)).toBeVisible();
  await expect(page.locator("#lemmaInput")).toBeVisible();
}

test.describe("full edit", () => {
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
    await expect(page.locator("#lemmaInput")).toBeVisible();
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
    expect(entry.definitions.at(-1).meaning).toBe("added meaning");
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
  const parentId = await parentCard.getAttribute("data-entry-id");
  const parent = await getEntry(app, parentId);

  await parentCard.click({ button: "right" });
  await entryMenu(page).getByRole("menuitem", { name: "新建衍生条目" }).click();
  await expect(page.locator("#lemmaInput")).toBeVisible();
  await expect(page.locator("#lemmaInput")).toHaveValue("");
  await expect(entryForm(page).locator(".source-reference-card")).toHaveAccessibleName(new RegExp(`^${parent.lemma}`));

  await page.locator("#lemmaInput").fill("derivedlemma");
  const created = waitForEntryWrite(page, "POST");
  await page.getByRole("button", { name: "保存词条" }).click();
  const { entry } = await (await created).json();

  expect(entry.etymology.sources).toEqual([expect.objectContaining({ entryId: parentId })]);
  await expect(detailLemma(page)).toHaveText("derivedlemma");
  await expect(page.locator("#displayEtymology")).toContainText(parent.lemma);
  expect(await selectedEntryId(page)).toBe(entry.id);
});

test("a source chosen from the suggestions is saved as a link", async ({ page, app }) => {
  const entries = await listEntries(app);
  const entryId = await selectedEntryId(page);
  const target = entries.find((item) => item.id !== entryId && item.lemma.length >= 3
    && entries.filter((other) => other.lemma.startsWith(item.lemma)).length === 1);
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
    const shownLemma = await detailLemma(page).textContent();
    const otherCard = entryCards(page).nth(3);
    const otherId = await otherCard.getAttribute("data-entry-id");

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

// The detail of an entry loads on demand; a failed load shows an error only while that entry
// is still the selected one. A42: a second caller during the load gets the raw request
// promise, whose failure no one handles, so these tests let that page error through.
const failedDetailErrors = {
  http: /HTTP 500 GET \/api\/dictionaries\/[^/]+\/entries\//,
  page: /^pageerror: Error: test failure/,
};

async function failDetail(page, entryId) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route((url) => url.pathname.endsWith(`/entries/${entryId}`), async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await gate;
    return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "test_failure", message: "test failure" } }) });
  });
  const failed = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/entries/${entryId}`));
  return { release, failed };
}

test.describe("a failed detail load for the selected entry", () => {
  test.use({ allowedConsoleErrors: [new RegExp(`${failedDetailErrors.http.source}|test failure`)], allowedPageErrors: [failedDetailErrors.page] });

  test("shows an error", async ({ page }) => {
    const card = entryCards(page).nth(4);
    const detail = await failDetail(page, await card.getAttribute("data-entry-id"));
    await card.click();
    detail.release();
    await detail.failed;
    await expect(page.locator("#entryDetailPanel")).toContainText("无法加载词条详情");
  });
});

// Once another entry is selected the failure is dropped: no error state and no console error.
test.describe("a failed detail load for an entry no longer selected", () => {
  test.use({ allowedConsoleErrors: [failedDetailErrors.http], allowedPageErrors: [failedDetailErrors.page] });

  test("is dropped", async ({ page, app }) => {
    const card = entryCards(page).nth(4);
    const detail = await failDetail(page, await card.getAttribute("data-entry-id"));
    const otherCard = entryCards(page).nth(5);
    const other = await getEntry(app, await otherCard.getAttribute("data-entry-id"));
    // The other entry's detail is held too, so the failure lands while it is still loading.
    let releaseOther;
    const otherGate = new Promise((resolve) => { releaseOther = resolve; });
    await page.route((url) => url.pathname.endsWith(`/entries/${other.id}`), async (route) => {
      await otherGate;
      return route.continue();
    });
    await card.click();
    await otherCard.click();

    detail.release();
    await detail.failed;
    releaseOther();
    await expect(detailLemma(page)).toHaveText(other.lemma);
    await expect(page.locator("#entryDetailPanel")).not.toContainText("无法加载词条详情");
  });
});
