// Leaving an edit goes through the unsaved check (AGENTS.md, "编辑与导航"; APP_SHELL_SPEC.md,
// "未保存检查"): the dictionary setting saves, discards or asks "保存 / 放弃更改 / 取消", and
// cancelling stops the navigation with the draft intact.
import type { EntryWriteResponse } from "../lib/api-contract.mts";
import { required } from "../scripts/test-assertions.mts";
import type { Locator, Page, Request } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, type TextControl, api, exitPrompt, getEntry, holdRequests, openView, putSettings, reloadApp } from "./support/app.ts";

const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
const entryCards = (page: Page) => page.locator("#entryList .entry-card");
const detailLemma = (page: Page) => page.locator("#entryDisplay h3").first();
const partialLemma = (page: Page) => page.locator('.inline-partial-edit-form [data-field="lemma"]');

async function promptOnSwitch(page: Page, app: TestServer) {
  await putSettings(app, { partialEditPageSwitchAction: "prompt", fullEditPageSwitchAction: "prompt" });
  await reloadApp(page);
}

async function editLemmaInPlace(page: Page, lemma: string) {
  await page.locator('#entryDisplay [data-edit-section="basic"]').click({ button: "right" });
  await partialLemma(page).fill(lemma);
}

test.describe("leaving during an entry save", () => {
  test("a save chosen in the prompt keeps the first target and consumes further shortcuts", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    const target = await getEntry(app, await dataAttribute(entryCards(page).nth(1), "data-entry-id"));
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await page.keyboard.press("Control+Shift+Enter");
    await page.locator("#lemmaInput").fill("fromprompt");
    await entryCards(page).nth(1).click();
    await expect(confirmDialog(page)).toBeVisible();
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    await page.keyboard.press("Control+s");
    await page.keyboard.press("Control+Shift+Enter");
    await expect(confirmDialog(page)).toBeHidden();
    await expect(page.locator("#lemmaInput")).toHaveValue("fromprompt");
    await writes.pass(0);
    await expect(detailLemma(page)).toHaveText(target.lemma);
    await expect(page.locator("#entryList .entry-card.active")).toHaveAttribute("data-entry-id", target.id);
    expect(writes.count()).toBe(1);
  });

  test("a delayed receipt cannot take the next edit back to the saved entry", async ({ page, app }) => {
    await putSettings(app, { fullEditPageSwitchAction: "discard" });
    await reloadApp(page);
    const firstId = await dataAttribute(entryCards(page).first(), "data-entry-id");
    const second = await getEntry(app, await dataAttribute(entryCards(page).nth(1), "data-entry-id"));
    const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    await page.getByRole("button", { name: "编辑词条" }).click();
    const lemma = page.locator("#lemmaInput");
    await lemma.fill("savedfirst");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    const response = await writes.route(0).fetch();
    expect(response.ok()).toBe(true);
    await entryCards(page).nth(1).click({ button: "right" });
    await page.getByRole("menuitem", { name: "编辑词条" }).click();
    await expect(lemma).toHaveValue("savedfirst");
    await writes.route(0).fulfill({ response });
    await expect(lemma).toHaveValue(second.lemma);
    await lemma.fill("editedsecond");
    await page.keyboard.press("Control+s");
    await writes.reach(2);
    await writes.pass(1);
    await expect(detailLemma(page)).toHaveText("editedsecond");
    expect((await getEntry(app, firstId)).lemma).toBe("savedfirst");
    expect((await getEntry(app, second.id)).lemma).toBe("editedsecond");
  });

  for (const action of ["save", "discard", "prompt"] as const) {
    test(`full edit waits for the write before switching pages with "${action}"`, async ({ page, app }) => {
      await putSettings(app, { fullEditPageSwitchAction: action });
      await reloadApp(page);
      const writes = await holdRequests(page, "POST", /\/entries$/);
      await page.keyboard.press("Control+Shift+Enter");
      await page.locator("#lemmaInput").fill("savedonleave");
      if (action === "save") {
        await page.locator("#definitionFormList").getByRole("textbox", { name: "释义", exact: true }).first().fill("test meaning");
      }
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      await openView(page, "tags");
      await expect(confirmDialog(page)).toBeHidden();
      await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
      await openView(page, "settings");
      await writes.pass(0);
      await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
      expect(writes.count()).toBe(1);
      const entries = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries?limit=200`);
      expect(entries.items.filter((entry) => entry.lemma === "savedonleave")).toHaveLength(1);
    });

    test(`local edit waits for the receipt before switching entries with "${action}"`, async ({ page, app }) => {
      await putSettings(app, { partialEditPageSwitchAction: action });
      await reloadApp(page);
      const firstId = await dataAttribute(entryCards(page).first(), "data-entry-id");
      const second = await getEntry(app, await dataAttribute(entryCards(page).nth(1), "data-entry-id"));
      const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
      await editLemmaInPlace(page, "updatedfirst");
      await page.keyboard.press("Control+Enter");
      await writes.reach(1);
      const response = await writes.route(0).fetch();
      expect(response.ok()).toBe(true);
      expect((await getEntry(app, firstId)).lemma).toBe("updatedfirst");
      await page.keyboard.press("Control+s");
      await entryCards(page).nth(1).click();
      await expect(confirmDialog(page)).toBeHidden();
      await expect(partialLemma(page)).toHaveValue("updatedfirst");
      await entryCards(page).nth(2).click();
      await writes.route(0).fulfill({ response });
      await expect(detailLemma(page)).toHaveText(second.lemma);
      await expect(page.locator("#entryList .entry-card.active")).toHaveAttribute("data-entry-id", second.id);
      expect(writes.count()).toBe(1);
    });
  }
});

test.describe("a lost entry save receipt", () => {
  test.use({ allowedConsoleErrors: [/TypeError: Failed to fetch/] });

  test("the draft survives and save on leave does not silently create it again", async ({ page, app }) => {
    await putSettings(app, { fullEditPageSwitchAction: "save" });
    await reloadApp(page);
    await page.locator("#searchInput").fill("lostreceipt");
    await expect(page.locator("#entryListStatusCount")).toHaveText("0 条结果");
    await page.locator("#entryListNewEntryButton").focus();
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await page.keyboard.press("Control+Shift+Enter");
    const lemma = page.locator("#lemmaInput");
    await lemma.fill("lostreceipt");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    const response = await writes.route(0).fetch();
    expect(response.status()).toBe(201);
    const { entry }: EntryWriteResponse = await response.json();
    await openView(page, "tags");
    await writes.route(0).abort("failed");
    await expect(page.locator("#toast")).toContainText("保存结果未确认");
    await expect(lemma).toBeFocused();
    await expect(lemma).toHaveValue("lostreceipt");
    expect((await getEntry(app, entry.id)).lemma).toBe("lostreceipt");
    // Let the user check the actual list before deciding what to do with the draft.
    await expect(entryCards(page)).toHaveAttribute("data-entry-id", entry.id);
    await expect(lemma).toHaveValue("lostreceipt");

    await page.keyboard.press("Control+s");
    await expect(confirmDialog(page).getByRole("button", { name: "仍要新建" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(lemma).toBeFocused();
    await openView(page, "tags");
    await expect(confirmDialog(page)).toContainText("保存结果未确认");
    await page.keyboard.press("Escape");
    await expect(lemma).toHaveValue("lostreceipt");
    await openView(page, "tags");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
    await openView(page, "editor");
    await expect(page.locator("#entryListStatusCount")).toHaveText("1 条结果");
    await expect(entryCards(page)).toHaveAttribute("data-entry-id", entry.id);
    expect(writes.count()).toBe(1);
  });

  test("discarding after a lost update reloads the detail, even if the draft has changed again", async ({ page, app }) => {
    const entryId = await dataAttribute(entryCards(page).first(), "data-entry-id");
    const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    await editLemmaInPlace(page, "writtenonce");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    const response = await writes.route(0).fetch();
    expect(response.ok()).toBe(true);
    await writes.route(0).abort("failed");
    await expect(page.locator("#toast")).toContainText("保存结果未确认");
    await expect(partialLemma(page)).toBeFocused();
    await partialLemma(page).fill("onlylocal");
    await page.locator('[data-action="cancel-partial-edit"]').click();
    await expect(detailLemma(page)).toHaveText("writtenonce");
    expect((await getEntry(app, entryId)).lemma).toBe("writtenonce");
    expect(writes.count()).toBe(1);
  });
});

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
    const entryId = await dataAttribute(entryCards(page).first(), "data-entry-id");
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
    const entryId = await dataAttribute(entryCards(page).first(), "data-entry-id");
    await editLemmaInPlace(page, "changedlemma");

    await openView(page, "tags");
    await confirmDialog(page).getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
    expect((await getEntry(app, entryId)).lemma).toBe("changedlemma");
  });

  test("Ctrl+S in the prompt chooses save", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    const entryId = await dataAttribute(entryCards(page).first(), "data-entry-id");
    await editLemmaInPlace(page, "changedlemma");

    await openView(page, "tags");
    await expect(confirmDialog(page)).toBeVisible();
    await page.keyboard.press("Control+s");
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
    expect((await getEntry(app, entryId)).lemma).toBe("changedlemma");
  });

  for (const action of ["save", "discard"] as const) {
    test(`the "${action}" setting acts without asking`, async ({ page, app }) => {
      await putSettings(app, { partialEditPageSwitchAction: action });
      await reloadApp(page);
      const entryId = await dataAttribute(entryCards(page).first(), "data-entry-id");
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
    const firstId = await dataAttribute(entryCards(page).nth(0), "data-entry-id");
    const second = await getEntry(app, await dataAttribute(entryCards(page).nth(1), "data-entry-id"));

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
    const shownLemma = required(await shown.locator("strong").first().textContent()).trim();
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

// Esc (or the editor's cancel) on a full edit: a clean edit closes at once; an edited one asks,
// and only a save that went through or a discard closes it.
test.describe("cancelling a full edit", () => {
  async function editAndCancel(page: Page, lemma = "changedlemma") {
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#lemmaInput").fill(lemma);
    await page.keyboard.press("Escape");
    await expect(confirmDialog(page)).toBeVisible();
  }

  test("a clean edit closes without asking and gives focus back to the edit button", async ({ page }) => {
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#lemmaInput").focus();
    await page.keyboard.press("Escape");
    await expect(page.locator("#lemmaInput")).toBeHidden();
    await expect(confirmDialog(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "编辑词条" })).toBeFocused();
  });

  test("cancel keeps the edit and its field focused; discard closes it unsaved", async ({ page, app }) => {
    const entryId = await dataAttribute(entryCards(page).first(), "data-entry-id");
    const before = await getEntry(app, entryId);
    await editAndCancel(page);
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    await expect(page.locator("#lemmaInput")).toHaveValue("changedlemma");
    await expect(page.locator("#lemmaInput")).toBeFocused();

    await page.keyboard.press("Escape");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#lemmaInput")).toBeHidden();
    await expect(detailLemma(page)).toHaveText(before.lemma);
    await expect(page.getByRole("button", { name: "编辑词条" })).toBeFocused();
    expect((await getEntry(app, entryId)).lemma).toBe(before.lemma);
  });

  test("save closes the edit with the saved entry", async ({ page, app }) => {
    const entryId = await dataAttribute(entryCards(page).first(), "data-entry-id");
    await editAndCancel(page);
    await confirmDialog(page).getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator("#lemmaInput")).toBeHidden();
    await expect(detailLemma(page)).toHaveText("changedlemma");
    await expect(page.getByRole("button", { name: "编辑词条" })).toBeFocused();
    expect((await getEntry(app, entryId)).lemma).toBe("changedlemma");
  });
});

// A save that the server refuses never closes the edit or lets the navigation through.
test.describe("a refused save", () => {
  test.use({ allowedConsoleErrors: [/HTTP 400 PUT \/api\/dictionaries\/[^/]+\/entries\/|test refusal/] });

  async function refuseEntrySaves(page: Page) {
    await page.route((url) => /\/entries\/[^/]+$/.test(url.pathname), (route) => (
      route.request().method() === "PUT"
        ? route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "test_refusal", message: "test refusal" } }) })
        : route.continue()
    ));
  }

  for (const full of [true, false]) {
    test((full ? "full" : "local") + " edit failure leaves focus in the top quick entry layer", async ({ page }) => {
      const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
      if (full) {
        await page.getByRole("button", { name: "编辑词条" }).click();
        await page.locator("#notesInput").fill("background");
      } else {
        await editLemmaInPlace(page, "background");
      }
      const underlying = full ? page.locator("#notesInput") : partialLemma(page);
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      await page.getByRole("button", { name: "快速录入" }).click();
      const lemma = page.getByRole("dialog", { name: "快速录入" }).getByRole("textbox", { name: "词形", exact: true });
      await lemma.fill("foreground");
      await lemma.evaluate((el: TextControl) => el.setSelectionRange(0, 4, "backward"));
      // Both the quick-entry field and a confirmation above it own focus
      // until the user leaves that layer.
      if (!full) {
        await page.keyboard.press("Escape");
        await expect(confirmDialog(page)).toBeVisible();
      }
      await writes.refuse(0);
      await expect(page.locator("#toast")).toContainText("保存失败");
      if (!full) {
        await expect(confirmDialog(page).getByRole("button", { name: "保存", exact: true })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(lemma).toBeFocused();
        await lemma.press("Control+a");
      } else {
        await expect(lemma).toBeFocused();
        expect(await lemma.evaluate((el: TextControl) => [el.selectionStart, el.selectionEnd, el.selectionDirection]))
          .toEqual([0, 4, "backward"]);
      }
      await page.keyboard.insertText("front");
      await expect(lemma).toHaveValue(full ? "frontground" : "front");
      await expect(underlying).toHaveValue("background");
      expect(writes.count()).toBe(1);
    });

    test(`${full ? "full" : "local"} edit restores selection, scroll and undo before retry`, async ({ page, app }) => {
      const entryId = await dataAttribute(entryCards(page).first(), "data-entry-id");
      const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
      if (full) {
        await page.getByRole("button", { name: "编辑词条" }).click();
      } else {
        await editLemmaInPlace(page, "localdraft");
      }
      const input = full ? page.locator("#notesInput") : partialLemma(page);
      await input.fill("draft");
      await input.press("End");
      await input.pressSequentially("text");
      const top = await input.evaluate((field: TextControl) => {
        field.setSelectionRange(1, 4, "backward");
        return window.scrollY;
      });
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      await expect(page.getByRole("status").filter({ hasText: "正在保存词条" })).toBeVisible();
      await page.keyboard.type("ignored");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+Enter");
      await page.keyboard.press("Control+s");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(input).toHaveValue("drafttext");
      await openView(page, "editor");
      await openView(page, "tags");
      await page.evaluate(() => window.scrollTo(0, window.scrollY ? 0 : document.body.scrollHeight));
      await writes.refuse(0);

      await expect(input).toBeFocused();
      await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
      await expect(page.locator("#entrySaveStatus")).toBeHidden();
      expect(await input.evaluate((field: TextControl) => [
        field.selectionStart, field.selectionEnd, field.selectionDirection, window.scrollY,
      ])).toEqual([1, 4, "backward", top]);
      await page.keyboard.press("Control+z");
      await expect(input).toHaveValue("draft");
      await input.fill("corrected");
      await page.keyboard.press("Control+s");
      await writes.reach(2);
      await writes.pass(1);
      await expect(input).toBeHidden();
      const saved = await getEntry(app, entryId);
      expect(full ? saved.notes : saved.lemma).toBe("corrected");
    });
  }

  test("saving from the cancel prompt keeps the edit open", async ({ page, app }) => {
    const entryId = await dataAttribute(entryCards(page).first(), "data-entry-id");
    const before = await getEntry(app, entryId);
    await refuseEntrySaves(page);
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#lemmaInput").fill("refusedlemma");
    await page.keyboard.press("Escape");
    await confirmDialog(page).getByRole("button", { name: "保存", exact: true }).click();

    await expect(confirmDialog(page)).toBeHidden();
    await expect(page.locator("#lemmaInput")).toBeVisible();
    await expect(page.locator("#lemmaInput")).toHaveValue("refusedlemma");
    expect((await getEntry(app, entryId)).lemma).toBe(before.lemma);
  });

  test("saving from the page switch prompt stays on the page with the draft", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    await page.setViewportSize({ width: 320, height: 660 });
    await refuseEntrySaves(page);
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#lemmaInput").fill("refusedlemma");

    await page.locator("#mobileNavButton").click();
    await openView(page, "tags");
    await confirmDialog(page).getByRole("button", { name: "保存", exact: true }).click();
    await expect(confirmDialog(page)).toBeHidden();
    await expect(page.locator("#mobileNavButton")).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
    await expect(page.locator("#lemmaInput")).toBeFocused();
    await expect(page.locator("#lemmaInput")).toHaveValue("refusedlemma");
  });
});

// "编辑词条" in an entry card's menu switches to that entry and then edits it. A cancelled
// switch ends both steps.
test.describe("editing from an entry card's menu", () => {
  const editFromMenu = async (page: Page, card: Locator) => {
    await card.click({ button: "right" });
    await page.getByRole("menu", { name: "词条操作" }).getByRole("menuitem", { name: "编辑词条" }).click();
  };

  test("a cancelled switch keeps the current edit, also for the entry being edited", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    const firstId = await dataAttribute(entryCards(page).nth(0), "data-entry-id");
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#lemmaInput").fill("changedlemma");

    await editFromMenu(page, entryCards(page).nth(1));
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    await expect(confirmDialog(page)).toBeHidden();
    await expect(page.locator("#lemmaInput")).toHaveValue("changedlemma");
    await expect(page.locator("#entryList .entry-card.active")).toHaveAttribute("data-entry-id", firstId);

    await editFromMenu(page, entryCards(page).nth(0));
    await expect(confirmDialog(page)).toBeVisible();
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    await expect(confirmDialog(page)).toBeHidden();
    await expect(page.locator("#lemmaInput")).toHaveValue("changedlemma");
  });

  test("an allowed switch opens the other entry for editing", async ({ page, app }) => {
    await promptOnSwitch(page, app);
    const second = await getEntry(app, await dataAttribute(entryCards(page).nth(1), "data-entry-id"));
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#lemmaInput").fill("changedlemma");

    await editFromMenu(page, entryCards(page).nth(1));
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#entryList .entry-card.active")).toHaveAttribute("data-entry-id", second.id);
    await expect(page.locator("#lemmaInput")).toBeVisible();
    await expect(page.locator("#lemmaInput")).toHaveValue(second.lemma);
  });
});

test("a new entry started with nothing shown leaves nothing shown when discarded", async ({ page, app }) => {
  // A new dictionary with no entries becomes the current one.
  await api(app, "POST", "/api/dictionaries", { name: "Empty Dictionary" });
  await page.reload();
  await expect(page.locator("#entryList")).toContainText("还没有词条");

  await page.locator("body").focus();
  await page.keyboard.press("Control+Shift+Enter");
  await page.locator("#lemmaInput").fill("brandnewlemma");
  await page.keyboard.press("Escape");
  await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();

  await expect(page.locator("#lemmaInput")).toBeHidden();
  await expect(page.locator("#entryList .entry-card")).toHaveCount(0);
  await expect(page.locator("#entryDisplay")).toBeHidden();
});

test.describe("closing the browser during an entry edit", () => {
  test("a full edit prompts while it has changes, not once they are undone or discarded", async ({ page }) => {
    await page.getByRole("button", { name: "编辑词条" }).click();
    const notes = page.locator("#notesInput");
    const saved = await notes.inputValue();
    expect(await exitPrompt(page)).toBe(false);
    await notes.fill("unsaved notes");
    expect(await exitPrompt(page)).toBe(true);
    await notes.fill(saved);
    expect(await exitPrompt(page)).toBe(false);
    await notes.fill("unsaved notes");
    await page.locator("#cancelEditButton").click();
    await expect(notes).toBeHidden();
    expect(await exitPrompt(page)).toBe(false);
  });

  test("a local edit prompts through its save", async ({ page }) => {
    const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    await editLemmaInPlace(page, "localdraft");
    expect(await exitPrompt(page)).toBe(true);
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    expect(await exitPrompt(page)).toBe(true);
    await writes.pass(0);
    await expect(detailLemma(page)).toHaveText("localdraft");
    expect(await exitPrompt(page)).toBe(false);
  });

  test("a page switch that discards the edit leaves nothing to prompt for", async ({ page, app }) => {
    await putSettings(app, { fullEditPageSwitchAction: "discard" });
    await reloadApp(page);
    await page.keyboard.press("Control+Shift+Enter");
    await page.locator("#lemmaInput").fill("abandoned");
    expect(await exitPrompt(page)).toBe(true);
    await openView(page, "tags");
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
    expect(await exitPrompt(page)).toBe(false);
  });
});

test.describe("discarding an unconfirmed save on the way to another entry", () => {
  test.use({ entryCount: 700, allowedConsoleErrors: [/^HTTP 500 (POST|PUT) .*\/entries(\/[^/]+)?$|Test failure/] });

  const edits = [
    ["a new entry", "POST", async (page: Page) => {
      await page.keyboard.press("Control+Shift+Enter");
      await page.locator("#lemmaInput").fill("uncertain");
    }],
    ["a full edit", "PUT", async (page: Page) => {
      await page.getByRole("button", { name: "编辑词条" }).click();
      await page.locator("#notesInput").fill("uncertain");
    }],
    ["a local edit", "PUT", (page: Page) => editLemmaInPlace(page, "uncertain")],
  ] as const;
  for (const rootMode of [false, true]) {
    for (const [label, method, edit] of edits) {
      test(`${label} keeps the ${rootMode ? "root" : "entry"} list loading to its end`, async ({ page, app }) => {
        const list = page.locator("#entryList");
        const queryPath = rootMode ? /\/root-groups$/ : /\/entries$/;
        const isQuery = (request: Request) => request.method() === "GET" && queryPath.test(new URL(request.url()).pathname);
        const queries: string[] = [];
        page.on("requestfinished", (request) => {
          if (isQuery(request)) queries.push(request.url());
        });
        if (rootMode) {
          await page.locator("#rootModeToggleButton").click();
          await expect.poll(() => queries.length).toBeGreaterThan(0);
        }
        const writes = await holdRequests(page, method, /\/entries(\/[^/]+)?$/);
        await edit(page);
        await page.keyboard.press("Control+s");
        await writes.reach(1);
        // Count from the request, so a late response is not taken for a new query.
        const running = new Set<Request>();
        let started = 0;
        page.on("request", (request) => {
          if (!isQuery(request)) return;
          started += 1;
          running.add(request);
        });
        const done = (request: Request) => running.delete(request);
        page.on("requestfinished", done);
        page.on("requestfailed", done);
        const beforeFailure = queries.length;
        await writes.fail(0);
        await expect(page.locator("#toast")).toContainText("保存结果未确认");
        await expect.poll(() => queries.length).toBeGreaterThan(beforeFailure);

        const target = list.locator("[data-entry-id]:not(.active)").nth(1);
        const id = await dataAttribute(target, "data-entry-id");
        const { lemma } = await getEntry(app, id);
        await target.click();
        await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
        await expect(detailLemma(page)).toHaveText(lemma);
        await expect(list.locator(".active[data-entry-id]")).toHaveAttribute("data-entry-id", id);
        await expect.poll(() => running.size).toBe(0);

        const beforeLocale = started;
        await page.locator("#languageToggleButton").click();
        await expect(page.locator("html")).toHaveAttribute("lang", "en");
        await expect(list.locator("[data-entry-id]").first()).toBeVisible();
        await page.evaluate(() => new Promise(requestAnimationFrame));
        expect(started).toBe(beforeLocale);

        // Windows that never load leave only placeholders at the end.
        await expect(async () => {
          await list.evaluate((node) => { node.scrollTop = node.scrollHeight; });
          expect(await list.evaluate((node) => {
            const { bottom } = node.getBoundingClientRect();
            return node.scrollTop + node.clientHeight >= node.scrollHeight - 2
              && [...node.querySelectorAll("[data-entry-id]")].some((card) => {
                const box = card.getBoundingClientRect();
                return box.top < bottom && box.bottom > bottom - 60;
              });
          })).toBe(true);
        }).toPass({ timeout: 10000 });
        expect(started).toBeGreaterThan(beforeLocale);
      });
    }
  }
});

test.describe("discarding an unconfirmed save on the way to another page", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 50\d (GET|PUT) |Test failure/] });

  for (const rootMode of [false, true]) {
    test(`the ${rootMode ? "root" : "entry"} list is queried on return, not from the other page`, async ({ page }) => {
      const list = page.locator("#entryList");
      const queryPath = rootMode ? /\/root-groups$/ : /\/entries$/;
      let queries = 0;
      let unavailable = false;
      await page.route((url) => queryPath.test(url.pathname), (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        queries += 1;
        return unavailable ? route.fulfill({ status: 503, json: { error: { message: "Test failure" } } }) : route.continue();
      });
      if (rootMode) {
        await page.locator("#rootModeToggleButton").click();
        await expect.poll(() => queries).toBe(1);
      }
      const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
      await editLemmaInPlace(page, "uncertain");
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      const beforeFailure = queries;
      await writes.fail(0);
      await expect.poll(() => queries).toBe(beforeFailure + 1);
      await page.waitForLoadState("networkidle");

      unavailable = true;
      await openView(page, "tags");
      await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
      await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
      await page.waitForLoadState("networkidle");
      expect(queries).toBe(beforeFailure + 1);

      unavailable = false;
      await openView(page, "editor");
      await expect.poll(() => queries).toBe(beforeFailure + 2);
      await expect(list.locator("[data-entry-id]").first()).toBeVisible();
      await expect(list).not.toContainText("无法加载");
    });
  }
});
