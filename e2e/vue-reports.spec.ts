// An import can replace every row while keeping both dictionary ID and
// updatedAt. Exercise the real overwrite prompt and delayed HTTP responses.
import { required } from "../scripts/test-assertions.mts";
import type { ApiRequest, DictionaryExport, EntryDetail, EntryWriteResponse, IssueWindow, QualityReportQuery } from "../lib/api-contract.mts";
import type { Page, Response, Route } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, compositionKey, openView, reloadApp, replaceFixture } from "./support/app.ts";

const summary = (page: Page) => page.locator("#analysisView .analysis-overview-primary strong").first();
const issues = (page: Page) => page.locator("#qualityView .analysis-issue button[data-entry-id]");
// The combination fixture also imports uncoloured tags from older exports.
type Replacement = Omit<DictionaryExport, "tagRegistry"> & {
  tagRegistry: (Partial<DictionaryExport["tagRegistry"][number]> & { tag: string })[];
};
async function replace(page: Page, app: TestServer, edit: (snapshot: Replacement) => void) {
  const snapshot = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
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
  const id = await dataAttribute(issues(page).first(), "data-entry-id");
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
  const held: Route[] = [];
  await page.route(/\/quality\/query$/, async route => {
    const body: QualityReportQuery = route.request().postDataJSON();
    if (body.view?.itemKind !== "issue") return route.continue();
    held.push(route);
  });
  await openView(page, "quality");
  await expect.poll(() => held.length).toBe(1);
  const old = await held[0].fetch();
  const initial: IssueWindow = await old.json();
  const entry = required(initial.items.find(row => row.entry)?.entry);
  await replace(page, app, dictionary => {
    required(dictionary.entries.find(item => item.id === entry.id)).lemma = "afterimport";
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
  const { item } = await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/corpus/items`, {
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
    const windows: { response: Response; cursor?: string }[] = [];
    page.on("response", response => {
      if (!response.url().endsWith("/quality/query")) return;
      const body: QualityReportQuery = response.request().postDataJSON();
      if (body.view?.itemKind === "issue") windows.push({ response, cursor: required(body.page).cursor });
    });
    await openView(page, "quality");
    const rows = page.locator("#qualityView .analysis-issue");
    await expect(rows).toHaveCount(200);
    const first: IssueWindow = await windows[0].response.json();
    expect(first.pageInfo.total).toBeGreaterThan(200);
    const id = required(first.items.find(row => row.issue.code === "missing_ipa")?.entry).id;
    const path = `/api/dictionaries/${app.dictionaryId}/entries/${id}` as const;
    const detail = await api(app, "GET", path);
    await api(app, "PUT", path, { ...detail, pronunciation: "fix" });
    const more = page.locator("#qualityView [data-quality-issues-more]");
    await more.click();
    await expect.poll(() => windows.length).toBe(3);
    expect(windows[1].response.status()).toBe(409);
    expect(windows[1].cursor).toBe(first.pageInfo.nextCursor);
    expect(windows[2].cursor).toBe("");
    const updated: IssueWindow = await windows[2].response.json();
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

const mainTab = (page: Page, id: string) => page.locator(`#analysisView [data-analysis-page="${id}"]`);
const subTab = (page: Page, id: string) => page.locator(`#analysisView [data-analysis-subpage="${id}"]`);
const headings = (page: Page) => page.locator("#analysisView .analysis-card-header h3");
const analytics = /\/analysis\/(?:features\/)?query$/;

test("all analytics categories use eight reads, including the count shared with same-title templates", async ({ page }) => {
  const reads: ApiRequest<"POST /api/dictionaries/:id/analysis/query" | "POST /api/dictionaries/:id/analysis/features/query">["body"][] = [];
  page.on("request", request => {
    if (analytics.test(request.url())) reads.push(request.postDataJSON());
  });
  await openView(page, "analysis");
  await expect(summary(page)).toHaveText("60");
  await mainTab(page, "overview").press("ArrowRight");
  await expect(mainTab(page, "entries")).toBeFocused();
  await expect(headings(page)).toHaveText(["词性分布", "词性组合", "其他标签分布", "标签集合分布"]);
  await subTab(page, "tags").press("ArrowRight");
  await expect(subTab(page, "forms")).toBeFocused();
  await expect(subTab(page, "tags")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(headings(page)).toHaveCount(4);
  await expect(headings(page).first()).toHaveText("词长分布");
  await subTab(page, "roots").click();
  await expect(headings(page)).toHaveText(["词根家族（按衍生词数）"]);
  await mainTab(page, "ipa").click();
  await expect(headings(page)).toHaveText(["音节数分布", "IPA 覆盖"]);
  await subTab(page, "units").click();
  await expect(headings(page)).toHaveText(["IPA 音位频率（次数 / 词条）", "IPA 首音分布", "IPA 尾音分布"]);
  await subTab(page, "mismatches").click();
  await expect(headings(page)).toHaveText(["自动生成检查"]);
  await expect(page.locator("#analysisPanel .analysis-fact-list dd")).toHaveCount(5);
  await mainTab(page, "activity").click();
  await expect(headings(page)).toHaveText(["编辑词条（按日期）"]);
  await subTab(page, "created").click();
  await expect(headings(page)).toHaveText(["新增词条（按日期）"]);
  await mainTab(page, "morphology").click();
  await expect(headings(page)).toHaveText(["模板分配", "分配模式", "形态表使用"]);
  await subTab(page, "overrides").click();
  await expect(headings(page)).toHaveText(["覆写总览", "覆写词条（按单元格数）", "覆写词条（按表格）"]);
  await subTab(page, "usage").click();
  const links = page.locator("#analysisPanel [data-morphology-template-table]");
  await expect(links).toHaveCount(7);
  const target = await dataAttribute(links.nth(4), "data-morphology-template-table");
  await links.nth(4).click();
  await expect(page.locator("#morphologyTablesView .morphology-table-card.is-selected")).toHaveAttribute("data-table-id", target);
  await openView(page, "analysis");
  await expect(subTab(page, "usage")).toHaveAttribute("aria-selected", "true");
  expect(reads).toHaveLength(8);
  expect(reads.filter(request => request.source?.type === "morphologyAnalysis")).toHaveLength(1);
});

test("IPA unit counts and drill-down agree across explicit syllable boundaries", async ({ page, app }) => {
  await replaceFixture(page, app, {
    id: app.dictionaryId, name: "IPA",
    settings: { ipa: { syllable: { vowels: ["a", "i", "ai"] } } },
    entries: [
      { id: "split", lemma: "split", pronunciation: "/a.i/" },
      { id: "intact", lemma: "intact", pronunciation: "/ai/" },
    ],
  });
  await openView(page, "analysis");
  await mainTab(page, "ipa").click();
  await subTab(page, "units").click();
  const units = page.locator("#analysisPanel .analysis-bars").first();
  for (const [unit, id] of [["a", "split"], ["ai", "intact"]]) {
    const button = units.getByRole("button", { name: unit, exact: true });
    const row = units.locator(".analysis-bar-row").filter({ has: page.getByRole("button", { name: unit, exact: true }) });
    await expect(row.locator("strong")).toHaveText(/1\s*\/\s*1/);
    await button.click();
    await expect(page.locator("#entryListStatusCount")).toHaveText("1 条");
    await expect(page.locator("#entryList .entry-card[data-entry-id]")).toHaveAttribute("data-entry-id", id);
    if (id === "split") await openView(page, "analysis");
  }
});

test("returning a slow IPA result preserves the focused tab and keyboard-accessible facts", async ({ page }) => {
  await openView(page, "analysis");
  await expect(summary(page)).toHaveText("60");
  const held: Route[] = [];
  await page.route(/\/analysis\/features\/query$/, async route => {
    const body: ApiRequest<"POST /api/dictionaries/:id/analysis/features/query">["body"] = route.request().postDataJSON();
    if (body.source.type === "ipaDistribution") held.push(route);
    else await route.continue();
  });
  await mainTab(page, "ipa").click();
  await expect.poll(() => held.length).toBe(1);
  const response = await held[0].fetch();
  await subTab(page, "units").click();
  await subTab(page, "units").press("ArrowRight");
  await expect(subTab(page, "mismatches")).toBeFocused();
  await held[0].fulfill({ response });
  await expect(headings(page).last()).toHaveText("IPA 尾音分布");
  await expect(subTab(page, "mismatches")).toBeFocused();
  await page.keyboard.press("Enter");
  const fact = page.locator("#analysisPanel .analysis-fact-list [data-active-filter-id]").first();
  await expect(fact).toBeVisible();
  const count = await fact.locator("dd").textContent();
  const label = required(await fact.locator("dt").textContent());
  expect(await compositionKey(fact, " ", { keyCode: 229 })).toBe(false);
  await expect(fact).toBeVisible();
  await fact.press("Space");
  await expect(page.locator("#activeFilterLabel")).toContainText(label);
  await expect(page.locator("#entryListStatusCount")).toHaveText(count + " 条");
  await openView(page, "analysis");
  await subTab(page, "distribution").click();
  await expect(headings(page).first()).toHaveText("音节数分布");
  expect(held).toHaveLength(1);
});

test.describe("analysis failures", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 503 POST .*\/analysis\/query$|^Error: report offline\b/] });
  test("a failed overview retries only on request, with no background locale retry", async ({ page }) => {
    let calls = 0;
    await page.route(/\/analysis\/query$/, async route => {
      if (++calls === 1) await route.fulfill({ status: 503, json: { error: { message: "report offline" } } });
      else await route.continue();
    });
    await openView(page, "analysis");
    const retry = page.locator("#analysisView [data-analysis-retry=overview]");
    await expect(retry).toHaveText("重试");
    await page.locator("#languageToggleButton").click();
    await expect(retry).toHaveText("Retry");
    await openView(page, "editor");
    await openView(page, "analysis");
    await expect(retry).toHaveText("Retry");
    expect(calls).toBe(1);
    await retry.click();
    await expect(summary(page)).toHaveText("60");
    expect(calls).toBe(2);
  });
});

