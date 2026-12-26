const { test, expect } = require("./support/fixtures");
const { api, exitPrompt, openView, holdRequests } = require("./support/app");

const currentSettings = async app => (await api(app, "GET", "/api/dictionaries/" + app.dictionaryId)).settings;
const loan = async app => (await api(app, "GET", "/api/dictionaries/" + app.dictionaryId + "/tag-registry"))
  .tags.find(row => row.tag === "loan");

for (const field of ["label", "limit"]) {
  const title = field === "label" ? "loan 的显示名" : "标签显示上限";
  const method = field === "label" ? "POST" : "PUT";
  const path = field === "label" ? /\/tag-registry\/changes$/ : /\/settings$/;
  const edited = field === "label" ? "changed" : "7";
  function saved(app) {
    return field === "label" ? loan(app).then(item => item.displayLabel)
      : currentSettings(app).then(item => String(item.entryListTagDisplayLimit));
  }

  test("browser exit checks live " + field + " text and pending writes without submitting it", async ({ page, app }) => {
    await openView(page, "tags");
    const writes = await holdRequests(page, method, path);
    const input = page.getByRole("textbox", { name: title, exact: field === "label" });
    const original = await input.inputValue();
    expect(await exitPrompt(page)).toBe(false);
    await input.fill(edited);
    expect(await exitPrompt(page)).toBe(true);
    await input.fill(original);
    expect(await exitPrompt(page)).toBe(false);
    expect(writes.count()).toBe(0);
    await input.fill(edited);
    await input.press("Enter");
    await writes.reach(1);
    await input.press("Tab");
    expect(await exitPrompt(page)).toBe(true);
    await writes.pass(0);
    await expect.poll(() => exitPrompt(page)).toBe(false);
    expect(await saved(app)).toBe(edited);
    expect(writes.count()).toBe(1);
  });

  test("reverting the " + field + " while its earlier receipt is held saves the later value", async ({ page, app }) => {
    await openView(page, "tags");
    const writes = await holdRequests(page, method, path);
    const input = page.getByRole("textbox", { name: title, exact: field === "label" });
    const original = await input.inputValue();
    expect(original).not.toBe(edited);
    await input.fill(edited);
    await input.press("Enter");
    await writes.reach(1);
    const first = await writes.route(0).fetch();
    expect(await saved(app)).toBe(edited);
    await input.fill(original);
    await input.press("Tab");
    expect(writes.count()).toBe(1);
    await writes.route(0).fulfill({ response: first });
    await writes.reach(2);
    await expect(input).toHaveValue(original);
    await writes.pass(1);
    await openView(page, "settings");
    await expect(page.locator("#settingsView")).toBeVisible();
    expect(await saved(app)).toBe(original);
    expect(writes.count()).toBe(2);
    await page.reload();
    await openView(page, "tags");
    await expect(page.getByRole("textbox", { name: title, exact: field === "label" })).toHaveValue(original);
  });

  test("Enter then leaving submits the " + field + " only once", async ({ page, app }) => {
    await openView(page, "tags");
    const writes = [];
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    await page.route(url => path.test(url.pathname), async route => {
      if (route.request().method() === method) {
        writes.push(route.request().postDataJSON());
        await wait;
      }
      await route.continue();
    });
    const input = page.getByRole("textbox", { name: title, exact: field === "label" });
    await input.fill(edited);
    await input.press("Enter");
    await expect.poll(() => writes.length).toBe(1);
    await openView(page, "docs");
    await expect(page.locator("#tagsView")).toBeVisible();
    release();
    await expect(page.locator("#docsView")).toBeVisible();
    expect(await saved(app)).toBe(edited);
    expect(writes).toHaveLength(1);
  });
}

test("an add draft prompts on browser exit until canceled or saved", async ({ page }) => {
  await openView(page, "tags");
  const add = page.getByRole("button", { name: "添加标签", exact: true });
  const input = page.getByRole("textbox", { name: "添加标签" });
  await add.click();
  await input.fill("pending");
  await input.press("Tab");
  expect(await exitPrompt(page)).toBe(true);
  await input.press("Escape");
  expect(await exitPrompt(page)).toBe(false);
  await add.click();
  await input.fill("added");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(page.locator('[data-tag="added"]')).toBeVisible();
  expect(await exitPrompt(page)).toBe(false);
});

test("a conflict link reveals a hidden tag but keeps a search that includes both tags", async ({ page }) => {
  await openView(page, "tags");
  const source = page.locator('#tagManagerZones [data-tag="loan"]');
  const target = page.locator('#tagManagerZones [data-tag="n"]');
  const field = source.locator('[data-tag-control="label"]');
  const search = page.locator("#tagManagerSearchInput");
  const conflict = source.locator('[data-tag-target="n"]');
  await field.fill("noun");
  await field.press("Enter");
  await expect(conflict).toBeVisible();
  await search.fill("loan");
  await expect(target).toHaveCount(0);
  await conflict.click();
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(search).toHaveValue("");
  await search.fill("noun");
  await expect(target).toBeVisible();
  await conflict.press("Enter");
  await expect(target).toBeFocused();
  await expect(search).toHaveValue("noun");
});

