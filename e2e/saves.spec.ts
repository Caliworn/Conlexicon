// The docs and corpus save queues and what happens when the page is hidden or closed
// (docs/APP_SHELL_SPEC.md 5.4). Requests are held or failed with page.route() to put a save
// in flight; exit events are dispatched in the page instead of closing it, so the same handlers
// run every time. Merging both drafts and reserving the shared keepalive
// allowance are also checked in scripts/check-exit-autosave.mts.
import { required } from "../scripts/test-assertions.mts";
import type { AutosaveBody, CorpusSaveResponse, CorpusText, LanguageDocs } from "../lib/api-contract.mts";
import type { Page, Route } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { corpusPath, groupItems, type TextControl, api, holdRequests, loadedCorpusCards, openOverwritePicker, openView, putSettings, reloadApp } from "./support/app.ts";

const docsInput = (page: Page) => page.locator("#docsMarkdownInput");
const content = (page: Page) => page.locator("#corpusContentInput");
const editor = (page: Page) => page.locator("#corpusEditor");
const corpusList = (page: Page) => page.locator("#corpusItemList");
const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
// A 4xx refuses the write. A 5xx can also occur after the database commit.
const failureErrors = [/^HTTP (?:400|500) |Test failure/];
const refuse = (route: Route) => route.fulfill({ status: 400, json: { error: { code: "test_failure", message: "Test failure" } } });

interface RecordedSend {
  via: "beacon" | "fetch";
  path: string;
  method?: string;
  keepalive?: boolean;
  bytes?: number;
  // A beacon's body arrives asynchronously. A fetch can carry a single
  // document, a wrapped corpus item, or the combined autosave body.
  body?: Partial<AutosaveBody & LanguageDocs> & { item?: Partial<CorpusText> } | null;
}

declare global {
  interface Window { recordedSends: RecordedSend[]; refuseBeacon?: boolean }
}

// Records every beacon and fetch the page sends, with the options the browser would act on, then
// sends it as usual. Setting window.refuseBeacon makes sendBeacon() return false.
async function recordSends(page: Page) {
  await page.addInitScript(() => {
    const sent: RecordedSend[] = [];
    window.recordedSends = sent;
    const pathOf = (url: RequestInfo | URL) => new URL(url instanceof Request ? url.url : url, location.href).pathname;
    const sendBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      if (!(data instanceof Blob)) throw new Error("Expected an autosave Blob");
      const entry: RecordedSend = { via: "beacon", path: pathOf(url) };
      sent.push(entry);
      data.text().then((text) => { entry.body = JSON.parse(text); });
      return window.refuseBeacon ? false : sendBeacon(url, data);
    };
    const fetch = window.fetch.bind(window);
    window.fetch = (url, options = {}) => {
      const body = typeof options.body === "string" ? options.body : "";
      sent.push({
        via: "fetch",
        path: pathOf(url),
        method: options.method || "GET",
        keepalive: Boolean(options.keepalive),
        bytes: new Blob([body]).size,
        body: body ? JSON.parse(body) : null,
      });
      return fetch(url, options);
    };
  });
  await reloadApp(page);
}

const sendsSince = (page: Page, start: number) => page.evaluate((from) => window.recordedSends.slice(from).filter((entry) => entry.method !== "GET"), start);
const sendCount = (page: Page) => page.evaluate(() => window.recordedSends.length);
const hidePage = (page: Page, type: string) => exitSequence(page, [type]);
// A cancelled beforeunload requests a prompt. Whether it appears depends
// on the browser and on whether the user has interacted with the page.
const promptsOnExit = (page: Page) => exitSequence(page, ["beforeunload"]);

async function openCorpus(page: Page) {
  await openView(page, "corpus");
  await expect(loadedCorpusCards(page).first()).toBeVisible();
}

const card = (page: Page, id: string) => page.locator(`#corpusItemList .corpus-item-card[data-corpus-item-id="${id}"]`);

async function addGroup(app: TestServer, group: string, names: string[]) {
  const ids: Record<string, string> = {};
  for (const name of names) {
    const { item } = await api(app, "POST", corpusPath(app, "/items"), { item: { name, group, content: `${name} text` } });
    ids[name] = item.id;
  }
  return ids;
}

// Fire real shell hooks in one turn, with the visibility state seen by the
// browser on each event. This does not rely on how fast a fetch is answered.
function exitSequence(page: Page, order = ["beforeunload", "pagehide", "visibilitychange"]) {
  return page.evaluate((events) => {
    let prompted = false;
    for (const type of events) {
      if (type === "visibilitychange") {
        Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event(type));
        Reflect.deleteProperty(document, "visibilityState");
        Reflect.deleteProperty(document, "hidden");
      } else {
        const event = new Event(type, { cancelable: type === "beforeunload" });
        window.dispatchEvent(event);
        if (type === "beforeunload") prompted = event.defaultPrevented;
      }
    }
    return prompted;
  }, order);
}

