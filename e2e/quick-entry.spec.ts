// Quick entry and the lexical network, beyond the keys covered in overlays.spec.ts: creating
// entries in a row, handing a draft to the full editor, and moving through related entries.
import type { ApiResponse, EntryWriteResponse } from "../lib/api-contract.mts";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, type TextControl, api, exitPrompt, getEntry, holdRequests, openView, putSettings, reloadApp } from "./support/app.ts";

const quickEntry = (page: Page) => page.getByRole("dialog", { name: "快速录入" });
const field = (page: Page, name: string) => quickEntry(page).getByRole("textbox", { name, exact: true });
const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });

function countEntryCreations(page: Page) {
  const creations: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/entries$/.test(new URL(request.url()).pathname)) creations.push(request.url());
  });
  return creations;
}

async function openQuickEntry(page: Page) {
  await page.getByRole("button", { name: "快速录入" }).click();
  await expect(quickEntry(page)).toBeVisible();
  await expect(field(page, "词形")).toBeFocused();
}

const recentSession = (page: Page) => page.locator('[data-quick-entry-recent-section="session"] [data-quick-entry-open]');
const recentEarlier = (page: Page) => page.locator('[data-quick-entry-recent-section="earlier"] [data-quick-entry-open]');
const submit = (page: Page) => page.locator("#quickEntrySubmitButton");

async function replaceText(input: Locator, value: string) {
  await input.focus();
  await input.press("Control+a");
  await input.press("Backspace");
  if (value) await input.pressSequentially(value);
}

