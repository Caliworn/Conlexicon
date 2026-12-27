import type { ApiRequest, CorpusSaveResponse, DocsSaveResponse } from "../lib/api-contract.mts";
import type { CDPSession, Request } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { type TextControl, api, compositionKey, exitPrompt, holdRequests, loadedCorpusCards, openView, putSettings, reloadApp } from "./support/app.ts";

function compose(cdp: CDPSession, text: string) {
  return cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
}

// Both hiding an inline panel and closing a native modal commit an IME
// candidate. Refocusing afterwards cannot restore a composition in progress.
for (const view of ["morphology-tables", "tags"]) {
  for (const docking of [true, false]) {
    test(view + " keeps IME composition when the panel " + (docking ? "docks" : "collapses"), async ({ page, app }) => {
      const narrow = { width: 320, height: 568 }, wide = { width: 1400, height: 820 };
      const tags = view === "tags";
      const field = page.locator(tags ? "#entryListTagDisplayLimitInput" : '[data-mtp-focus="prop-title"]');
      const openPanel = () => page.locator(tags ? "#tagManagerDisplayToggle" : ".morphology-table-card").first().click();
      await page.setViewportSize(wide);
      await openView(page, view);
      if (docking) await page.setViewportSize(narrow);
      if (!tags || docking) await openPanel();
      await field.selectText();
      const original = await field.inputValue();
      const cdp = await page.context().newCDPSession(page);
      const writes: unknown[] = [];
      page.on("request", request => {
        if (request.method() === "PUT" && request.url().endsWith("/settings")) writes.push(request.postDataJSON());
      });
      const confirmed = tags ? "8" : "汉";
      try {
        await compose(cdp, tags ? "9" : "han");
        await expect(field).toHaveValue(tags ? "9" : "han");
        await page.setViewportSize(docking ? wide : narrow);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await expect(field).toBeFocused();
        await expect(field).toBeInViewport();
        expect(writes).toEqual([]);
        await cdp.send("Input.insertText", { text: confirmed });
      } finally {
        await cdp.detach();
      }
      if (docking) {
        await expect(page.locator("dialog:modal")).toHaveCount(0);
        await expect(field).toBeFocused();
      } else {
        await expect(field).toBeHidden();
        await openPanel();
      }
      await expect(field).toHaveValue(confirmed);
      if (tags) {
        await expect.poll(async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`))
          .settings.entryListTagDisplayLimit).toBe(8);
        expect(writes).toHaveLength(1);
      }
      await field.press("Control+z");
      await expect(field).toHaveValue(original);
      await field.press("Control+y");
      await expect(field).toHaveValue(confirmed);
    });
  }
}

// Chromium's last input can still be marked as composing. Observe both the
// request and the item identity: "Ali" and "A礼仪" can each return one row.
for (const mode of ["commit", "prefix", "cancel"]) {
  test("corpus search follows the end of composition: " + mode, async ({ page, app }) => {
    const prefix = mode === "commit" ? "" : "A";
    const term = mode === "cancel" ? prefix : prefix + "礼仪";
    const url = `/api/dictionaries/${app.dictionaryId}/corpus/items` as const;
    const add = (name: string) => api(app, "POST", url, { item: { name, group: "", content: "sample" } });
    const { item } = await add("A礼仪");
    const { item: other } = await add("Ali");
    await openView(page, "corpus");
    const cards = loadedCorpusCards(page);
    await cards.first().waitFor();
    const field = page.locator("#corpusSearchInput");
    const queries: (string | null)[] = [];
    page.on("request", request => {
      const target = new URL(request.url());
      if (target.pathname === url && target.searchParams.has("q")) queries.push(target.searchParams.get("q"));
    });
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await field.focus();
    if (prefix) {
      await field.fill(prefix);
      await field.press("End");
    }
    const cdp = await page.context().newCDPSession(page);
    try {
      await compose(cdp, "li");
      await page.clock.runFor(500);
      expect.soft(queries).toEqual([]);
      expect(await exitPrompt(page)).toBe(false);
      if (mode === "cancel") await compose(cdp, "");
      else await cdp.send("Input.insertText", { text: "礼仪" });
    } finally {
      await cdp.detach();
    }
    await expect(field).toHaveValue(term);
    await page.clock.runFor(350);
    await page.clock.resume();
    await expect.poll(() => queries).toEqual([term]);
    const ids = mode === "cancel" ? [item.id, other.id] : [item.id];
    await expect.poll(() => cards.evaluateAll(rows => rows.map(row => row.dataset.corpusItemId).sort())).toEqual(ids.sort());
    expect(queries).toEqual([term]);
  });
}

test("a previous result cannot start the next search while the IME is open", async ({ page, app }) => {
  const url = `/api/dictionaries/${app.dictionaryId}/corpus/items` as const;
  const { item: previous } = await api(app, "POST", url, { item: { name: "previous-result", group: "", content: "first" } });
  const { item } = await api(app, "POST", url, { item: { name: "A礼仪", group: "", content: "second" } });
  await openView(page, "corpus");
  const field = page.locator("#corpusSearchInput");
  const cards = loadedCorpusCards(page);
  await cards.first().waitFor();
  const reads = await holdRequests(page, "GET", /\/corpus\/items$/);
  await field.fill("previous-result");
  await reads.reach(1);
  await expect(cards).toHaveCount(0);

  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await field.fill("A");
  await field.press("End");
  const cdp = await page.context().newCDPSession(page);
  try {
    await compose(cdp, "li");
    await reads.pass(0);
    await page.clock.resume();
    await expect(cards.first()).toHaveAttribute("data-corpus-item-id", previous.id);
    await expect(field).toHaveValue("Ali");
    expect(reads.count()).toBe(1);
    await cdp.send("Input.insertText", { text: "礼仪" });
  } finally {
    await cdp.detach();
  }
  await reads.reach(2);
  expect(new URL(reads.route(1).request().url()).searchParams.get("q")).toBe("A礼仪");
  await reads.pass(1);
  await expect(field).toHaveValue("A礼仪");
  await expect(cards.first()).toHaveAttribute("data-corpus-item-id", item.id);
});

test("example search defers the IME pre-edit and reserves Tab for the input method", async ({ page, app }) => {
  const path = `/api/dictionaries/${app.dictionaryId}/corpus/items` as const;
  const { item } = await api(app, "POST", path, { item: { name: "A礼仪", content: "sample" } });
  await page.keyboard.press("Control+Shift+Enter");
  await page.locator("#lemmaInput").fill("A礼仪");
  const row = page.locator("#entryForm .definition-form-card").first();
  await row.locator('[data-optional-definition-field="example"]').click();
  const search = row.locator("[data-example-search]");
  await search.focus();
  expect(await compositionKey(search, "Tab", { keyCode: 229 })).toBe(false);
  expect.soft(await search.inputValue()).toBe("");
  const queries: (string | null)[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === path && request.method() === "GET") queries.push(url.searchParams.get("q"));
  });
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await search.fill("A");
  await search.press("End");
  const cdp = await page.context().newCDPSession(page);
  try {
    await compose(cdp, "li");
    await page.clock.runFor(450);
    expect.soft(queries).toEqual([]);
    await cdp.send("Input.insertText", { text: "礼仪" });
  } finally {
    await cdp.detach();
  }
  await page.clock.runFor(350);
  await page.clock.resume();
  const result = row.locator('[data-action="link-example"]');
  await expect(result).toHaveAttribute("data-item-id", item.id);
  expect(queries).toEqual(["A礼仪"]);
  await search.fill("");
  await search.press("Tab");
  await expect(search).toHaveValue("A礼仪");
  await expect(search).toBeFocused();
  await expect(result).toHaveAttribute("data-item-id", item.id);
  await search.press("Tab");
  await expect(result).toBeFocused();
});

for (const view of ["docs", "corpus"]) {
  test(view + " waits for the committed IME text before saving or creating an item", async ({ page, app }) => {
    const docs = view === "docs";
    if (!docs) {
      await putSettings(app, { corpusAutoSave: true });
      await reloadApp(page);
    }
    await openView(page, view);
    if (!docs) await page.locator("#newCorpusItemButton").click();
    const input = page.locator(docs ? "#docsMarkdownInput" : "#corpusContentInput");
    const initial = await input.inputValue();
    const writes: unknown[] = [];
    const saves = (request: Request) => ["POST", "PUT"].includes(request.method())
      && /\/(docs|autosave|corpus\/items(?:\/[^/]+)?)$/.test(new URL(request.url()).pathname);
    page.on("request", request => {
      if (saves(request)) writes.push(request.postDataJSON());
    });
    await input.focus();
    await input.press("Control+End");
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    const cdp = await page.context().newCDPSession(page);
    try {
      await compose(cdp, "ci");
      await page.clock.runFor(950);
      expect.soft(await exitPrompt(page)).toBe(true);
      await compose(cdp, "");
      await page.clock.runFor(950);
      await expect(input).toHaveValue(initial);
      expect.soft(writes).toEqual([]);
      expect.soft(await exitPrompt(page)).toBe(false);

      await compose(cdp, "ci");
      await cdp.send("Input.insertText", { text: "词" });
    } finally {
      await cdp.detach();
    }
    const response = page.waitForResponse(item => saves(item.request()));
    await page.clock.runFor(950);
    await page.clock.resume();
    const saved: DocsSaveResponse | CorpusSaveResponse = await (await response).json();
    expect(writes).toHaveLength(1);
    expect("docs" in saved).toBe(docs);
    expect("docs" in saved ? saved.docs.markdown : saved.item.content).toBe(initial + "词");
    await expect(input).toBeFocused();
    expect(await input.evaluate((node: TextControl) => node.selectionStart)).toBe(initial.length + 1);
    await input.press("Control+z");
    await expect(input).toHaveValue(initial);
  });
}

test("a first corpus receipt adopts the ID without committing an unfinished name", async ({ page, app }) => {
  await putSettings(app, { corpusAutoSave: true });
  await reloadApp(page);
  await openView(page, "corpus");
  const creates = await holdRequests(page, "POST", /\/corpus\/items$/);
  const updates = await holdRequests<ApiRequest<"PUT /api/dictionaries/:id/corpus/items/:itemId">["body"]>(page, "PUT", /\/corpus\/items\/[^/]+$/);
  await page.locator("#newCorpusItemButton").click();
  const field = page.locator('.corpus-form [data-field="name"]');
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await page.locator("#corpusContentInput").fill("confirmed before composition");
  await field.fill("A");
  await field.press("End");
  const cdp = await page.context().newCDPSession(page);
  try {
    await compose(cdp, "ci");
    expect(await exitPrompt(page)).toBe(true);
    await creates.reach(1);
    expect(creates.body(0).item).toMatchObject({ name: "A", content: "confirmed before composition" });
    const response = await creates.route(0).fetch();
    const { item }: CorpusSaveResponse = await response.json();
    await creates.route(0).fulfill({ response });
    await expect(page.locator(".corpus-form")).toHaveAttribute("data-corpus-item-id", item.id);
    await page.clock.runFor(950);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Aci");
    expect(updates.count()).toBe(0);
    expect(await exitPrompt(page)).toBe(true);
    await cdp.send("Input.insertText", { text: "词" });
    await page.clock.runFor(950);
    await page.clock.resume();
    await updates.reach(1);
    expect(new URL(updates.route(0).request().url()).pathname).toBe("/api/dictionaries/" + app.dictionaryId + "/corpus/items/" + item.id);
    expect(updates.body(0).item.name).toBe("A词");
    const update = page.waitForResponse(item => item.request().method() === "PUT" && item.url() === updates.route(0).request().url());
    await updates.pass(0);
    const updated: CorpusSaveResponse = await (await update).json();
    expect(updated.item.name).toBe("A词");
    expect(await exitPrompt(page)).toBe(false);
    expect(creates.count()).toBe(1);
  } finally {
    await cdp.detach();
  }
});

for (const [view, selector] of [
  ["quick", "#quickEntryFields textarea"],
  ["manager", "#dictionaryNameInput"],
  ["ipa", "#ipaVowelsInput"],
]) {
  test("unfinished " + view + " composition protects reload until cancelled", async ({ page }) => {
    if (view === "quick") await page.keyboard.press("Control+Enter");
    else await openView(page, view);
    const field = page.locator(selector).first();
    await field.click();
    await field.press("End");
    const initial = await field.inputValue();
    expect(await exitPrompt(page)).toBe(false);
    const cdp = await page.context().newCDPSession(page);
    try {
      await compose(cdp, "han");
      await expect(field).toHaveValue(initial + "han");
      expect.soft(await exitPrompt(page)).toBe(true);
      await compose(cdp, "");
      await expect(field).toHaveValue(initial);
      expect(await exitPrompt(page)).toBe(false);
      await compose(cdp, "han");
      await cdp.send("Input.insertText", { text: "汉" });
      await expect(field).toHaveValue(initial + "汉");
      expect(await exitPrompt(page)).toBe(true);
      await field.press("Control+z");
      await expect(field).toHaveValue(initial);
      expect(await exitPrompt(page)).toBe(false);
      await compose(cdp, "汉");
      await expect(field).toHaveValue(initial + "汉");
    } finally {
      await cdp.detach();
    }
    let asked = false;
    page.once("dialog", async dialog => {
      asked = dialog.type() === "beforeunload";
      await dialog.accept();
    });
    await page.reload();
    expect(asked).toBe(true);
  });
}

test("the IPA sandbox has no draft to save while composing", async ({ page }) => {
  await openView(page, "ipa");
  await page.locator("#ipaSandboxInput").click();
  const cdp = await page.context().newCDPSession(page);
  try {
    await compose(cdp, "汉");
    expect(await exitPrompt(page)).toBe(false);
  } finally {
    await cdp.detach();
  }
});
