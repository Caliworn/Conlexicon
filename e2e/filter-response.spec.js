// A filter opened from another page loads its results asynchronously. An edit or new entry
// started while they load must survive their arrival: the results only update the list
// (CHANGELOG 2026-12-10, "修复").
const { test, expect } = require("./support/fixtures");
const { openView } = require("./support/app");

const entryCards = (page) => page.locator("#entryList .entry-card");

// Holds the filtered entry query until release() is called.
async function holdFilterResults(page) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route((url) => url.pathname.endsWith("/entries") && url.searchParams.has("filter"), async (route) => {
    await gate;
    await route.continue();
  });
  const arrived = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith("/entries") && url.searchParams.has("filter");
  });
  return { release, arrived };
}

async function openNounFilterFromTags(page) {
  await openView(page, "tags");
  await page.getByRole("button", { name: "查看使用 n 的 8 个词条" }).click();
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
}

test("an edit started while filter results load stays open", async ({ page }) => {
  const shownLemma = (await page.locator("#entryDisplay h3").first().textContent()).trim();
  const results = await holdFilterResults(page);
  await openNounFilterFromTags(page);

  await page.getByRole("button", { name: "编辑词条" }).click();
  await page.locator("#lemmaInput").fill("editedwhileloading");
  results.release();
  await results.arrived;

  await expect(entryCards(page)).toHaveCount(8);
  await expect(page.locator("#lemmaInput")).toBeVisible();
  await expect(page.locator("#lemmaInput")).toHaveValue("editedwhileloading");
  await expect(page.locator("#entryDisplay h3").first()).toHaveText(shownLemma);
});

test("a new entry started while filter results load stays open", async ({ page }) => {
  const results = await holdFilterResults(page);
  await openNounFilterFromTags(page);

  await page.locator("body").focus();
  await page.keyboard.press("Control+Shift+Enter");
  await page.locator("#lemmaInput").fill("newwhileloading");
  results.release();
  await results.arrived;

  await expect(entryCards(page)).toHaveCount(8);
  await expect(page.locator("#lemmaInput")).toBeVisible();
  await expect(page.locator("#lemmaInput")).toHaveValue("newwhileloading");
});
