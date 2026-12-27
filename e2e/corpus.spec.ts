// The corpus page: items in ordered groups, saved by hand in a new dictionary
// (README, "语料库"). Order, groups and links are read back through the API. The corpus
// auto-save is covered in autosave.spec.ts.
import type { CorpusSaveResponse } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { corpusPath, groupItems, dataAttribute, api, compositionKey, getEntry, loadedCorpusCards, openView, reloadApp } from "./support/app.ts";

const list = (page: Page) => page.locator("#corpusItemList");
const card = (page: Page, id: string) => page.locator(`#corpusItemList .corpus-item-card[data-corpus-item-id="${id}"]`);
const editor = (page: Page) => page.locator("#corpusEditor");
const content = (page: Page) => page.locator("#corpusContentInput");
const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });

async function groupCounts(app: TestServer) {
  const { groups } = await api(app, "GET", corpusPath(app, "/groups"));
  return Object.fromEntries(groups.map((group) => [group.name, group.count]));
}

function waitForCorpus(page: Page, method: string, pattern: RegExp) {
  return page.waitForResponse((response) => response.request().method() === method
    && pattern.test(new URL(response.url()).pathname) && response.ok());
}

// Two named groups next to the generated ungrouped items.
async function addGroups(app: TestServer) {
  const ids: Record<string, string> = {};
  for (const [group, names] of [["alpha", ["a1", "a2", "a3"]], ["beta", ["b1", "b2"]]] as const) {
    for (const name of names) {
      const { item } = await api(app, "POST", corpusPath(app, "/items"), { item: { name, group, content: `${name} text` } });
      ids[name] = item.id;
    }
  }
  return ids;
}

async function openCorpus(page: Page) {
  await openView(page, "corpus");
  await expect(loadedCorpusCards(page).first()).toBeVisible();
}

test("a new item is a draft until its first save", async ({ page, app }) => {
  await addGroups(app);
  await reloadApp(page);
  await openCorpus(page);
  const before = await groupCounts(app);

  await page.getByRole("button", { name: "新建语料" }).click();
  await expect(content(page)).toBeFocused();
  await expect(editor(page).getByRole("button", { name: "删除语料" })).toBeHidden();
  await editor(page).getByRole("textbox", { name: "名称（可选）" }).fill("fresh");
  await editor(page).getByRole("combobox", { name: "分组（可选）" }).fill("beta");
  await content(page).fill("fresh content");
  expect(await groupCounts(app)).toEqual(before);

  const created = waitForCorpus(page, "POST", /\/corpus\/items$/);
  await editor(page).getByRole("button", { name: "保存语料" }).click();
  const { item }: CorpusSaveResponse = await (await created).json();
  await expect(page.locator(".toast").filter({ hasText: "语料已保存" })).toBeVisible();
  await expect(card(page, item.id)).toHaveAttribute("aria-current", "true");
  await expect(card(page, item.id)).toContainText("fresh");
  await expect(editor(page).getByRole("button", { name: "删除语料" })).toBeVisible();
  const beta = await groupItems(app, "beta");
  expect(beta.at(-1)).toMatchObject({ id: item.id, name: "fresh", content: "fresh content" });
});

test("a new item from the menu goes right after the item", async ({ page, app }) => {
  const ids = await addGroups(app);
  await reloadApp(page);
  await openCorpus(page);

  await card(page, ids.a1).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "在此之后新建" }).click();
  await expect(editor(page).getByRole("combobox", { name: "分组（可选）" })).toHaveValue("alpha");
  await content(page).fill("inserted");
  const created = waitForCorpus(page, "POST", /\/corpus\/items$/);
  await editor(page).getByRole("button", { name: "保存语料" }).click();
  const { item }: CorpusSaveResponse = await (await created).json();

  expect((await groupItems(app, "alpha")).map((entry) => entry.id)).toEqual([ids.a1, item.id, ids.a2, ids.a3]);
});

