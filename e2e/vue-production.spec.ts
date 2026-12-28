// Check the production entry, real first paint, independent diagnostics
// and actual worker URLs on this test's server. No dev server or app hooks.
import type { Page } from "@playwright/test";
import path from "node:path";
import { test, expect } from "./support/fixtures.ts";
import { expectAppearance, holdRequests, putPreferences, reloadApp, replaceFixture } from "./support/app.ts";
import { clientScripts } from "../lib/static-server.mts";

const root = path.resolve(import.meta.dirname, "..");
const workerPath = "/lib/liquid-glass-map-worker.mjs";
const css = ["/theme-classic.css", "/theme-layered-glass.css", "/theme-liquid-glass.css", "/styles.css"];

test("the current hashed release, local fonts and first paint agree before the Vue entry runs", async ({ app, page }) => {
  const settings = { uiTheme: "dark", uiSkin: "layered-glass" } as const;
  await putPreferences(app, settings);
  await reloadApp(page);
  await expectAppearance(page, settings);
  const files = (await clientScripts(root)).map(name => "/" + name);
  const main = files.find(name => name.startsWith("/client/main-"));
  const held = await holdRequests(page, "GET", /^\/client\/main-[\w-]+\.js$/);
  const assets: { origin: string; path: string; status: number }[] = [];
  page.on("response", response => {
    const url = new URL(response.url());
    assets.push({ origin: url.origin, path: url.pathname, status: response.status() });
  });
  await page.reload({ waitUntil: "commit" });
  await held.reach(1);
  expect(new URL(held.route(0).request().url()).pathname).toBe(main);
  await expect(page.locator("#conlexicon")).toBeAttached();
  await expect(page.locator("#appShell")).toHaveCount(0);
  await expectAppearance(page, settings);
  await expect(page.locator("body")).toHaveClass(/\bapp-booting\b/);
  const booted = await page.evaluate(() => ({
    acrylic: typeof window.ConlexiconAcrylic?.createWinuiFilter,
    modules: [...document.scripts].map(node => new URL(node.src).pathname),
  }));
  expect(booted.acrylic).toBe("function");
  expect(booted.modules).toEqual(["/lib/layered-acrylic.js", "/boot.js", "/lib/vendor/markdown-it.min.js", main]);
  await held.pass(0);
  await page.locator("#editEntryButton").click({ trial: true });
  await expect(page.locator("body")).not.toHaveClass(/\bapp-booting\b/);
  const fonts = await page.evaluate(async () => {
    const requested = await Promise.all([...document.fonts].map(font => font.load()));
    return requested.map(font => [font.family, font.status]);
  });
  expect(fonts.length).toBeGreaterThanOrEqual(6);
  expect(fonts.every(([, status]) => status === "loaded")).toBe(true);
  for (const asset of assets) expect(asset.origin).toBe(new URL(app.url).origin);
  const loaded = assets.filter(item => item.status === 200).map(item => item.path);
  expect(loaded.filter(file => file.startsWith("/client/")).sort()).toEqual([...files].sort());
  expect(loaded).toEqual(expect.arrayContaining(css));
  expect(loaded.filter(file => file.endsWith(".ttf")).length).toBeGreaterThanOrEqual(6);
});

test("liquid glass uses a local map worker and falls back under forced colors", async ({ app, page }) => {
  await putPreferences(app, { uiSkin: "liquid-glass" });
  const launched = page.waitForEvent("worker", worker => worker.url() === new URL(workerPath, app.url).href);
  await reloadApp(page);
  await launched;
  const body = page.locator("body");
  await expect(body).toHaveAttribute("data-liquid-glass-optics-quality", /q[23]/);
  await expect(page.locator('[data-liquid-glass-optics="ready"]').first()).toBeAttached();
  await page.emulateMedia({ forcedColors: "active" });
  await expect(body).toHaveAttribute("data-liquid-glass-optics-quality", "q0");
  await expect(page.locator('[data-liquid-glass-optics="ready"]')).toHaveCount(0);
  await expect.poll(() => page.workers().length).toBe(0);
  await page.locator("#editEntryButton").click();
  await expect(page.locator("#lemmaInput")).toBeFocused();
  await page.emulateMedia({ forcedColors: "none" });
  await expect(body).toHaveAttribute("data-liquid-glass-optics-quality", /q[23]/);
  await expect(page.locator('[data-liquid-glass-optics="ready"]').first()).toBeAttached();
  await expect(page.locator("#lemmaInput")).toBeFocused();
  await page.addInitScript(() => Object.defineProperty(window, "Worker", { value: undefined }));
  await reloadApp(page);
  await expect(page.locator('[data-liquid-glass-optics="ready"]').first()).toBeAttached();
  expect(page.workers()).toHaveLength(0);
});