function restorePage(page: Page) {
  return page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function openSavedDraft(page: Page, app: TestServer, view: "docs" | "corpus", value = "A") {
  const base = `/api/dictionaries/${app.dictionaryId}` as const;
  const docs = view === "docs";
  await putSettings(app, { docsAutoSave: true, corpusAutoSave: true });
  const receipt = docs
    ? await api(app, "PUT", `${base}/docs`, { markdown: value })
    : await api(app, "POST", `${base}/corpus/items`, { item: { name: "test", group: "story", content: value } });
  const item = "item" in receipt ? receipt.item : null;
  await recordSends(page);
  await openView(page, view);
  if (item) await card(page, item.id).click();
  const input = docs ? docsInput(page) : content(page);
  await expect(input).toHaveValue(value.replace(/\r\n?/g, "\n"));
  const itemUrl = item && `${base}/corpus/items/${item.id}` as const;
  return {
    input,
    url: itemUrl ?? `${base}/docs`,
    saved: async () => itemUrl ? (await api(app, "GET", itemUrl)).item.content : (await api(app, "GET", base)).docs.markdown,
    retry: docs ? page.locator("#saveDocsButton") : editor(page).locator('[data-action="save-corpus-item"]'),
  };
}

for (const view of ["docs", "corpus"] as const) {
  test.describe(view + " save ordering", () => {
    test("restoring an untouched multiline draft preserves the original line endings", async ({ page, app }) => {
      const original = "A\r\nB\rC";
      const { saved } = await openSavedDraft(page, app, view, original);
      expect(await saved()).toBe(original);
      const start = await sendCount(page);
      await restorePage(page);
      expect(await exitSequence(page)).toBe(false);
      expect(await sendsSince(page, start)).toEqual([]);
      expect(await saved()).toBe(original);
    });

    for (const hidden of [false, true]) {
      for (const alreadyWritten of [false, true]) {
        test((hidden ? "hidden" : "ordinary") + " B then A, holding " + (alreadyWritten ? "the receipt" : "the write"), async ({ page, app }) => {
          const { input, url, saved } = await openSavedDraft(page, app, view);
          const held = await holdRequests(page, hidden ? "POST" : "PUT", hidden ? /\/autosave$/ : /\/(docs|corpus\/items\/[^/]+)$/);
          const start = await sendCount(page);
          await input.fill("B");
          if (hidden) {
            expect(await exitSequence(page)).toBe(false);
          } else {
            await page.keyboard.press("Control+s");
          }
          await held.reach(1);
          const response = alreadyWritten ? await held.route(0).fetch() : null;
          expect(await saved()).toBe(alreadyWritten ? "B" : "A");
          expect(await promptsOnExit(page), "Only a keepalive covering the current text can leave").toBe(!hidden);

          await input.fill("A");
          expect(await exitSequence(page, ["visibilitychange", "pagehide", "beforeunload"])).toBe(true);
          await restorePage(page);
          await page.waitForTimeout(800);
          expect(await sendsSince(page, start), "No concurrent write or replay from the timer").toHaveLength(1);
          if (response) await held.route(0).fulfill({ response });
          else await held.pass(0);
          await expect.poll(async () => (await sendsSince(page, start)).length).toBe(2);
          if (!hidden) {
            await held.reach(2);
            await held.pass(1);
          }
          await expect.poll(saved).toBe("A");
          await expect(input).toHaveValue("A");
          await expect.poll(() => promptsOnExit(page)).toBe(false);
          const sent = await sendsSince(page, start);
          expect(sent).toHaveLength(2);
          expect(sent[0]).toMatchObject({ via: "fetch", keepalive: hidden });
          expect(sent[1]).toMatchObject({ method: "PUT", path: url, keepalive: false });
          expect(sent.map(({ body }) => body?.docs?.markdown ?? body?.corpusItem?.content ?? body?.item?.content ?? body?.markdown))
            .toEqual(["B", "A"]);
        });
      }
    }

    test("a hidden receipt cannot follow up into an imported copy with the same IDs", async ({ page, app }) => {
      const { input, url, saved } = await openSavedDraft(page, app, view);
      const dictionary = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
      const id = required(url.split("/").at(-1));
      if (view === "docs") dictionary.docs.markdown = "imported";
      else required(dictionary.corpus.items.find((item) => item.id === id)).content = "imported";
      dictionary.settings.docsAutoSave = dictionary.settings.corpusAutoSave = false;
      const imports = await holdRequests(page, "POST", /\/api\/import$/);
      const hidden = await holdRequests(page, "POST", /\/autosave$/);
      const confirmOverwrite = await openOverwritePicker(page);
      await openView(page, view);
      await input.fill("old write");
      await hidePage(page, "pagehide");
      await hidden.reach(1);
      const response = await hidden.route(0).fetch();
      expect(await saved()).toBe("old write");
      await input.fill("further edits to the old draft");
      await confirmOverwrite(dictionary);
      await imports.reach(1);
      await imports.pass(0);
      await expect(page.locator("#toast")).toContainText("数据已导入");
      if (view === "corpus") await card(page, id).click();
      await expect(input).toHaveValue("imported");
      const start = await sendCount(page);
      await input.fill("new manual draft");
      const delivered = page.waitForResponse((reply) => reply.request() === hidden.route(0).request());
      await hidden.route(0).fulfill({ response });
      await (await delivered).finished();
      await restorePage(page);
      await expect(input).toHaveValue("new manual draft");
      expect(await exitSequence(page)).toBe(true);
      expect(await sendsSince(page, start)).toEqual([]);
      expect(await saved()).toBe("imported");
    });

    test("an oversized unsynced draft prompts and uses one ordinary save", async ({ page, app }) => {
      const { input, url, saved } = await openSavedDraft(page, app, view);
      const start = await sendCount(page);
      const value = "字".repeat(22000);
      await input.evaluate((node: TextControl, text) => { node.value = text; }, value);
      expect(await exitSequence(page, ["pagehide", "visibilitychange", "beforeunload"])).toBe(true);
      const sent = await sendsSince(page, start);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ via: "fetch", path: url, method: "PUT", keepalive: false });
      expect(sent[0].bytes).toBeGreaterThan(65536);
      await expect.poll(saved).toBe(value);
      await expect.poll(() => promptsOnExit(page)).toBe(false);
    });
  });
}

