// The language docs layout: the view fits the viewport and only its visible panes scroll; up
// to 980px there is no split mode; in split mode the editor and the preview follow each other
// by source line (docs/APP_SHELL_SPEC.md 5.3).
import type { Locator, Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { type TextControl, openView, putSettings, reloadApp } from "./support/app.ts";

const SECTIONS = 30;

// Panes of clearly different heights: tables are short in the preview, paragraphs wrap in the
// editor, and code and blank lines have no block of their own.
function sampleDocs() {
  const lines = ["# Grammar notes", ""];
  for (let section = 1; section <= SECTIONS; section += 1) {
    lines.push(`## Section ${section}`, "");
    lines.push(`Paragraph ${section}. ${"The verb agrees with its subject in person and number in every clause. ".repeat(5)}`, "");
    lines.push(`- Item ${section}.1`, `  - Sub ${section}.1.a`, `  - Sub ${section}.1.b`, `- Item ${section}.2`, "");
    lines.push("| Case | Singular | Plural |", "|---|---|---|");
    for (let row = 1; row <= 10; row += 1) {
      lines.push(`| case${section}-${row} | -a${row} | -i${row} |`);
    }
    lines.push("", "```", `stem + suffix ${section}`, "```", "", "");
  }
  return lines.join("\n");
}

const DOCS = sampleDocs();
const sourceLine = (prefix: string) => DOCS.split("\n").findIndex((line) => line.startsWith(prefix));

async function openDocs(page: Page, app: TestServer, { autoSave = true } = {}) {
  await putSettings(app, { docsAutoSave: autoSave });
  await reloadApp(page);
  await openView(page, "docs");
  const input = page.locator("#docsMarkdownInput");
  // fill() stalls on text this long; the value goes in as one input event instead.
  await input.evaluate((node: TextControl, text) => {
    node.value = text;
    node.dispatchEvent(new Event("input", { bubbles: true }));
  }, DOCS);
  const preview = page.locator("#docsPreview");
  await expect(preview.getByRole("heading", { name: `Section ${SECTIONS}`, exact: true })).toBeAttached();
  // The caret ends up after the text, so the preview followed it to the end; start at the top.
  await input.evaluate((node: TextControl) => node.setSelectionRange(0, 0));
  await preview.evaluate((node) => { node.scrollTop = 0; });
  await expect.poll(() => scrollTops(page)).toEqual({ editor: 0, preview: 0 });
  return input;
}

// Distance of a preview element's top from the top of the preview's scrolled view.
function previewOffset(page: Page, locator: Locator) {
  return locator.evaluate((node) => {
    const preview = node.closest("#docsPreview")!;
    return node.getBoundingClientRect().top - (preview.getBoundingClientRect().top + preview.clientTop);
  });
}

// Content y of a source line in the editor, read from the page's line mirror. The mirror's
// text must end where the textarea's does (which may or may not count its bottom padding), so
// it wraps like the textarea: one line of difference would be 26px.
async function editorLineTop(page: Page, line: number) {
  return page.evaluate((index) => {
    const input = document.querySelector("#docsMarkdownInput")!;
    const mirror = document.querySelector("#docsEditorMirror")!;
    const last = mirror.lastElementChild;
    const target = mirror.children[index];
    if (!(last instanceof HTMLElement && target instanceof HTMLElement)) throw new Error("Missing editor mirror line");
    const paddingBottom = parseFloat(getComputedStyle(input).paddingBottom);
    const textEnd = last.offsetTop + last.offsetHeight;
    if (input.scrollHeight < textEnd - 2 || input.scrollHeight > textEnd + paddingBottom + 2) {
      throw new Error("The line mirror does not wrap like the editor");
    }
    return target.offsetTop;
  }, line);
}

const scrollTops = (page: Page) => page.evaluate(() => ({
  editor: document.querySelector("#docsMarkdownInput")!.scrollTop,
  preview: document.querySelector("#docsPreview")!.scrollTop,
}));

const settle = (page: Page) => page.evaluate(() => new Promise((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(resolve));
}));

