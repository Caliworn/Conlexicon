// A filter opened from another page loads its results asynchronously. An edit or new entry
// started while they load must survive their arrival: the results only update the list
// (CHANGELOG 2026-12-10, "修复").
import { required } from "../scripts/test-assertions.mts";
import type { Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, getEntry, holdRequests, openView } from "./support/app.ts";

const entryCards = (page: Page) => page.locator("#entryList .entry-card");

// Holds the filtered entry query until release() is called.
async function holdFilterResults(page: Page) {
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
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

async function openNounFilterFromTags(page: Page) {
  await openView(page, "tags");
  await page.getByRole("button", { name: "查看使用 n 的 8 个词条" }).click();
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
}

test("an edit started while filter results load stays open", async ({ page }) => {
  // The heading says that the detail is loading until it arrives.
  const shownLemma = required(await page.locator("#entryList .entry-card.active strong").first().textContent()).trim();
  await expect(page.locator("#entryDisplay h3").first()).toHaveText(shownLemma);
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

test.describe("choosing another entry while filter results load", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 PUT .*\/entries\/|Test failure/] });

  for (const discarded of [false, true]) {
    test(`the chosen entry stays selected${discarded ? " after discarding an unconfirmed save" : ""}`, async ({ page, app }) => {
      const results = await holdFilterResults(page);
      await openNounFilterFromTags(page);
      if (discarded) {
        const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
        await page.getByRole("button", { name: "编辑词条" }).click();
        await page.locator("#notesInput").fill("uncertain");
        await page.keyboard.press("Control+s");
        await writes.reach(1);
        await writes.fail(0);
        await expect(page.locator("#toast")).toContainText("保存结果未确认");
      }
      // An overlay covers the waiting list, but its cards still take the keyboard.
      const target = page.locator("#entryList .entry-card:not(.active)").nth(4);
      const id = await dataAttribute(target, "data-entry-id");
      const { lemma } = await getEntry(app, id);
      await target.press("Enter");
      if (discarded) await page.getByRole("button", { name: "放弃更改" }).click();
      await expect(page.locator("#entryDisplay h3").first()).toHaveText(lemma);
      results.release();
      await expect(entryCards(page)).toHaveCount(8);
      expect(await dataAttribute(entryCards(page).first(), "data-entry-id")).not.toBe(id);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("#entryDisplay h3").first()).toHaveText(lemma);
    });
  }
});

test.describe("finishing with an entry while filter results load", () => {
  const actions = {
    "saving a full edit": async (page: Page) => {
      await page.getByRole("button", { name: "编辑词条" }).click();
      await page.locator("#notesInput").fill("saved while loading");
      await page.keyboard.press("Control+s");
      await expect(page.locator("#displayEntryNotes")).toHaveText("saved while loading");
    },
    "saving a local edit": async (page: Page) => {
      await page.locator('#entryDisplay [data-edit-section="basic"]').click({ button: "right" });
      await page.locator('.inline-partial-edit-form [data-field="pronunciation"]').fill("saved");
      await page.keyboard.press("Control+s");
      await expect(page.locator("#displayPronunciation")).toHaveText("saved");
    },
    "cancelling an edit": async (page: Page) => {
      await page.getByRole("button", { name: "编辑词条" }).click();
      await page.locator("#notesInput").fill("dropped");
      await page.locator("#cancelEditButton").click();
      await expect(page.locator("#entryDisplay")).toBeVisible();
    },
    "closing the lexical network": async (page: Page) => {
      await page.locator("#openLexicalNetworkButton").click();
      await expect(page.locator("#lexicalNetworkPanel")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("#lexicalNetworkPanel")).toBeHidden();
    },
  };
  for (const [label, act] of Object.entries(actions)) {
    test(`${label} keeps that entry selected`, async ({ page }) => {
      const selected = page.locator("#entryList .entry-card.active");
      const heading = page.locator("#entryDisplay h3").first();
      const id = await dataAttribute(selected, "data-entry-id");
      const lemma = required(await selected.locator("strong").first().textContent()).trim();
      await expect(heading).toHaveText(lemma);
      const results = await holdFilterResults(page);
      await openNounFilterFromTags(page);
      await act(page);
      results.release();
      await expect(entryCards(page)).toHaveCount(8);
      expect(await dataAttribute(entryCards(page).first(), "data-entry-id")).not.toBe(id);
      // A replaced selection would show the old heading until its detail arrives.
      await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
      await expect(heading).toHaveText(lemma);
    });
  }
});

test("without an edit, the filter shows its first result", async ({ page }) => {
  await openNounFilterFromTags(page);
  await expect(entryCards(page)).toHaveCount(8);
  const first = entryCards(page).first();
  await expect(first).toHaveClass(/\bactive\b/);
  const lemma = required(await first.locator(".entry-card-header strong").textContent()).trim();
  await expect(page.locator("#entryDisplay h3").first()).toHaveText(lemma);
});

// Cycling, clearing and retrying the filter update the list around an open edit.
test("cycling and clearing the filter keep an open edit", async ({ page }) => {
  await openView(page, "analysis");
  await page.locator("#analysisView .analysis-coverage-row").filter({ hasText: "例句" }).click();
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
  const cycle = page.locator("#activeFilterCycleButton");
  await expect(cycle).toBeVisible();

  await page.getByRole("button", { name: "编辑词条" }).click();
  await page.locator("#lemmaInput").fill("keptacrossfilters");
  const label = required(await page.locator("#activeFilterLabel").textContent());

  await cycle.click();
  await expect(page.locator("#activeFilterLabel")).not.toHaveText(label);
  await expect(page.locator("#lemmaInput")).toHaveValue("keptacrossfilters");

  await page.getByRole("button", { name: "清除筛选" }).click();
  await expect(page.locator("#activeFilterLabel")).toBeHidden();
  await expect(page.locator("#lemmaInput")).toBeVisible();
  await expect(page.locator("#lemmaInput")).toHaveValue("keptacrossfilters");
});

test.describe("a failed filter query", () => {
  test.use({ allowedConsoleErrors: [/HTTP 500 GET \/api\/dictionaries\/[^/]+\/entries$|test failure/] });

  test("retrying it keeps an open edit", async ({ page }) => {
    let failures = 1;
    await page.route((url) => url.pathname.endsWith("/entries") && url.searchParams.has("filter"), (route) => {
      if (failures > 0) {
        failures -= 1;
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "test_failure", message: "test failure" } }) });
      }
      return route.continue();
    });
    await openNounFilterFromTags(page);
    const retry = page.locator("#activeFilterRefreshButton");
    await expect(retry).toBeVisible();

    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#lemmaInput").fill("keptacrossretry");
    await retry.click();
    await expect(entryCards(page)).toHaveCount(8);
    await expect(page.locator("#lemmaInput")).toBeVisible();
    await expect(page.locator("#lemmaInput")).toHaveValue("keptacrossretry");
  });
});
