// The tags page: the registry with usage counts, every change saved at once
// (docs/TAG_MANAGER_SPEC.md). Order and saved values are read back through the API.
import { required } from "../scripts/test-assertions.mts";
import type { TagRegistryChange, ApiRequest } from "../lib/api-contract.mts";
import type { Locator, Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, openView } from "./support/app.ts";

const zones = (page: Page) => page.locator("#tagManagerZones");
const zone = (page: Page, name: string) => page.locator(`#tagManagerZones [data-tag-zone="${name}"]`);
const row = (page: Page, tag: string) => page.locator(`#tagManagerZones [data-tag="${tag}"]`);
const menu = (page: Page, tag: string) => page.getByRole("menu", { name: `${tag} 的更多操作`, exact: true });
const more = (scope: Page | Locator, tag: string) => scope.getByRole("button", { name: `${tag} 的更多操作`, exact: true });

async function openMenu(page: Page, trigger: Locator, tag: string, options: Parameters<Locator["click"]>[0] = {}) {
  await trigger.click(options);
  await expect(menu(page, tag)).toBeVisible();
}

async function openTags(page: Page) {
  await openView(page, "tags");
  await expect(zones(page).locator("[data-tag]").first()).toBeVisible();
}

async function registry(app: TestServer) {
  return (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/tag-registry`)).tags;
}

async function registryOrder(app: TestServer, partOfSpeech: boolean) {
  return (await registry(app)).filter((item) => item.partOfSpeech === partOfSpeech).map((item) => item.tag);
}

function shownOrder(page: Page, name: string) {
  return zone(page, name).locator("[data-tag]").evaluateAll((rows) => rows.map((item) => item.dataset.tag));
}

function changeRegistry(app: TestServer, change: TagRegistryChange) {
  return api(app, "POST", `/api/dictionaries/${app.dictionaryId}/tag-registry/changes`, change);
}

function waitForChange(page: Page) {
  return page.waitForResponse((response) => response.url().endsWith("/tag-registry/changes") && response.ok());
}

test("the summary and the counts follow the registry", async ({ page, app }) => {
  const tags = await registry(app);
  const unused = tags.filter((item) => !item.entryCount);
  const used = required(tags.find((item) => !item.partOfSpeech && item.entryCount));
  expect(unused.length).toBeGreaterThan(0);
  await openTags(page);

  await expect(page.locator("#tagManagerSummary")).toHaveText(`共 ${tags.length} 个标签 · ${unused.length} 个未使用`);
  await expect(zone(page, "part").locator("[data-tag]")).toHaveCount(tags.filter((item) => item.partOfSpeech).length);
  await expect(zone(page, "general").locator("[data-tag]")).toHaveCount(tags.filter((item) => !item.partOfSpeech).length);
  await expect(row(page, "n")).toContainText("noun");

  const usedCount = page.getByRole("button", { name: `查看使用 ${used.tag} 的 ${used.entryCount} 个词条` });
  await expect(usedCount).toBeEnabled();
  await expect(usedCount).toHaveText(String(used.entryCount));
  await expect(page.getByRole("button", { name: `查看使用 ${unused[0].tag} 的 0 个词条` })).toBeDisabled();
  await expect(row(page, unused[0].tag)).toHaveClass(/\bis-unused\b/);
});

test("search filters by tag and display name and turns dragging off", async ({ page }) => {
  await openTags(page);
  const search = page.getByRole("searchbox", { name: "搜索标签" });

  await search.fill("noun");
  await expect(zone(page, "part").locator("[data-tag]")).toHaveCount(2);
  await expect(row(page, "n")).toBeVisible();
  await expect(row(page, "propn")).toBeVisible();
  await expect(zone(page, "general")).toContainText("没有匹配的标签");
  const handle = row(page, "n").locator(".tag-drag-handle");
  await expect(handle).toHaveAttribute("aria-disabled", "true");
  await expect(handle).toHaveAccessibleName("搜索时不能拖动");
  await expect(handle).not.toHaveAttribute("draggable", "true");

  await search.fill("landsc");
  await expect(zone(page, "general").locator("[data-tag]")).toHaveCount(1);
  await expect(zone(page, "part")).toContainText("没有匹配的标签");

  await search.fill("");
  await expect(zones(page).locator("[data-tag]")).toHaveCount(33);
  await expect(row(page, "n").locator(".tag-drag-handle")).toHaveAccessibleName("拖动调整顺序");
  await expect(row(page, "n").locator(".tag-drag-handle")).toHaveAttribute("draggable", "true");
});

test("a display name saves when it loses focus and Esc puts it back", async ({ page, app }) => {
  await openTags(page);
  const label = page.getByRole("textbox", { name: "loan 的显示名", exact: true });

  await label.fill("borrowed");
  const saved = waitForChange(page);
  await label.press("Tab");
  await saved;
  expect(required((await registry(app)).find((item) => item.tag === "loan")).displayLabel).toBe("borrowed");
  // The save rebuilds the rows; Tab's destination keeps the focus.
  await expect(row(page, "loan").locator('[data-tag-control="count"]')).toBeFocused();
  await expect(row(page, "loan")).toContainText("borrowed");

  await label.fill("other");
  await label.press("Escape");
  await expect(label).toHaveValue("borrowed");
  await expect(label).toBeFocused();
});

// The rebuild is not leaving the field, so it saves nothing (docs/TAG_MANAGER_SPEC.md).
test("typing in a display name survives a save that rebuilds the rows", async ({ page, app }) => {
  await openTags(page);
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  const changes: TagRegistryChange[] = [];
  await page.route((url) => url.pathname.endsWith("/tag-registry/changes"), async (route) => {
    changes.push(route.request().postDataJSON());
    await gate;
    await route.continue();
  });
  const label = page.getByRole("textbox", { name: "loan 的显示名", exact: true });

  await label.fill("borrowed");
  await label.press("Enter");
  await label.pressSequentially(" word");
  const saved = waitForChange(page);
  release();
  await saved;

  await expect(row(page, "loan")).toContainText("borrowed");
  await expect(label).toBeFocused();
  await expect(label).toHaveValue("borrowed word");
  // A second save would have been sent while the rows were rebuilt.
  expect(changes).toEqual([{ op: "update", tag: "loan", displayLabel: "borrowed" }]);

  await label.press("Escape");
  await expect(label).toHaveValue("borrowed");
  expect(required((await registry(app)).find((item) => item.tag === "loan")).displayLabel).toBe("borrowed");
});

// A save's response re-renders the page it was made on, so leaving waits for it; otherwise it
// would refill the next page's forms (docs/AUDIT_OPEN_ISSUES.md, A50).
test.describe("leaving while a save is under way", () => {
  function holdRequests(page: Page, pathEnd: string) {
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    const bodies: TagRegistryChange[] = [];
    const routed = page.route((url) => url.pathname.endsWith(pathEnd), async (route) => {
      bodies.push(route.request().postDataJSON());
      await gate;
      await route.continue();
    });
    return { routed, bodies, release };
  }

  test("a display name saved by clicking another page finishes first", async ({ page, app }) => {
    await openTags(page);
    const held = holdRequests(page, "/tag-registry/changes");
    await held.routed;
    const label = page.getByRole("textbox", { name: "loan 的显示名", exact: true });

    await label.fill("borrowed");
    await openView(page, "settings");
    await expect.poll(() => held.bodies.length).toBe(1);
    await page.waitForTimeout(200);
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
    await expect(page.locator("#settingsView")).not.toHaveClass(/\bactive\b/);

    const saved = waitForChange(page);
    held.release();
    await saved;
    await expect(page.locator("#settingsView")).toHaveClass(/\bactive\b/);
    expect(held.bodies).toEqual([{ op: "update", tag: "loan", displayLabel: "borrowed" }]);
    expect(required((await registry(app)).find((item) => item.tag === "loan")).displayLabel).toBe("borrowed");
  });

  test("Ctrl+K while typing a display name saves it before the entries show", async ({ page, app }) => {
    await openTags(page);
    const held = holdRequests(page, "/tag-registry/changes");
    await held.routed;
    const label = page.getByRole("textbox", { name: "loan 的显示名", exact: true });

    await label.fill("borrowed");
    await page.keyboard.press("Control+k");
    await expect.poll(() => held.bodies.length).toBe(1);
    await page.waitForTimeout(200);
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);

    const saved = waitForChange(page);
    held.release();
    await saved;
    await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
    await expect(page.locator("#searchInput")).toBeFocused();
    // The field is hidden with the page; losing the focus then must not save a second time.
    await page.waitForTimeout(200);
    expect(held.bodies).toEqual([{ op: "update", tag: "loan", displayLabel: "borrowed" }]);
    expect(required((await registry(app)).find((item) => item.tag === "loan")).displayLabel).toBe("borrowed");
  });

  test("a display option saved on the way out finishes first", async ({ page, app }) => {
    await openTags(page);
    const held = holdRequests(page, "/settings");
    await held.routed;

    await page.getByRole("textbox", { name: "标签显示上限" }).fill("5");
    await openView(page, "settings");
    await expect.poll(() => held.bodies.length).toBe(1);
    await page.waitForTimeout(200);
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);

    const saved = page.waitForResponse((response) => response.url().endsWith("/settings") && response.ok());
    held.release();
    await saved;
    await expect(page.locator("#settingsView")).toHaveClass(/\bactive\b/);
    expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).settings.entryListTagDisplayLimit).toBe(5);
  });

  test.describe("when the save fails", () => {
    test.use({ allowedConsoleErrors: [/tag-registry\/changes|save-failed/] });

    test("the page can still be left", async ({ page }) => {
      await openTags(page);
      await page.route((url) => url.pathname.endsWith("/tag-registry/changes"), (route) => (
        route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"save-failed"}' })
      ));
      const label = page.getByRole("textbox", { name: "loan 的显示名", exact: true });

      await label.fill("borrowed");
      await label.press("Tab");
      await expect(page.locator("#toast")).toBeVisible();
      await openView(page, "settings");
      await expect(page.locator("#settingsView")).toHaveClass(/\bactive\b/);
    });
  });
});

test("the red switch saves the tag's color", async ({ page, app }) => {
  await openTags(page);
  const loanRed = row(page, "loan").getByRole("switch", { name: "红色" });
  const reviewRed = row(page, "review").getByRole("switch", { name: "红色" });
  await expect(reviewRed).toBeChecked();

  let saved = waitForChange(page);
  await loanRed.check();
  await saved;
  saved = waitForChange(page);
  await reviewRed.uncheck();
  await saved;

  const tags = await registry(app);
  expect(required(tags.find((item) => item.tag === "loan")).color).toBe("red");
  expect(required(tags.find((item) => item.tag === "review")).color).toBe("");
  await expect(row(page, "loan").locator(".chip")).toHaveClass(/\bhighlight-tag\b/);
  await expect(row(page, "review").locator(".chip")).not.toHaveClass(/\bhighlight-tag\b/);
});

test("the row menu moves a tag within and between zones", async ({ page, app }) => {
  await openTags(page);

  await openMenu(page, more(page, "derived"), "derived");
  let saved = waitForChange(page);
  await menu(page, "derived").getByRole("menuitem", { name: "移到顶部" }).click();
  await saved;
  expect((await registryOrder(app, false))[0]).toBe("derived");
  await expect(row(page, "derived")).toBeFocused();
  expect((await shownOrder(page, "general"))[0]).toBe("derived");

  // A right click on the row opens the same menu.
  await openMenu(page, row(page, "body").locator(".tag-row-chip"), "body", { button: "right" });
  saved = waitForChange(page);
  await menu(page, "body").getByRole("menuitem", { name: "移到底部" }).click();
  await saved;
  expect((await registryOrder(app, false)).at(-1)).toBe("body");

  await openMenu(page, more(page, "loan"), "loan");
  saved = waitForChange(page);
  await menu(page, "loan").getByRole("menuitem", { name: "设为词性" }).click();
  await saved;
  expect((await registryOrder(app, true)).at(-1)).toBe("loan");
  await expect(zone(page, "part").locator('[data-tag="loan"]')).toBeVisible();

  // After changing zones the row can be behind the sticky header.
  // Bring it into view before measuring the effect of the click itself.
  const trigger = more(page, "loan");
  const top = await trigger.evaluate(button => {
    button.scrollIntoView({ block: "center", behavior: "instant" });
    return window.scrollY;
  });
  await openMenu(page, trigger, "loan");
  await expect(menu(page, "loan").getByRole("menuitem").first()).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(top);
  saved = waitForChange(page);
  await menu(page, "loan").getByRole("menuitem", { name: "移出词性" }).click();
  await saved;
  expect((await registryOrder(app, false)).at(-1)).toBe("loan");
  expect(await registryOrder(app, true)).not.toContain("loan");
  await expect(zone(page, "general").locator('[data-tag="loan"]')).toBeVisible();
});

test("a tag in use cannot be deleted and an unused one is deleted after confirming", async ({ page, app }) => {
  const tags = await registry(app);
  const unused = required(tags.find((item) => !item.entryCount)).tag;
  await openTags(page);

  await openMenu(page, more(page, "n"), "n");
  const inUse = menu(page, "n").getByRole("menuitem", { name: "删除" });
  await expect(inUse).toHaveAttribute("aria-disabled", "true");
  // Playwright waits for aria-disabled items to become enabled; a user's click still lands.
  await inUse.click({ force: true });
  await expect(menu(page, "n")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page, "n")).toHaveCount(0);

  await openMenu(page, more(page, unused), unused);
  await menu(page, unused).getByRole("menuitem", { name: "删除" }).click();
  const dialog = page.getByRole("dialog", { name: "删除标签" });
  await expect(dialog).toContainText(`确定从登记表删除标签「${unused}」吗？`);
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(row(page, unused)).toBeVisible();

  await openMenu(page, more(page, unused), unused);
  await menu(page, unused).getByRole("menuitem", { name: "删除" }).click();
  const saved = waitForChange(page);
  await dialog.getByRole("button", { name: "删除" }).click();
  await saved;
  await expect(row(page, unused)).toHaveCount(0);
  expect((await registry(app)).map((item) => item.tag)).not.toContain(unused);
  await expect(page.locator("#tagManagerSummary")).toContainText(`共 ${tags.length - 1} 个标签`);
});

test("arrow keys move the focus in a zone and Alt+arrows move the tag", async ({ page, app }) => {
  await openTags(page);
  const order = await registryOrder(app, true);

  await row(page, order[0]).focus();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, order[1])).toBeFocused();
  await page.keyboard.press("End");
  await expect(row(page, required(order.at(-1)))).toBeFocused();
  await page.keyboard.press("Home");
  await expect(row(page, order[0])).toBeFocused();
  // Only the focused row is in the Tab order.
  await expect(row(page, order[0])).toHaveAttribute("tabindex", "0");
  await expect(row(page, order[1])).toHaveAttribute("tabindex", "-1");

  let saved = waitForChange(page);
  await page.keyboard.press("Alt+ArrowDown");
  await saved;
  expect((await registryOrder(app, true)).slice(0, 2)).toEqual([order[1], order[0]]);
  await expect(row(page, order[0])).toBeFocused();

  saved = waitForChange(page);
  await page.keyboard.press("Alt+ArrowUp");
  await saved;
  expect(await registryOrder(app, true)).toEqual(order);
  await expect(row(page, order[0])).toBeFocused();
});

test("adding a tag checks it and keeps the add field focused", async ({ page, app }) => {
  await openTags(page);
  await page.getByRole("searchbox", { name: "搜索标签" }).fill("noun");
  await page.getByRole("button", { name: "添加标签", exact: true }).click();
  const input = page.getByRole("textbox", { name: "添加标签" });
  await expect(input).toBeFocused();
  // Adding clears the search, so the new row can be seen.
  await expect(page.getByRole("searchbox", { name: "搜索标签" })).toHaveValue("");

  await input.fill("one, two");
  await input.press("Enter");
  await expect(page.locator("#tagManagerAddError")).toHaveText("标签不能包含逗号或顿号。");
  await expect(input).toHaveValue("one, two");
  await expect(input).toBeFocused();

  await input.fill("loan");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(row(page, "loan")).toBeFocused();

  await page.getByRole("button", { name: "添加标签", exact: true }).click();
  await input.fill("newtag");
  const saved = waitForChange(page);
  await input.press("Enter");
  await saved;
  expect((await registryOrder(app, false)).at(-1)).toBe("newtag");
  await expect(row(page, "newtag")).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");

  // An empty field closes when it loses focus.
  await page.getByRole("searchbox", { name: "搜索标签" }).focus();
  await expect(input).toHaveCount(0);
});

test("the compact view shows tiles that open the menu and move with Alt+arrows", async ({ page, app }) => {
  await openTags(page);
  const order = await registryOrder(app, true);
  await page.getByRole("radio", { name: "压缩" }).click();
  await expect(page.getByRole("radio", { name: "压缩" })).toHaveAttribute("aria-checked", "true");
  await expect(zones(page).locator(".tag-tile")).toHaveCount(33);
  await expect(zones(page).locator(".tag-row")).toHaveCount(0);

  const first = more(zone(page, "part"), order[0]);
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(more(zone(page, "part"), order[1])).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(first).toBeFocused();

  const saved = waitForChange(page);
  await page.keyboard.press("Alt+ArrowRight");
  await saved;
  expect((await registryOrder(app, true)).slice(0, 2)).toEqual([order[1], order[0]]);
  await expect(first).toBeFocused();

  // The compact view has no count button, so the menu leads to the entries.
  await openMenu(page, more(page, "n"), "n");
  await menu(page, "n").getByRole("menuitem", { name: "查看 8 个词条" }).click();
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
  await expect(page.locator("#entryList .entry-card")).toHaveCount(8);
});

test("the display panel saves its fields and rejects a limit out of range", async ({ page, app }) => {
  await openTags(page);
  const limit = page.getByRole("textbox", { name: "标签显示上限" });
  const settings = async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).settings;

  await limit.fill("5");
  let saved = page.waitForResponse((response) => response.url().endsWith("/settings") && response.ok());
  await limit.press("Enter");
  await saved;
  expect((await settings()).entryListTagDisplayLimit).toBe(5);

  const filtering = page.getByRole("switch", { name: "点击标签时筛选" });
  await expect(filtering).toBeChecked();
  saved = page.waitForResponse((response) => response.url().endsWith("/settings") && response.ok());
  await filtering.uncheck();
  await saved;
  expect((await settings()).entryListTagFiltering).toBe(false);
  expect((await settings()).entryListTagDisplayLimit).toBe(5);

  await limit.fill("20");
  await limit.press("Enter");
  await expect(page.locator("#entryListTagDisplayLimitHint")).toBeVisible();
  await expect(limit).toHaveValue("5");
  expect((await settings()).entryListTagDisplayLimit).toBe(5);

  // A blur between pointerdown and pointerup must not move this switch away.
  const include = page.locator('[data-tag-pref="entryListTagsIncludeParts"]');
  const before = await include.isChecked();
  await include.click();
  await expect(include).toBeChecked({ checked: !before });
  await expect.poll(async () => (await settings()).entryListTagsIncludeParts).toBe(!before);
  // Blur without Enter can also show the hint in the middle of a click.
  await limit.fill("18");
  await expect(page.locator("#entryListTagDisplayLimitHint")).toBeHidden();
  await include.click();
  await expect(include).toBeChecked({ checked: before });
  await expect(limit).toHaveValue("5");
  await expect(page.locator("#entryListTagDisplayLimitHint")).toBeVisible();
  await expect.poll(async () => (await settings()).entryListTagsIncludeParts).toBe(before);
  await limit.fill("6");
  await expect(page.locator("#entryListTagDisplayLimitHint")).toBeHidden();
});

test("display options changed in one dictionary show the next dictionary's own values", async ({ page, app }) => {
  // A second dictionary with the default options; the first stays the current one.
  const second = await api(app, "POST", "/api/dictionaries", { name: "Second Dictionary" });
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
  await page.reload();
  await openTags(page);
  const separator = page.getByRole("combobox", { name: "分隔符" });
  const filtering = page.getByRole("switch", { name: "点击标签时筛选" });
  const saves = (count: number) => {
    let left = count;
    return page.waitForResponse((response) => response.url().endsWith("/settings") && response.ok() && --left === 0);
  };

  let saved = saves(2);
  await separator.selectOption("fullwidthComma");
  await filtering.uncheck();
  await saved;
  await expect(separator).toHaveValue("fullwidthComma");
  await expect(filtering).not.toBeChecked();

  await openView(page, "manager");
  const card = page.locator(".dictionary-manager-card", { hasText: "Second Dictionary" });
  await card.getByRole("button", { name: "设为当前" }).click();
  await expect(card.locator(".current-dictionary-button")).toBeVisible();
  const { settings } = await api(app, "GET", `/api/dictionaries/${second.id}`);
  // The new dictionary has no tags, so only the panel is there to check.
  await openView(page, "tags");
  await expect(separator).toHaveValue(required(settings.tagListSeparatorStyle));
  await expect(filtering).toBeChecked({ checked: settings.entryListTagFiltering });
  expect(settings.tagListSeparatorStyle).not.toBe("fullwidthComma");
  expect(settings.entryListTagFiltering).toBe(true);
});

test("on a narrow window the display panel opens in a drawer", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openTags(page);
  const toggle = page.getByRole("button", { name: "显示选项" });
  const drawer = page.locator("#tagDisplayDrawer");

  await toggle.click();
  await expect(drawer).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(drawer.getByRole("button", { name: "关闭" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  // Widening docks the panel again; the field being used keeps the focus.
  await toggle.click();
  const limit = drawer.getByRole("textbox", { name: "标签显示上限" });
  await limit.focus();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(drawer).toBeHidden();
  await expect(page.locator("#tagManagerDisplayPanel")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "标签显示上限" })).toBeFocused();
});

// Docking takes the field out of the drawer, which is leaving it: what was typed saves once,
// and the same field, now docked, keeps the focus and the value.
test("widening while a limit is typed in the drawer saves it once and keeps the field focused", async ({ page, app }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openTags(page);
  const writes: ApiRequest<"PUT /api/dictionaries/:id/settings">["body"][] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && new URL(request.url()).pathname.endsWith("/settings")) {
      writes.push(request.postDataJSON());
    }
  });
  const drawer = page.locator("#tagDisplayDrawer");
  await page.getByRole("button", { name: "显示选项" }).click();
  await drawer.getByRole("textbox", { name: "标签显示上限" }).fill("6");

  const saved = page.waitForResponse((response) => response.url().endsWith("/settings") && response.ok());
  await page.setViewportSize({ width: 1280, height: 800 });
  await saved;
  await expect(drawer).toBeHidden();
  const limit = page.locator("#tagManagerDisplayPanel").getByRole("textbox", { name: "标签显示上限" });
  await expect(limit).toBeFocused();
  await expect(limit).toHaveValue("6");
  expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).settings.entryListTagDisplayLimit).toBe(6);
  // A second write would come from the field losing focus again, right after the first.
  await page.waitForTimeout(300);
  expect(writes).toEqual([{ entryListTagDisplayLimit: 6 }]);
});

test("a tag opened from the analysis page is highlighted until the page is left", async ({ page }) => {
  await openView(page, "analysis");
  await page.locator("#analysisView .analysis-card").filter({ hasText: "词性分布" }).getByRole("button", { name: "详情" }).click();
  const link = page.locator("#analysisView .analysis-tag-link").first();
  await expect(link).toBeVisible();
  const [tag]: string[] = JSON.parse(await dataAttribute(link, "data-tag-manager-tags"));
  await expect(link).toHaveAccessibleName("在标签管理中查看");

  await link.click();
  await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
  await expect(row(page, tag)).toHaveClass(/\bis-highlighted\b/);
  await expect(row(page, tag)).toBeInViewport();
  await expect(zones(page).locator(".is-highlighted")).toHaveCount(1);

  await openView(page, "docs");
  await openView(page, "tags");
  await expect(zones(page).locator("[data-tag]").first()).toBeVisible();
  await expect(zones(page).locator(".is-highlighted")).toHaveCount(0);
});

test("without a dictionary the page points to the manager and its header controls are off", async ({ page, app }) => {
  // The page asks for the selected entry's relations after it loads; deleting the dictionary
  // while that is under way answers it with an error the page logs.
  await page.waitForLoadState("networkidle");
  await api(app, "DELETE", `/api/dictionaries/${app.dictionaryId}`, {});
  await page.reload();
  await expect(page.locator("#emptyDictionaryNotice")).toBeVisible();
  await openView(page, "tags");

  const notice = page.locator("#tagsNoDictionaryNotice");
  await expect(notice).toBeVisible();
  await expect(page.locator("#tagsPanel")).toBeHidden();
  const header = page.locator("#tagsView .tag-manager-actions");
  await expect(header.getByRole("searchbox", { name: "搜索标签" })).toBeDisabled();
  await expect(header.getByRole("radio", { name: "列表" })).toBeDisabled();
  await expect(header.getByRole("radio", { name: "压缩" })).toBeDisabled();
  await expect(page.locator("#tagManagerDisplayToggle")).toBeDisabled();
  await expect(header.getByRole("button", { name: "添加标签" })).toBeDisabled();

  await notice.getByRole("button", { name: "打开词典管理" }).click();
  await expect(page.locator("#dictionaryManagerView")).toHaveClass(/\bactive\b/);
});

test.describe("when the usage counts fail to load", () => {
  // One pattern: Playwright reads a two-item array whose second item is an object as
  // [value, options].
  test.use({ allowedConsoleErrors: [/tag-registry|usage-load-failed/] });

  test("the page offers a retry", async ({ page }) => {
    const failing = (url: URL) => url.pathname.endsWith("/tag-registry");
    await page.route(failing, (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"usage-load-failed"}' }));
    await page.reload();
    await expect(page.locator("#entryList .entry-card").first()).toBeVisible();
    await openView(page, "tags");

    await expect(zones(page)).toContainText("无法加载标签。");
    await page.unroute(failing);
    await zones(page).getByRole("button", { name: "重试" }).click();
    await expect(zones(page).locator("[data-tag]")).toHaveCount(33);
  });
});

test.describe("dragging", () => {
  // Playwright scrolls the target into view while the button is held, which would move the
  // drag's start onto another row; a tall window keeps every row in view.
  test.use({ viewport: { width: 1280, height: 2400 } });

  async function drag(page: Page, tag: string, target: Locator, position?: { x: number; y: number }) {
    const saved = waitForChange(page);
    await row(page, tag).locator(".tag-drag-handle").dragTo(target, position ? { targetPosition: position } : {});
    await saved;
  }

  test("a tag drops before the row under the pointer, in its zone or the other", async ({ page, app }) => {
    await openTags(page);
    const parts = await registryOrder(app, true);

    await drag(page, parts[2], row(page, parts[0]), { x: 40, y: 2 });
    expect((await registryOrder(app, true)).slice(0, 3)).toEqual([parts[2], parts[0], parts[1]]);
    expect((await shownOrder(page, "part")).slice(0, 3)).toEqual([parts[2], parts[0], parts[1]]);

    await drag(page, "loan", row(page, parts[1]), { x: 40, y: 2 });
    const after = await registryOrder(app, true);
    expect(after.indexOf("loan")).toBe(after.indexOf(parts[1]) - 1);
    expect(await registryOrder(app, false)).not.toContain("loan");
  });

  test("a tag drops into an empty zone", async ({ page, app }) => {
    for (const tag of await registryOrder(app, true)) {
      await changeRegistry(app, { op: "move", tag, partOfSpeech: false, before: null });
    }
    await page.reload();
    await expect(page.locator("#entryList .entry-card").first()).toBeVisible();
    await openTags(page);
    await expect(zone(page, "part")).toContainText("拖到这里设为词性");

    await drag(page, "loan", zone(page, "part"));
    expect(await registryOrder(app, true)).toEqual(["loan"]);
    await expect(zone(page, "part").locator("[data-tag]")).toHaveCount(1);
  });
});