for (const view of ["docs", "corpus"] as const) {
  test.describe(view + " save recovery", () => {
    test("a failure received in the background is announced on return", async ({ page, app }) => {
      const { input, retry } = await openSavedDraft(page, app, view);
      const held = await holdRequests(page, "POST", /\/autosave$/);
      await input.fill("hidden edit");
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await held.reach(1);
      await held.route(0).abort("failed");
      await expect(retry).toBeVisible();
      const toast = page.locator("#toast");
      await expect(toast).not.toContainText("保存结果未确认");
      await page.evaluate(() => { Reflect.deleteProperty(document, "visibilityState"); });
      await restorePage(page);
      await expect(toast).toHaveClass(/\bshow\b/);
      await expect(toast).toContainText("保存结果未确认");
      await expect(input).toHaveValue("hidden edit");
      expect(await promptsOnExit(page)).toBe(true);
      expect(held.count()).toBe(1);
    });

    test("a lost response keeps the original text dirty until an explicit retry", async ({ page, app }) => {
      const { input, saved, retry, url } = await openSavedDraft(page, app, view);
      const start = await sendCount(page);
      const held = await holdRequests(page, "POST", /\/autosave$/);
      await input.fill("B");
      await hidePage(page, "visibilitychange");
      await held.reach(1);
      const response = await held.route(0).fetch();
      expect(response.status()).toBe(200);
      await input.fill("A");
      await held.route(0).abort("failed");
      await expect(retry).toBeVisible();
      await restorePage(page);
      await expect(input).toHaveValue("A");
      await page.waitForTimeout(800);
      expect(await exitSequence(page)).toBe(true);
      expect(await saved()).toBe("B");
      await openView(page, "editor");
      await expect(confirmDialog(page)).toContainText("保存结果未确认");
      await page.keyboard.press("Escape");
      expect(await sendsSince(page, start)).toHaveLength(1);
      await retry.click();
      await expect(retry).toBeHidden();
      await expect.poll(saved).toBe("A");
      expect(await promptsOnExit(page)).toBe(false);
      const sent = await sendsSince(page, start);
      expect(sent).toHaveLength(2);
      expect(sent[1]).toMatchObject({ method: "PUT", path: url });
    });

    test("discard after a lost response shows the actual saved content on return", async ({ page, app }) => {
      const { input, saved, retry } = await openSavedDraft(page, app, view);
      const held = await holdRequests(page, "POST", /\/autosave$/);
      await input.fill("arrived");
      await hidePage(page, "pagehide");
      await held.reach(1);
      expect((await held.route(0).fetch()).ok()).toBe(true);
      await held.route(0).abort("failed");
      await expect(retry).toBeVisible();
      await input.fill("local");
      await openView(page, "editor");
      await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
      await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
      await openView(page, view);
      await expect(input).toHaveValue("arrived");
      expect(await saved()).toBe("arrived");
      expect(await promptsOnExit(page)).toBe(false);
      expect(held.count()).toBe(1);
    });

    test("hiding, restoring and undo keep the live field, selection and saved text", async ({ page, app }) => {
      const { input, saved } = await openSavedDraft(page, app, view);
      const live = await input.elementHandle();
      await input.press("End");
      await page.keyboard.insertText("BC");
      await input.evaluate((node: TextControl) => node.setSelectionRange(1, 3, "backward"));
      expect(await exitSequence(page)).toBe(false);
      await expect.poll(saved).toBe("ABC");
      await restorePage(page);
      await expect(input).toBeFocused();
      expect(await live.evaluate((node: TextControl) => [node.isConnected, node.selectionStart, node.selectionEnd, node.selectionDirection]))
        .toEqual([true, 1, 3, "backward"]);
      await page.keyboard.press("Control+z");
      await expect(input).toHaveValue("A");
      await expect.poll(saved).toBe("A");
      await expect.poll(() => promptsOnExit(page)).toBe(false);
    });

    test.describe("a refused hidden request", () => {
      test.use({ allowedConsoleErrors: failureErrors });
      test("a new edit restarts automatic saving after an explicit refusal", async ({ page, app }) => {
        const { input, retry, saved } = await openSavedDraft(page, app, view);
        const held = await holdRequests(page, "POST", /\/autosave$/);
        const updates = await holdRequests(page, "PUT", /\/(docs|corpus\/items\/[^/]+)$/);
        await input.fill("retry");
        await hidePage(page, "pagehide");
        await held.reach(1);
        await refuse(held.route(0));
        await expect(retry).toBeVisible();
        await input.fill("new edit");
        await updates.reach(1);
        await expect(retry).toBeVisible();
        await updates.pass(0);
        await expect.poll(saved).toBe("new edit");
        await expect(retry).toBeHidden();
        expect(held.count()).toBe(1);
      });

      test("keeps the draft and prompts without replaying on another event", async ({ page, app }) => {
        const { input, retry, saved } = await openSavedDraft(page, app, view);
        const held = await holdRequests(page, "POST", /\/autosave$/);
        const start = await sendCount(page);
        await input.fill("retry");
        await hidePage(page, "pagehide");
        await held.reach(1);
        await refuse(held.route(0));
        await expect(retry).toBeVisible();
        await restorePage(page);
        expect(await exitSequence(page)).toBe(true);
        await expect(input).toHaveValue("retry");
        expect(await saved()).toBe("A");
        expect(await sendsSince(page, start)).toHaveLength(1);
        await retry.click();
        await expect.poll(saved).toBe("retry");
        await expect(retry).toBeHidden();
      });
    });
  });
}

