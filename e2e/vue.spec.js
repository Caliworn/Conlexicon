// Run against the built application, including real SQLite commits before held replies.
const { test, expect } = require("./support/fixtures");
const { holdRequests, openView, api } = require("./support/app");

test("adding a tag preserves a later draft and its selection across the reply and a layout change", async ({ page, app }) => {
  await openView(page, "tags");
  await page.locator("#tagManagerAddButton").click();
  const field = page.locator("#tagManagerAddInput");
  const held = await holdRequests(page, "POST", /\/tag-registry\/changes$/);
  await field.fill("first-label");
  await field.press("Enter");
  await held.reach(1);
  const route = held.route(0);
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  await field.fill("next-label");
  await field.evaluate(input => input.setSelectionRange(1, 4));
  await route.fulfill({ response });
  await expect(page.locator('[data-tag="first-label"]')).toBeVisible();
  await expect(field).toHaveValue("next-label");
  expect(await field.evaluate(node => [node.selectionStart, node.selectionEnd])).toEqual([1, 4]);
  await page.locator('[data-tag-view="compact"]').click();
  await expect(field).toHaveValue("next-label");
  expect(held.count()).toBe(1);
  const saved = await api(app, "GET", "/api/dictionaries/" + app.dictionaryId + "/tag-registry");
  expect(saved.tags.filter(row => row.tag === "first-label")).toHaveLength(1);
});

test("tag label acknowledgement preserves the live input, selection and native undo", async ({ page }) => {
  await openView(page, "tags");
  const row = page.locator('[data-tag="loan"]');
  const label = row.locator('[data-tag-control="label"]');
  const original = await label.inputValue();
  const held = await holdRequests(page, "POST", /\/tag-registry\/changes$/);
  await label.focus();
  await label.press("End");
  await page.keyboard.type("edited");
  const node = await label.elementHandle();
  await label.press("Enter");
  await held.reach(1);
  await label.evaluate(input => input.setSelectionRange(1, 2));
  await held.pass(0);
  await expect(row.locator(".tag-row-chip")).toContainText("edited");
  expect(await node.evaluate(input => input === document.activeElement)).toBe(true);
  expect(await label.evaluate(input => [input.selectionStart, input.selectionEnd])).toEqual([1, 2]);
  await label.press("Control+z");
  await expect(label).toHaveValue(original);
});

for (const width of [375, 1280]) {
  test("normal pages start at the top after leaving a tall settings page at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 610 });
    const go = async name => {
      if (width < 800) await page.locator("#mobileNavButton").click();
      await openView(page, name);
      await expect(page.locator("#" + name + "View")).toBeVisible();
    };
    await go("settings");
    const scroll = () => page.evaluate(() => (innerWidth < 800 ? document.querySelector(".workspace") : document.scrollingElement).scrollTop);
    await page.evaluate(() => {
      const area = innerWidth < 800 ? document.querySelector(".workspace") : document.scrollingElement;
      area.scrollTop = area.scrollHeight;
    });
    await expect.poll(scroll).toBeGreaterThan(300);
    await go("ipa");
    await expect.poll(scroll).toBe(0);
  });
}

test("edit shortcut cannot send input underneath a mobile navigation drawer", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 610 });
  await page.locator("#mobileNavButton").click();
  await expect(page.locator("#appShell")).toHaveAttribute("data-nav-drawer", "open");
  await page.keyboard.press("Control+e");
  await expect(page.locator("#appShell")).toHaveAttribute("data-nav-drawer", "closed");
  await expect(page.locator("#lemmaInput")).toBeFocused();
});

test("selecting a different entry in the narrow drawer reveals the new lemma", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 610 });
  await page.locator("#editEntryButton").click();
  await page.locator("#notesInput").fill("long notes for mobile\n".repeat(90));
  await page.keyboard.press("Control+s");
  await expect(page.locator("#displayEntryNotes")).toContainText("long notes for mobile");
  const area = page.locator(".workspace");
  await area.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect.poll(() => area.evaluate(node => node.scrollTop)).toBeGreaterThan(300);
  const title = page.locator("#displayLemma");
  const original = await title.innerText();
  await page.locator("#mobileEntryListButton").click();
  await page.locator("#entryList .entry-card:not(.active)").first().click();
  await expect(page.locator("#appShell")).toHaveAttribute("data-browser-drawer", "closed");
  await expect(title).not.toHaveText(original);
  await expect(title).toBeInViewport({ ratio: 1 });
});

for (const partial of [false, true]) {
  test("adding optional fields preserves the existing " + (partial ? "partial" : "full") + " definition and undo stack", async ({ page }) => {
    if (partial) await page.locator('#entryDisplay [data-edit-section="definitions"]').click({ button: "right" });
    else await page.locator("#editEntryButton").click();
    const form = page.locator(partial ? ".inline-partial-edit-form" : "#entryForm");
    const row = form.locator(".definition-form-card").first();
    const meaning = row.locator('[data-field="meaning"]');
    const before = await meaning.inputValue();
    const node = await meaning.elementHandle();
    await meaning.press("Control+End");
    await page.keyboard.type("edited");
    await meaning.evaluate(input => input.setSelectionRange(1, 3));
    await row.locator('[data-optional-definition-field="note"]').click();
    await expect(row.locator('[data-field="note"]')).toBeFocused();
    await form.locator('#addDefinitionButton, [data-action="add-partial-definition"]').click();
    await form.locator(".definition-remove-button").last().click();
    expect(await node.evaluate(input => [input.isConnected, input.selectionStart, input.selectionEnd])).toEqual([true, 1, 3]);
    await meaning.press("Control+z");
    await expect(meaning).toHaveValue(before);
  });
}
