// Composition is owned by the focused input. Escape and Ctrl+S may arrive
// marked as composing, or with the compatibility key code 229.
const { test, expect } = require("./support/fixtures");

const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function composing(target, key, keyCode = 0) {
  return target.evaluate((node, { key, keyCode }) => {
    const event = new KeyboardEvent("keydown", {
      key, keyCode, ctrlKey: key === "s" || key === "Enter", isComposing: keyCode !== 229, bubbles: true, cancelable: true,
    });
    node.dispatchEvent(event);
    return event.defaultPrevented;
  }, { key, keyCode });
}
test("a composing shortcut cannot create a new entry or request an edit save", async ({ page }) => {
  const calls = [];
  page.on("request", request => {
    if (["POST", "PUT"].includes(request.method()) && /\/entries(?:\/[^/]+)?$/.test(request.url())) calls.push(request.url());
  });
  const button = page.locator("#editEntryButton");
  await button.focus();
  expect(await composing(button, "Enter")).toBe(false);
  await frame(page);
  await expect(page.getByRole("dialog", { name: "快速录入" })).toBeHidden();
  await button.click();
  const field = page.locator("#lemmaInput");
  await field.fill("some unfinished text");
  expect(await composing(field, "s")).toBe(false);
  expect(await composing(field, "Enter", 229)).toBe(false);
  await frame(page);
  expect(calls).toEqual([]);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("some unfinished text");
});

test("IME Escape cannot answer the prompt above quick entry", async ({ page }) => {
  const quick = page.getByRole("dialog", { name: "快速录入" });
  await page.getByRole("button", { name: "快速录入" }).click();
  const lemma = quick.getByRole("textbox", { name: "词形" });
  await lemma.fill("未完");
  await quick.getByRole("button", { name: "关闭" }).click();
  const prompt = page.getByRole("dialog", { name: "确认操作" });
  const accept = prompt.locator("#confirmAcceptButton");
  await expect(accept).toBeFocused();
  expect(await composing(accept, "Escape")).toBe(false);
  expect(await composing(accept, "Escape", 229)).toBe(false);
  await expect(prompt).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(prompt).toBeHidden();
  await expect(lemma).toHaveValue("未完");
});

test("an open entry menu ignores a composition Escape and restores focus on ordinary Escape", async ({ page }) => {
  const card = page.locator("#entryList .entry-card[data-entry-id]").nth(2);
  await card.focus();
  await card.click({ button: "right" });
  const menu = page.locator(".entry-context-menu");
  const item = menu.getByRole("menuitem").first();
  await expect(item).toBeFocused();
  expect(await composing(item, "Escape")).toBe(false);
  await expect(menu).toBeVisible();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem").last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(card).toBeFocused();
});

test("entry menus ignore a queued list scroll but close on the next position change", async ({ page }) => {
  const list = page.locator("#entryList");
  const card = list.locator(".entry-card[data-entry-id]").nth(2);
  await card.evaluate(button => {
    const list = button.closest("#entryList");
    list.scrollTop += 12;
    const rect = button.getBoundingClientRect();
    button.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, clientX: rect.left + 5, clientY: rect.top + 5,
    }));
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const menu = page.getByRole("menu", { name: "词条操作" });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await list.evaluate(node => { node.scrollTop += 24; });
  await expect(menu).toBeHidden();
});

test("Edge commits a CJK composition in place with one undo step and persists combining IPA", async ({ page, app }) => {
  const { getEntry } = require("./support/app");
  const id = await page.locator("#entryList .entry-card.active").getAttribute("data-entry-id");
  await page.locator("#editEntryButton").click();
  const field = page.locator("#lemmaInput");
  const original = await field.inputValue();
  const handle = await field.elementHandle();
  await field.press("End");
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const text of ["ci", "词", "词形"]) {
      await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await expect(field).toHaveValue(original + text);
      expect(await handle.evaluate(node => document.activeElement === node)).toBe(true);
    }
    await cdp.send("Input.insertText", { text: "词形" });
  } finally {
    await cdp.detach();
  }
  await expect(field).toHaveValue(original + "词形");
  await field.press("Control+z");
  await expect(field).toHaveValue(original);
  await field.press("Control+y");
  await expect(field).toHaveValue(original + "词形");
  const ipa = page.locator("#pronunciationInput");
  await ipa.fill("t͡s.ã");
  await ipa.press("Control+s");
  await expect(page.locator("#displayLemma")).toHaveText(original + "词形");
  const saved = await getEntry(app, id);
  expect(saved.lemma).toBe(original + "词形");
  expect(saved.pronunciation.normalize("NFD")).toBe("t͡s.ã".normalize("NFD"));
});

test("entry and tag hints show markup-shaped data literally and retire old descriptions", async ({ page, app }) => {
  const { api, getEntry, putSettings, reloadApp } = require("./support/app");
  const selected = page.locator("#entryList .entry-card.active");
  const entry = await getEntry(app, await selected.getAttribute("data-entry-id"));
  const text = '<em class="literal">A & B</em> {{ value }}';
  const tags = ["n", "v", "loan", "body", "other", "<b>raw</b>"];
  const updated = {
    ...entry, pronunciation: "ã", tags,
    definitions: [{ ...entry.definitions[0], meaning: text }, { meaning: "another <br> line", tags: ["n"] }],
  };
  await api(app, "PUT", "/api/dictionaries/" + app.dictionaryId + "/entries/" + entry.id, updated);
  await putSettings(app, { entryListTagDisplayLimit: 2, entryListTagsIncludeParts: true });
  await reloadApp(page);
  const tip = page.locator("#appTooltip");
  const chip = selected.locator(".chip:not(.ellipsis-chip)").first();
  await chip.hover();
  await expect(tip.locator(".tag-tooltip-row").first()).toBeVisible();
  await expect(chip).toHaveAttribute("aria-describedby", "appTooltip");
  const more = selected.locator(".ellipsis-chip");
  await more.hover();
  await expect(tip.locator(".app-tooltip-chip-list")).toContainText("<b>raw</b>");
  await expect(tip.locator("b")).toHaveCount(0);
  await expect(chip).not.toHaveAttribute("aria-describedby", "appTooltip");
  await page.locator("#openLexicalNetworkButton").click();
  const node = page.locator('#networkNodes [data-entry-id="' + entry.id + '"]');
  await node.focus();
  await expect(tip.locator(".network-tooltip-content")).toContainText(text);
  await expect(tip.locator(".network-definition-list p")).toHaveCount(2);
  await expect(tip.locator(".literal,br")).toHaveCount(0);
  await expect(tip).toContainText("another <br> line");
  await page.keyboard.press("Escape");
  await expect(tip.locator(".network-tooltip-content")).toHaveCount(0);
  await expect(more).not.toHaveAttribute("aria-describedby", "appTooltip");
});