test.describe("after committing the first corpus item", () => {
  test.use({ allowedConsoleErrors: failureErrors });
  for (const serverError of [false, true]) {
    const failure = serverError ? "HTTP 500" : "a lost response";
    test(failure + " cannot create another item on restore or automatic retry", async ({ page, app }) => {
      await putSettings(app, { corpusAutoSave: true });
      await recordSends(page);
      await openCorpus(page);
      const creations = await holdRequests(page, "POST", /\/corpus\/items$/);
      await page.getByRole("button", { name: "新建语料" }).click();
      await content(page).fill("created once");
      expect(await exitSequence(page)).toBe(false);
      await creations.reach(1);
      expect((await creations.route(0).fetch()).status()).toBe(201);
      if (serverError) await creations.fail(0);
      else await creations.route(0).abort("failed");
      await expect(page.locator("#toast")).toContainText("保存结果未确认");
      await restorePage(page);
      await content(page).fill("still drafting");
      await page.waitForTimeout(800);
      expect(await promptsOnExit(page)).toBe(true);
      await page.keyboard.press("Control+s");
      await expect(confirmDialog(page)).toContainText("重复创建语料");
      await page.keyboard.press("Escape");
      await expect(content(page)).toBeFocused();
      await expect(content(page)).toHaveValue("still drafting");
      await openView(page, "editor");
      await expect(confirmDialog(page)).toContainText("重复创建语料");
      await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
      await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
      expect(creations.count()).toBe(1);
      expect((await groupItems(app, "")).filter((item) => item.content === "created once")).toHaveLength(1);
    });
  }
});