test.describe("continued typing in quick entry", () => {
  for (const committed of [false, true]) {
    test("keeps the next fields and their selection when holding the " + (committed ? "receipt" : "write"), async ({ page, app }) => {
      const base = `/api/dictionaries/${app.dictionaryId}` as const;
      const count = async () => (await api(app, "GET", base)).summary.entryCount;
      const before = await count();
      const selected = page.locator("#entryList .entry-card.active");
      const entryId = await dataAttribute(selected, "data-entry-id");
      const writes = await holdRequests(page, "POST", /\/entries$/);
      await openQuickEntry(page);
      const lemma = field(page, "词形");
      const tags = field(page, "标签");
      const meaning = field(page, "释义 1");
      await lemma.fill("first");
      await field(page, "发音").fill("first sound");
      await tags.fill("first tag");
      await meaning.fill("first meaning");
      await page.keyboard.press("Control+Enter");
      await writes.reach(1);
      const response = committed ? await writes.route(0).fetch() : null;
      expect(await count()).toBe(before + Number(committed));
      expect(writes.body(0)).toMatchObject({ lemma: "first", pronunciation: "first sound", definitions: [{ meaning: "first meaning" }] });
      await page.keyboard.press("Control+s");
      await submit(page).dblclick();
      await replaceText(lemma, "second");
      await page.keyboard.press("Control+Enter");
      await page.keyboard.press("Control+Shift+Enter");
      await page.keyboard.press("Escape");
      await expect(quickEntry(page)).toBeVisible();
      await expect(confirmDialog(page)).toBeHidden();
      await replaceText(tags, "first tag");
      await meaning.focus();
      await meaning.selectText();
      await page.keyboard.insertText("second meaning");
      await meaning.evaluate((el: TextControl) => el.setSelectionRange(2, 6, "backward"));
      const live = await meaning.elementHandle();
      expect(await exitPrompt(page)).toBe(true);
      expect(writes.count()).toBe(1);

      if (response) await writes.route(0).fulfill({ response });
      else await writes.pass(0);
      await expect(submit(page)).not.toHaveAttribute("aria-busy", "true");
      await expect(lemma).toHaveValue("second");
      await expect(field(page, "发音")).toHaveValue("");
      await expect(tags).toHaveValue("first tag");
      await expect(meaning).toHaveValue("second meaning");
      await expect(meaning).toBeFocused();
      expect(await live.evaluate((el: TextControl) => [el.isConnected, el.selectionStart, el.selectionEnd, el.selectionDirection]))
        .toEqual([true, 2, 6, "backward"]);
      await expect(selected).toHaveAttribute("data-entry-id", entryId);
      await expect(recentSession(page)).toHaveCount(1);
      const createdId = await dataAttribute(recentSession(page), "data-quick-entry-open");
      expect(await getEntry(app, createdId)).toMatchObject({
        lemma: "first", pronunciation: "first sound", definitions: [{ meaning: "first meaning" }],
      });
      expect(await count()).toBe(before + 1);
      expect(writes.count()).toBe(1);
      expect(await exitPrompt(page)).toBe(true);
      await page.keyboard.press("Control+z");
      await expect(meaning).toHaveValue("first meaning");
      await page.keyboard.press("Control+y");
      await expect(meaning).toHaveValue("second meaning");
      await page.keyboard.press("Control+s");
      await writes.reach(2);
      expect(writes.body(1)).toMatchObject({ lemma: "second", pronunciation: "", definitions: [{ meaning: "second meaning" }] });
      await writes.pass(1);
      await expect(lemma).toBeFocused();
      await expect(lemma).toHaveValue("");
      await expect(recentSession(page)).toHaveCount(2);
      await expect(recentSession(page).first()).toContainText("second");
      expect(await count()).toBe(before + 2);
      expect(await exitPrompt(page)).toBe(false);
    });
  }

  for (const jump of [false, true]) {
    test("saving before " + (jump ? "a recent-item jump" : "close") + " stops if a new draft appears", async ({ page, app }) => {
      const writes = await holdRequests(page, "POST", /\/entries$/);
      const selected = page.locator("#entryList .entry-card.active");
      const entryId = await dataAttribute(selected, "data-entry-id");
      await openQuickEntry(page);
      const lemma = field(page, "词形");
      await lemma.fill("savedonleave");
      const recent = quickEntry(page).locator('[data-quick-entry-recent-section="earlier"] [data-quick-entry-open]:not([data-quick-entry-open="' + entryId + '"])').first();
      let destination = entryId;
      if (jump) {
        destination = await dataAttribute(recent, "data-quick-entry-open");
        await recent.click();
      } else {
        await page.keyboard.press("Escape");
      }
      await expect(confirmDialog(page)).toBeVisible();
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      await expect(lemma).toBeFocused();
      await replaceText(lemma, "nextdraft");
      await lemma.evaluate((el: TextControl) => el.setSelectionRange(1, 3));
      await writes.pass(0);
      await expect(submit(page)).not.toHaveAttribute("aria-busy", "true");
      await expect(quickEntry(page)).toBeVisible();
      await expect(lemma).toHaveValue("nextdraft");
      await expect(lemma).toBeFocused();
      expect(await lemma.evaluate((el: TextControl) => [el.selectionStart, el.selectionEnd])).toEqual([1, 3]);
      await expect(selected).toHaveAttribute("data-entry-id", entryId);
      await expect(recentSession(page)).toHaveCount(1);
      expect((await getEntry(app, await dataAttribute(recentSession(page), "data-quick-entry-open"))).lemma).toBe("savedonleave");

      if (jump) await recent.click();
      else await page.keyboard.press("Escape");
      await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
      await expect(quickEntry(page)).toBeHidden();
      await expect(selected).toHaveAttribute("data-entry-id", destination);
      expect(writes.count()).toBe(1);
    });
  }

  test("an unchanged draft saved from the close prompt still closes once", async ({ page, app }) => {
    await openQuickEntry(page);
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await field(page, "词形").fill("readytoclose");
    await page.keyboard.press("Escape");
    await confirmDialog(page).getByRole("button", { name: "保存", exact: true }).click();
    await writes.reach(1);
    await page.keyboard.press("Control+Enter");
    await page.keyboard.press("Control+/");
    await expect(field(page, "释义 1 标签")).toHaveValue("");
    await writes.pass(0);
    await expect(quickEntry(page)).toBeHidden();
    expect(writes.count()).toBe(1);
    const { items } = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries?sort=createdDesc&limit=1`);
    expect(items[0].lemma).toBe("readytoclose");
  });

  test("the narrow recent list promotes a committed item by ID without hiding a homonym", async ({ page, app }) => {
    const base = `/api/dictionaries/${app.dictionaryId}/entries` as const;
    const { entry: earlier } = await api(app, "POST", base, { lemma: "homonym" });
    await openQuickEntry(page);
    await expect(recentEarlier(page).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 820, height: 780 });
    await page.keyboard.press("Control+Enter");
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await field(page, "词形").fill("homonym");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    const response = await writes.route(0).fetch();
    const { entry }: EntryWriteResponse = await response.json();
    await page.locator("#quickEntryRecentToggle").click();
    const item = (id: string) => quickEntry(page).locator('[data-quick-entry-open="' + id + '"]');
    await expect(item(entry.id)).toBeVisible();
    await expect(item(earlier.id)).toBeVisible();
    await writes.route(0).fulfill({ response });
    await expect(recentSession(page)).toHaveCount(1);
    await expect(recentSession(page)).toHaveAttribute("data-quick-entry-open", entry.id);
    await expect(item(entry.id)).toHaveCount(1);
    await expect(item(earlier.id)).toBeVisible();
    await expect(page.locator("#quickEntryRecentSummary")).toContainText("本次 1");
    expect(writes.count()).toBe(1);
  });

  test("new definition rows, suggested tags and the focused selection survive a response", async ({ page, app }) => {
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await openQuickEntry(page);
    await page.keyboard.press("Control+/");
    await field(page, "词形").fill("prior");
    await field(page, "释义 1 标签").fill("firstlabel");
    await field(page, "释义 1").fill("first meaning");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    await page.keyboard.press("Enter");
    await expect(field(page, "释义 2 标签")).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const next = field(page, "释义 2");
    await next.fill("next meaning");
    const element = await next.elementHandle();
    await next.evaluate((el: TextControl) => el.setSelectionRange(5, 9));
    await writes.pass(0);
    await expect(recentSession(page)).toHaveCount(1);
    await expect(field(page, "释义 1 标签")).toHaveValue("firstlabel");
    await expect(field(page, "释义 1")).toHaveValue("next meaning");
    await expect(field(page, "释义 1")).toBeFocused();
    expect(await element.evaluate((el: TextControl) => [el.isConnected, el.selectionStart, el.selectionEnd])).toEqual([true, 5, 9]);
    await expect(field(page, "释义 2")).toHaveCount(0);
    await expect(page.locator("#quickEntryDefinitionTagsInput")).toHaveAttribute("aria-disabled", "true");
    const saved = await getEntry(app, await dataAttribute(recentSession(page), "data-quick-entry-open"));
    expect(saved.definitions).toMatchObject([{ meaning: "first meaning", tags: ["firstlabel"] }]);
    await field(page, "词形").fill("following");
    await page.keyboard.press("Control+Shift+Enter");
    await expect(page.locator("#lemmaInput")).toHaveValue("following");
    await expect(quickEntry(page)).toBeHidden();
    expect(writes.count()).toBe(1);
  });

  test("starting composition keeps its field even before the first input event", async ({ page }) => {
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await openQuickEntry(page);
    const lemma = field(page, "词形");
    await lemma.fill("previous");
    await page.keyboard.press("Escape");
    await confirmDialog(page).getByRole("button", { name: "保存", exact: true }).click();
    await writes.reach(1);
    const meaning = field(page, "释义 1");
    await meaning.focus();
    await meaning.dispatchEvent("compositionstart");
    await writes.pass(0);
    await expect(recentSession(page)).toHaveCount(1);
    await expect(meaning).toBeFocused();
    await expect(lemma).toHaveValue("");
    await page.keyboard.insertText("下一条");
    await meaning.dispatchEvent("compositionend");
    await lemma.fill("partial");
    await lemma.dispatchEvent("keydown", { key: "s", ctrlKey: true, repeat: true });
    await lemma.dispatchEvent("keydown", { key: "Enter", ctrlKey: true, repeat: true });
    await lemma.fill("next");
    await page.keyboard.press("Control+s");
    await writes.reach(2);
    expect(writes.body(1)).toMatchObject({ lemma: "next", definitions: [{ meaning: "下一条" }] });
    await writes.pass(1);
    await expect(recentSession(page)).toHaveCount(2);
  });

  test("clearing all the fields while a write is pending still asks before unloading", async ({ page }) => {
    await openQuickEntry(page);
    const writes = await holdRequests(page, "POST", /\/entries$/);
    await field(page, "词形").fill("clearme");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    await field(page, "词形").clear();
    expect(await exitPrompt(page)).toBe(true);
    await writes.pass(0);
    await expect(recentSession(page)).toHaveCount(1);
    expect(await exitPrompt(page)).toBe(false);
  });

  test.describe("failed submissions", () => {
    test.use({ allowedConsoleErrors: [/^HTTP (?:400|500) POST .*\/entries$/] });

    test("an explicit refusal keeps the live draft and retries only the current fields", async ({ page, app }) => {
      const writes = await holdRequests(page, "POST", /\/entries$/);
      await openQuickEntry(page);
      const lemma = field(page, "词形");
      await lemma.fill("beforefailure");
      await field(page, "标签").fill("wanted");
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      await replaceText(lemma, "corrected");
      await writes.route(0).fulfill({ status: 400, json: { error: { code: "invalid_entry_payload" } } });
      await expect(page.locator("#quickEntryMessage")).toContainText("保存失败");
      await expect(recentSession(page)).toHaveCount(0);
      await expect(lemma).toHaveValue("corrected");
      await expect(lemma).toBeFocused();
      await expect(field(page, "标签")).toHaveValue("wanted");
      expect(await exitPrompt(page)).toBe(true);
      await page.keyboard.press("Control+s");
      await writes.reach(2);
      expect(writes.body(1).lemma).toBe("corrected");
      await writes.pass(1);
      await expect(recentSession(page)).toHaveCount(1);
      await expect(lemma).toHaveValue("");
      const saved = await getEntry(app, await dataAttribute(recentSession(page), "data-quick-entry-open"));
      expect(saved).toMatchObject({ lemma: "corrected", tags: ["wanted"] });
    });

    test("a refused retry after a missing receipt still protects the draft before full edit", async ({ page }) => {
      const writes = await holdRequests(page, "POST", /\/entries$/);
      await openQuickEntry(page);
      const lemma = field(page, "词形");
      await lemma.fill("first");
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      await writes.route(0).fulfill({ status: 201, json: { entry: {} } });
      await expect(page.locator("#quickEntryMessage")).toContainText("保存结果未确认");
      await lemma.clear();
      expect(await exitPrompt(page)).toBe(true);
      await lemma.fill("next");
      await page.keyboard.press("Control+s");
      await confirmDialog(page).getByRole("button", { name: "仍要新建" }).click();
      await writes.reach(2);
      await writes.route(1).fulfill({ status: 400, json: { error: { code: "invalid_entry_payload" } } });
      await expect(submit(page)).not.toHaveAttribute("aria-busy", "true");
      await expect(page.locator("#quickEntryMessage")).toContainText("保存结果未确认");
      await expect(recentSession(page)).toHaveCount(0);
      await page.keyboard.press("Control+Shift+Enter");
      await expect(confirmDialog(page)).toContainText("重复创建词条");
      await page.keyboard.press("Escape");
      await expect(lemma).toBeFocused();
      await page.keyboard.press("Control+Shift+Enter");
      await confirmDialog(page).getByRole("button", { name: "完整编辑" }).click();
      await expect(quickEntry(page)).toBeHidden();
      await expect(page.locator("#lemmaInput")).toHaveValue("next");
      expect(writes.count()).toBe(2);
    });

    for (const late of [false, true]) {
      test("recovered tag identities arrive " + (late ? "after" : "before") + " a save without new tags", async ({ page, app }) => {
        const base = `/api/dictionaries/${app.dictionaryId}` as const;
        await api(app, "POST", `${base}/tag-registry/changes`, { op: "update", tag: "loan", displayLabel: "borrowed" });
        await reloadApp(page);
        const before = (await api(app, "GET", base)).summary.entryCount;
        const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
        const writes = await holdRequests(page, "POST", /\/entries$/);
        const reads = await holdRequests(page, "GET", /\/api\/dictionaries\/[^/]+$/);
        await openQuickEntry(page);
        await field(page, "词形").fill("uncertaintag");
        await field(page, "标签").fill("borrowed");
        await page.keyboard.press("Control+s");
        await writes.reach(1);
        expect((await writes.route(0).fetch()).status()).toBe(201);
        await writes.fail(0);
        await expect(page.locator("#quickEntryMessage")).toContainText("保存结果未确认");
        await reads.reach(1);
        const read = reads.route(0);
        const metadata = await read.fetch();
        const release = async () => {
          const done = page.waitForEvent("requestfinished", request => request === read.request());
          await read.fulfill({ response: metadata });
          await done;
        };
        if (!late) {
          await release();
          await expect(page.locator("#dictionaryMeta")).toContainText(before + 1 + " 个词条");
        }
        await page.keyboard.press("Escape");
        await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
        await expect(quickEntry(page)).toBeHidden();
        await page.locator("#editEntryButton").click();
        await page.locator("#tagsInput").fill("loan,borrowed");
        const receipt = page.waitForResponse(r => r.url().endsWith("/entries/" + id) && r.request().method() === "PUT");
        await page.keyboard.press("Control+s");
        expect(await (await receipt).json()).not.toHaveProperty("tagRegistry");
        await expect(page.locator("#entryForm")).toBeHidden();
        if (late) await release();
        const loan = page.locator('#displayTags [data-entry-tag-value="loan"]');
        await expect(loan).toHaveAttribute("aria-label", "borrowed (loan)");
        await expect(loan.locator(".tag-identity-raw")).toContainText("loan");
        await expect(page.locator("#dictionaryMeta")).toContainText(before + 1 + " 个词条");
        expect(writes.count()).toBe(1);
        expect(reads.count()).toBe(1);
      });
    }

    for (const lost of [false, true]) {
      test((lost ? "a lost reply" : "a 500 after commit") + " requires a decision before another creation", async ({ page, app }) => {
        await openQuickEntry(page);
        await expect(recentEarlier(page).first()).toBeVisible();
        const writes = await holdRequests(page, "POST", /\/entries$/);
        const lemma = field(page, "词形");
        await lemma.fill("uncertain");
        await page.keyboard.press("Control+s");
        await writes.reach(1);
        const result = await writes.route(0).fetch();
        expect(result.status()).toBe(201);
        const { entry }: EntryWriteResponse = await result.json();
        await replaceText(lemma, "following");
        if (lost) await writes.route(0).abort("failed");
        else await writes.fail(0);
        await expect(page.locator("#quickEntryMessage")).toContainText("保存结果未确认");
        await expect(lemma).toHaveValue("following");
        await expect(recentSession(page)).toHaveCount(0);
        await expect(quickEntry(page).locator('[data-quick-entry-open="' + entry.id + '"]')).toBeVisible();
        await page.keyboard.press("Control+s");
        await expect(confirmDialog(page)).toContainText("重复创建词条");
        await page.keyboard.press("Escape");
        await expect(lemma).toBeFocused();
        await expect(lemma).toHaveValue("following");
        expect(writes.count()).toBe(1);
        await page.keyboard.press("Escape");
        await expect(confirmDialog(page)).toContainText("重复创建词条");
        await page.keyboard.press("Escape");
        await page.keyboard.press("Control+Enter");
        await confirmDialog(page).getByRole("button", { name: "仍要新建" }).click();
        await writes.reach(2);
        expect(writes.body(1).lemma).toBe("following");
        await writes.pass(1);
        await expect(recentSession(page)).toHaveCount(1);
        await expect(recentSession(page)).toContainText("following");
        expect((await getEntry(app, entry.id)).lemma).toBe("uncertain");
        expect(writes.count()).toBe(2);
        expect(await exitPrompt(page)).toBe(false);
      });
    }
  });
});

test.describe("transferring quick entry while the underlying editor saves", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 400 PUT .*\/entries\/|test refusal/] });

  for (const failed of [false, true]) {
    test(failed ? "a failed save returns to the live quick entry field" : "full edit receives the latest draft after the save", async ({ page, app }) => {
      await putSettings(app, { fullEditPageSwitchAction: "save" });
      await reloadApp(page);
      const updates = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
      const creations = countEntryCreations(page);
      await page.getByRole("button", { name: "编辑词条" }).click();
      await page.locator("#notesInput").fill("earlier");
      await openQuickEntry(page);
      const lemma = field(page, "词形");
      await lemma.fill("initial");
      await page.keyboard.press("Control+Shift+Enter");
      await updates.reach(1);

      await lemma.fill("later");
      const tags = field(page, "标签");
      await tags.fill("current");
      await tags.evaluate((el: TextControl) => el.setSelectionRange(1, 4));
      if (failed) {
        await page.keyboard.press("Control+Shift+Enter");
        await page.keyboard.press("Control+s");
        await page.keyboard.press("Escape");
        await expect(confirmDialog(page)).toBeHidden();
        await updates.refuse(0);
        await expect(page.locator("#toast")).toContainText("保存失败");
        await expect(page.locator("#notesInput")).toHaveValue("earlier");
        await expect(lemma).toHaveValue("later");
        await expect(tags).toHaveValue("current");
        await expect(tags).toBeFocused();
        expect(await tags.evaluate((el: TextControl) => [el.selectionStart, el.selectionEnd])).toEqual([1, 4]);
      } else {
        await updates.pass(0);
        await expect(quickEntry(page)).toBeHidden();
        await expect(page.locator("#lemmaInput")).toHaveValue("later");
        await expect(page.locator("#lemmaInput")).toBeFocused();
        await expect(page.locator("#tagsInput")).toHaveValue("current");
      }
      expect(updates.count()).toBe(1);
      expect(creations).toEqual([]);
    });
  }
});

test.describe("quick entry dictionary ownership", () => {
  test("a shortcut or click during activation cannot send the previous draft to the new dictionary", async ({ page, app }) => {
    const base = `/api/dictionaries/${app.dictionaryId}` as const;
    const { summary } = await api(app, "GET", base);
    const second = await api(app, "POST", "/api/dictionaries", { name: "Quick second" });
    await api(app, "POST", `${base}/activate`, {});
    await reloadApp(page);
    await openView(page, "manager");
    const switches = await holdRequests(page, "POST", /\/activate$/);
    const refresh = await holdRequests(page, "GET", /\/api\/state$/);
    await page.locator(".dictionary-manager-card", { hasText: second.name })
      .getByRole("button", { name: "设为当前" }).click();
    await switches.reach(1);
    await page.keyboard.press("Control+Enter");
    await expect(quickEntry(page)).toBeHidden();
    await expect(page.locator("#toast")).toContainText("稍后再打开快速录入");

    await openView(page, "editor");
    await switches.pass(0);
    await refresh.reach(1);
    await page.getByRole("button", { name: "快速录入" }).click();
    await expect(quickEntry(page)).toBeHidden();
    await refresh.pass(0);
    await expect(page.locator("#toast")).toContainText(second.name);
    await openQuickEntry(page);
    await field(page, "词形").fill("onlysecond");
    await page.keyboard.press("Control+Enter");
    await expect(field(page, "词形")).toHaveValue("");
    const recent = quickEntry(page).locator("[data-quick-entry-open]");
    await expect(recent).toHaveCount(1);
    await expect(recent).toHaveText("onlysecond");
    expect((await api(app, "GET", base)).summary.entryCount).toBe(summary.entryCount);
    expect((await api(app, "GET", `/api/dictionaries/${second.id}`)).summary.entryCount).toBe(1);
  });

  test("an overwrite with the same ID retires the previous tag suggestion and recent list", async ({ page, app }) => {
    const exported = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
    await openQuickEntry(page);
    await field(page, "词形").fill("onlybeforeimport");
    await field(page, "标签").fill("oldtag");
    await page.keyboard.press("Control+s");
    await expect(field(page, "词形")).toHaveValue("");
    await page.keyboard.press("Escape");
    await openView(page, "manager");
    const imports = await holdRequests(page, "POST", /\/api\/import$/);
    await page.locator("#importInput").setInputFiles({
      name: "same.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(exported)),
    });
    await page.getByRole("button", { name: "导入并覆盖" }).click();
    await imports.reach(1);
    await page.keyboard.press("Control+Enter");
    await expect(page.locator("#toast")).toContainText("稍后再打开快速录入");
    await expect(quickEntry(page)).toBeHidden();
    await imports.pass(0);
    await expect(page.locator("#toast")).toContainText("数据已导入");
    await page.keyboard.press("Control+Enter");
    await expect(field(page, "词形")).toBeFocused();
    await expect(quickEntry(page).locator("[data-quick-entry-open]").first()).toBeVisible();
    await expect(quickEntry(page).locator("#quickEntryRecentList")).not.toContainText("onlybeforeimport");
    await field(page, "标签").focus();
    await page.keyboard.press("Tab");
    await expect(field(page, "标签")).toHaveValue("");
    await expect(field(page, "释义 1")).toBeFocused();
  });

  test.describe("a failed activation", () => {
    test.use({ allowedConsoleErrors: [/^HTTP 500 POST .*\/activate$|Test failure/] });
    test("allows quick entry again in the original dictionary", async ({ page, app }) => {
      const second = await api(app, "POST", "/api/dictionaries", { name: "Failed switch" });
      await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
      await reloadApp(page);
      await openView(page, "manager");
      const switches = await holdRequests(page, "POST", /\/activate$/);
      await page.locator(".dictionary-manager-card", { hasText: second.name })
        .getByRole("button", { name: "设为当前" }).click();
      await switches.reach(1);
      await switches.fail(0);
      await expect(page.locator("#toast")).toContainText("切换词典失败");
      await page.keyboard.press("Control+Enter");
      await expect(field(page, "词形")).toBeFocused();
      await expect(quickEntry(page).locator("[data-quick-entry-open]").first()).toBeVisible();
    });
  });
});

test.describe("quick entry", () => {
  test("Enter walks the fields and Ctrl+Enter creates the entry, then starts the next", async ({ page, app }) => {
    await openQuickEntry(page);

    await page.keyboard.type("quickone");
    await page.keyboard.press("Enter");
    await expect(field(page, "发音")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(field(page, "发音")).not.toHaveValue("");
    await page.keyboard.press("Enter");
    await expect(field(page, "标签")).toBeFocused();
    await page.keyboard.type("n");
    await page.keyboard.press("Enter");
    await expect(field(page, "释义 1")).toBeFocused();
    await page.keyboard.type("quick meaning");

    const created = page.waitForResponse((response) => response.request().method() === "POST"
      && /\/entries$/.test(new URL(response.url()).pathname) && response.ok());
    await page.keyboard.press("Control+Enter");
    const { entry }: EntryWriteResponse = await (await created).json();

    await expect(field(page, "词形")).toBeFocused();
    await expect(field(page, "词形")).toHaveValue("");
    await expect(quickEntry(page).locator("#quickEntryRecentList")).toContainText("quickone");
    const saved = await getEntry(app, entry.id);
    expect(saved).toMatchObject({ lemma: "quickone", tags: ["n"] });
    expect(saved.pronunciation).not.toBe("");
    expect(saved.definitions[0].meaning).toBe("quick meaning");

    // The next entry offers the last tags with Tab.
    await page.keyboard.type("quicktwo");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(field(page, "标签")).toHaveValue("n");
  });

  test("an earlier full edit receipt keeps the entry and tags added through quick entry", async ({ page, app }) => {
    const base = `/api/dictionaries/${app.dictionaryId}` as const;
    const entryId = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
    const { summary } = await api(app, "GET", base);
    const updates = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#notesInput").fill("earlier update");
    await page.keyboard.press("Control+s");
    await updates.reach(1);
    const previous = await updates.route(0).fetch();
    expect(previous.ok()).toBe(true);

    await openQuickEntry(page);
    await field(page, "词形").fill("latercreation");
    await field(page, "标签").fill("laterlabel");
    await page.keyboard.press("Control+Enter");
    await expect(quickEntry(page).locator("#quickEntryRecentList")).toContainText("latercreation");
    await page.keyboard.press("Escape");
    await expect(quickEntry(page)).toBeHidden();
    await expect(page.locator("#notesInput")).toHaveValue("earlier update");
    await expect(page.locator("#entryForm")).toHaveJSProperty("inert", true);

    const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === base && response.ok());
    await updates.route(0).fulfill({ response: previous });
    const latest: ApiResponse<"GET /api/dictionaries/:id"> = await (await refreshed).json();
    expect(latest.summary.entryCount).toBe(summary.entryCount + 1);
    expect(latest.tagRegistry.some((row) => row.tag === "laterlabel")).toBe(true);
    await expect(page.locator("#displayEntryNotes")).toHaveText("earlier update");
    await expect(page.locator("#dictionaryMeta")).toContainText(`${summary.entryCount + 1} 个词条`);
    await expect(page.locator("#entryList .entry-card.active")).toHaveAttribute("data-entry-id", entryId);
    await page.locator("#searchInput").fill("latercreation");
    await expect(page.locator("#entryList .entry-card")).toHaveCount(1);
    await expect(page.locator("#entryList .entry-card")).toContainText("latercreation");
  });

  test("a missing lemma is reported and nothing is created", async ({ page }) => {
    const creations = countEntryCreations(page);
    await openQuickEntry(page);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("meaning without a lemma");
    await page.keyboard.press("Control+Enter");

    await expect(quickEntry(page).locator("#quickEntryMessage")).toHaveText("请填写词形");
    await expect(field(page, "词形")).toBeFocused();
    expect(creations).toEqual([]);
  });

  test("Full Edit hands the draft to the full editor", async ({ page }) => {
    const creations = countEntryCreations(page);
    await openQuickEntry(page);
    await page.keyboard.type("handedover");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("v");

    await quickEntry(page).getByRole("button", { name: /完整编辑/ }).click();
    await expect(quickEntry(page)).toBeHidden();
    await expect(page.locator("#lemmaInput")).toHaveValue("handedover");
    await expect(page.locator("#tagsInput")).toHaveValue("v");
    await expect(page.locator("#lemmaInput")).toBeFocused();
    expect(creations).toEqual([]);
  });

  test("a created entry opens from the recent list, and an empty quick entry closes at once", async ({ page }) => {
    await openQuickEntry(page);
    await page.keyboard.type("recentone");
    const created = page.waitForResponse((response) => response.request().method() === "POST"
      && /\/entries$/.test(new URL(response.url()).pathname) && response.ok());
    await page.keyboard.press("Control+Enter");
    const { entry }: EntryWriteResponse = await (await created).json();

    await quickEntry(page).locator(`[data-quick-entry-open="${entry.id}"]`).click();
    await expect(quickEntry(page)).toBeHidden();
    await expect(page.locator("#displayLemma")).toHaveText("recentone");

    await openQuickEntry(page);
    await quickEntry(page).getByRole("button", { name: "关闭" }).click();
    await expect(quickEntry(page)).toBeHidden();
    await expect(confirmDialog(page)).toHaveCount(0);
  });
});

test("the lexical network moves to a related entry and shows it after closing", async ({ page, app }) => {
  const parentId = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
  const parent = await getEntry(app, parentId);
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
    entry: {
      lemma: "networkchild",
      pronunciation: "",
      tags: ["n"],
      definitions: [],
      etymology: { sources: [{ entryId: parentId, text: parent.lemma }], description: "" },
    },
  });
  await reloadApp(page);
  await expect(page.locator("#displayLemma")).toHaveText(parent.lemma);

  // Nodes leaving the scene stay in it while they fade out, marked inactive.
  await page.getByRole("button", { name: "词汇网络" }).click();
  const network = page.locator("#lexicalNetworkPanel");
  await expect(network.locator('.network-svg-node.focus[data-network-active="true"]')).toHaveAccessibleName(new RegExp(`^${parent.lemma}`));
  const child = network.locator('.network-svg-node.derived[data-network-active="true"]').filter({ has: page.locator("text", { hasText: "networkchild" }) });
  await expect(child).toHaveCount(1);

  await child.focus();
  await page.keyboard.press("Enter");
  await expect(network.locator('.network-svg-node.focus[data-network-active="true"]')).toHaveAccessibleName(/^networkchild/);
  await expect(network.locator('.network-svg-node.source[data-network-active="true"]')).toHaveAccessibleName(new RegExp(`^${parent.lemma}`));

  await page.keyboard.press("Escape");
  await expect(network).toBeHidden();
  await expect(page.locator("#displayLemma")).toHaveText("networkchild");
});