test("Alt+arrows move an item within its group", async ({ page, app }) => {
  const ids = await addGroups(app);
  await reloadApp(page);
  await openCorpus(page);

  await card(page, ids.a1).focus();
  expect(await compositionKey(card(page, ids.a1), "ArrowDown", { altKey: true, keyCode: 229 })).toBe(false);
  let moved = waitForCorpus(page, "POST", /\/move$/);
  await page.keyboard.press("Alt+ArrowDown");
  await moved;
  expect((await groupItems(app, "alpha")).map((item) => item.id)).toEqual([ids.a2, ids.a1, ids.a3]);
  await expect(card(page, ids.a1)).toBeFocused();
  const shown = await loadedCorpusCards(page).evaluateAll((cards) => cards.map((item) => item.dataset.corpusItemId));
  expect(shown.indexOf(ids.a1)).toBe(shown.indexOf(ids.a2) + 1);

  moved = waitForCorpus(page, "POST", /\/move$/);
  await page.keyboard.press("Alt+ArrowUp");
  await moved;
  expect((await groupItems(app, "alpha")).map((item) => item.id)).toEqual([ids.a1, ids.a2, ids.a3]);
});

test("renaming a group to a new name, into another group and to no group", async ({ page, app }) => {
  await addGroups(app);
  await reloadApp(page);
  await openCorpus(page);
  const dialog = page.getByRole("dialog", { name: "重命名分组" });
  const rename = async (from: string) => {
    await list(page).getByRole("button", { name: `“${from}”分组操作` }).click();
    await page.getByRole("menuitem", { name: "重命名分组…" }).click();
    await expect(dialog).toBeVisible();
    return dialog.getByRole("textbox", { name: "分组名称" });
  };

  let input = await rename("alpha");
  await expect(input).toHaveValue("alpha");
  await expect(dialog.getByRole("button", { name: "重命名" })).toBeDisabled();
  await input.fill("gamma");
  await expect(dialog).toContainText("这 3 条语料会改到新名称下。");
  let renamed = waitForCorpus(page, "POST", /\/groups\/rename$/);
  await dialog.getByRole("button", { name: "重命名" }).click();
  await renamed;
  await expect(dialog).toBeHidden();
  expect(await groupCounts(app)).toMatchObject({ gamma: 3 });
  expect(await groupCounts(app)).not.toHaveProperty("alpha");

  input = await rename("beta");
  await input.fill("gamma");
  await expect(dialog).toContainText("已有分组“gamma”（3 条），这 2 条会并入它，排在末尾。");
  renamed = waitForCorpus(page, "POST", /\/groups\/rename$/);
  await dialog.getByRole("button", { name: "并入“gamma”" }).click();
  await renamed;
  expect((await groupItems(app, "gamma")).map((item) => item.name)).toEqual(["a1", "a2", "a3", "b1", "b2"]);

  const ungrouped = (await groupCounts(app))[""];
  input = await rename("gamma");
  await input.fill("");
  await expect(dialog).toContainText("这 5 条会移到未分组，排在末尾。");
  renamed = waitForCorpus(page, "POST", /\/groups\/rename$/);
  await dialog.getByRole("button", { name: "移到未分组" }).click();
  await renamed;
  expect(await groupCounts(app)).toEqual({ "": ungrouped + 5 });
});

test("an unlinked item is deleted after confirming", async ({ page, app }) => {
  const ids = await addGroups(app);
  await reloadApp(page);
  await openCorpus(page);
  await card(page, ids.b1).click();

  await editor(page).getByRole("button", { name: "删除语料" }).click();
  await expect(confirmDialog(page)).toContainText("删除语料“b1”？");
  await confirmDialog(page).getByRole("button", { name: "取消" }).click();
  await expect(card(page, ids.b1)).toBeVisible();

  await editor(page).getByRole("button", { name: "删除语料" }).click();
  const deleted = waitForCorpus(page, "DELETE", /\/corpus\/items\/[^/]+$/);
  await confirmDialog(page).getByRole("button", { name: "确认" }).click();
  await deleted;
  await expect(page.locator(".toast").filter({ hasText: "语料已删除" })).toBeVisible();
  await expect(card(page, ids.b1)).toHaveCount(0);
  expect((await groupItems(app, "beta")).map((item) => item.id)).toEqual([ids.b2]);
});