test.describe("the docs save queue", () => {
  test.beforeEach(async ({ page, app }) => {
    await putSettings(app, { docsAutoSave: false });
    await reloadApp(page);
  });

  test("input typed during a save is saved after it, also when it goes back to the saved text", async ({ page, app }) => {
    await openView(page, "docs");
    const saves = await holdRequests(page, "PUT", /\/docs$/);
    const save = page.locator("#saveDocsButton");
    const savedDocs = async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown;

    await docsInput(page).fill("first input");
    await save.click();
    await saves.reach(1);
    await docsInput(page).fill("input during request");
    await save.click();
    await page.waitForTimeout(200);
    expect(saves.count(), "A save waits for the one in flight").toBe(1);
    await saves.pass(0);
    await saves.reach(2);
    expect(saves.body(1).markdown).toBe("input during request");
    await saves.pass(1);
    await expect.poll(savedDocs).toBe("input during request");
    await expect(docsInput(page)).toHaveValue("input during request");

    // Typing the saved text back while a save is in flight still differs from what that save
    // will leave on the server.
    await docsInput(page).fill("temporary");
    await save.click();
    await saves.reach(3);
    await docsInput(page).fill("input during request");
    await saves.pass(2);
    await saves.reach(4);
    expect(saves.body(3).markdown).toBe("input during request");
    await saves.pass(3);
    await expect.poll(savedDocs).toBe("input during request");
  });

  test("reopening the same document after discard cannot race the already sent manual save", async ({ page, app }) => {
    await openView(page, "docs");
    const writes = await holdRequests(page, "PUT", /\/docs$/);
    const input = docsInput(page);
    await input.fill("sent first");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    await input.fill("drop this later edit");
    await openView(page, "manager");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#dictionaryManagerList")).toBeVisible();
    await openView(page, "docs");
    await input.fill("keep this newer edit");
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(200);
    expect(writes.count()).toBe(1);
    await writes.pass(0);
    await writes.reach(2);
    expect(writes.body(1).markdown).toBe("keep this newer edit");
    await writes.pass(1);
    await expect.poll(async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown)
      .toBe("keep this newer edit");
    await expect(input).toHaveValue("keep this newer edit");
    await expect.poll(() => promptsOnExit(page)).toBe(false);
  });

  test("discarding later edits does not extend a manual save into the next edit", async ({ page, app }) => {
    await openView(page, "docs");
    const writes = await holdRequests(page, "PUT", /\/docs$/);
    const input = docsInput(page);
    await input.fill("sent first");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    await input.fill("discard this");
    await openView(page, "manager");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#dictionaryManagerList")).toBeVisible();
    expect(await promptsOnExit(page)).toBe(true);
    await openView(page, "docs");
    await expect(input).toHaveValue("sent first");
    await input.fill("manual draft");
    await writes.pass(0);
    await expect.poll(async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown)
      .toBe("sent first");
    await restorePage(page);
    await page.waitForTimeout(800);
    expect(await exitSequence(page)).toBe(true);
    await expect(input).toHaveValue("manual draft");
    expect(writes.count()).toBe(1);
  });

  test("a receipt lost after discard still refreshes the saved document", async ({ page, app }) => {
    await openView(page, "docs");
    const writes = await holdRequests(page, "PUT", /\/docs$/);
    await docsInput(page).fill("already committed");
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    expect((await writes.route(0).fetch()).ok()).toBe(true);
    await docsInput(page).fill("drop this edit");
    await openView(page, "manager");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#dictionaryManagerList")).toBeVisible();
    await writes.route(0).abort("failed");
    await expect.poll(() => promptsOnExit(page)).toBe(false);
    await openView(page, "docs");
    await expect(docsInput(page)).toHaveValue("already committed");
    expect(writes.count()).toBe(1);
  });

  test("a save answered after switching dictionaries leaves the other dictionary's draft alone", async ({ page, app }) => {
    const second = await api(app, "POST", "/api/dictionaries", { name: "Second Dictionary" });
    await api(app, "PUT", `/api/dictionaries/${second.id}/settings`, { settings: { ...second.settings, docsAutoSave: false } });
    await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
    await reloadApp(page);
    await openView(page, "docs");
    const saves = await holdRequests(page, "PUT", /\/docs$/);

    await docsInput(page).fill("one update");
    await page.locator("#saveDocsButton").click();
    await saves.reach(1);
    await openView(page, "manager");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    const secondCard = page.locator(".dictionary-manager-card", { hasText: "Second Dictionary" });
    await secondCard.getByRole("button", { name: "设为当前" }).click();
    await expect(secondCard.locator(".current-dictionary-button")).toBeVisible();
    await openView(page, "docs");
    await docsInput(page).fill("two unsaved");

    const answered = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/docs"));
    await saves.pass(0);
    await answered;
    await page.waitForTimeout(200);
    await expect(docsInput(page)).toHaveValue("two unsaved");
    expect(saves.count(), "The old answer starts no save for the other dictionary").toBe(1);
    expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown).toBe("one update");
    expect((await api(app, "GET", `/api/dictionaries/${second.id}`)).docs.markdown).toBe("");
  });

  test.describe("when a save fails", () => {
    test.use({ allowedConsoleErrors: failureErrors });

    test("discarding unconfirmed edits aborts navigation if reading the saved copy fails", async ({ page, app }) => {
      const { input, retry } = await openSavedDraft(page, app, "docs");
      const held = await holdRequests(page, "POST", /\/autosave$/);
      await input.fill("not confirmed");
      await hidePage(page, "pagehide");
      await held.reach(1);
      await held.route(0).abort("failed");
      await expect(retry).toBeVisible();
      const reads = await holdRequests(page, "GET", /\/api\/dictionaries\/[^/]+$/);
      await openView(page, "editor");
      await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
      await reads.reach(1);
      await reads.fail(0);
      await expect(page.locator("#toast")).toContainText("无法读取已保存的文档");
      await expect(input).toBeVisible();
      await expect(input).toHaveValue("not confirmed");
      expect(await promptsOnExit(page)).toBe(true);
      await retry.click();
      await expect(retry).toBeHidden();
      expect(await promptsOnExit(page)).toBe(false);
    });

    test("the draft stays and the next save goes through", async ({ page, app }) => {
      await openView(page, "docs");
      const saves = await holdRequests(page, "PUT", /\/docs$/);
      await docsInput(page).fill("retry me");
      await page.locator("#saveDocsButton").click();
      await saves.reach(1);
      await saves.fail(0);
      await expect(page.locator(".toast")).toContainText("保存结果未确认");
      await expect(docsInput(page)).toHaveValue("retry me");

      await page.locator("#saveDocsButton").click();
      await saves.reach(2);
      await saves.pass(1);
      await expect.poll(async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown).toBe("retry me");
    });
  });
});

