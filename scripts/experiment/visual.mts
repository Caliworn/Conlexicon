import type { Page } from "@playwright/test";
import type { Experiment } from "./context.mts";
// One synthetic dictionary covers the original 11 pages and all three
// materials. Screenshots are evidence only. Keep layout and action checks
// separate so font anti-aliasing cannot decide whether a control is usable.
import fs from "node:fs";
import path from "node:path";
import { expect } from "@playwright/test";
import { api, expectAppearance, openView, putPreferences, loadedCorpusCards } from "../../e2e/support/app.ts";

const panels = {
  editor: "#editEntryButton", docs: "#docsPanel", corpus: ".corpus-item-card[data-corpus-item-id]",
  analysis: "#analysisPanel", quality: "#qualityPanel", ipa: "#ipaPanel", tags: "#tagManagerZones [data-tag]",
  "morphology-functions": "#morphologyFunctionsPanel", "morphology-tables": "#morphologyTablesPanel",
  settings: "#settingsPanel", manager: "#managerGrid",
};
const skins = [
  ["classic", "light", "zh", "auto"],
  ["layered-glass", "dark", "zh", "comfortable"],
  ["liquid-glass", "light", "en", "compact"],
] as const;
const desktop = { width: 1280, height: 800 };
const sizes = [[320, 610], [375, 610], [480, 640], [481, 640], [640, 740], [641, 740],
  [768, 800], [799, 740], [800, 740], [899, 800], [900, 800], [980, 800], [981, 800],
  [1023, 800], [1024, 800], [1025, 800], [1180, 800], [1181, 800],
  [1279, 800], [1280, 610], [1280, 920], [1280, 921], [1600, 950]];
const editorShots = new Set([320, 375, 768, 799, 800, 1024, 1279, 1280, 1600]);
const markdown = [
  "# 音系与书写 · Sounds and writing", "词首音节有三种形式。下表列出常用记法与读音。",
  "## Vowels and stress", "| Writing | IPA | Example |", "| --- | --- | --- |",
  "| ae | /æ/ | **maeri** |", "| o | /oː/ | *soro* |", "| an | /ã/ | kanta |", "",
  "When a suffix is added, stress falls on the penultimate syllable.", "",
  "> The accent marks stress only in the dictionary.", "", "## 常用附加成分", "- **-ka** · diminutive",
  "- **na-** · negation", "- **-ri** · completed aspect",
].join("\n");
const gloss = ["\\gla Mary @ 's book + today", "\\glb proper POSS noun now", "\\ft Mary's book today."].join("\n");

async function geometry(page: Page) {
  return page.evaluate(() => {
    const active = document.querySelector(".view.active")!;
    const workspace = document.querySelector(".workspace")!;
    const rect = (node: Element) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    };
    const clips = [], hits = [], focus = document.activeElement;
    const selector = ".top-bar button,.entry-display-actions button,.entry-list-toolbar button,.corpus-browser-tools button";
    for (const button of active.querySelectorAll<HTMLButtonElement>(selector)) {
      if (!button.checkVisibility() || button.disabled || button.closest("[inert]")) continue;
      const [x, y, width, height] = rect(button);
      if (width <= 0 || height <= 0 || y + height < 0 || y >= innerHeight) continue;
      const id = button.id || button.getAttribute("aria-label") || button.textContent.trim().slice(0, 28);
      if (x + width > innerWidth + 1 || x < -1) clips.push(id);
      const cx = x + width / 2, cy = y + height / 2;
      if (cx < 0 || cy < 0 || cx >= innerWidth || cy >= innerHeight) continue;
      const top = document.elementFromPoint(cx, cy);
      if (!button.contains(top)) hits.push([id, top?.id || top?.tagName]);
    }
    return {
      viewport: [innerWidth, innerHeight], panel: rect(active), workspace: rect(workspace),
      overflow: document.documentElement.scrollWidth - innerWidth,
      workspaceOverflow: workspace.scrollWidth - workspace.clientWidth,
      density: document.body.dataset.density, focus: focus?.id || focus?.tagName, clips, hits,
    };
  });
}

