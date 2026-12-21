// Entry reads can outlive their selection. Stop the actual HTTP request
// and decide whether to return the response before or after navigating.
const { test, expect } = require("./support/fixtures");
const { api, getEntry, holdRequests, reloadApp } = require("./support/app");

const cards = (page) => page.locator("#entryList .entry-card");
const selected = (page) => page.locator("#entryList .entry-card.active");
const lemma = (page) => page.locator("#displayLemma");
const holdDetail = (page, id) => holdRequests(page, "GET", new RegExp(`/entries/${id}$`));

async function chooseCard(page, app, index) {
  const card = cards(page).nth(index);
  const target = await getEntry(app, await card.getAttribute("data-entry-id"));
  const reads = await holdDetail(page, target.id);
  await card.click();
  await reads.reach(1);
  return { target, reads };
}

// Wait through delivery even when the response has no visible effect.
async function deliver(page, route, respond) {
  const finished = page.waitForEvent("requestfinished", (request) => request === route.request());
  await respond();
  await finished;
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

for (const timing of ["success", "failure", "pending"]) {
  test.describe(`new draft during a detail read (${timing})`, () => {
    if (timing === "failure") test.use({ allowedConsoleErrors: [/HTTP 500 GET .*\/entries\//] });

    test("cancel restores the target, reusing a success or retrying a failed read", async ({ page, app }) => {
      const { target, reads } = await chooseCard(page, app, 2);
      await page.keyboard.press("Control+Shift+Enter");
      const draft = page.locator("#lemmaInput");
      await draft.fill("unfinished");
      if (timing !== "pending") {
        await deliver(page, reads.route(0), () => timing === "success" ? reads.pass(0) : reads.fail(0));
      }
      await expect(draft).toBeFocused();
      await expect(draft).toHaveValue("unfinished");

      await page.locator("#cancelEditButton").click();
      await expect(selected(page)).toHaveAttribute("data-entry-id", target.id);
      if (timing === "failure") {
        await reads.reach(2);
        await reads.pass(1);
      }
      if (timing === "pending") await reads.pass(0);
      await expect(lemma(page)).toHaveText(target.lemma);
      await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", false);
      expect(reads.count()).toBe(timing === "failure" ? 2 : 1);
    });
  });
}

const networkButton = (page) => page.locator("#openLexicalNetworkButton");
const detailPanel = (page) => page.locator("#entryDetailPanel");

async function leaveNetworkForChild(page, app) {
  const parent = await getEntry(app, await selected(page).getAttribute("data-entry-id"));
  const { entry } = await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
    lemma: "zznetworkchild", etymology: { sources: [{ entryId: parent.id, text: parent.lemma }] },
  });
  await reloadApp(page);
  await expect(lemma(page)).toHaveText(parent.lemma);
  const target = await holdDetail(page, entry.id);
  await networkButton(page).click();
  const network = page.locator("#lexicalNetworkPanel");
  const child = network.locator('.network-svg-node.derived[data-network-active="true"]')
    .filter({ has: page.locator("text", { hasText: entry.lemma }) });
  await child.focus();
  await page.keyboard.press("Enter");
  await expect(network.locator('.network-svg-node.focus[data-network-active="true"]')).toHaveAccessibleName(/^zznetworkchild/);
  await page.keyboard.press("Escape");
  await expect(network).toBeHidden();
  await target.reach(1);
  return { entry, target };
}

test("closing the network restores focus once the target can be used", async ({ page, app }) => {
  const { entry, target } = await leaveNetworkForChild(page, app);
  await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", true);
  await target.pass(0);
  await expect(lemma(page)).toHaveText(entry.lemma);
  await expect(networkButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#lexicalNetworkPanel")).toBeFocused();
  await page.locator("#closeLexicalNetworkButton").click();
  await expect(networkButton(page)).toBeFocused();
  expect(target.count()).toBe(1);
});

for (const destination of ["search", "quick entry"]) {
  test(`a delayed network destination leaves focus in ${destination}`, async ({ page, app }) => {
    const { entry, target } = await leaveNetworkForChild(page, app);
    const input = destination === "search" ? page.locator("#searchInput")
      : page.locator("#quickEntryPanel").getByRole("textbox", { name: "词形", exact: true });
    if (destination === "quick entry") await page.keyboard.press("Control+Enter");
    await input.focus();
    await deliver(page, target.route(0), () => target.pass(0));
    await expect(lemma(page)).toHaveText(entry.lemma);
    await expect(input).toBeFocused();
    await page.keyboard.type("keep");
    await expect(input).toHaveValue("keep");
  });
}

test.describe("network destination failure", () => {
  test.use({ allowedConsoleErrors: [/HTTP 500 GET .*\/entries\/|Test failure/] });

  test("the detail panel keeps focus through a failed read", async ({ page, app }) => {
    const { target } = await leaveNetworkForChild(page, app);
    await expect(detailPanel(page)).toBeFocused();
    await target.fail(0);
    await expect(lemma(page)).toHaveText("无法加载词条详情");
    await expect(detailPanel(page)).toBeFocused();
  });
});