test("a later pending switch keeps its value when an unrelated preference finishes", async ({ page, app }) => {
  await openView(page, "tags");
  const writes = await holdRequests(page, "PUT", /\/settings$/);
  const separator = page.getByRole("combobox", { name: "分隔符" });
  const switchField = page.getByRole("switch", { name: "点击标签时筛选" });
  await separator.selectOption("fullwidthComma");
  await writes.reach(1);
  await switchField.uncheck();
  await writes.pass(0);
  await writes.reach(2);
  expect(writes.body(1)).toEqual({ entryListTagFiltering: false });
  await expect(switchField).not.toBeChecked();
  await writes.pass(1);
  await openView(page, "manager");
  await expect(page.locator("#dictionaryManagerView")).toBeVisible();
  expect(await currentSettings(app)).toMatchObject({ entryListTagFiltering: false, tagListSeparatorStyle: "fullwidthComma" });
});

test("docking a tag limit keeps the native undo buffer after the accepted save", async ({ page, app }) => {
  await page.setViewportSize({ width: 999, height: 720 });
  await openView(page, "tags");
  await page.locator("#tagManagerDisplayToggle").click();
  const limit = page.locator("#entryListTagDisplayLimitInput");
  const original = await limit.inputValue();
  await limit.selectText();
  await page.keyboard.type("8");
  const save = page.waitForResponse(item => item.url().endsWith("/settings") && item.ok());
  await page.setViewportSize({ width: 1280, height: 720 });
  await save;
  await expect(limit).toBeFocused();
  expect((await currentSettings(app)).entryListTagDisplayLimit).toBe(8);
  await limit.press("Control+z");
  await expect(limit).toHaveValue(original);
  await openView(page, "manager");
  await expect(page.locator("#dictionaryManagerView")).toBeVisible();
  expect((await currentSettings(app)).entryListTagDisplayLimit).toBe(Number(original));
});

test("two keyboard moves use the accepted order and keep the moved row focused", async ({ page, app }) => {
  await openView(page, "tags");
  const rows = page.locator('#tagManagerZones [data-tag-zone="part"] [data-tag]');
  const names = () => rows.evaluateAll(items => items.map(item => item.dataset.tag));
  await expect(rows.first()).toBeVisible();
  const [first, second, third, ...others] = await names();
  expect(third).toBeTruthy();
  const changes = await holdRequests(page, "POST", /\/tag-registry\/changes$/);
  await rows.first().press("Alt+ArrowDown");
  await changes.reach(1);
  const saved = await changes.route(0).fetch();
  await page.keyboard.press("Alt+ArrowDown");
  expect(changes.count()).toBe(1);
  await changes.route(0).fulfill({ response: saved });
  await changes.reach(2);
  expect(changes.body(0)).toEqual({ op: "move", tag: first, partOfSpeech: true, before: third });
  expect(changes.body(1)).toEqual({ op: "move", tag: first, partOfSpeech: true, before: others[0] ?? null });
  await changes.pass(1);
  const order = [second, third, first, ...others];
  await expect.poll(names).toEqual(order);
  await expect(rows.nth(2)).toBeFocused();
  const registry = await api(app, "GET", "/api/dictionaries/" + app.dictionaryId + "/tag-registry");
  expect(registry.tags.filter(row => row.partOfSpeech).map(row => row.tag)).toEqual(order);
});

test.describe("rejected tag changes", () => {
  test.use({ allowedConsoleErrors: [
    /^HTTP 400 POST \/api\/dictionaries\/[^/]+\/tag-registry\/changes$|^Error: test refusal\n\s+at readResponse\b/,
  ] });

  test("a rejected label cannot erase later input and Escape recovers the saved label", async ({ page, app }) => {
    await openView(page, "tags");
    const writes = await holdRequests(page, "POST", /\/tag-registry\/changes$/);
    const input = page.getByRole("textbox", { name: "loan 的显示名", exact: true });
    const original = await input.inputValue();
    await input.fill("first");
    await input.press("Enter");
    await writes.reach(1);
    await input.fill("second");
    await writes.refuse(0);
    await expect(page.locator("#toast")).toBeVisible();
    await expect(input).toHaveValue("second");
    expect(await exitPrompt(page)).toBe(true);
    await expect(input).toBeFocused();
    await input.press("Escape");
    await expect(input).toHaveValue(original);
    expect(await exitPrompt(page)).toBe(false);
    await input.press("Tab");
    await openView(page, "docs");
    await expect(page.locator("#docsView")).toBeVisible();
    expect((await loan(app)).displayLabel).toBe(original);
    expect(writes.count()).toBe(1);
  });
});

test("only the first destination wins while a tag edit is saving", async ({ page, app }) => {
  await openView(page, "tags");
  const writes = await holdRequests(page, "POST", /\/tag-registry\/changes$/);
  await page.getByRole("textbox", { name: "loan 的显示名", exact: true }).fill("saved before leaving");
  await openView(page, "docs");
  await writes.reach(1);
  await openView(page, "settings");
  await expect(page.locator("#tagsView")).toBeVisible();
  await writes.pass(0);
  await expect(page.locator("#docsView")).toBeVisible();
  await expect(page.locator("#settingsView")).toBeHidden();
  expect((await loan(app)).displayLabel).toBe("saved before leaving");
  expect(writes.count()).toBe(1);
});