test("the page does not scroll, only the visible panes do, and the header actions stay reachable", async ({ page, app }) => {
  await openDocs(page, app, { autoSave: false });
  for (const [width, height] of [[1280, 800], [1280, 610], [768, 1024], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await settle(page);
    const layout = await page.evaluate(() => {
      const workspace = document.querySelector(".workspace")!;
      const header = document.querySelector("#docsView > .top-bar")!;
      const rect = header.getBoundingClientRect();
      return {
        page: document.documentElement.scrollHeight - innerHeight,
        workspace: workspace.scrollHeight - workspace.clientHeight,
        headerInView: rect.top >= 0 && rect.bottom <= innerHeight,
        headerOverflow: header.scrollWidth - header.clientWidth,
        editorScrolls: document.querySelector("#docsMarkdownInput")!.scrollHeight > document.querySelector("#docsMarkdownInput")!.clientHeight,
      };
    });
    expect(layout.page, `${width}×${height}: the page does not scroll`).toBeLessThanOrEqual(0);
    expect(layout.workspace, `${width}×${height}: the workspace does not scroll`).toBeLessThanOrEqual(0);
    expect(layout.headerInView, `${width}×${height}: the header is in view`).toBe(true);
    expect(layout.headerOverflow, `${width}×${height}: the header does not overflow`).toBeLessThanOrEqual(0);
    expect(layout.editorScrolls, `${width}×${height}: the editor scrolls itself`).toBe(true);
    if (width <= 980) {
      await expect(page.getByRole("radio", { name: "分栏" })).toBeHidden();
      for (const name of ["编辑", "查看"]) {
        await page.getByRole("radio", { name }).click({ trial: true });
      }
      await page.getByRole("button", { name: "保存文档" }).click({ trial: true });
    }
  }
});

test("narrow screens show the editor for split mode and keep a mode chosen there", async ({ page, app }) => {
  await openDocs(page, app);
  const input = page.locator("#docsMarkdownInput");
  const preview = page.locator("#docsPreview");
  const split = page.getByRole("radio", { name: "分栏" });
  const edit = page.getByRole("radio", { name: "编辑" });
  const view = page.getByRole("radio", { name: "查看" });

  await split.click();
  await page.setViewportSize({ width: 980, height: 800 });
  await expect(preview).toBeHidden();
  await expect(input).toBeVisible();
  await expect(edit).toHaveAttribute("aria-checked", "true");
  await expect(edit).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(preview).toBeVisible();
  await expect(input).toBeVisible();
  await expect(split).toHaveAttribute("aria-checked", "true");
  await expect(split).toBeFocused();

  await page.setViewportSize({ width: 768, height: 800 });
  await view.click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(view).toHaveAttribute("aria-checked", "true");
  await expect(input).toBeHidden();
  await expect(preview).toBeVisible();
});

test("in split mode each pane scrolls the other to the same source line", async ({ page, app }) => {
  await openDocs(page, app);
  const preview = page.locator("#docsPreview");
  const targets = [
    [`## Section 12`, preview.getByRole("heading", { name: "Section 12", exact: true })],
    [`  - Sub 14.1.a`, preview.locator("li li", { hasText: "Sub 14.1.a" })],
    [`| case16-7 |`, preview.locator("tr", { hasText: "case16-7" })],
  ] as const;

  for (const [prefix, block] of targets) {
    const line = sourceLine(prefix);
    // From the editor: the block for the line comes to the top of the preview.
    await page.locator("#docsMarkdownInput").evaluate((node, top) => { node.scrollTop = top; }, await editorLineTop(page, line));
    await expect.poll(() => previewOffset(page, block).then(Math.abs), { message: `editor → preview at ${prefix}` }).toBeLessThanOrEqual(4);

    // From the preview, after moving away: the line comes to the top of the editor.
    await page.locator("#docsMarkdownInput").evaluate((node) => { node.scrollTop = 0; });
    await expect.poll(async () => (await scrollTops(page)).preview).toBe(0);
    await block.evaluate((node) => {
      const pane = node.closest("#docsPreview")!;
      pane.scrollTop += node.getBoundingClientRect().top - (pane.getBoundingClientRect().top + pane.clientTop);
    });
    const expected = await editorLineTop(page, line);
    await expect.poll(async () => Math.abs((await scrollTops(page)).editor - expected), { message: `preview → editor at ${prefix}` }).toBeLessThanOrEqual(4);
  }

  // Either end takes the other pane to the same end.
  await preview.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect.poll(() => page.locator("#docsMarkdownInput").evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThanOrEqual(1);
  await page.locator("#docsMarkdownInput").evaluate((node) => { node.scrollTop = 0; });
  await expect.poll(async () => (await scrollTops(page)).preview).toBe(0);
});

test("typing scrolls the preview only when the edited block is out of view", async ({ page, app }) => {
  const input = await openDocs(page, app, { autoSave: false });
  const row = page.locator("#docsPreview tr", { hasText: "case25-4" });
  await input.evaluate((node) => { node.scrollTop = 0; });
  await expect.poll(async () => (await scrollTops(page)).preview).toBe(0);

  // The caret goes into a table row in the second half; typing brings the editor and then the
  // row into view.
  const at = DOCS.indexOf("| case25-4 |") + "| case25-4".length;
  await input.evaluate((node: TextControl, offset) => { node.focus(); node.setSelectionRange(offset, offset); }, at);
  await page.keyboard.type("x");
  await expect.poll(async () => {
    const offset = await previewOffset(page, row);
    const height = await page.locator("#docsPreview").evaluate((node) => node.clientHeight);
    return offset >= 0 && offset < height;
  }).toBe(true);

  // With the row in view, more typing leaves the preview where it is.
  await settle(page);
  const before = (await scrollTops(page)).preview;
  await page.keyboard.type("yz");
  await settle(page);
  await expect(row).toContainText("case25-4xyz");
  expect((await scrollTops(page)).preview).toBe(before);
});

test("switching modes keeps the same section at the top", async ({ page, app }) => {
  await openDocs(page, app);
  const heading = page.locator("#docsPreview").getByRole("heading", { name: "Section 18", exact: true });
  const line = sourceLine("## Section 18");
  await page.locator("#docsMarkdownInput").evaluate((node, top) => { node.scrollTop = top; }, await editorLineTop(page, line));
  await expect.poll(() => previewOffset(page, heading).then(Math.abs)).toBeLessThanOrEqual(4);

  await page.getByRole("radio", { name: "查看" }).click();
  expect(Math.abs(await previewOffset(page, heading))).toBeLessThanOrEqual(4);
  await page.getByRole("radio", { name: "编辑" }).click();
  expect(Math.abs((await scrollTops(page)).editor - await editorLineTop(page, line))).toBeLessThanOrEqual(4);
  await page.getByRole("radio", { name: "分栏" }).click();
  expect(Math.abs((await scrollTops(page)).editor - await editorLineTop(page, line))).toBeLessThanOrEqual(4);
  expect(Math.abs(await previewOffset(page, heading))).toBeLessThanOrEqual(4);
});

test("returning to the page puts both panes back", async ({ page, app }) => {
  await openDocs(page, app);
  const line = sourceLine("## Section 9");
  await page.locator("#docsMarkdownInput").evaluate((node, top) => { node.scrollTop = top; }, await editorLineTop(page, line));
  await expect.poll(async () => (await scrollTops(page)).preview).toBeGreaterThan(0);
  await settle(page);
  const before = await scrollTops(page);

  await openView(page, "settings");
  await openView(page, "docs");
  await expect.poll(() => scrollTops(page)).toEqual(before);
});
