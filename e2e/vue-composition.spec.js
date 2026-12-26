const { test, expect } = require("./support/fixtures");
const { api, exitPrompt, holdRequests, loadedCorpusCards, openView } = require("./support/app");

function compose(cdp, text) {
  return cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
}

// Chromium's last input can still be marked as composing. Observe both the
// request and the item identity: "Ali" and "A礼仪" can each return one row.
for (const mode of ["commit", "prefix", "cancel"]) {
  test("corpus search follows the end of composition: " + mode, async ({ page, app }) => {
    const prefix = mode === "commit" ? "" : "A";
    const term = mode === "cancel" ? prefix : prefix + "礼仪";
    const url = "/api/dictionaries/" + app.dictionaryId + "/corpus/items";
    const add = name => api(app, "POST", url, { item: { name, group: "", content: "sample" } });
    const { item } = await add("A礼仪");
    const { item: other } = await add("Ali");
    await openView(page, "corpus");
    const cards = loadedCorpusCards(page);
    await cards.first().waitFor();
    const field = page.locator("#corpusSearchInput");
    const queries = [];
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
  const url = "/api/dictionaries/" + app.dictionaryId + "/corpus/items";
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
