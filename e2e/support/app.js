// Small helpers that act on the test server through its API or read the page's state.
const { expect } = require("@playwright/test");

async function api(app, method, pathname, body) {
  const response = await fetch(new URL(pathname, app.url), {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`${method} ${pathname} returned ${response.status}: ${JSON.stringify(payload)}`);
  }
  return payload;
}

function putPreferences(app, preferences) {
  return api(app, "PUT", "/api/preferences", preferences);
}

async function putSettings(app, changes) {
  const dictionary = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`);
  return api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/settings`, { settings: { ...dictionary.settings, ...changes } });
}

// Reload after changing preferences or settings through the API, which the open page does
// not see.
async function reloadApp(page) {
  await page.reload();
  await expect(page.locator("#entryList .entry-card").first()).toBeVisible();
}

// The first visible list card precedes the initial detail and relations.
// Finish that read before replacing the entire database from outside this tab.
// Intentional overlap with an import is tested through the manager instead.
async function replaceFixture(page, app, dictionary) {
  await page.waitForFunction(() => performance.getEntriesByType("resource")
    .some(entry => new URL(entry.name).pathname.includes("/entry-relations/")));
  await api(app, "POST", "/api/import?overwrite=true", dictionary);
  await reloadApp(page);
}

function getEntry(app, entryId) {
  return api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries/${entryId}`);
}

// Appearance as the page applied it: classic sets no skin attribute.
async function expectAppearance(page, { uiSkin, uiTheme }) {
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

async function openView(page, view) {
  await page.locator(`.tool-button[data-view="${view}"]`).click();
}

// The virtual list reserves space with visible placeholders. Only a
// loaded card has an identity to read, focus or move.
function loadedCorpusCards(page) {
  return page.locator("#corpusItemList .corpus-item-card[data-corpus-item-id]");
}

// Hold matching requests before the write. Use route.fetch() to perform the real write
// while keeping its response from the page until the test fulfills or aborts the route.
async function holdRequests(page, method, pattern) {
  const held = [];
  await page.route((url) => pattern.test(url.pathname), (route) => {
    if (route.request().method() !== method) {
      return route.fallback();
    }
    held.push(route);
  });
  return {
    count: () => held.length,
    async reach(count) {
      await expect.poll(() => held.length).toBe(count);
    },
    route: (index) => held[index],
    body: (index) => held[index].request().postDataJSON(),
    pass: (index) => held[index].continue(),
    // The server refused before writing. fail() answers 500, which can also follow a commit.
    refuse: (index) => held[index].fulfill({ status: 400, json: { error: { code: "test_refusal", message: "test refusal" } } }),
    fail: (index) => held[index].fulfill({ status: 500, json: { error: { code: "test_failure", message: "Test failure" } } }),
  };
}

// A candidate key may arrive with only the legacy code on the first or
// last keystroke. Return whether the application consumed the key.
function compositionKey(target, key, options = {}) {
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
async function openOverwritePicker(page) {
  await openView(page, "manager");
  const pending = page.waitForEvent("filechooser");
  await page.locator("#dictionaryManagerView .file-trigger").click();
  const chooser = await pending;
  return async dictionary => {
    await chooser.setFiles({
      name: "replacement.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dictionary)),
    });
    await page.getByRole("button", { name: "导入并覆盖" }).click();
  };
}

// A cancelled beforeunload asks the browser to prompt.
function exitPrompt(page) {
  return page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

module.exports = { api, compositionKey, exitPrompt, expectAppearance, getEntry, holdRequests, loadedCorpusCards, openOverwritePicker, openView, putPreferences, putSettings, reloadApp, replaceFixture };
