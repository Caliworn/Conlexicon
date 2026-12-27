// Every test gets a fresh server (`app`) and a page already showing it. Uncaught page errors
// and console errors fail the test: a page or component that refers to a name it does not
// have throws only when that code runs, so each flow doubles as a check of the code it reaches.
import * as base from "@playwright/test";
import { startServer, type TestServer } from "../../scripts/test-server.mts";

interface Fixtures {
  entryCount: number;
  allowedConsoleErrors: RegExp[];
  app: TestServer;
}

export const test = base.test.extend<Fixtures>({
  entryCount: [60, { option: true }],
  allowedConsoleErrors: [[], { option: true }],

  app: async ({ entryCount }, use) => {
    const server = await startServer({ entryCount });
    try { await use(server); } finally { await server.stop(); }
  },

  page: async ({ page, app, entryCount, allowedConsoleErrors }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(`pageerror: ${error.stack || error.message}`);
    });
    // A failed request also logs a console error without its URL; record the response instead.
    // The skipped console messages also cover the browser's own /favicon.ico request, which
    // the app does not serve and which is not a page request.
    page.on("response", (response) => {
      if (response.status() < 400) return;
      const text = `HTTP ${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`;
      if (allowedConsoleErrors.some((pattern) => pattern.test(text))) return;
      errors.push(text);
    });
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      const text = message.text();
      if (text.startsWith("Failed to load resource:")) return;
      if (allowedConsoleErrors.some((pattern) => pattern.test(text))) return;
      errors.push(`console.error: ${text}`);
    });
    await page.goto(app.url);
    if (entryCount !== 0) await base.expect(page.locator("#entryList .entry-card").first()).toBeVisible();
    else await base.expect(page.locator("#emptyDictionaryNotice")).toBeVisible();
    await use(page);
    base.expect(errors, "The page logged no errors").toEqual([]);
  },
});

export const expect = base.expect;
