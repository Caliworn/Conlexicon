// Quick entry and the lexical network, beyond the keys covered in overlays.spec.js: creating
// entries in a row, handing a draft to the full editor, and moving through related entries.
const { test, expect } = require("./support/fixtures");
const { api, getEntry, holdRequests, reloadApp } = require("./support/app");

const quickEntry = (page) => page.getByRole("dialog", { name: "快速录入" });
const field = (page, name) => quickEntry(page).getByRole("textbox", { name, exact: true });
const confirmDialog = (page) => page.getByRole("dialog", { name: "确认操作" });

function countEntryCreations(page) {
  const creations = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/entries$/.test(new URL(request.url()).pathname)) creations.push(request.url());
  });
  return creations;
}

async function openQuickEntry(page) {
  await page.getByRole("button", { name: "快速录入" }).click();
  await expect(quickEntry(page)).toBeVisible();
  await expect(field(page, "词形")).toBeFocused();
}

test.describe("quick entry", () => {
  test("Enter walks the fields and Ctrl+Enter creates the entry, then starts the next", async ({ page, app }) => {
    await openQuickEntry(page);

    await page.keyboard.type("quickone");
    await page.keyboard.press("Enter");
    await expect(field(page, "发音")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(field(page, "发音")).not.toHaveValue("");
    await page.keyboard.press("Enter");
    await expect(field(page, "标签")).toBeFocused();
    await page.keyboard.type("n");
    await page.keyboard.press("Enter");
    await expect(field(page, "释义 1")).toBeFocused();
    await page.keyboard.type("quick meaning");

    const created = page.waitForResponse((response) => response.request().method() === "POST"
      && /\/entries$/.test(new URL(response.url()).pathname) && response.ok());
    await page.keyboard.press("Control+Enter");
    const { entry } = await (await created).json();

    await expect(field(page, "词形")).toBeFocused();
    await expect(field(page, "词形")).toHaveValue("");
    await expect(quickEntry(page).locator("#quickEntryRecentList")).toContainText("quickone");
    const saved = await getEntry(app, entry.id);
    expect(saved).toMatchObject({ lemma: "quickone", tags: ["n"] });
    expect(saved.pronunciation).not.toBe("");
    expect(saved.definitions[0].meaning).toBe("quick meaning");

    // The next entry offers the last tags with Tab.
    await page.keyboard.type("quicktwo");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(field(page, "标签")).toHaveValue("n");
  });

  test("an earlier full edit receipt keeps the entry and tags added through quick entry", async ({ page, app }) => {
    const base = `/api/dictionaries/${app.dictionaryId}`;
    const entryId = await page.locator("#entryList .entry-card.active").getAttribute("data-entry-id");
    const { summary } = await api(app, "GET", base);
    const updates = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#notesInput").fill("earlier update");
    await page.keyboard.press("Control+s");
    await updates.reach(1);
    const previous = await updates.route(0).fetch();
    expect(previous.ok()).toBe(true);

    await openQuickEntry(page);
    await field(page, "词形").fill("latercreation");
    await field(page, "标签").fill("laterlabel");
    await page.keyboard.press("Control+Enter");
    await expect(quickEntry(page).locator("#quickEntryRecentList")).toContainText("latercreation");
    await page.keyboard.press("Escape");
    await expect(quickEntry(page)).toBeHidden();
    await expect(page.locator("#notesInput")).toHaveValue("earlier update");
    await expect(page.locator("#entryForm")).toHaveJSProperty("inert", true);

    const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === base && response.ok());
    await updates.route(0).fulfill({ response: previous });
    const latest = await (await refreshed).json();
    expect(latest.summary.entryCount).toBe(summary.entryCount + 1);
    expect(latest.tagRegistry.some((row) => row.tag === "laterlabel")).toBe(true);
    await expect(page.locator("#displayEntryNotes")).toHaveText("earlier update");
    await expect(page.locator("#dictionaryMeta")).toContainText(`${summary.entryCount + 1} 个词条`);
    await expect(page.locator("#entryList .entry-card.active")).toHaveAttribute("data-entry-id", entryId);
    await page.locator("#searchInput").fill("latercreation");
    await expect(page.locator("#entryList .entry-card")).toHaveCount(1);
    await expect(page.locator("#entryList .entry-card")).toContainText("latercreation");
  });

  test("a missing lemma is reported and nothing is created", async ({ page }) => {
    const creations = countEntryCreations(page);
    await openQuickEntry(page);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("meaning without a lemma");
    await page.keyboard.press("Control+Enter");

    await expect(quickEntry(page).locator("#quickEntryMessage")).toHaveText("请填写词形");
    await expect(field(page, "词形")).toBeFocused();
    expect(creations).toEqual([]);
  });

  test("Full Edit hands the draft to the full editor", async ({ page }) => {
    const creations = countEntryCreations(page);
    await openQuickEntry(page);
    await page.keyboard.type("handedover");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("v");

    await quickEntry(page).getByRole("button", { name: /完整编辑/ }).click();
    await expect(quickEntry(page)).toBeHidden();
    await expect(page.locator("#lemmaInput")).toHaveValue("handedover");
    await expect(page.locator("#tagsInput")).toHaveValue("v");
    await expect(page.locator("#lemmaInput")).toBeFocused();
    expect(creations).toEqual([]);
  });

  test("a created entry opens from the recent list, and an empty quick entry closes at once", async ({ page }) => {
    await openQuickEntry(page);
    await page.keyboard.type("recentone");
    const created = page.waitForResponse((response) => response.request().method() === "POST"
      && /\/entries$/.test(new URL(response.url()).pathname) && response.ok());
    await page.keyboard.press("Control+Enter");
    const { entry } = await (await created).json();

    await quickEntry(page).locator(`[data-quick-entry-open="${entry.id}"]`).click();
    await expect(quickEntry(page)).toBeHidden();
    await expect(page.locator("#displayLemma")).toHaveText("recentone");

    await openQuickEntry(page);
    await quickEntry(page).getByRole("button", { name: "关闭" }).click();
    await expect(quickEntry(page)).toBeHidden();
    await expect(confirmDialog(page)).toHaveCount(0);
  });
});

