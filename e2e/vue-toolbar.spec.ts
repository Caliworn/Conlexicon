import { test, expect } from "./support/fixtures.ts";
import { boxOf, dataAttribute, holdRequests } from "./support/app.ts";

test("a delayed active filter result cannot reset the user's next part-of-speech draft", async ({ page }) => {
  const reads = await holdRequests(page, "GET", /\/entries$/);
  const trigger = page.locator("#entryFilterButton");
  const menu = page.locator("#entryFilterMenu");
  const nouns = menu.getByRole("radio", { name: "noun", exact: true });
  const without = menu.getByRole("radio", { name: "无词性" });
  await trigger.click();
  await nouns.click();
  await menu.getByRole("button", { name: "应用" }).click();
  await reads.reach(1);
  await trigger.click();
  await expect(nouns).toHaveAttribute("aria-checked", "true");
  await without.click();
  await expect(without).toBeFocused();
  await reads.pass(0);
  await expect(page.locator("#entryListStatusCount")).toHaveText(/^\d+ 条$/);
  await expect(without).toHaveAttribute("aria-checked", "true");
  await expect(without).toBeFocused();
  await menu.getByRole("button", { name: "应用" }).click();
  await reads.reach(2);
  const filter = new URL(reads.route(1).request().url()).searchParams.get("filter");
  expect(JSON.parse(filter!)).toMatchObject({ part: "__conlexicon_no_part__" });
  await reads.pass(1);
  await expect(page.locator("#activeFilterLabel")).toContainText("无词性");
});

test("settling a search keeps the original focused field control and its name", async ({ page }) => {
  const reads = await holdRequests(page, "GET", /\/entries$/);
  await page.locator("#searchInput").fill("a");
  await reads.reach(1);
  await page.locator("#entrySearchConfigButton").click();
  const field = page.locator('[data-runtime-search-enabled="lemma"]');
  await expect(field).toBeFocused();
  const original = await field.elementHandle();
  await reads.pass(0);
  await expect(page.locator("#entryListStatusCount")).toHaveText(/^\d+ 条结果$/);
  await expect(field).toBeFocused();
  expect(await original.evaluate(node => node === document.activeElement)).toBe(true);
  await expect(field).toHaveAccessibleName(/参与搜索/);
  await field.press("Escape");
  await expect(page.locator("#entrySearchConfigButton")).toBeFocused();
});

test("on narrow screens the top menu owns Escape before the drawer", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.locator("#mobileEntryListButton").click();
  const drawer = page.locator("#entryBrowser");
  for (const id of ["Sort", "SearchConfig", "Filter"]) {
    const trigger = page.locator("#entry" + id + "Button");
    const menu = page.locator("#entry" + id + "Menu");
    await trigger.click();
    await expect(menu).toBeVisible();
    expect(await menu.evaluate(panel => panel.parentElement === document.body)).toBe(true);
    const box = await boxOf(menu);
    expect(box.x).toBeGreaterThanOrEqual(10);
    expect(box.x + box.width).toBeLessThanOrEqual(350);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(drawer).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
});

test("keyboard sorting remembers direction between dates and restores alphabetical order", async ({ page }) => {
  const button = page.locator("#entrySortButton");
  const sort = page.locator("#entrySortMenu");
  const rows = sort.getByRole("menuitemradio");
  const cards = page.locator("#entryList .entry-card");
  const initial = await dataAttribute(cards.first(), "data-entry-id");
  const requests: (string | null)[] = [];
  page.on("request", item => {
    const url = new URL(item.url());
    if (/\/entries$/.test(url.pathname)) requests.push(url.searchParams.get("sort"));
  });
  for (const [command, label, value] of [
    ["ArrowDown", "编辑时间", "updatedDesc"],
    ["End", "最早在前", "updatedAsc"],
    ["ArrowDown", "创建时间", "createdAsc"],
    ["Home", "词形", "lemmaAsc"],
  ]) {
    await button.press("ArrowDown");
    await page.keyboard.press(command);
    await expect(rows.filter({ hasText: label })).toBeFocused();
    // Returning to the original sort uses its cached first window.
    const response = value === "lemmaAsc" ? null : page.waitForResponse(item => {
      const url = new URL(item.url());
      return /\/entries$/.test(url.pathname) && url.searchParams.get("sort") === value;
    });
    await page.keyboard.press("Enter");
    if (response) await response;
    else {
      await expect(button).toHaveAccessibleName(/词形 · A → Z/);
      await expect(cards.first()).toHaveAttribute("data-entry-id", initial);
    }
    await expect(button).toBeFocused();
    await expect(sort).toBeHidden();
  }
  expect(requests).toEqual(["updatedDesc", "updatedAsc", "createdAsc"]);
});

test("disabling the last active field is refused without disturbing keyboard focus", async ({ page }) => {
  await page.locator("#entrySearchConfigButton").click();
  const inputs = page.locator("[data-runtime-search-enabled]");
  await expect(inputs).toHaveCount(8);
  for (const checkbox of (await inputs.all()).slice(1)) await checkbox.uncheck();
  await inputs.first().press("Space");
  await expect(page.locator("#toast")).toContainText("请至少启用一个搜索字段");
  await expect(inputs.first()).toBeChecked();
  await expect(inputs.first()).toBeFocused();
  await expect(page.locator("[data-runtime-search-fuzzy]").nth(1)).toBeDisabled();
  await page.locator("#entrySearchDefaultButton").click();
  await expect(page.locator("[data-runtime-search-enabled]:checked")).toHaveCount(8);
  await expect(page.locator("#entrySearchDefaultButton")).toBeDisabled();
});