test("a linked item lists its definitions, opens their entry and is deleted with its links", async ({ page, app }) => {
  await openCorpus(page);
  const first = loadedCorpusCards(page).first();
  const itemId = await dataAttribute(first, "data-corpus-item-id");
  const { links } = await api(app, "GET", corpusPath(app, `/items/${itemId}/links`));
  expect(links.length).toBeGreaterThan(0);
  const [link] = links;
  const linkedItems = async () => (await getEntry(app, link.entryId)).definitions
    .flatMap((definition) => definition.examples).map((example) => example.itemId);
  expect(await linkedItems()).toContain(itemId);

  await first.click();
  const linkList = editor(page).locator("[data-corpus-links]");
  await expect(linkList).toContainText(link.lemma);

  await linkList.getByRole("button", { name: "打开词条" }).first().click();
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
  await expect(page.locator("#displayLemma")).toHaveText(link.lemma);

  await openView(page, "corpus");
  await expect(card(page, itemId)).toHaveAttribute("aria-current", "true");
  await editor(page).getByRole("button", { name: "删除语料" }).click();
  await expect(confirmDialog(page)).toContainText("它被以下释义连接");
  await expect(confirmDialog(page)).toContainText(link.lemma);
  const deleted = waitForCorpus(page, "DELETE", /\/corpus\/items\/[^/]+$/);
  await confirmDialog(page).getByRole("button", { name: "确认" }).click();
  await deleted;
  await expect(card(page, itemId)).toHaveCount(0);

  expect(await linkedItems()).not.toContain(itemId);
});

test("search shows the matching items", async ({ page, app }) => {
  const ids = await addGroups(app);
  await reloadApp(page);
  await openCorpus(page);

  await page.getByRole("searchbox", { name: "搜索语料" }).fill("b2 text");
  await expect(list(page).locator(".corpus-item-card")).toHaveCount(1);
  await expect(card(page, ids.b2)).toBeVisible();
  await page.getByRole("searchbox", { name: "搜索语料" }).fill("");
  await expect(card(page, ids.a1)).toBeVisible();
});

test.describe("unsaved changes", () => {
  test("switching items asks first; cancel keeps the draft and discard restores the item", async ({ page, app }) => {
    const ids = await addGroups(app);
    await reloadApp(page);
    await openCorpus(page);
    await card(page, ids.a1).click();
    await content(page).fill("unsaved change");

    await card(page, ids.a2).click();
    await expect(confirmDialog(page)).toContainText("当前语料有未保存的更改。");
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    await expect(card(page, ids.a1)).toHaveAttribute("aria-current", "true");
    await expect(content(page)).toHaveValue("unsaved change");

    await card(page, ids.a2).click();
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(card(page, ids.a2)).toHaveAttribute("aria-current", "true");
    await expect(content(page)).toHaveValue("a2 text");
    const stored = await api(app, "GET", corpusPath(app, `/items/${ids.a1}`));
    expect(stored.item.content).toBe("a1 text");
  });

  test("Ctrl+S saves the item", async ({ page, app }) => {
    const ids = await addGroups(app);
    await reloadApp(page);
    await openCorpus(page);
    await card(page, ids.a1).click();
    await content(page).fill("saved by keyboard");
    const saved = waitForCorpus(page, "PUT", /\/corpus\/items\/[^/]+$/);
    await page.keyboard.press("Control+s");
    await saved;
    const stored = await api(app, "GET", corpusPath(app, `/items/${ids.a1}`));
    expect(stored.item.content).toBe("saved by keyboard");
  });
});
