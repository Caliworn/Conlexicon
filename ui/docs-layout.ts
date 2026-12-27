// Per mounted pair of panes. Vue owns their containers. The mirror and live
// Markdown preview each own only their children and source-line measurements.
import { nextTick, shallowReactive } from "vue";
import { t } from "../app/core/i18n.ts";
import { appOverlays } from "../app/core/overlays.ts";
import type { DictionaryInstance } from "../app/workspace/entry-writes.ts";
import { createMarkdown } from "./markdown.ts";
import { createDraftComposition } from "./native.ts";

type Pane = "editor" | "preview";
type Mode = "edit" | "preview" | "split";
interface Measurements { lines: number[]; ys: number[]; width: number }
interface Nodes {
  panel: HTMLElement;
  modeControl: HTMLElement;
  input: HTMLTextAreaElement;
  preview: HTMLElement;
  mirror: HTMLElement;
}

export function createDocsLayout() {
  const composition = createDraftComposition();
  // The mode the user chose. Up to 980px wide there is no split mode, and "split" shows the
  // editor until the window is wide again.
  let docsViewMode: Mode = "split";
  const narrowQuery = matchMedia("(max-width: 980px)");
  const display = shallowReactive({ mode: "split" as Mode, narrow: narrowQuery.matches, auto: false });
  const renderMarkdownBlocks = createMarkdown();
  let caretFrame = 0;
  let disposed = false;
  let dom: Nodes;
  // The markdown the preview shows; null when it has to be rendered again.
  let previewMarkdown: string | null = null;
  // One entry per top-level block in the preview, in order: its HTML and the source line it
  // starts on. Typing replaces only the blocks whose HTML changed.
  let previewBlocks: string[] = [];
  let previewBlockLines: number[] = [];

  // Scroll state of the current editing session, kept per dictionary. paneScroll is each pane's
  // last scrollTop, put back when the page is shown again in the same layout. The anchor is the
  // source line at the top of the leading pane: in split mode the pane the user last scrolled
  // or typed in, otherwise the visible one; it places the panes after a mode or layout change.
  let scrollOwner: DictionaryInstance | undefined;
  const paneScroll = { editor: 0, preview: 0 };
  const anchor: { line: number; pane: Pane } = { line: 0, pane: "editor" };
  // Per pane, the content y where source lines start: ascending lines[] with their ys[], and the
  // pane width they were measured at. Stale tables are measured again before they are used.
  const empty = (): Measurements => ({ lines: [], ys: [], width: 0 });
  const tables = { editor: empty(), preview: empty() };
  const stale = { editor: true, preview: true };
  // The scrollTop this page last wrote to a pane, so the scroll event it causes is not taken
  // for the user's.
  const pendingEcho: Record<Pane, number | null> = { editor: null, preview: null };
  // Text input in the last frames: an editor scroll then is the browser revealing the caret.
  let caretScrollPending = false;
  let measureFrame = 0;
  let repositionPreview = false;
  let mirrorLines: string[] = [];

  // Everything that decides where the textarea wraps its text.
  const MIRROR_PROPERTIES = [
    "font-family", "font-size", "font-weight", "font-style", "font-stretch", "font-variant",
    "font-feature-settings", "font-variation-settings", "font-kerning", "line-height",
    "letter-spacing", "word-spacing", "tab-size", "text-transform", "text-indent", "white-space",
    "word-break", "overflow-wrap", "padding-top", "padding-right", "padding-left", "direction",
  ];

  function afterUpdate(task: () => void) {
    void nextTick(() => { if (!disposed) task(); });
  }

  function mount(nodes: Nodes) {
    dom = nodes;
    const sizes = new ResizeObserver(handlePaneResize);
    sizes.observe(dom.input);
    sizes.observe(dom.preview);
    narrowQuery.addEventListener("change", handleBreakpointChange);
    return () => {
      disposed = true;
      sizes.disconnect();
      cancelAnimationFrame(measureFrame);
      cancelAnimationFrame(caretFrame);
      narrowQuery.removeEventListener("change", handleBreakpointChange);
    };
  }

  function show(instance: DictionaryInstance | undefined, localeChanged: boolean) {
    if (instance !== scrollOwner) {
      scrollOwner = instance;
      resetScrollState();
    }
    if (localeChanged && !previewBlocks.length) previewMarkdown = null;
    applyDocsMode();
    syncPreviewContent();
  }

  function replace(markdown: string) {
    composition.reset();
    if (dom.input.value !== markdown) {
      dom.input.value = markdown;
      stale.editor = true;
    }
  }

  function resetScrollState() {
    cancelAnimationFrame(measureFrame);
    cancelAnimationFrame(caretFrame);
    measureFrame = caretFrame = 0;
    caretScrollPending = repositionPreview = false;
    paneScroll.editor = 0;
    paneScroll.preview = 0;
    anchor.line = 0;
    anchor.pane = "editor";
    stale.editor = true;
    stale.preview = true;
    pendingEcho.editor = null;
    pendingEcho.preview = null;
  }

  function handleDocsInput() {
    stale.editor = true;
    anchor.pane = "editor";
    const mode = currentDocsMode();
    if (mode === "edit") {
      previewMarkdown = null;
    } else {
      renderPreview();
    }
    if (mode === "split") {
      caretScrollPending = true;
      cancelAnimationFrame(caretFrame);
      caretFrame = requestAnimationFrame(() => {
        caretFrame = requestAnimationFrame(() => { caretScrollPending = false; caretFrame = 0; });
      });
      followCaretInPreview();
    }
    scheduleMeasure();
  }

  // ---- Modes ----

  function effectiveDocsMode() {
    return narrowQuery.matches && docsViewMode === "split" ? "edit" : docsViewMode;
  }

  function currentDocsMode() {
    return display.mode;
  }

  function visiblePanes(): Pane[] {
    const mode = currentDocsMode();
    return mode === "split" ? ["editor", "preview"] : mode === "edit" ? ["editor"] : ["preview"];
  }

  // The panel is laid out only on the docs view with a dictionary.
  function panelShown() {
    return dom.panel.getClientRects().length > 0;
  }

  // Shows the mode the user chose, or the editor for "split" on narrow screens, and keeps the
  // anchor's source line at the top of the panes that are now visible.
  function applyDocsMode() {
    const mode = effectiveDocsMode();
    display.narrow = narrowQuery.matches;
    if (currentDocsMode() === mode) {
      return false;
    }
    display.mode = mode;
    // Split mode starts led by the editor; a single pane leads itself.
    anchor.pane = mode === "preview" ? "preview" : "editor";
    stale.editor = true;
    stale.preview = true;
    syncPreviewContent();
    afterUpdate(() => {
      if (currentDocsMode() === mode) restoreToAnchor();
    });
    return true;
  }

  function handleBreakpointChange() {
    const focused = document.activeElement;
    if (applyDocsMode() && dom.modeControl.contains(focused)) {
      afterUpdate(() => {
        if (panelShown() && !appOverlays.top() && (document.activeElement === focused || document.activeElement === document.body)) {
          dom.modeControl.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
        }
      });
    }
  }

  // ---- Preview ----

  // Edit mode leaves the hidden preview as it is until it shows again.
  function syncPreviewContent() {
    const markdown = dom.input.value;
    if (currentDocsMode() !== "edit" && previewMarkdown !== markdown) {
      renderPreview();
    }
  }

  function renderPreview() {
    const markdown = dom.input.value;
    const top = dom.preview.scrollTop;
    const blocks = renderMarkdownBlocks(markdown);
    if (blocks.length) {
      patchPreviewBlocks(blocks.map((block) => block.html));
    } else {
      const empty = document.createElement("p");
      empty.className = "muted-text";
      empty.textContent = t("docsPreviewEmpty");
      dom.preview.replaceChildren(empty);
      previewBlocks = [];
    }
    previewBlockLines = blocks.map((block) => block.line);
    previewMarkdown = markdown;
    stale.preview = true;
    // Keep the old position, as far as the new content reaches.
    if (dom.preview.scrollTop !== top) {
      setPaneScroll("preview", top);
    }
  }

  // While typing in split mode the preview moves only when the edited block is out of view,
  // and then just far enough to show it.
  function followCaretInPreview() {
    const block = previewBlockAt(sourceLineAt(dom.input.value, dom.input.selectionStart));
    if (!block) {
      return;
    }
    const preview = dom.preview;
    const rect = block.getBoundingClientRect();
    const top = rect.top - previewContentTop();
    const bottom = top + rect.height;
    const viewTop = preview.scrollTop;
    const viewBottom = viewTop + preview.clientHeight;
    const fits = rect.height <= preview.clientHeight;
    const visible = fits ? top >= viewTop && bottom <= viewBottom : bottom > viewTop && top < viewBottom;
    if (visible) {
      return;
    }
    setPaneScroll("preview", top < viewTop || !fits ? top : bottom - preview.clientHeight);
  }

  // Replaces the blocks between the unchanged start and end. Each block renders to one element.
  function patchPreviewBlocks(htmls: string[]) {
    const previous = previewBlocks;
    if (!previous.length) {
      dom.preview.replaceChildren();
    }
    let start = 0;
    while (start < previous.length && start < htmls.length && previous[start] === htmls[start]) {
      start += 1;
    }
    let previousEnd = previous.length;
    let end = htmls.length;
    while (previousEnd > start && end > start && previous[previousEnd - 1] === htmls[end - 1]) {
      previousEnd -= 1;
      end -= 1;
    }
    const children = dom.preview.children;
    const following = children[previousEnd] || null;
    for (let index = previousEnd - 1; index >= start; index -= 1) {
      children[index].remove();
    }
    if (end > start) {
      const template = document.createElement("template");
      // Already escaped Markdown with raw HTML disabled and http(s) links only.
      template.innerHTML = htmls.slice(start, end).join("");
      dom.preview.insertBefore(template.content, following);
    }
    previewBlocks = htmls;
  }

  // Anchors in one top-level block with their source lines, in document order.
  function blockAnchors(index: number) {
    const block = dom.preview.children[index];
    const nodes = [...block.querySelectorAll("[data-line-offset]")];
    if (block.hasAttribute("data-line-offset")) {
      nodes.unshift(block);
    }
    return nodes.map((node) => ({ node, line: previewBlockLines[index] + Number(node.getAttribute("data-line-offset")) }));
  }

  // The rendered block for a source line: the last anchor at or before it.
  function previewBlockAt(line: number) {
    if (!previewBlockLines.length) {
      return null;
    }
    let low = 0;
    let high = previewBlockLines.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (previewBlockLines[middle] <= line) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    let found = dom.preview.children[low];
    for (const item of blockAnchors(low)) {
      if (item.line > line) {
        break;
      }
      found = item.node;
    }
    return anchorBlock(found);
  }

  // A fenced code block carries its anchor on <code>; the block that shows is the <pre>.
  function anchorBlock(node: Element) {
    return node.localName === "code" && node.parentElement ? node.parentElement : node;
  }

  // Viewport y of the top of the preview's scrolled content.
  function previewContentTop() {
    return dom.preview.getBoundingClientRect().top + dom.preview.clientTop - dom.preview.scrollTop;
  }

  function handlePreviewLoad(event: Event) {
    if (!(event.target instanceof HTMLImageElement)) {
      return;
    }
    stale.preview = true;
    repositionPreview = true;
    scheduleMeasure();
  }

  // ---- Coordinate tables ----

  function scheduleMeasure() {
    if (measureFrame || disposed) {
      return;
    }
    measureFrame = requestAnimationFrame(() => {
      measureFrame = 0;
      const reposition = repositionPreview;
      repositionPreview = false;
      if (!panelShown()) {
        return;
      }
      const panes = visiblePanes();
      panes.forEach((name) => {
        if (stale[name]) {
          measurePane(name);
        }
      });
      if (reposition && panes.includes("preview")) {
        setPaneScroll("preview", offsetForLine("preview", anchor.line));
      }
      const leading = panes.includes(anchor.pane) ? anchor.pane : panes[0];
      anchor.line = lineAtOffset(tables[leading], paneNode(leading).scrollTop);
    });
  }

  function measurePane(name: Pane) {
    if (name === "editor") {
      measureEditor();
    } else {
      measurePreview();
    }
    stale[name] = false;
  }

  function ensureMeasured(name: Pane) {
    if (stale[name]) {
      measurePane(name);
    }
  }

  // The mirror lays out every source line, empty ones and the line after a final newline
  // included, at the textarea's text width without its scrollbar, so soft wraps count toward
  // the source line they belong to.
  function measureEditor() {
    const input = dom.input;
    const style = getComputedStyle(input);
    MIRROR_PROPERTIES.forEach((property) => {
      dom.mirror.style.setProperty(property, style.getPropertyValue(property));
    });
    dom.mirror.style.width = `${input.clientWidth}px`;
    syncMirrorLines(input.value.split("\n"));
    const lines: number[] = [];
    const ys: number[] = [];
    const children = dom.mirror.getElementsByTagName("div");
    for (let index = 0; index < children.length; index += 1) {
      lines.push(index);
      ys.push(children[index].offsetTop);
    }
    const last = children[children.length - 1];
    lines.push(children.length);
    ys.push(last.offsetTop + last.offsetHeight);
    tables.editor = { lines, ys, width: input.clientWidth };
  }

  // Only the lines between the unchanged start and end are rewritten.
  function syncMirrorLines(lines: string[]) {
    const previous = mirrorLines;
    const children = dom.mirror.getElementsByTagName("div");
    let start = 0;
    while (start < previous.length && start < lines.length && previous[start] === lines[start]) {
      start += 1;
    }
    let previousEnd = previous.length;
    let end = lines.length;
    while (previousEnd > start && end > start && previous[previousEnd - 1] === lines[end - 1]) {
      previousEnd -= 1;
      end -= 1;
    }
    const shared = Math.min(previousEnd, end) - start;
    for (let offset = 0; offset < shared; offset += 1) {
      children[start + offset].textContent = lines[start + offset];
    }
    if (end > previousEnd) {
      const fragment = document.createDocumentFragment();
      for (let index = start + shared; index < end; index += 1) {
        const line = document.createElement("div");
        line.textContent = lines[index];
        fragment.append(line);
      }
      dom.mirror.insertBefore(fragment, children[start + shared] || null);
    } else {
      for (let count = previousEnd - end; count > 0; count -= 1) {
        children[start + shared].remove();
      }
    }
    mirrorLines = lines;
  }

  // Block anchors in the scrolled content's coordinates. Source lines before the first anchor
  // start at the top and the end of the source is the end of the content.
  function measurePreview() {
    const contentTop = previewContentTop();
    const lines: number[] = [];
    const ys: number[] = [];
    let lastY = 0;
    previewBlockLines.forEach((blockLine, index) => {
      blockAnchors(index).forEach(({ node, line }) => {
        const y = Math.max(lastY, anchorBlock(node).getBoundingClientRect().top - contentTop);
        lines.push(line);
        ys.push(y);
        lastY = y;
      });
    });
    if (lines.length) {
      if (lines[0] > 0) {
        lines.unshift(0);
        ys.unshift(0);
      }
      const lineCount = sourceLineCount(previewMarkdown || "");
      if (lineCount > lines[lines.length - 1]) {
        lines.push(lineCount);
        ys.push(Math.max(lastY, dom.preview.scrollHeight));
      }
    }
    tables.preview = { lines, ys, width: dom.preview.clientWidth };
  }

  // Fractional source line at a content y, between the anchors around it.
  function lineAtOffset(table: Measurements, y: number) {
    return interpolate(table.ys, table.lines, y);
  }

  function offsetAtLine(table: Measurements, line: number) {
    return interpolate(table.lines, table.ys, line);
  }

  function interpolate(keys: number[], values: number[], key: number) {
    if (!keys.length) {
      return 0;
    }
    let high = keys.length - 1;
    if (key <= keys[0]) {
      return values[0];
    }
    if (key >= keys[high]) {
      return values[high];
    }
    let low = 0;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (keys[middle] <= key) {
        low = middle;
      } else {
        high = middle;
      }
    }
    const span = keys[high] - keys[low];
    return span > 0 ? values[low] + ((values[high] - values[low]) * (key - keys[low])) / span : values[low];
  }

  // ---- Scrolling ----

  function paneNode(name: Pane) {
    return name === "editor" ? dom.input : dom.preview;
  }

  // Writes a pane's scrollTop and records what it became, so its scroll event is known as ours.
  function setPaneScroll(name: Pane, top: number) {
    const node = paneNode(name);
    const before = node.scrollTop;
    node.scrollTop = top;
    const actual = node.scrollTop;
    if (actual !== before) {
      pendingEcho[name] = actual;
    }
    paneScroll[name] = actual;
  }

  // Where a pane shows a source line at its top, within the reachable range. A pane whose
  // content fits, or a preview without blocks, stays where it is.
  function offsetForLine(name: Pane, line: number) {
    const node = paneNode(name);
    const max = node.scrollHeight - node.clientHeight;
    if (max <= 0 || !tables[name].lines.length) {
      return node.scrollTop;
    }
    return Math.min(Math.max(offsetAtLine(tables[name], line), 0), max);
  }

  function handlePaneScroll(name: Pane) {
    const node = paneNode(name);
    const top = node.scrollTop;
    paneScroll[name] = top;
    const echo = pendingEcho[name];
    pendingEcho[name] = null;
    if (echo === top || !panelShown() || !visiblePanes().includes(name)) {
      return;
    }
    // A pane that changed width scrolled because its content reflowed, not by the user.
    if (!stale[name] && tables[name].width !== node.clientWidth) {
      restoreToAnchor();
      return;
    }
    ensureMeasured(name);
    anchor.line = lineAtOffset(tables[name], top);
    anchor.pane = name;
    if (currentDocsMode() !== "split") {
      return;
    }
    if (name === "editor" && caretScrollPending) {
      followCaretInPreview();
    } else {
      syncOtherPane(name);
    }
  }

  // The other pane shows the same source line at its top; a pane at either end takes the
  // other to the same end.
  function syncOtherPane(source: Pane) {
    const target = source === "editor" ? "preview" : "editor";
    ensureMeasured(target);
    const from = paneNode(source);
    const to = paneNode(target);
    const toMax = to.scrollHeight - to.clientHeight;
    if (toMax <= 0 || !tables[target].lines.length) {
      return;
    }
    const fromMax = from.scrollHeight - from.clientHeight;
    if (from.scrollTop <= 0) {
      setPaneScroll(target, 0);
    } else if (from.scrollTop >= fromMax - 1) {
      setPaneScroll(target, toMax);
    } else {
      setPaneScroll(target, offsetForLine(target, anchor.line));
    }
  }

  // After a mode switch or a change of pane width: measure the visible panes in the new layout
  // and put the anchor's line at their top. The anchor itself was read before the change.
  function restoreToAnchor() {
    if (!panelShown()) {
      stale.editor = true;
      stale.preview = true;
      return;
    }
    const panes = visiblePanes();
    panes.forEach(measurePane);
    panes.forEach((name) => {
      setPaneScroll(name, anchor.line > 0 ? offsetForLine(name, anchor.line) : 0);
    });
  }

  function handlePaneResize() {
    if (!panelShown()) {
      return;
    }
    const reflowed = visiblePanes().some((name) => (
      !stale[name] && tables[name].width !== paneNode(name).clientWidth
    ));
    if (reflowed) {
      restoreToAnchor();
    }
  }

  // The shell calls this when the page shows again. In the same layout the panes go back to
  // their pixel positions; otherwise the anchor places them.
  function restorePaneScroll() {
    if (!panelShown()) {
      return;
    }
    const panes = visiblePanes();
    const sameLayout = panes.every((name) => (
      !stale[name] && tables[name].width === paneNode(name).clientWidth
    ));
    if (!sameLayout) {
      restoreToAnchor();
      return;
    }
    panes.forEach((name) => setPaneScroll(name, paneScroll[name]));
  }

  function sourceLineAt(text: string, offset: number) {
    let line = 0;
    let index = text.indexOf("\n");
    while (index !== -1 && index < offset) {
      line += 1;
      index = text.indexOf("\n", index + 1);
    }
    return line;
  }

  function sourceLineCount(text: string) {
    return sourceLineAt(text, text.length) + 1;
  }

  return {
    display, mount, show, replace, restorePaneScroll,
    composition, composing: composition.changed,
    read: () => composition.committed(dom.input),
    hidden: () => Boolean(dom.panel.hidden),
    edit: handleDocsInput,
    scrollEditor: () => handlePaneScroll("editor"),
    scrollPreview: () => handlePaneScroll("preview"),
    imageLoaded: handlePreviewLoad,
    selectMode(mode: Mode) { docsViewMode = mode; applyDocsMode(); },
  };
}
