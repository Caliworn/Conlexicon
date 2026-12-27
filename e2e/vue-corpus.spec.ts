import type { CorpusSaveResponse } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, type TextControl, api, holdRequests, loadedCorpusCards, openView, reloadApp } from "./support/app.ts";

const field = (page: Page) => page.locator("#corpusContentInput");
const saved = (page: Page) => page.waitForResponse(response => response.request().method() === "PUT"
  && /\/corpus\/items\/[^/]+$/.test(new URL(response.url()).pathname) && response.ok());

test("a corpus draft keeps its buffer through creation and translation, with native undo", async ({ page, app }) => {
  await openView(page, "corpus");
  const create = await holdRequests(page, "POST", /\/corpus\/items$/);
  await page.locator("#newCorpusItemButton").click();
  const content = field(page);
  await expect(content).toBeFocused();
  await content.fill("before");
  const identity = await content.elementHandle();
  await content.press("Control+s");
  await create.reach(1);
  const response = await create.route(0).fetch();
  const { item }: CorpusSaveResponse = await response.json();
  await create.route(0).fulfill({ response });
  await expect(page.locator(".corpus-form")).toHaveAttribute("data-corpus-item-id", item.id);
  await content.press("End");
  await page.keyboard.insertText(" After");
  await content.evaluate((input: TextControl) => input.setSelectionRange(1, 4));
  await page.locator("#languageToggleButton").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("[data-action='save-corpus-item']")).toHaveText("Save Item");
  expect(await identity.evaluate(input => input.isConnected)).toBe(true);
  await expect(content).toHaveValue("before After");
  expect(await content.evaluate((input: TextControl) => [input.selectionStart, input.selectionEnd])).toEqual([1, 4]);
  await content.press("Control+z");
  await expect(content).toHaveValue("before");
  expect(create.count()).toBe(1);
  const read = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/corpus/items/${item.id}`);
  expect(read.item.content).toBe("before");
});

test("a late reload of a corpus item cannot overwrite its next editing session", async ({ page, app }) => {
  await openView(page, "corpus");
  const cards = loadedCorpusCards(page);
  await cards.first().click();
  await expect(field(page)).toBeVisible();
  const id = await dataAttribute(cards.first(), "data-corpus-item-id");
  const path = `/api/dictionaries/${app.dictionaryId}/corpus/items/${id}` as const;
  // A dictionary write on another page makes the list stale on return.
  await openView(page, "docs");
  const written = page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith("/docs"));
  await page.locator("#docsMarkdownInput").fill("Updated notes");
  await page.keyboard.press("Control+s");
  await written;
  const read = await holdRequests(page, "GET", new RegExp(path + "$"));
  await openView(page, "corpus");
  await read.reach(1);
  const stale = await read.route(0).fetch();
  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute("aria-current", "true");
  await cards.first().click();
  await expect(page.locator(".corpus-form")).toHaveAttribute("data-corpus-item-id", id);
  const content = field(page);
  await content.fill("newer editing session");
  const received = page.waitForResponse(response => response.url().endsWith(path));
  await read.route(0).fulfill({ response: stale });
  await (await received).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(content).toHaveValue("newer editing session");
  const put = saved(page);
  await content.press("Control+s");
  await put;
  expect((await api(app, "GET", path)).item.content).toBe("newer editing session");
  await reloadApp(page);
  await openView(page, "corpus");
  await page.locator(`[data-corpus-item-id="${id}"].corpus-item-card`).click();
  await expect(content).toHaveValue("newer editing session");
});

test("one pending corpus write accepts only the first requested destination", async ({ page, app }) => {
  await openView(page, "corpus");
  const cards = loadedCorpusCards(page);
  await cards.first().click();
  const id = await dataAttribute(cards.first(), "data-corpus-item-id");
  const next = await dataAttribute(cards.nth(1), "data-corpus-item-id");
  const writes = await holdRequests(page, "PUT", /\/corpus\/items\/[^/]+$/);
  await field(page).fill("just once");
  await field(page).press("Control+s");
  await writes.reach(1);
  await cards.nth(1).click();
  await openView(page, "docs");
  await cards.nth(2).click();
  await writes.pass(0);
  await expect(page.locator(".corpus-form")).toHaveAttribute("data-corpus-item-id", next);
  await expect(page.locator("#corpusView")).toBeVisible();
  await expect(cards.nth(1)).toHaveAttribute("aria-current", "true");
  expect(writes.count()).toBe(1);
  const path = `/api/dictionaries/${app.dictionaryId}/corpus/items/${id}` as const;
  expect((await api(app, "GET", path)).item.content).toBe("just once");
});
