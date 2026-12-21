// Entry reads can outlive their selection. Stop the actual HTTP request
// and decide whether to return the response before or after navigating.
const { test, expect } = require("./support/fixtures");
const { getEntry, holdRequests } = require("./support/app");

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
