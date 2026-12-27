// Small helpers that act on the test server through its API or read the page's state.
import { expect, type APIResponse, type Locator, type Page, type Route } from "@playwright/test";
import type { ApiRequest, DictionaryExport, Preferences } from "../../lib/api-contract.mts";
import type { MorphologyShape, MorphologyTable } from "../../lib/morphology-model.mts";
import type { DictionarySettings } from "../../lib/dictionary-data-model.mts";
import { getEntry, requestPath as api } from "../../scripts/test-api.mts";
import { required } from "../../scripts/test-assertions.mts";
import type { TestServer } from "../../scripts/test-server.mts";

type ImportFixture = ApiRequest<"POST /api/import">["body"] | DictionaryExport;

export type TextControl = HTMLInputElement | HTMLTextAreaElement;

// Check required identity attributes and geometry at the point of observation.
// A missing attribute must not become a URL or selector containing "null".
export async function dataAttribute(locator: Locator, name: `data-${string}`) {
  return required(await locator.getAttribute(name), `Expected ${name} on ${locator}`);
}

export async function boxOf(locator: Locator) {
  return required(await locator.boundingBox(), `Expected visible bounds for ${locator}`);
}

export function hasOwnAxes(table: MorphologyTable): asserts table is MorphologyShape {
  expect(table.rows, "Expected rows on " + table.id).toBeDefined();
  expect(table.columns, "Expected columns on " + table.id).toBeDefined();
}

function putPreferences(app: TestServer, preferences: Partial<Preferences>) {
  return api(app, "PUT", "/api/preferences", preferences);
}

async function putSettings(app: TestServer, changes: Partial<DictionarySettings>) {
  const dictionary = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`);
  return api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/settings`, { settings: { ...dictionary.settings, ...changes } });
}

// Reload after changing preferences or settings through the API, which the open page does
// not see.
async function reloadApp(page: Page) {
  await page.reload();
  await expect(page.locator("#entryList .entry-card").first()).toBeVisible();
}

// The first visible list card precedes the initial detail and relations.
// Finish that read before replacing the entire database from outside this tab.
// Intentional overlap with an import is tested through the manager instead.
async function replaceFixture(page: Page, app: TestServer, dictionary: ImportFixture) {
  await page.waitForFunction(() => performance.getEntriesByType("resource")
    .some(entry => new URL(entry.name).pathname.includes("/entry-relations/")));
  await api(app, "POST", "/api/import?overwrite=true", dictionary);
  await reloadApp(page);
}

// Appearance as the page applied it: classic sets no skin attribute.
async function expectAppearance(page: Page, { uiSkin, uiTheme }: Pick<Preferences, "uiSkin" | "uiTheme">) {
  const body = page.locator("body");
  if (uiSkin === "classic") {
    await expect(body).not.toHaveAttribute("data-ui-skin");
  } else {
    await expect(body).toHaveAttribute("data-ui-skin", uiSkin);
  }
  if (uiTheme === "dark") {
    await expect(body).toHaveClass(/\bdark-theme\b/);
  } else {
    await expect(body).not.toHaveClass(/\bdark-theme\b/);
  }
}

async function openView(page: Page, view: string) {
  await page.locator(`.tool-button[data-view="${view}"]`).click();
}

// The virtual list reserves space with visible placeholders. Only a
// loaded card has an identity to read, focus or move.
function loadedCorpusCards(page: Page) {
  return page.locator("#corpusItemList .corpus-item-card[data-corpus-item-id]");
}

export function corpusPath<S extends string>(app: TestServer, suffix: S) {
  return `/api/dictionaries/${app.dictionaryId}/corpus${suffix}` as const;
}

export async function groupItems(app: TestServer, group: string) {
  const { items } = await api(app, "GET", `${corpusPath(app, "/items")}?group=${encodeURIComponent(group)}&limit=200`);
  return items;
}

export type HeldResponse = { route: Route; response: APIResponse };
export type HeldRequests = Awaited<ReturnType<typeof holdRequests>>;

// Hold matching requests before the write. Use route.fetch() to perform the real write
// while keeping its response from the page until the test fulfills or aborts the route.
async function holdRequests<Body = Record<string, unknown>>(page: Page, method: string, pattern: RegExp) {
  const held: Route[] = [];
  await page.route((url) => pattern.test(url.pathname), (route) => {
    if (route.request().method() !== method) {
      return route.fallback();
    }
    held.push(route);
  });
  return {
    count: () => held.length,
    async reach(count: number) {
      await expect.poll(() => held.length).toBe(count);
    },
    route: (index: number) => held[index],
    body: (index: number): Body => held[index].request().postDataJSON(),
    pass: (index: number) => held[index].continue(),
    // The server refused before writing. fail() answers 500, which can also follow a commit.
    refuse: (index: number) => held[index].fulfill({ status: 400, json: { error: { code: "test_refusal", message: "test refusal" } } }),
    fail: (index: number) => held[index].fulfill({ status: 500, json: { error: { code: "test_failure", message: "Test failure" } } }),
  };
}

// A candidate key may arrive with only the legacy code on the first or
// last keystroke. Return whether the application consumed the key.
function compositionKey(target: Locator, key: string, options: Omit<KeyboardEventInit, "view"> = {}) {
  return target.evaluate((node, { key, options }) => {
    const event = new KeyboardEvent("keydown", {
      key, isComposing: options.keyCode !== 229, bubbles: true, cancelable: true, ...options,
    });
    node.dispatchEvent(event);
    return event.defaultPrevented;
  }, { key, options });
}

// Hold the native file chooser to reproduce a write already in flight
// when replacement starts. New edits are locked once import is confirmed.
async function openOverwritePicker(page: Page) {
  await openView(page, "manager");
  const pending = page.waitForEvent("filechooser");
  await page.locator("#dictionaryManagerView .file-trigger").click();
  const chooser = await pending;
  return async (dictionary: ImportFixture) => {
    await chooser.setFiles({
      name: "replacement.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dictionary)),
    });
    await page.getByRole("button", { name: "导入并覆盖" }).click();
  };
}

// A cancelled beforeunload asks the browser to prompt.
function exitPrompt(page: Page) {
  return page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

export { api, compositionKey, exitPrompt, expectAppearance, getEntry, holdRequests, loadedCorpusCards, openOverwritePicker, openView, putPreferences, putSettings, reloadApp, replaceFixture };