test.describe("the corpus save queue", () => {
  test("a new item follows the current one and its group, also after a new draft is discarded", async ({ page, app }) => {
    const ids = await addGroup(app, "alpha", ["a1", "a2"]);
    await reloadApp(page);
    await openCorpus(page);
    const creations = await holdRequests(page, "POST", /\/corpus\/items$/);
    const group = editor(page).getByRole("combobox", { name: "分组（可选）" });

    await card(page, ids.a1).click();
    await page.getByRole("button", { name: "新建语料" }).click();
    await expect(group).toHaveValue("alpha");
    await content(page).fill("discarded when starting the next one");
    await page.getByRole("button", { name: "新建语料" }).click();
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(group).toHaveValue("alpha");
    await expect(content(page)).toHaveValue("");

    // A new draft left behind is dropped with nothing written.
    await content(page).fill("discarded by leaving");
    await openView(page, "docs");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await openCorpus(page);
    await expect(content(page)).toBeHidden();
    expect(creations.count(), "Starting and discarding drafts writes nothing").toBe(0);

    await card(page, ids.a1).click();
    await page.getByRole("button", { name: "新建语料" }).click();
    await page.getByRole("button", { name: "新建语料" }).click();
    await content(page).fill("next sentence");
    await editor(page).getByRole("button", { name: "保存语料" }).click();
    await creations.reach(1);
    expect(creations.body(0).afterItemId).toBe(ids.a1);
    await creations.pass(0);
    await expect.poll(async () => (await groupItems(app, "alpha")).map((item) => item.content))
      .toEqual(["a1 text", "next sentence", "a2 text"]);
  });

  test.describe("when the first save fails", () => {
    test.use({ allowedConsoleErrors: failureErrors });

    test("the retry still creates the item, without an anchor when nothing was selected", async ({ page, app }) => {
      await openCorpus(page);
      const creations = await holdRequests(page, "POST", /\/corpus\/items$/);
      await page.getByRole("button", { name: "新建语料" }).click();
      await content(page).fill("retry this draft");
      await editor(page).getByRole("button", { name: "保存语料" }).click();
      await creations.reach(1);
      await creations.fail(0);
      await expect(page.locator(".toast")).toContainText("保存结果未确认");
      await expect(content(page)).toHaveValue("retry this draft");
      await expect(editor(page).getByRole("button", { name: "删除语料" })).toBeHidden();

      const created = page.waitForResponse((response) => response.request().method() === "POST"
        && /\/corpus\/items$/.test(new URL(response.url()).pathname) && response.ok());
      await editor(page).getByRole("button", { name: "保存语料" }).click();
      await expect(confirmDialog(page)).toContainText("重复创建语料");
      await confirmDialog(page).getByRole("button", { name: "仍要新建" }).click();
      await creations.reach(2);
      expect(creations.body(1)).toEqual({ item: { name: "", group: "", content: "retry this draft" } });
      await creations.pass(1);
      const { item }: CorpusSaveResponse = await (await created).json();
      await expect(card(page, item.id)).toHaveAttribute("aria-current", "true");

      await page.getByRole("button", { name: "新建语料" }).click();
      await content(page).fill("next sentence");
      await editor(page).getByRole("button", { name: "保存语料" }).click();
      await creations.reach(3);
      expect(creations.body(2).afterItemId, "The next new item follows the one just created").toBe(item.id);
      await creations.pass(2);
    });
  });
});

