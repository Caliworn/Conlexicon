// Searching, filtering, sorting and root mode in the entry list. The list renders only the
// rows in view, so totals are read from its status line; expected totals come from the API.
import type { NewEntry } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { api, reloadApp } from "./support/app.ts";

const entryCards = (page: Page) => page.locator("#entryList .entry-card");
const listCount = (page: Page) => page.locator("#entryListStatusCount");
const shownLemmas = (page: Page) => entryCards(page).locator(".entry-card-header strong").allTextContents();
const filterMenu = (page: Page) => page.getByRole("dialog", { name: "筛选词条" });
const searchSettings = (page: Page) => page.getByRole("dialog", { name: "当前搜索设置" });

function createEntry(app: TestServer, entry: NewEntry) {
  return api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
    entry: { pronunciation: "", tags: [], definitions: [], ...entry },
  });
}

async function entryTotal(app: TestServer, query: { part: string }) {
  const params = new URLSearchParams({ limit: "1", ...query });
  const result = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries?${params}`);
  return result.pageInfo.total;
}

async function expectCount(page: Page, pattern: RegExp) {
  await expect(listCount(page)).toHaveText(pattern);
  await expect(listCount(page)).not.toHaveAttribute("data-stale");
}

async function search(page: Page, text: string) {
  await page.locator("#searchInput").fill(text);
}

test.describe("search", () => {
  test.beforeEach(async ({ page, app }) => {
    await createEntry(app, { lemma: "plinthword", definitions: [{ meaning: "a lonely gloss", tags: [], examples: [] }] });
    await createEntry(app, { lemma: "otherword", definitions: [{ meaning: "plinthword in a gloss", tags: [], examples: [] }] });
    await reloadApp(page);
  });

  test("a search narrows the list, and clearing it restores the list", async ({ page }) => {
    await page.keyboard.press("Control+k");
    await expect(page.locator("#searchInput")).toBeFocused();
    await page.keyboard.type("plinthword");
    await expectCount(page, /^2 条结果$/);
    expect((await shownLemmas(page)).sort()).toEqual(["otherword", "plinthword"]);
    await expect(entryCards(page).locator("mark").first()).toHaveText("plinthword");

    await page.getByRole("button", { name: "清空搜索" }).click();
    await expect(page.locator("#searchInput")).toHaveValue("");
    await expect(page.locator("#entryListStatus")).toBeHidden();
  });

  test("a field left out of the search stops matching until the defaults are restored", async ({ page }) => {
    await search(page, "plinthword");
    await expectCount(page, /^2 条结果$/);

    await page.locator("#entrySearchConfigButton").click();
    await searchSettings(page).getByRole("checkbox", { name: "释义: 参与搜索" }).uncheck();
    await expectCount(page, /^1 条结果$/);
    expect(await shownLemmas(page)).toEqual(["plinthword"]);

    await searchSettings(page).getByRole("button", { name: "恢复词典默认值" }).click();
    await expect(searchSettings(page).getByRole("checkbox", { name: "释义: 参与搜索" })).toBeChecked();
    await expectCount(page, /^2 条结果$/);
  });
});

test.describe("filter", () => {
  test("a part of speech filter shows the entries with that part, and cancel keeps the list", async ({ page, app }) => {
    const nouns = await entryTotal(app, { part: "n" });
    expect(nouns).toBeGreaterThan(0);

    await page.getByRole("button", { name: "筛选词条" }).click();
    await filterMenu(page).getByRole("radio", { name: "noun", exact: true }).click();
    await filterMenu(page).getByRole("button", { name: "取消" }).click();
    await expect(filterMenu(page)).toBeHidden();
    await expect(page.locator("#entryListStatus")).toBeHidden();

    await page.getByRole("button", { name: "筛选词条" }).click();
    await expect(filterMenu(page).getByRole("radio", { name: "不限" })).toHaveAttribute("aria-checked", "true");
    await filterMenu(page).getByRole("radio", { name: "noun", exact: true }).click();
    await filterMenu(page).getByRole("button", { name: "应用" }).click();
    await expectCount(page, new RegExp(`(^|\\D)${nouns}(\\D|$)`));
    await expect(entryCards(page)).toHaveCount(nouns);

    await page.getByRole("button", { name: "筛选词条" }).click();
    await filterMenu(page).getByRole("radio", { name: "无词性" }).click();
    await filterMenu(page).getByRole("button", { name: "应用" }).click();
    const untagged = await entryTotal(app, { part: "__conlexicon_no_part__" });
    await expectCount(page, new RegExp(`(^|\\D)${untagged}(\\D|$)`));

    await page.getByRole("button", { name: "筛选词条" }).click();
    await filterMenu(page).getByRole("button", { name: "重置" }).click();
    await filterMenu(page).getByRole("button", { name: "应用" }).click();
    await expect(page.locator("#entryListStatus")).toBeHidden();
  });
});

test("the sort menu orders the list by word form in either direction", async ({ page, app }) => {
  for (const lemma of ["sortcase-b", "sortcase-c", "sortcase-a"]) await createEntry(app, { lemma });
  await reloadApp(page);
  await search(page, "sortcase");
  await expectCount(page, /^3 条结果$/);
  expect(await shownLemmas(page)).toEqual(["sortcase-a", "sortcase-b", "sortcase-c"]);

  await page.locator("#entrySortButton").click();
  await page.getByRole("menuitemradio", { name: "Z → A" }).click();
  await expect.poll(() => shownLemmas(page)).toEqual(["sortcase-c", "sortcase-b", "sortcase-a"]);
});

test("root mode groups derived entries under their root", async ({ page, app }) => {
  const { entry: root } = await createEntry(app, {
    lemma: "rootparentqx",
    definitions: [{ meaning: "rootonlygloss", tags: [], examples: [] }],
  });
  await createEntry(app, {
    lemma: "rootchildqx",
    etymology: { sources: [{ entryId: root.id, text: root.lemma }], description: "" },
  });
  await reloadApp(page);

  const toggle = page.getByRole("button", { name: "词根模式" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expectCount(page, /^\d+ 个词根组$/);

  // Only the root matches, so its derived entry stays folded until the group is opened.
  await search(page, "rootonlygloss");
  await expectCount(page, /^命中 1 个词根组$/);
  const group = page.locator("#entryList .root-entry-group").filter({ hasText: "rootparentqx" });
  const child = page.locator("#entryList .derived-entry-row").filter({ hasText: "rootchildqx" });
  await expect(child).toHaveCount(0);
  await group.getByRole("button", { name: "展开 1 个衍生词" }).click();
  await expect(child).toBeVisible();
  await group.getByRole("button", { name: "收起 1 个衍生词" }).click();
  await expect(child).toHaveCount(0);

  // A matching derived entry shows under its root without opening the group.
  await search(page, "rootchildqx");
  await expectCount(page, /^命中 1 个词根组$/);
  await expect(group).toBeVisible();
  await expect(child).toBeVisible();
  await child.click();
  await expect(page.locator("#displayLemma")).toHaveText("rootchildqx");

  await page.getByRole("button", { name: "清空搜索" }).click();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#entryListStatus")).toBeHidden();
});