test("the lexical network moves to a related entry and shows it after closing", async ({ page, app }) => {
  const parentId = await page.locator("#entryList .entry-card.active").getAttribute("data-entry-id");
  const parent = await getEntry(app, parentId);
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
    entry: {
      lemma: "networkchild",
      pronunciation: "",
      tags: ["n"],
      definitions: [],
      etymology: { sources: [{ entryId: parentId, text: parent.lemma }], description: "" },
    },
  });
  await reloadApp(page);
  await expect(page.locator("#displayLemma")).toHaveText(parent.lemma);

  // Nodes leaving the scene stay in it while they fade out, marked inactive.
  await page.getByRole("button", { name: "词汇网络" }).click();
  const network = page.locator("#lexicalNetworkPanel");
  await expect(network.locator('.network-svg-node.focus[data-network-active="true"]')).toHaveAccessibleName(new RegExp(`^${parent.lemma}`));
  const child = network.locator('.network-svg-node.derived[data-network-active="true"]').filter({ has: page.locator("text", { hasText: "networkchild" }) });
  await expect(child).toHaveCount(1);

  await child.focus();
  await page.keyboard.press("Enter");
  await expect(network.locator('.network-svg-node.focus[data-network-active="true"]')).toHaveAccessibleName(/^networkchild/);
  await expect(network.locator('.network-svg-node.source[data-network-active="true"]')).toHaveAccessibleName(new RegExp(`^${parent.lemma}`));

  await page.keyboard.press("Escape");
  await expect(network).toBeHidden();
  await expect(page.locator("#displayLemma")).toHaveText("networkchild");
});
