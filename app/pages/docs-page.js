// The "Language docs" page: a Markdown editor with a live preview, saved by hand or
// automatically per the dictionary settings (docs/APP_SHELL_SPEC.md 5.3). The view fits the
// viewport and each visible pane scrolls on its own; in split mode the editor and the preview
// follow each other by source line.
import { t } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";
import { showToast } from "../core/dialogs.js";
import { showApiErrorToast } from "../core/api.ts";

export default (() => {
  let shell;
  const dom = {};
  // The mode the user chose. Up to 980px wide there is no split mode, and "split" shows the
  // editor until the window is wide again.
  let docsViewMode = "split";
  let narrowQuery;
  let docsDraftState = null;
  // A manual PUT can outlive a discard and even a dictionary switch. Keep
  // only the submitted version until its reply or a reopen of that instance.
  const detachedDocs = new Map();
  // The markdown the preview shows; null when it has to be rendered again.
  let previewMarkdown = null;
  // One entry per top-level block in the preview, in order: its HTML and the source line it
  // starts on. Typing replaces only the blocks whose HTML changed.
  let previewBlocks = [];
  let previewBlockLines = [];

  // Scroll state of the current editing session, kept per dictionary. paneScroll is each pane's
  // last scrollTop, put back when the page is shown again in the same layout. The anchor is the
  // source line at the top of the leading pane: in split mode the pane the user last scrolled
  // or typed in, otherwise the visible one; it places the panes after a mode or layout change.
  let scrollDictionaryId = null;
  const paneScroll = { editor: 0, preview: 0 };
  const anchor = { line: 0, pane: "editor" };
  // Per pane, the content y where source lines start: ascending lines[] with their ys[], and the
  // pane width they were measured at. Stale tables are measured again before they are used.
  const tables = { editor: null, preview: null };
  const stale = { editor: true, preview: true };
  // The scrollTop this page last wrote to a pane, so the scroll event it causes is not taken
  // for the user's.
  const pendingEcho = { editor: null, preview: null };
  // Text input in the last frames: an editor scroll then is the browser revealing the caret.
  let caretScrollPending = false;
  let measureFrame = 0;
  let repositionPreview = false;
  let mirrorLines = [];

  // Everything that decides where the textarea wraps its text.
  const MIRROR_PROPERTIES = [
    "font-family", "font-size", "font-weight", "font-style", "font-stretch", "font-variant",
    "font-feature-settings", "font-variation-settings", "font-kerning", "line-height",
    "letter-spacing", "word-spacing", "tab-size", "text-transform", "text-indent", "white-space",
    "word-break", "overflow-wrap", "padding-top", "padding-right", "padding-left", "direction",
  ];

  function init(shellApi) {
    shell = shellApi;
    narrowQuery = window.matchMedia("(max-width: 980px)");
    Object.assign(dom, {
      panel: document.querySelector("#docsPanel"),
      modeControl: document.querySelector("#docsModeControl"),
      input: document.querySelector("#docsMarkdownInput"),
      mirror: document.querySelector("#docsEditorMirror"),
      preview: document.querySelector("#docsPreview"),
      saveButton: document.querySelector("#saveDocsButton"),
    });
    document.querySelector("#docsOpenDictionaryManagerButton").addEventListener("click", () => shell.showView("manager"));
    dom.input.addEventListener("input", handleDocsInput);
    dom.input.addEventListener("scroll", () => handlePaneScroll("editor"), { passive: true });
    dom.preview.addEventListener("scroll", () => handlePaneScroll("preview"), { passive: true });
    // Load events do not bubble; images change the preview's height when they arrive.
    dom.preview.addEventListener("load", handlePreviewLoad, true);
    const resizeObserver = new ResizeObserver(handlePaneResize);
    resizeObserver.observe(dom.input);
    resizeObserver.observe(dom.preview);
    narrowQuery.addEventListener("change", handleBreakpointChange);
    dom.saveButton.addEventListener("click", () => saveLanguageDocs().catch((error) => console.error(error)));
    dom.modeControl.addEventListener("click", (event) => {
      const button = event.target.closest("[data-doc-mode]");
      if (!button) {
        return;
      }
      docsViewMode = button.dataset.docMode;
      applyDocsMode();
    });
  }

  function renderLanguageDocs(dictionary) {
    openDocsDraft(dictionary);
    if ((dictionary?.id ?? null) !== scrollDictionaryId) {
      scrollDictionaryId = dictionary?.id ?? null;
      resetScrollState();
    }
    dom.saveButton.hidden = shell.dictionarySettings(dictionary).docsAutoSave && !docsDraftState?.queue.failure;
    applyDocsMode();
    syncPreviewContent();
  }

  function resetScrollState() {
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
      requestAnimationFrame(() => requestAnimationFrame(() => {
        caretScrollPending = false;
      }));
      followCaretInPreview();
    }
    scheduleMeasure();
    docsDraftState?.queue.edited();
  }

  // ---- Modes ----

  function effectiveDocsMode() {
    return narrowQuery.matches && docsViewMode === "split" ? "edit" : docsViewMode;
  }

  function currentDocsMode() {
    return dom.panel.dataset.mode;
  }

  function visiblePanes() {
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
    renderModeControl(mode);
    if (currentDocsMode() === mode) {
      return false;
    }
    dom.panel.dataset.mode = mode;
    // Split mode starts led by the editor; a single pane leads itself.
    anchor.pane = mode === "preview" ? "preview" : "editor";
    stale.editor = true;
    stale.preview = true;
    syncPreviewContent();
    restoreToAnchor();
    return true;
  }

  // Up to 980px the split option is hidden, disabled and out of the tab order, so the radio
  // group's arrow keys skip it.
  function renderModeControl(mode) {
    dom.modeControl.querySelectorAll("[data-doc-mode]").forEach((button) => {
      const checked = button.dataset.docMode === mode;
      const unavailable = narrowQuery.matches && button.dataset.docMode === "split";
      button.hidden = unavailable;
      button.disabled = unavailable;
      button.classList.toggle("active", checked);
      button.setAttribute("aria-checked", String(checked));
      button.tabIndex = checked ? 0 : -1;
    });
  }

  function handleBreakpointChange() {
    const focusInGroup = dom.modeControl.contains(document.activeElement);
    if (applyDocsMode() && focusInGroup) {
      dom.modeControl.querySelector('[aria-checked="true"]').focus();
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
      dom.preview.innerHTML = `<p class="muted-text">${escapeHtml(t("docsPreviewEmpty"))}</p>`;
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
  function patchPreviewBlocks(htmls) {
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
      template.innerHTML = htmls.slice(start, end).join("");
      dom.preview.insertBefore(template.content, following);
    }
    previewBlocks = htmls;
  }

  // Anchors in one top-level block with their source lines, in document order.
  function blockAnchors(index) {
    const block = dom.preview.children[index];
    const nodes = [...block.querySelectorAll("[data-line-offset]")];
    if (block.hasAttribute("data-line-offset")) {
      nodes.unshift(block);
    }
    return nodes.map((node) => ({ node, line: previewBlockLines[index] + Number(node.dataset.lineOffset) }));
  }

  // The rendered block for a source line: the last anchor at or before it.
  function previewBlockAt(line) {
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
  function anchorBlock(node) {
    return node.localName === "code" ? node.parentElement : node;
  }

  // Viewport y of the top of the preview's scrolled content.
  function previewContentTop() {
    return dom.preview.getBoundingClientRect().top + dom.preview.clientTop - dom.preview.scrollTop;
  }

  function handlePreviewLoad(event) {
    if (event.target.localName !== "img") {
      return;
    }
    stale.preview = true;
    repositionPreview = true;
    scheduleMeasure();
  }

  // ---- Coordinate tables ----

  function scheduleMeasure() {
    if (measureFrame) {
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

  function measurePane(name) {
    if (name === "editor") {
      measureEditor();
    } else {
      measurePreview();
    }
    stale[name] = false;
  }

  function ensureMeasured(name) {
    if (stale[name] || !tables[name]) {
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
    const lines = [];
    const ys = [];
    const children = dom.mirror.children;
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
  function syncMirrorLines(lines) {
    const previous = mirrorLines;
    const children = dom.mirror.children;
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
    const lines = [];
    const ys = [];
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
  function lineAtOffset(table, y) {
    return interpolate(table.ys, table.lines, y);
  }

  function offsetAtLine(table, line) {
    return interpolate(table.lines, table.ys, line);
  }

  function interpolate(keys, values, key) {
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

  function paneNode(name) {
    return name === "editor" ? dom.input : dom.preview;
  }

  // Writes a pane's scrollTop and records what it became, so its scroll event is known as ours.
  function setPaneScroll(name, top) {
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
  function offsetForLine(name, line) {
    const node = paneNode(name);
    const max = node.scrollHeight - node.clientHeight;
    if (max <= 0 || !tables[name].lines.length) {
      return node.scrollTop;
    }
    return Math.min(Math.max(offsetAtLine(tables[name], line), 0), max);
  }

  function handlePaneScroll(name) {
    const node = paneNode(name);
    const top = node.scrollTop;
    paneScroll[name] = top;
    const echo = pendingEcho[name];
    pendingEcho[name] = null;
    if (echo === top || !panelShown() || !visiblePanes().includes(name)) {
      return;
    }
    // A pane that changed width scrolled because its content reflowed, not by the user.
    if (tables[name] && !stale[name] && tables[name].width !== node.clientWidth) {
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
  function syncOtherPane(source) {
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
      tables[name] && !stale[name] && tables[name].width !== paneNode(name).clientWidth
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
      tables[name] && !stale[name] && tables[name].width === paneNode(name).clientWidth
    ));
    if (!sameLayout) {
      restoreToAnchor();
      return;
    }
    panes.forEach((name) => setPaneScroll(name, paneScroll[name]));
  }

  function sourceLineAt(text, offset) {
    let line = 0;
    let index = text.indexOf("\n");
    while (index !== -1 && index < offset) {
      line += 1;
      index = text.indexOf("\n", index + 1);
    }
    return line;
  }

  function sourceLineCount(text) {
    return sourceLineAt(text, text.length) + 1;
  }

  // ---- Drafts and saving ----

  // The textarea is the live draft, including edits that have not yet
  // dispatched an input event. Only opening a draft fills the control.
  function openDocsDraft(dictionary) {
    const instance = shell.activeDictionaryInstance();
    if (docsDraftState && docsDraftState.instance === instance) return;
    discardDocsDraft();
    const detached = detachedDocs.get(instance);
    const markdown = detached?.snapshot ?? dictionary?.docs?.markdown ?? "";
    if (dom.input.value !== markdown) {
      dom.input.value = markdown;
      stale.editor = true;
    }
    if (!dictionary) return;
    if (detached) {
      detachedDocs.delete(instance);
      docsDraftState = detached.draft;
      if (docsDraftState.queue.failure) shell.reportDraftFailure(docsDraftState.queue, "draftSaveUnconfirmed");
      return;
    }

    const draft = { instance, dictionaryId: dictionary.id, saved: dom.input.value };
    draft.queue = shell.openDocsQueue(dictionary.id, {
      current: () => (docsDraftState === draft && shell.activeDictionaryInstance() === instance)
        || detachedDocs.get(instance)?.draft === draft,
      automatic: () => shell.dictionarySettings().docsAutoSave,
      read: () => dom.input.value,
      saved: () => draft.saved,
      apply(result) {
        draft.saved = result.docs.markdown;
        if (shell.isDictionaryLoaded(instance)) shell.applyDictionaryModulePayload(result);
        detachedDocs.delete(instance);
      },
      failureChanged(problem) {
        if (detachedDocs.has(instance)) {
          if (problem?.kind === "unconfirmed" && shell.isDictionaryLoaded(instance)) void discardUnconfirmedDocs(draft);
          else detachedDocs.delete(instance);
          return;
        }
        dom.saveButton.hidden = !problem && shell.dictionarySettings().docsAutoSave;
        if (problem) shell.reportDraftFailure(draft.queue, "draftSaveUnconfirmed");
      },
    });
    docsDraftState = draft;
  }

  async function saveLanguageDocs() {
    const draft = docsDraftState;
    if (!draft) {
      showToast(t("createDictionaryFirstToast"));
      return false;
    }
    const changed = draft.queue.dirty();
    const saved = await draft.queue.save();
    if (saved && docsDraftState === draft && !draft.queue.dirty()) {
      showToast(t(changed ? "docsSaved" : "noChangesToSave"));
    }
    return saved;
  }

  function discardDocsDraft() {
    docsDraftState?.queue.cancelTimer();
    docsDraftState = null;
  }

  function discardLocalEdits(draft) {
    if (docsDraftState !== draft) return false;
    if (draft.queue.failure?.kind === "unconfirmed") return discardUnconfirmedDocs(draft);
    const snapshot = draft.queue.discard();
    if (snapshot !== undefined) detachedDocs.set(draft.instance, { draft, snapshot });
    docsDraftState = null;
    return true;
  }

  async function discardUnconfirmedDocs(draft) {
    // Discarding drops only local edits. If the last write reached the
    // server we must not show the old cached Markdown on return.
    const detached = detachedDocs.get(draft.instance);
    const local = detached ? null : dom.input.value;
    let result;
    try {
      result = await shell.readSavedDocs(draft.dictionaryId);
    } catch (error) {
      showApiErrorToast(error, "docsLoadFailed");
      return false;
    }
    if (detached) {
      // Reopening, importing or deleting the dictionary retires this read.
      if (detachedDocs.get(draft.instance) !== detached) return false;
      detachedDocs.delete(draft.instance);
      if (!shell.isDictionaryLoaded(draft.instance)) return false;
    } else {
      if (docsDraftState !== draft || draft.instance !== shell.activeDictionaryInstance()
        || draft.queue.pending || !draft.queue.failure || dom.input.value !== local) return false;
      discardDocsDraft();
    }
    shell.applyDictionaryModulePayload(result);
    return true;
  }

  // ---- Markdown ----

  // CommonMark with tables and strikethrough. Raw HTML shows as text; links and images take
  // http or https addresses only, and links open in a new window. Built on first use.
  let markdownRenderer = null;

  function createMarkdownRenderer() {
    const renderer = markdownit({ html: false, linkify: false, typographer: false });
    renderer.validateLink = (url) => /^https?:\/\//i.test(url.trim());
    renderer.renderer.rules.link_open = (tokens, index, options, env, self) => {
      tokens[index].attrSet("target", "_blank");
      tokens[index].attrSet("rel", "noreferrer");
      return self.renderToken(tokens, index, options);
    };
    return renderer;
  }

  // Rendered blocks carry the line they start on as an offset from their top-level block's first
  // line, so inserting a line changes only the HTML of the block it is in. The paragraph a tight
  // list leaves out is carried by its list item, and blocks nested on the same line share the
  // outer anchor.
  const ANCHORED_TOKENS = new Set([
    "paragraph_open", "heading_open", "list_item_open", "blockquote_open", "tr_open", "fence", "code_block", "hr",
  ]);

  function annotateLineOffsets(tokens, blockLine) {
    let lastLine = -1;
    tokens.forEach((token) => {
      if (!token.map || token.hidden || !ANCHORED_TOKENS.has(token.type) || token.map[0] === lastLine) {
        return;
      }
      lastLine = token.map[0];
      token.attrSet("data-line-offset", String(lastLine - blockLine));
    });
  }

  // The document as top-level blocks: from a level-0 opening token to its closing token, or a
  // single level-0 token such as a code block or a rule.
  function renderMarkdownBlocks(markdown) {
    markdownRenderer ??= createMarkdownRenderer();
    const env = {};
    const tokens = markdownRenderer.parse(String(markdown || ""), env);
    const blocks = [];
    for (let start = 0; start < tokens.length;) {
      let end = start;
      if (tokens[start].nesting === 1) {
        while (tokens[end].level !== 0 || tokens[end].nesting !== -1) {
          end += 1;
        }
      }
      const blockTokens = tokens.slice(start, end + 1);
      const line = tokens[start].map[0];
      annotateLineOffsets(blockTokens, line);
      blocks.push({ line, html: markdownRenderer.renderer.render(blockTokens, markdownRenderer.options, env).trimEnd() });
      start = end + 1;
    }
    return blocks;
  }

  function forgetDraft(dictionaryId) {
    for (const instance of detachedDocs.keys()) {
      if (instance.id === dictionaryId) detachedDocs.delete(instance);
    }
    if (docsDraftState?.dictionaryId === dictionaryId) {
      discardDocsDraft();
    }
  }

  return {
    id: "docs",
    init,
    render: (dictionary) => renderLanguageDocs(dictionary),
    renderLocale: (dictionary) => {
      // The empty preview's text follows the language.
      previewMarkdown = null;
      renderLanguageDocs(dictionary);
    },
    async confirmLeave() {
      const draft = docsDraftState;
      const queue = draft?.queue;
      if (!queue?.dirty()) return true;
      if (queue.autoSaveEnabled()) return queue.save();
      const unconfirmed = queue.failure?.kind === "unconfirmed";
      return shell.confirmUnsavedChanges(t(unconfirmed ? "draftSaveUnconfirmed" : "unsavedDocsConfirm"), {
        save: () => docsDraftState === draft && queue.save(),
        discard: () => discardLocalEdits(draft),
      });
    },
    handleSaveShortcut(event) {
      if (dom.panel.hidden) {
        return false;
      }
      event.preventDefault();
      saveLanguageDocs().catch((error) => console.error(error));
      return true;
    },
    hasUnsavedChangesOnExit: () => detachedDocs.size > 0 || (docsDraftState?.queue.protectExit() ?? false),
    exitAutosave: () => docsDraftState?.queue.exit() ?? null,
    resumeAutosave: () => docsDraftState?.queue.resume(),
    commands: {
      restorePaneScroll,
      cancelScheduledSave: () => docsDraftState?.queue.cancelTimer(),
      forgetDraft,
    },
  };
})();
