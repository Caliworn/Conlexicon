// Targeted checks after migration, also runnable against a clean BASE checkout.
const { test, expect } = require("./support/fixtures");
const { api, holdRequests, openView, reloadApp } = require("./support/app");

const list = page => page.locator("#entryList");
const active = page => list(page).locator(".entry-card.active");

async function letters(page, app) {
  const entries = Array.from("bcde").flatMap(letter => Array.from({ length: 300 }, (_, i) => {
    const lemma = letter + String(i).padStart(3, "0");
    return { id: "r-" + lemma, lemma };
  }));
  await api(app, "POST", "/api/import?overwrite=true", { id: app.dictionaryId, name: "Letters", entries });
  await reloadApp(page);
  await expect(page.locator("#displayLemma")).toHaveText("b000");
}
async function toggle(page, root) {
  await page.locator("#rootModeToggleButton").click();
  await expect(list(page).locator(".root-entry-group").first()).toBeVisible({ visible: root });
  await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
}
async function jump(page, label) {
  await page.locator(".list-navigator").hover();
  const tick = page.locator(".list-navigator-label", { hasText: new RegExp(`^${label}$`, "i") });
  await expect(tick).toBeVisible();
  const box = await tick.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
async function settle(page) {
  // The list measures visible cards and stabilizes anchors for up to eight frames.
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => {
    for (let frame = 0; frame < 10; frame++) await new Promise(requestAnimationFrame);
  });
}
async function exact(page, lemma) {
  await settle(page);
  const card = list(page).locator(`[data-entry-id="r-${lemma}"]`).first();
  await expect(card).toBeInViewport();
  const { top, inset } = await card.evaluate(node => {
    const container = node.closest("#entryList");
    return {
      top: node.getBoundingClientRect().top - container.getBoundingClientRect().top,
      inset: parseFloat(getComputedStyle(container).getPropertyValue("--edge-fade-size")),
    };
  });
  // Allow the card's padding and rounding, never a preceding short card.
  expect(top).toBeGreaterThanOrEqual(-1);
  expect(top).toBeLessThanOrEqual(inset + 10);
}
async function topBucket(page, expected) {
  const nav = page.locator(".list-navigator");
  await nav.hover();
  await expect(page.locator(".list-navigator-label").first()).toBeVisible();
  await nav.hover({ position: { x: 2, y: 1 } });
  await expect(page.locator(".list-navigator-bubble strong")).toHaveText(expected);
  await page.mouse.move(0, 0);
}

for (const root of [false, true]) {
  const name = root ? "root" : "entry";
  test("a delayed b001 detail cannot move the " + name + " list after switching modes and jumping to d", async ({ page, app }) => {
    await letters(page, app);
    if (!root) await toggle(page, true);
    const held = await holdRequests(page, "GET", /\/entries\/r-b001$/);
    await list(page).locator('[data-entry-id="r-b001"]').click();
    await held.reach(1);
    await toggle(page, root);
    await jump(page, "d");
    await expect(list(page).locator('[data-entry-id="r-d000"]')).toBeInViewport();
    await held.pass(0);
    await expect(page.locator("#displayLemma")).toHaveText("b001");
    await settle(page);
    await expect(list(page).locator('[data-entry-id="r-d000"]')).toBeInViewport();
    expect(held.count()).toBe(1);
  });

  test("a tick aligns the first short card in the " + name + " list", async ({ page, app }) => {
    await letters(page, app);
    if (root) await toggle(page, true);
    await jump(page, "d");
    await exact(page, "d000");
  });

  test.describe(name + " list rebuilt after a write in another tab", () => {
    test.use({ allowedConsoleErrors: [/^HTTP 409 GET .*\/(entries|root-groups)$/] });
    test("refreshes the saved overview and dictionary counts on addition and deletion", async ({ page, app }) => {
      test.setTimeout(60000);
      await letters(page, app);
      await page.locator("#entrySortButton").click();
      await page.getByRole("menuitemradio", { name: "Z → A" }).click();
      await expect(list(page).locator('[data-entry-id="r-e299"]')).toBeVisible();
      if (root) await toggle(page, true);
      await expect(active(page)).toHaveCount(0);
      // A73 requires a cached overview *before* the second tab writes.
      await topBucket(page, "e");
      const other = await page.context().newPage();
      const errors = [];
      other.on("pageerror", error => errors.push(error.message));
      other.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      try {
        await other.goto(app.url);
        await expect(other.locator("#displayLemma")).toHaveText("b000");
        await other.keyboard.press("Control+Shift+Enter");
        await other.locator("#lemmaInput").fill("z000");
        await other.keyboard.press("Control+s");
        await expect(other.locator("#displayLemma")).toHaveText("z000");
        await page.locator("#focusEntryListButton").click();
        await expect(active(page)).toBeInViewport();
        await expect(active(page)).toHaveAttribute("data-entry-id", "r-b000");
        await topBucket(page, "z");
        await expect(page.locator("#dictionaryMeta")).toContainText("1201 个词条 · 1201 个词根");
        await jump(page, "d");
        await exact(page, "d299");
        await other.locator("#editEntryButton").click();
        await other.locator("#deleteEntryButton").click();
        await other.locator("#confirmAcceptButton").click();
        await expect(other.locator("#dictionaryMeta")).toContainText("1200 个词条 · 1200 个词根");

        // Force a real out-of-window read. SQLite rejects the old cursor.
        const stale = page.waitForResponse(response => response.status() === 409);
        await list(page).evaluate(el => { el.scrollTop = el.scrollHeight * 0.6; });
        expect((await (await stale).json()).error.code).toBe("query_cursor_stale");
        await expect(page.locator("#dictionaryMeta")).toContainText("1200 个词条 · 1200 个词根");
        await topBucket(page, "e");
        await jump(page, "d");
        await exact(page, "d299");
        await openView(page, "manager");
        await expect(page.locator(".dictionary-manager-card.selected small")).toHaveText("1200 个词条 · 1200 个词根");
        await page.locator("#deleteDictionaryButton").click();
        await expect(page.locator("#confirmDialog")).toContainText("1200 个词条");
        await page.keyboard.press("Escape");
        expect(errors).toEqual([]);
      } finally {
        await other.close();
      }
    });
  });
}