test.describe("with corpus auto-save", () => {
  test.beforeEach(async ({ page, app }) => {
    await putSettings(app, { corpusAutoSave: true });
    await recordSends(page);
  });

  test("exits during a first save share its request, and newer text is saved into the same field", async ({ page }) => {
    await openCorpus(page);
    const creations = await holdRequests(page, "POST", /\/corpus\/items$/);
    await page.getByRole("button", { name: "新建语料" }).click();
    const live = await content(page).elementHandle();
    const start = await sendCount(page);

    await content(page).fill("first snapshot");
    await hidePage(page, "pagehide");
    await hidePage(page, "visibilitychange");
    await creations.reach(1);
    const [create] = await sendsSince(page, start);
    expect(create).toMatchObject({ via: "fetch", method: "POST", keepalive: true, body: { item: { content: "first snapshot" } } });
    expect(await promptsOnExit(page), "A kept-alive first save of the current text needs no prompt").toBe(false);
    await page.waitForTimeout(800);
    expect(creations.count(), "Exit events and the timer share the first save").toBe(1);

    await content(page).fill("typed while creating");
    expect(await promptsOnExit(page), "Newer text needs the server ID to be saved").toBe(true);
    const updated = page.waitForResponse((response) => response.request().method() === "PUT"
      && /\/corpus\/items\/[^/]+$/.test(new URL(response.url()).pathname) && response.ok());
    await creations.pass(0);
    const { item }: CorpusSaveResponse = await (await updated).json();
    expect(item.content).toBe("typed while creating");
    await expect(editor(page).locator(".corpus-form")).toHaveAttribute("data-corpus-item-id", item.id);
    expect(await live.evaluate((node) => node.isConnected && node === document.querySelector("#corpusContentInput")),
      "The first save keeps the field being typed in").toBe(true);
    await expect.poll(() => promptsOnExit(page)).toBe(false);
  });

  test("a rename waits for the hidden save, then blocks the timer and exit saves", async ({ page, app }) => {
    const ids = await addGroup(app, "alpha", ["a1"]);
    await reloadApp(page);
    await openCorpus(page);
    await card(page, ids.a1).click();
    const hidden = await holdRequests(page, "POST", /\/autosave$/);
    await content(page).fill("before rename");
    expect(await exitSequence(page)).toBe(false);
    await hidden.reach(1);
    const receipt = await hidden.route(0).fetch();
    expect(receipt.status()).toBe(200);
    const renames = await holdRequests(page, "POST", /\/groups\/rename$/);
    await corpusList(page).getByRole("button", { name: "“alpha”分组操作" }).click();
    await page.getByRole("menuitem", { name: "重命名分组…" }).click();
    const dialog = page.getByRole("dialog", { name: "重命名分组" });
    await dialog.getByRole("textbox", { name: "分组名称" }).fill("gamma");
    await dialog.getByRole("button", { name: "重命名" }).click();
    await page.waitForTimeout(200);
    expect(renames.count()).toBe(0);
    await hidden.route(0).fulfill({ response: receipt });
    await renames.reach(1);

    // The dialog keeps the page inert, so the text arrives the way a late input event would.
    const start = await sendCount(page);
    await content(page).evaluate((node: TextControl) => {
      node.value = "typed during a rename";
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForTimeout(800);
    expect(await exitSequence(page)).toBe(true);
    expect(await sendsSince(page, start), "Nothing sends the item with its old group").toEqual([]);

    const saved = page.waitForResponse((response) => response.request().method() === "PUT"
      && new URL(response.url()).pathname.endsWith(`/corpus/items/${ids.a1}`) && response.ok());
    await renames.pass(0);
    await saved;
    const stored = await api(app, "GET", corpusPath(app, `/items/${ids.a1}`));
    expect(stored.item).toMatchObject({ group: "gamma", content: "typed during a rename" });
  });

  test("an exit sends an edited item by /autosave and creates a new item by its own request", async ({ page, app }) => {
    await putSettings(app, { corpusAutoSave: true, docsAutoSave: true });
    const ids = await addGroup(app, "story", ["existing"]);
    await reloadApp(page);
    await openCorpus(page);
    await card(page, ids.existing).click();

    let start = await sendCount(page);
    await content(page).fill("edited item");
    await hidePage(page, "pagehide");
    let sent = await sendsSince(page, start);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ via: "fetch", method: "POST", keepalive: true });
    await expect.poll(async () => (await sendsSince(page, start))[0].body).toMatchObject({
      corpusItem: { id: ids.existing, name: "existing", group: "story", content: "edited item" },
    });
    expect(sent[0].path).toBe(`/api/dictionaries/${app.dictionaryId}/autosave`);
    await expect.poll(async () => (await api(app, "GET", corpusPath(app, `/items/${ids.existing}`))).item.content).toBe("edited item");

    await page.getByRole("button", { name: "新建语料" }).click();
    start = await sendCount(page);
    await content(page).fill("new item");
    await hidePage(page, "pagehide");
    sent = await sendsSince(page, start);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ via: "fetch", method: "POST", path: corpusPath(app, "/items"), keepalive: true });
  });

  test("a first save too large to keep alive still prompts", async ({ page, app }) => {
    await openCorpus(page);
    await page.getByRole("button", { name: "新建语料" }).click();
    const start = await sendCount(page);
    await content(page).fill("x".repeat(64 * 1024));
    expect(await promptsOnExit(page)).toBe(true);
    const [create] = await sendsSince(page, start);
    expect(create).toMatchObject({ via: "fetch", method: "POST", keepalive: false });
    expect(create.bytes).toBeGreaterThan(64 * 1024);
    await expect.poll(async () => (await groupItems(app, "")).some((item) => item.content.length === 64 * 1024)).toBe(true);
  });
});