test("empty reports have no active filters on zeroes and no invalid ratios", async ({ page, app }) => {
  await replace(page, app, snapshot => { snapshot.entries = []; });
  await openView(page, "analysis");
  await expect(summary(page)).toHaveText("0");
  const panel = page.locator("#analysisPanel");
  await expect(panel.locator("[data-active-filter-id]")).toHaveCount(0);
  await expect(panel).not.toContainText(/NaN|Infinity|undefined/);
  await mainTab(page, "ipa").click();
  await expect(panel).toContainText("0/0");
  await expect(panel.locator("[data-active-filter-id]")).toHaveCount(0);
  await mainTab(page, "entries").click();
  await expect(panel).toContainText("暂无组合");
  await subTab(page, "roots").click();
  await expect(panel).toContainText("暂无衍生关系");
});

test.describe("analysis combination limits", () => {
  test.use({ entryCount: 120 });
  test("part and tag combinations reveal distinct windows and an exact set filters a single stored row", async ({ page, app }) => {
    await replace(page, app, snapshot => {
      const pairs: [string, string][] = [];
      for (let i = 0; i < 17; i++) {
        snapshot.tagRegistry.push({ tag: "p" + i, partOfSpeech: true, displayLabel: "" });
        for (let j = 0; j < i; j++) pairs.push(["p" + i, "p" + j]);
      }
      snapshot.entries.forEach((entry, index) => {
        entry.tags = [...pairs[index], "category" + index];
      });
    });
    let requests = 0;
    page.on("request", request => { if (analytics.test(request.url())) requests++; });
    await openView(page, "analysis");
    await expect(summary(page)).toHaveText("120");
    await mainTab(page, "entries").click();
    const card = page.locator("#analysisPanel .analysis-tag-set-card");
    const parts = card.first().locator(".analysis-tag-set-row");
    const tags = card.last().locator(".analysis-tag-set-row");
    await expect(parts).toHaveCount(100);
    await expect(tags).toHaveCount(100);
    await page.locator("[data-analysis-tag-sets-more]").click();
    await expect(tags).toHaveCount(120);
    await expect(parts).toHaveCount(100);
    await page.locator("[data-analysis-part-sets-more]").click();
    await expect(parts).toHaveCount(120);
    await expect(tags).toHaveCount(120);
    const last = tags.last();
    const tag = required(await last.locator(".analysis-tag-set-chip").filter({ hasText: "category" }).textContent());
    await last.click();
    await expect(page.locator("#activeFilterLabel")).toContainText(tag.trim());
    await expect(page.locator("#entryListStatusCount")).toHaveText("1 条");
    const selected = await dataAttribute(page.locator("#entryList .entry-card[data-entry-id]").first(), "data-entry-id");
    const entry = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries/${selected}`);
    expect(entry.tags).toContain(tag.trim());
    await openView(page, "analysis");
    await expect(tags).toHaveCount(120);
    expect(requests).toBe(2);
  });
});

test.describe("analysis after an unconfirmed entry write", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 POST .*\/entries$/] });
  test("a committed quick entry without a receipt invalidates both reports but preserves their destinations", async ({ page, app }) => {
    await openView(page, "quality");
    await expect(issues(page).first()).toBeVisible();
    await openView(page, "analysis");
    await expect(summary(page)).toHaveText("60");
    await openView(page, "editor");
    await page.keyboard.press("Control+Enter");
    const writes: EntryDetail[] = [];
    await page.route(url => url.pathname.endsWith("/entries"), async route => {
      if (route.request().method() !== "POST") return route.continue();
      const saved = await route.fetch();
      expect(saved.status()).toBe(201);
      const receipt: EntryWriteResponse = await saved.json();
      writes.push(receipt.entry);
      await route.fulfill({ status: 500, json: { error: { code: "missing_reply", message: "no receipt" } } });
    });
    const field = page.locator("#quickEntryPanel").getByRole("textbox", { name: "词形", exact: true });
    await field.fill("aaamissingipa");
    await page.keyboard.press("Control+s");
    await expect(page.locator("#quickEntryMessage")).toContainText("保存结果未确认");
    await expect(field).toHaveValue("aaamissingipa");
    expect(writes).toHaveLength(1);
    const { id } = writes[0];
    const stored = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries/${id}`);
    expect(stored.pronunciation).toBe("");
    await page.keyboard.press("Escape");
    await page.locator("#confirmDialog").getByRole("button", { name: "放弃更改" }).click();
    await openView(page, "analysis");
    await expect.soft(summary(page)).toHaveText("61");
    await openView(page, "quality");
    await expect(issues(page).filter({ hasText: stored.lemma }).first()).toBeVisible();
    expect(writes).toHaveLength(1);
  });
});
