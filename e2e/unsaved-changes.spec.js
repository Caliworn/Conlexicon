// Leaving an edit goes through the unsaved check (AGENTS.md, "编辑与导航"; APP_SHELL_SPEC.md,
// "未保存检查"): the dictionary setting saves, discards or asks "保存 / 放弃更改 / 取消", and
// cancelling stops the navigation with the draft intact.
const { test, expect } = require("./support/fixtures");
const { getEntry, openView, putSettings, reloadApp } = require("./support/app");

const confirmDialog = (page) => page.getByRole("dialog", { name: "确认操作" });
const entryCards = (page) => page.locator("#entryList .entry-card");
const detailLemma = (page) => page.locator("#entryDisplay h3").first();
const partialLemma = (page) => page.locator('.inline-partial-edit-form [data-field="lemma"]');

async function promptOnSwitch(page, app) {
  await putSettings(app, { partialEditPageSwitchAction: "prompt", fullEditPageSwitchAction: "prompt" });
  await reloadApp(page);
}

async function editLemmaInPlace(page, lemma) {
  await page.locator('#entryDisplay [data-edit-section="basic"]').click({ button: "right" });
  await partialLemma(page).fill(lemma);
}

test.describe("local edit", () => {
  test("cancel or Esc in the prompt stays on the page with the draft", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    await editLemmaInPlace(page, "changedlemma");

    await openView(page, "tags");
    await expect(confirmDialog(page)).toBeVisible();
    await expect(confirmDialog(page).getByRole("button", { name: "保存", exact: true })).toBeFocused();
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    await expect(confirmDialog(page)).toBeHidden();
    await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
    await expect(partialLemma(page)).toHaveValue("changedlemma");

    await openView(page, "tags");
    await expect(confirmDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(confirmDialog(page)).toBeHidden();
    await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
    await expect(partialLemma(page)).toHaveValue("changedlemma");
  });

  test("discard in the prompt leaves and keeps the saved entry", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    const entryId = await entryCards(page).first().getAttribute("data-entry-id");
    const before = await getEntry(app, entryId);
    await editLemmaInPlace(page, "changedlemma");

    await openView(page, "tags");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
    expect((await getEntry(app, entryId)).lemma).toBe(before.lemma);

    await openView(page, "editor");
    await expect(page.locator(".inline-partial-edit-form")).toHaveCount(0);
    await expect(detailLemma(page)).toHaveText(before.lemma);
  });

  test("save in the prompt saves, then leaves", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    const entryId = await entryCards(page).first().getAttribute("data-entry-id");
    await editLemmaInPlace(page, "changedlemma");

    await openView(page, "tags");
    await confirmDialog(page).getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
    expect((await getEntry(app, entryId)).lemma).toBe("changedlemma");
  });

  test("Ctrl+S in the prompt chooses save", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    const entryId = await entryCards(page).first().getAttribute("data-entry-id");
    await editLemmaInPlace(page, "changedlemma");

    await openView(page, "tags");
    await expect(confirmDialog(page)).toBeVisible();
    await page.keyboard.press("Control+s");
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
    expect((await getEntry(app, entryId)).lemma).toBe("changedlemma");
  });

  for (const action of ["save", "discard"]) {
    test(`the "${action}" setting acts without asking`, async ({ page, app }) => {
      await putSettings(app, { partialEditPageSwitchAction: action });
      await reloadApp(page);
      const entryId = await entryCards(page).first().getAttribute("data-entry-id");
      const before = await getEntry(app, entryId);
      await editLemmaInPlace(page, "changedlemma");

      await openView(page, "tags");
      await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
      await expect(confirmDialog(page)).toBeHidden();
      expect((await getEntry(app, entryId)).lemma).toBe(action === "save" ? "changedlemma" : before.lemma);
    });
  }
});

test.describe("full edit", () => {
  test("switching entries asks first; cancel keeps the edit, discard shows the other entry", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    const firstId = await entryCards(page).nth(0).getAttribute("data-entry-id");
    const second = await getEntry(app, await entryCards(page).nth(1).getAttribute("data-entry-id"));

    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#lemmaInput").fill("changedlemma");

    await entryCards(page).nth(1).click();
    await expect(confirmDialog(page)).toBeVisible();
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    await expect(page.locator("#lemmaInput")).toHaveValue("changedlemma");
    await expect(entryCards(page).nth(0)).toHaveAttribute("data-entry-id", firstId);
    await expect(entryCards(page).nth(0)).toHaveClass(/\bactive\b/);

    await entryCards(page).nth(1).click();
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#lemmaInput")).toBeHidden();
    await expect(detailLemma(page)).toHaveText(second.lemma);
    expect((await getEntry(app, firstId)).lemma).not.toBe("changedlemma");
  });

  test("discarding a new entry goes back to the entry shown before", async ({ page }) => {
    const shown = entryCards(page).nth(2);
    const shownLemma = (await shown.locator("strong").first().textContent()).trim();
    await shown.click();
    await expect(detailLemma(page)).toHaveText(shownLemma);

    await page.locator("body").focus();
    await page.keyboard.press("Control+Shift+Enter");
    await expect(page.locator("#lemmaInput")).toBeFocused();
    await page.locator("#lemmaInput").fill("brandnewlemma");
    await page.keyboard.press("Escape");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();

    await expect(page.locator("#lemmaInput")).toBeHidden();
    await expect(detailLemma(page)).toHaveText(shownLemma);
  });
});

test("a configuration form with changes asks before leaving", async ({ page }) => {
  await openView(page, "settings");
  const select = page.locator("#savePartialOnSwitchInput");
  const saved = await select.inputValue();
  const changed = saved === "prompt" ? "save" : "prompt";
  await select.selectOption(changed);

  await openView(page, "tags");
  await expect(confirmDialog(page)).toBeVisible();
  await confirmDialog(page).getByRole("button", { name: "取消" }).click();
  await expect(page.locator("#settingsView")).toHaveClass(/\bactive\b/);
  await expect(select).toHaveValue(changed);

  await openView(page, "tags");
  await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
  await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
  await openView(page, "settings");
  await expect(select).toHaveValue(saved);
});