test.describe("liquid glass inside the virtual list", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 GET .*\/root-groups$|^Error: Test failure\b/] });

  test("retry and root controls follow the current skin and release their roles on removal", async ({ app, page }) => {
    await putPreferences(app, { uiSkin: "liquid-glass" });
    await replaceFixture(page, app, {
      id: app.dictionaryId, name: "One family",
      entries: [
        { id: "parent", lemma: "alpha" },
        { id: "child", lemma: "beta", etymology: { sources: [{ entryId: "parent", text: "alpha" }] } },
      ],
    });
    const roots = await holdRequests(page, "GET", /\/root-groups$/);
    await page.locator("#rootModeToggleButton").click();
    await roots.reach(1);
    await roots.fail(0);
    const retry = page.getByRole("button", { name: "重新读取列表" });
    await expect(retry).toHaveAttribute("data-liquid-glass-role", "relationship");
    const retired = await retry.elementHandle();
    await retry.click();
    await roots.reach(2);
    await roots.pass(1);
    const toggle = page.locator("#entryList .root-toggle-button").first();
    await expect(toggle).toHaveAttribute("data-liquid-glass-role", "relationship");
    expect(await retired.evaluate(node => [node.isConnected, node.dataset.liquidGlassRole ?? null])).toEqual([false, null]);

    for (const skin of ["classic", "liquid-glass"]) {
      await page.locator("#skinToggleButton").click();
      await page.locator(`[data-skin-option="${skin}"]`).click();
      await expect(page.locator("#skinToggleButton")).toBeEnabled();
      if (skin === "classic") await expect(toggle).not.toHaveAttribute("data-liquid-glass-role");
      else await expect(toggle).toHaveAttribute("data-liquid-glass-role", "relationship");
    }
    await page.locator("#rootModeToggleButton").click();
    await expect(page.locator("#entryList .entry-card").first()).toBeVisible();
    await expect(page.locator("#entryList [data-liquid-glass-role]")).toHaveCount(0);
  });
});

const helpers = {
  "control-gallery": async (page: Page) => {
    await expect(page.locator("#cgStatus")).toContainText(/已复制 [1-9]\d* 条/);
    await page.locator("#cgSkin").selectOption("layered-glass");
    await page.locator('[data-theme-value="dark"]').click();
    await expectAppearance(page, { uiTheme: "dark", uiSkin: "layered-glass" });
    await page.locator("#cgRunCheck").click();
    await expect(page.locator("#cgReport")).toContainText("已检查 6 种皮肤与主题组合");
    await expect(page.locator("#cgError")).toBeHidden();
  },
  "layered-acrylic-lab": async (page: Page) => {
    const lab = page.locator("#acrylicLab");
    await expect(lab.locator("[data-recipe]")).toHaveCount(2);
    await lab.locator('[data-environment="theme"]').selectOption("dark");
    await expect(lab).toHaveAttribute("data-theme", "dark");
    await lab.locator('[data-environment="scene"]').selectOption("swatches");
    await expect(lab).toHaveAttribute("data-scene", "swatches");
    await lab.locator('[data-environment="scrim"]').press("ArrowRight");
    await expect(lab.locator("[data-scrim-value]")).toHaveText("1%");
  },
  "liquid-glass-lab": async (page: Page) => {
    await expect(page.locator("#surfaceStateValue")).toHaveText("ready", { timeout: 10000 });
    expect(page.workers().some(worker => new URL(worker.url()).pathname === workerPath)).toBe(true);
    await page.locator("#themeButton").click();
    await expect(page.locator("#themeButton")).toHaveAttribute("aria-pressed", "false");
    await page.locator("#sceneSelect").selectOption("grid");
    await expect(page.locator("#labStage")).toHaveAttribute("data-scene", "grid");
    await page.locator("#widthInput").press("ArrowRight");
    await expect(page.locator("#sizeValue")).toContainText("422 ×");
    await expect(page.locator("#surfaceStateValue")).toHaveText("ready");
  },
};

for (const [name, check] of Object.entries(helpers)) {
  test("the independent " + name + " loads and responds without the product or its API", async ({ page, app }) => {
    // The fixture starts the product. Retire that document before measuring
    // helper requests so its in-flight relation read cannot enter this sample.
    await page.goto("about:blank");
    const requests: URL[] = [];
    page.on("request", item => requests.push(new URL(item.url())));
    const url = new URL("/" + name + ".html", app.url);
    const response = await page.goto(url.href);
    expect(response?.status()).toBe(200);
    await check(page);
    const resources = requests.filter(item => item.protocol === "http:" || item.protocol === "https:");
    expect(resources.every(item => item.origin === url.origin)).toBe(true);
    expect(resources.map(item => item.pathname)).toContain("/" + name + ".js");
    expect(resources.filter(item => /^\/(?:api|client)\//.test(item.pathname))).toEqual([]);
    await expect(page.locator("#conlexicon")).toHaveCount(0);
  });
}