export default async function visual({ app, page, go, stable, settle, output, emit, kind, workers, entryCount }: Experiment) {
  const directory = path.join(output, kind);
  fs.mkdirSync(directory);
  const apiPath = `/api/dictionaries/${app.dictionaryId}` as const;
  await api(app, "PUT", `${apiPath}/docs`, { markdown });
  const first = (await api(app, "GET", `${apiPath}/corpus/items?limit=1`)).items[0];
  await api(app, "PUT", `${apiPath}/corpus/items/${first.id}`, { item: { name: "Possession · 所有格", group: first.group, content: gloss } });

  let skin: typeof skins[number][0];
  async function checkHeader() {
    const buttons = page.locator("#analysisHeaderTools [role=radio]");
    for (const [key, from, to] of [["End", buttons.first(), buttons.last()], ["Home", buttons.last(), buttons.first()]] as const) {
      await from.press(key);
      await expect(to).toHaveAttribute("aria-checked", "true");
      await settle(page);
      const state = await to.evaluate(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        const scroller = button.closest(".view-header-scroll")!;
        return {
          focused: button === document.activeElement, offset: scroller.scrollLeft,
          hit: button.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
        };
      });
      emit({ action: "header-" + key, skin, ...state });
      expect(state.focused).toBe(true);
      expect(state.hit).toBe(true);
      await to.click({ trial: true });
    }
  }

  async function check(action: string, save = true) {
    await page.mouse.move(1, 1);
    await stable(page);
    // Finish finite CSS transitions without changing the product's inputs
    // or recording a partially collapsed panel.
    await page.waitForFunction(() => !document.getAnimations().some(animation =>
      animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime)));
    await stable(page);
    const layout = await geometry(page);
    const name = [skin, action, layout.viewport.join("x")].join("-") + ".png";
    if (save) await page.screenshot({ path: path.join(directory, name), animations: "disabled" });
    emit({ action, skin, ...layout, ...(save && { screenshot: name }) });
  }

  for (const [uiSkin, uiTheme, uiLanguage, uiDensity] of skins) {
    skin = uiSkin;
    const preferences = { uiSkin, uiTheme, uiLanguage, uiDensity };
    await page.setViewportSize(desktop);
    await putPreferences(app, preferences);
    await go();
    await expectAppearance(page, preferences);
    await expect(page.locator("html")).toHaveAttribute("lang", uiLanguage === "zh" ? "zh-CN" : "en");
    await settle(page);
    // Anchor each capture at the top even if the previous page scrolled.
    for (const [view, selector] of Object.entries(panels)) {
      if (view !== "editor") await openView(page, view);
      await page.locator(selector).first().waitFor();
      if (view === "corpus") {
        await loadedCorpusCards(page).first().click();
        await page.locator("#corpusContentInput").waitFor();
      }
      await settle(page);
      await check(view);
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await check(view, (view === "editor" && editorShots.has(width))
          || (width === 375 && ["docs", "corpus", "tags", "morphology-tables"].includes(view)));
        if (width === 320 && view === "analysis") await checkHeader();
      }
      await page.setViewportSize(desktop);
      await stable(page);
    }
    await openView(page, "editor");
    const edit = page.locator("#editEntryButton");
    await edit.click();
    await page.locator("#lemmaInput").waitFor();
    await check("form");
    await page.locator("#cancelEditButton").click();
    await edit.waitFor();
    await page.locator("#openLexicalNetworkButton").click();
    await page.locator(".network-svg-node.focus").first().waitFor();
    await settle(page);
    await check("network");
    await page.setViewportSize({ width: 1280, height: 610 });
    await check("network-short");
    const viewport = page.locator("#networkViewport");
    const bounds = await viewport.evaluate(node => {
      const parent = node.closest(".network-panel")!.getBoundingClientRect();
      node.scrollTop = node.scrollHeight;
      const last = [...node.querySelectorAll(".network-svg-node")].map(item => item.getBoundingClientRect().bottom);
      return {
        canvasBottom: Math.round(node.getBoundingClientRect().bottom - parent.bottom),
        lastBottom: Math.round(Math.max(...last) - parent.bottom),
      };
    });
    emit({ action: "network-bounds", skin, ...bounds });
    // The opening frame alone cannot show whether the lowest node is
    // reachable. Preserve the same bottom position that was just measured.
    await check("network-end");
    await page.setViewportSize(desktop);
    await page.keyboard.press("Escape");
    await page.locator("#lexicalNetworkOverlay").waitFor({ state: "hidden" });
    await page.locator("#rootModeToggleButton").click();
    await page.locator("#entryList .root-entry-group").first().waitFor();
    await settle(page);
    await check("roots");
    // The standard fixture has a derived row in the first viewport.
    // Custom dictionaries can have no derivations at all.
    if (entryCount === 60) {
      await page.locator("#expandAllRootsButton").click();
      const children = page.locator("#entryList .derived-entry-row");
      await expect(children.first()).toBeInViewport();
      await settle(page);
      await check("roots-open");
      await page.locator("#collapseAllRootsButton").click();
      await expect(children).toHaveCount(0);
    }
    await page.keyboard.press("Control+Enter");
    await page.locator("#quickEntryDialog").waitFor();
    await check("quick");
    await page.keyboard.press("Escape");
    await page.locator("#quickEntryDialog").waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 375, height: 610 });
    await page.locator("#mobileEntryListButton").click();
    await page.locator("#entryBrowser").waitFor();
    await check("drawer");
    await page.keyboard.press("Escape");
    await page.locator("#mobileNavButton").click();
    await page.locator("#appNav").waitFor();
    await check("navigation");
    await page.keyboard.press("Escape");
    await page.setViewportSize(desktop);
    await page.locator("#searchInput").fill("zzzzzz-no-such-entry");
    await expect(page.locator("#entryList .empty-state")).toBeVisible();
    await check("no-results");
  }

  // Keep the length stress separate from the initial dictionary.
  const snapshot = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  snapshot.name = "长词典名 · " + "LongName".repeat(12);
  for (const entry of snapshot.entries) entry.tags.push("名词 · " + "phonology".repeat(12));
  await api(app, "POST", "/api/import?overwrite=true", snapshot);
  await go();
  await page.locator("#editEntryButton").click();
  const field = page.locator("#lemmaInput");
  const long = "t͡ʃə̃".repeat(16);
  expect(long.length).toBe(await field.evaluate((node: HTMLInputElement) => node.maxLength));
  await field.fill(long);
  await field.selectText();
  await page.setViewportSize({ width: 320, height: 610 });
  await check("long-form");
  await expect(field).toBeFocused();
  expect(await field.evaluate((node: HTMLInputElement) => node.selectionEnd! - node.selectionStart!)).toBe(long.length);
  await field.fill("");
  await page.keyboard.press("Control+s");
  await expect(field).toBeFocused();
  await expect(page.locator("#entryForm")).toHaveJSProperty("inert", false);
  await check("validation");
  emit({ action: "workers", workers: [...workers] });
}