test.describe("on exit", () => {
  test.beforeEach(async ({ page }) => {
    await recordSends(page);
  });

  test("a hidden document is confirmed once and its timer does not replay the save", async ({ page, app }) => {
    await openView(page, "docs");
    const start = await sendCount(page);
    await docsInput(page).fill("edited docs");
    await hidePage(page, "visibilitychange");
    const [post] = await sendsSince(page, start);
    expect(post).toMatchObject({
      via: "fetch", path: `/api/dictionaries/${app.dictionaryId}/autosave`, method: "POST",
      keepalive: true, body: { docs: { markdown: "edited docs" } },
    });
    expect(await promptsOnExit(page), "A covered draft does not prompt").toBe(false);
    await expect.poll(async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown).toBe("edited docs");
    await restorePage(page);
    await page.waitForTimeout(800);
    expect(await promptsOnExit(page)).toBe(false);
    expect(await sendsSince(page, start)).toHaveLength(1);
  });

  for (const refused of [false, true]) {
    test.describe("without keepalive, beacon " + (refused ? "refused" : "queued"), () => {
      test.use({ allowedConsoleErrors: refused ? [/Browser refused the autosave beacon/] : [] });
      test("keeps the draft protected until an explicit save", async ({ page, app }) => {
        await page.addInitScript((refuse) => {
          Reflect.deleteProperty(Request.prototype, "keepalive");
          window.refuseBeacon = refuse;
        }, refused);
        await reloadApp(page);
        await openView(page, "docs");
        const start = await sendCount(page);
        await docsInput(page).fill("beacon draft");
        await hidePage(page, "pagehide");
        await restorePage(page);
        expect(await exitSequence(page)).toBe(true);
        await expect(page.locator("#saveDocsButton")).toBeVisible();
        const sent = await sendsSince(page, start);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ via: "beacon", path: `/api/dictionaries/${app.dictionaryId}/autosave` });
        await expect.poll(async () => (await sendsSince(page, start))[0].body?.docs?.markdown).toBe("beacon draft");
        const read = async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown;
        if (!refused) await expect.poll(read).toBe("beacon draft");
        await docsInput(page).fill("intentional retry");
        await page.locator("#saveDocsButton").click();
        await expect.poll(read).toBe("intentional retry");
        await expect(page.locator("#saveDocsButton")).toBeHidden();
        expect(await promptsOnExit(page)).toBe(false);
      });
    });
  }

  test("without auto-save, unsaved docs, morphology tables and a quick entry draft prompt", async ({ page, app }) => {
    await putSettings(app, { docsAutoSave: false });
    await reloadApp(page);
    await openView(page, "docs");
    const saved = await docsInput(page).inputValue();
    await docsInput(page).fill("edited docs");
    const start = await sendCount(page);
    await hidePage(page, "pagehide");
    expect(await sendsSince(page, start), "Without auto-save the draft stays out of the exit request").toEqual([]);
    expect(await promptsOnExit(page), "Unsaved docs prompt").toBe(true);
    await docsInput(page).fill(saved);
    expect(await promptsOnExit(page)).toBe(false);

    await openView(page, "morphology-tables");
    const view = page.locator("#morphologyTablesView");
    await view.getByRole("radio", { name: "表格" }).click();
    await view.getByRole("textbox", { name: "base·A" }).fill("{}-draft");
    expect(await promptsOnExit(page), "Unsaved morphology tables prompt").toBe(true);
    await view.getByRole("button", { name: "放弃更改" }).click();
    expect(await promptsOnExit(page)).toBe(false);

    // The entry list, where quick entry opens, is on the entry page.
    await openView(page, "editor");
    await page.getByRole("button", { name: "快速录入" }).click();
    await page.getByRole("dialog", { name: "快速录入" }).getByRole("textbox", { name: "词形", exact: true }).fill("draftword");
    expect(await promptsOnExit(page), "A quick entry draft prompts").toBe(true);
  });

  test("the prompt reads the corpus text not yet synced into the draft", async ({ page, app }) => {
    const ids = await addGroup(app, "story", ["existing"]);
    await reloadApp(page);
    await openCorpus(page);
    await card(page, ids.existing).click();
    await content(page).evaluate((node: TextControl) => { node.value = "typed but not synced"; });
    expect(await promptsOnExit(page)).toBe(true);
  });
});
