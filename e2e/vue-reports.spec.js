// An import can replace every row while keeping both dictionary ID and
// updatedAt. Exercise the real overwrite prompt and delayed HTTP responses.
const { test, expect } = require("./support/fixtures");
const { api, openView, reloadApp } = require("./support/app");

const summary = page => page.locator("#analysisView .analysis-overview-primary strong").first();
const issues = page => page.locator("#qualityView .analysis-issue button[data-entry-id]");
async function replace(page, app, edit) {
  const snapshot = await api(app, "GET", "/api/export?dictionaryId=" + app.dictionaryId);
  edit(snapshot);
  await openView(page, "manager");
  await page.locator("#importInput").setInputFiles({
    name: "replacement.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(snapshot)),
  });
  await page.getByRole("button", { name: "导入并覆盖" }).click();
  await expect(page.locator(".toast").filter({ hasText: "数据已导入" })).toBeVisible();
  expect((await api(app, "GET", "/api/state")).dictionaries[0]).toMatchObject({
    id: snapshot.id, updatedAt: snapshot.updatedAt, summary: { entryCount: snapshot.entries.length },
  });
}

test("a same-version import retires the cached overview and the cached quality window", async ({ page, app }) => {
  await openView(page, "quality");
  await expect(issues(page).first()).toBeVisible();
  const id = await issues(page).first().getAttribute("data-entry-id");
  await openView(page, "analysis");
  await expect(summary(page)).toHaveText("60");
  await replace(page, app, dictionary => {
    dictionary.entries = dictionary.entries.filter(entry => entry.id !== id);
    for (const entry of dictionary.entries) {
      entry.etymology.sources = entry.etymology.sources.filter(source => source.entryId !== id);
    }
  });
  await openView(page, "analysis");
  await expect(summary(page)).toHaveText("59");
  await openView(page, "quality");
  await expect(issues(page).first()).toBeVisible();
  await expect(page.locator('#qualityView [data-entry-id="' + id + '"]')).toHaveCount(0);
});

test("in-flight dictionary issues are not reusable after a same-version import", async ({ page, app }) => {
  const held = [];
  await page.route(/\/quality\/query$/, async route => {
    const body = route.request().postDataJSON();
    if (body.view?.itemKind !== "issue") return route.continue();
    held.push(route);
  });
  await openView(page, "quality");
  await expect.poll(() => held.length).toBe(1);
  const old = await held[0].fetch();
  const { entry } = (await old.json()).items.find(row => row.entry);
  await replace(page, app, dictionary => {
    dictionary.entries.find(item => item.id === entry.id).lemma = "afterimport";
  });
  await openView(page, "quality");
  await expect.poll(() => held.length).toBe(2);
  await held[1].continue();
  await expect(issues(page).first()).toBeVisible();
  const link = page.locator('#qualityView button[data-entry-id="' + entry.id + '"]').first();
  await expect(link).toHaveText("afterimport");
  await held[0].fulfill({ response: old });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(link).toHaveText("afterimport");
  await link.click();
  await expect(page.locator("#displayLemma")).toHaveText("afterimport");
});

test("quality corpus categories and a narrow dropdown lead to the right stored item", async ({ page, app }) => {
  const { item } = await api(app, "POST", "/api/dictionaries/" + app.dictionaryId + "/corpus/items", {
    item: { name: "Bad alignment", group: "test", content: "\\gla one two //\n\\glb ONE //\n\\glft words //" },
  });
  await reloadApp(page);
  await openView(page, "quality");
  const quality = page.locator("#qualityView");
  await quality.locator("[data-quality-source=corpus]").click();
  const tab = quality.locator("[data-quality-subpage=corpus-alignment]");
  await expect(tab).toContainText("1 条语料");
  await page.setViewportSize({ width: 375, height: 610 });
  const select = quality.locator("select[data-quality-category]");
  await select.selectOption("corpus-alignment");
  await expect(select).toHaveValue("corpus-alignment");
  const link = quality.locator('[data-corpus-quality-item="' + item.id + '"]');
  await expect(link).toHaveText("Bad alignment");
  await expect(quality.locator(".analysis-issue").filter({ has: page.locator('[data-corpus-quality-item="' + item.id + '"]') })).toContainText("Gloss 对齐数量不一致");
  await link.click();
  await expect(page.locator("#corpusView")).toHaveClass(/\bactive\b/);
  await expect(page.locator("#corpusContentInput")).toHaveValue(item.content);
});

test.describe("quality issue windows", () => {
  test.use({ entryCount: 2200, allowedConsoleErrors: [/^HTTP 409 POST .*\/quality\/query$/] });
  test("a real stale cursor rebuilds the issue window and its affected-entry count", async ({ page, app }) => {
    const windows = [];
    page.on("response", response => {
      if (!response.url().endsWith("/quality/query")) return;
      const body = response.request().postDataJSON();
      if (body.view?.itemKind === "issue") windows.push({ response, cursor: body.page.cursor });
    });
    await openView(page, "quality");
    const rows = page.locator("#qualityView .analysis-issue");
    await expect(rows).toHaveCount(200);
    const first = await windows[0].response.json();
    expect(first.pageInfo.total).toBeGreaterThan(200);
    const id = first.items.find(row => row.issue.code === "missing_ipa").entry.id;
    const path = "/api/dictionaries/" + app.dictionaryId + "/entries/" + id;
    const detail = await api(app, "GET", path);
    await api(app, "PUT", path, { ...detail, pronunciation: "fix" });
    const more = page.locator("#qualityView [data-quality-issues-more]");
    await more.click();
    await expect.poll(() => windows.length).toBe(3);
    expect(windows[1].response.status()).toBe(409);
    expect(windows[1].cursor).toBe(first.pageInfo.nextCursor);
    expect(windows[2].cursor).toBe("");
    const updated = await windows[2].response.json();
    const count = page.locator('#qualityView [data-quality-source=dictionary] .view-header-switch-count');
    await expect(count).toContainText(updated.summary.affectedEntryCount + " 个词条");
    await expect(rows).toHaveCount(200);
    expect(updated.pageInfo.total).toBeLessThan(first.pageInfo.total);
    expect(await rows.evaluateAll(items => items.map(row => row.dataset.entryId || ""))).toEqual(updated.items.map(row => row.entry?.id || ""));
    await more.click();
    await expect(rows).toHaveCount(Math.min(updated.pageInfo.total, 400));
    expect(windows[3].cursor).toBe(updated.pageInfo.nextCursor);
    expect(windows).toHaveLength(4);
  });
});
