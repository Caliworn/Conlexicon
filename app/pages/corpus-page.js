// The "Corpus" page: the item list with groups, search, paging and reordering, and the editor
// with its live Gloss preview, links to definitions, saving and auto-save. Item paths and labels
// stay in the shell, because the entry editor's example search and the quality page use them too
// (docs/APP_SHELL_SPEC.md 5.3).
import { aText, currentLanguage, formatText, t } from "../core/i18n.js";
import { escapeHtml, observeAutoHeightTextareas } from "../core/dom.js";
import { appConfirm, appInfoDialog, appTextPrompt, showToast } from "../core/dialogs.js";
import { api, showApiErrorToast } from "../core/api.ts";
import { showContextMenu } from "../core/context-menu.js";
import { GlossView } from "../components/gloss-view.js";
import * as glossModel from "../../lib/gloss-model.mts";

export default (() => {
  let shell;
  const dom = {};
  let stackedMediaQuery;
  let corpusSaveTimer = null;
  let corpusSavePromise = null;
  let corpusSearchTimer = null;
  let corpusPreviewFrame = null;
  let corpusListState = null;
  // While a group rename is in flight, neither the auto-save timer nor the
  // page-hide flush sends the corpus item, so no save can restore the old group.
  let corpusGroupRenameInFlight = false;
  // Moves in the group list: local reorders run in key order and may wait for a
  // page to load; the requests they queue are sent one at a time.
  let corpusMoveInput = Promise.resolve();
  let corpusMoveRequests = Promise.resolve();
  let corpusDrag = null;
  const corpusViewStates = new Map();
  let corpusDraftState = null;
  // Corpus rows have fixed heights in styles.css (item card 44px, group header
  // 32px, each plus the row's 2px gap), so these estimates are exact.
  const CORPUS_ITEM_ROW_HEIGHT = 46;
  const CORPUS_GROUP_ROW_HEIGHT = 34;
  let corpusVirtualList;
  const CORPUS_PAGE_SIZE = 100;

  function init(shellApi) {
    shell = shellApi;
    corpusVirtualList = shell.createVirtualListState(CORPUS_ITEM_ROW_HEIGHT);
    stackedMediaQuery = window.matchMedia("(max-width: 980px)");
    dom.panel = document.querySelector("#corpusPanel");
    dom.browserSlot = document.querySelector("#corpusBrowserSlot");
    dom.newItemButton = document.querySelector("#newCorpusItemButton");
    dom.searchInput = document.querySelector("#corpusSearchInput");
    dom.itemList = document.querySelector("#corpusItemList");
    dom.editor = document.querySelector("#corpusEditor");
    dom.syntaxButton = document.querySelector("#corpusSyntaxButton");
    dom.newItemButton.addEventListener("click", () => {
      startNewCorpusDraft().catch((error) => console.error(error));
    });
    dom.searchInput.addEventListener("input", () => {
      clearTimeout(corpusSearchTimer);
      corpusSearchTimer = setTimeout(() => {
        const viewState = activeCorpusViewState();
        viewState.query = dom.searchInput.value;
        renderCorpusList();
      }, 250);
    });
    dom.itemList.addEventListener("click", (event) => {
      const menuButton = event.target.closest("[data-corpus-group-menu]");
      if (menuButton) {
        const rect = menuButton.getBoundingClientRect();
        openCorpusGroupMenu(menuButton.dataset.corpusGroupMenu, { clientX: rect.left, clientY: rect.bottom + 4 }, menuButton);
        return;
      }
      const groupButton = event.target.closest("[data-corpus-group]");
      if (groupButton) {
        const { collapsedGroups } = activeCorpusViewState();
        const group = groupButton.dataset.corpusGroup;
        if (collapsedGroups.has(group)) {
          collapsedGroups.delete(group);
        } else {
          collapsedGroups.add(group);
        }
        renderCorpusList();
        return;
      }
      const itemButton = event.target.closest("[data-corpus-item-id]");
      if (itemButton) {
        selectCorpusItem(itemButton.dataset.corpusItemId).catch((error) => console.error(error));
      }
    });
    dom.itemList.addEventListener("contextmenu", (event) => {
      const header = event.target.closest("[data-corpus-group-row]");
      if (header) {
        event.preventDefault();
        openCorpusGroupMenu(header.dataset.corpusGroupRow, event, header.querySelector("[data-corpus-group-menu]"));
        return;
      }
      const card = event.target.closest("[data-corpus-item-id]");
      if (card) {
        event.preventDefault();
        openCorpusItemMenu(card.dataset.corpusItemId, event, card);
      }
    });
    dom.itemList.addEventListener("keydown", (event) => {
      const card = event.target.closest?.(".corpus-item-card[draggable='true']");
      if (!card || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || !["ArrowUp", "ArrowDown"].includes(event.key)) {
        return;
      }
      event.preventDefault();
      moveCorpusItemBy(card.dataset.corpusItemId, event.key === "ArrowUp" ? -1 : 1);
    });
    dom.itemList.addEventListener("dragstart", startCorpusDrag);
    dom.itemList.addEventListener("dragover", (event) => {
      if (!corpusDrag) {
        return;
      }
      event.preventDefault();
      corpusDrag.clientY = event.clientY;
      corpusDrag.inside = true;
      updateCorpusDropMarker();
      event.dataTransfer.dropEffect = corpusDrag.slot === null ? "none" : "move";
      runCorpusDragAutoScroll();
    });
    dom.itemList.addEventListener("dragleave", (event) => {
      if (corpusDrag && !dom.itemList.contains(event.relatedTarget)) {
        corpusDrag.inside = false;
        corpusDrag.marker.remove();
      }
    });
    dom.itemList.addEventListener("drop", (event) => {
      if (!corpusDrag) {
        return;
      }
      event.preventDefault();
      const { itemId, slot } = corpusDrag;
      finishCorpusDrag();
      if (slot !== null) {
        dropCorpusItem(itemId, slot);
      }
    });
    dom.editor.addEventListener("submit", (event) => {
      event.preventDefault();
      saveCorpus().catch((error) => console.error(error));
    });
    dom.editor.addEventListener("input", () => {
      syncCorpusEditorToDraft();
      scheduleCorpusPreview();
      scheduleCorpusSave();
    });
    // A format button keeps the content box focused, so its selection stays visible.
    dom.editor.addEventListener("mousedown", (event) => {
      if (event.target.closest("[data-gloss-command]")) {
        event.preventDefault();
      }
    });
    dom.editor.addEventListener("click", (event) => {
      if (jumpToGlossSource(event)) {
        return;
      }
      if (event.target.closest('[data-action="save-corpus-item"]')) {
        saveCorpus().catch((error) => console.error(error));
        return;
      }
      if (event.target.closest('[data-action="delete-corpus-item"]')) {
        deleteCorpusItem(corpusDraftState?.item).catch((error) => console.error(error));
        return;
      }
      if (event.target.closest('[data-action="copy-corpus-expex"]')) {
        copyCorpusExpex(corpusDraftState.item).catch((error) => console.error(error));
        return;
      }
      const formatButton = event.target.closest("[data-gloss-command]");
      if (formatButton) {
        GlossView.applyInlineMark(dom.editor.querySelector("textarea[data-gloss-format]"), formatButton.dataset.glossCommand);
        return;
      }
      const unlinkButton = event.target.closest("[data-corpus-unlink]");
      if (unlinkButton) {
        unlinkCorpusDefinition(unlinkButton.dataset.corpusUnlink).catch((error) => console.error(error));
        return;
      }
      const entryButton = event.target.closest("[data-corpus-open-entry]");
      if (entryButton) {
        shell.navigateToEntryFromReport(entryButton.dataset.corpusOpenEntry).catch((error) => console.error(error));
      }
    });
    dom.syntaxButton.addEventListener("click", () => {
      appInfoDialog(t("corpusSyntaxTitle"), {
        html: corpusSyntaxInfoHtml(),
      });
    });
  }

  // The corpus help is structured text with code, so each language keeps its
  // sections here rather than as many separate i18n strings. Inline code is
  // written between backticks.
  const CORPUS_SYNTAX_HELP = Object.freeze({
    zh: {
      intro: "每条语料写一句话。没有层标记的内容按纯文本逐行显示；写了层标记就按 Gloss 读取，写法与 ExPex 兼容。",
      sections: [
        {
          title: "层",
          items: [
            "`\\gla`（或 `\\a`）：原文，按空格切成对齐项。",
            "`\\glb`（或 `\\b`）、`\\glc`（或 `\\c`）：逐项注释，与 `\\gla` 的项依次对齐。",
            "`\\glft`（或 `\\ft`）：自由翻译。",
            "`\\glpreamble`：前言，显示在 Gloss 上方。第一个层标记之前的文字也算前言，纯文本语料整条使用前言样式。",
          ],
          code: ["Mary ist sicher.", "\\gla Mary ist sicher. //", "\\glb Mary is sure //", "\\glft Mary is sure. //"],
        },
        {
          title: "分层与换行",
          items: [
            "一层从层标记开始，到 `//`、下一个层标记或内容结尾为止。层内换行等同空格，太长的一层可以折成多行。",
            "`//` 可以省略。同一行写多层时，用 `//` 分隔或直接写下一个层标记都可以。",
            "`\\a`、`\\b`、`\\c` 只在行首或 `//` 之后识别，以免与 LaTeX 的重音命令 `\\b o`、`\\c c` 混淆；在行中间请写全名。",
          ],
          code: ["\\gla Mary ist sicher, dass es den Hans", "nicht stören würde //", "\\glb Mary is sure that it the Hans", "not annoy would //"],
        },
        {
          title: "对齐项",
          items: [
            "花括号把多个词合成一项，如 `{out to throw}`；`{}` 是空项。",
            "`\\gla` 里的特殊项不占下层的位置：`+` 从这里换行，`@` 去掉前后两项之间的间距，`\\nogloss{…}` 是下方不加注释的项。",
            "`\\glb` 的项数与 `\\gla` 不同时照常显示，并在质量检查中报告对齐数量不一致。",
          ],
          code: ["\\gla wiye kepi e- @ ca + \\nogloss{[} ni //", "\\glb two whitemen 1p:3d- found OBL //"],
        },
        {
          title: "行内格式",
          items: [
            "`\\textsc{…}` 小型大写，`\\textbf{…}` 粗体，`\\textit{…}` 斜体，`\\textnormal{…}` 清除所在层的粗体和斜体；也可以写 `{\\sc …}`。",
            "`\\%`、`\\&`、`\\#`、`\\_`、`\\$`、`\\{`、`\\}` 显示为对应的符号。层内的其他命令按原文显示。",
          ],
        },
        {
          title: "会被忽略的内容",
          items: [
            "`%` 开头的行是注释：不显示，但能被搜索到。",
            "ExPex 外壳 `\\ex`、`\\begingl`、`\\endgl`、`\\xe` 会被跳过。",
            "层外以命令开头的行（如 `\\lingset{…}`、`\\pex`）会被跳过，并在质量检查的“未识别的命令”中列出。",
          ],
        },
        {
          title: "会被报告的问题",
          items: [
            "`//` 结束一层之后、下一个层标记之前出现的文字。",
            "重复的层，例如第二个 `\\glb`。",
            "出现这两种问题时，语料按原文显示并说明原因，内容不会丢失。",
          ],
        },
      ],
    },
    en: {
      intro: "Write one sentence per corpus item. Content without level markers is shown as plain text, line by line; with level markers it is read as a gloss, in a syntax compatible with ExPex.",
      sections: [
        {
          title: "Levels",
          items: [
            "`\\gla` (or `\\a`): the original text, split into aligned items at spaces.",
            "`\\glb` (or `\\b`) and `\\glc` (or `\\c`): item-by-item glosses, aligned with the `\\gla` items in order.",
            "`\\glft` (or `\\ft`): the free translation.",
            "`\\glpreamble`: the preamble, shown above the gloss. Text before the first level marker and entire plain-text items use the preamble style.",
          ],
          code: ["Mary ist sicher.", "\\gla Mary ist sicher. //", "\\glb Mary is sure //", "\\glft Mary is sure. //"],
        },
        {
          title: "Levels and line breaks",
          items: [
            "A level runs from its marker to `//`, the next level marker or the end of the content. A line break inside a level counts as a space, so a long level can wrap over several lines.",
            "`//` is optional. To put several levels on one line, separate them with `//` or just write the next level marker.",
            "`\\a`, `\\b` and `\\c` are only read at the start of a line or after `//`, so they are not confused with the LaTeX accents `\\b o` and `\\c c`; mid-line, write the full name.",
          ],
          code: ["\\gla Mary ist sicher, dass es den Hans", "nicht stören würde //", "\\glb Mary is sure that it the Hans", "not annoy would //"],
        },
        {
          title: "Aligned items",
          items: [
            "Braces make several words one item, as in `{out to throw}`; `{}` is an empty item.",
            "Special items on `\\gla` take no item on the lower levels: `+` starts a new line, `@` removes the space between the items around it, and `\\nogloss{…}` is an item with no gloss below it.",
            "When `\\glb` has more or fewer items than `\\gla`, both are still shown, and the quality checks report the alignment mismatch.",
          ],
          code: ["\\gla wiye kepi e- @ ca + \\nogloss{[} ni //", "\\glb two whitemen 1p:3d- found OBL //"],
        },
        {
          title: "Inline formatting",
          items: [
            "`\\textsc{…}` for small caps, `\\textbf{…}` for bold, `\\textit{…}` for italic, and `\\textnormal{…}` to clear the level's bold and italic; `{\\sc …}` also works.",
            "`\\%`, `\\&`, `\\#`, `\\_`, `\\$`, `\\{` and `\\}` show as those characters. Other commands inside a level are shown as written.",
          ],
        },
        {
          title: "Skipped content",
          items: [
            "Lines starting with `%` are comments: not shown, but searchable.",
            "The ExPex wrappers `\\ex`, `\\begingl`, `\\endgl` and `\\xe` are skipped.",
            "Lines outside a level that start with a command, such as `\\lingset{…}` or `\\pex`, are skipped and listed under “Unrecognized Commands” in the quality checks.",
          ],
        },
        {
          title: "Reported problems",
          items: [
            "Text after a `//` that closed a level and before the next level marker.",
            "A repeated level, such as a second `\\glb`.",
            "With either problem the item is shown as written, with the reason, so nothing is lost.",
          ],
        },
      ],
    },
  });

  function helpTextWithCodeHtml(text) {
    return escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
  }

  function corpusSyntaxInfoHtml() {
    const help = CORPUS_SYNTAX_HELP[currentLanguage === "zh" ? "zh" : "en"];
    return `
      <div class="syntax-help corpus-syntax-help">
        <p>${escapeHtml(help.intro)}</p>
        ${help.sections.map(({ title, items, code }) => `
          <section>
            <h3>${escapeHtml(title)}</h3>
            <ul>${items.map((item) => `<li>${helpTextWithCodeHtml(item)}</li>`).join("")}</ul>
            ${code ? `<pre><code>${code.map(escapeHtml).join("\n")}</code></pre>` : ""}
          </section>
        `).join("")}
      </div>
    `;
  }

  function updateCorpusBrowserHeight() {
    if (dom.panel.hidden) return;
    if (stackedMediaQuery.matches) {
      const list = dom.itemList;
      const { restingHeight } = shell.measureStickySidebarHeights(list, 0);
      // In one column, leave a third of the available space for the editor below the list.
      list.style.setProperty("--corpus-item-list-height", `${Math.floor(restingHeight * 2 / 3)}px`);
      return;
    }
    const slot = dom.browserSlot;
    const { height, restingHeight } = shell.measureStickySidebarHeights(slot, 20);
    slot.style.setProperty("--corpus-browser-height", `${height}px`);
    slot.style.setProperty("--corpus-browser-slot-min-height", `${restingHeight}px`);
  }

  function createCorpusViewState() {
    return {
      query: "",
      selectedItemId: "",
      collapsedGroups: new Set(),
    };
  }

  function activeCorpusViewState() {
    const dictionaryId = shell.activeDictionaryId() || "__none__";
    if (!corpusViewStates.has(dictionaryId)) {
      corpusViewStates.set(dictionaryId, createCorpusViewState());
    }
    return corpusViewStates.get(dictionaryId);
  }

  // What the corpus page has read: the group overview and windows of items per
  // group or per search. `syncedUpdatedAt` is the dictionary version the data
  // matches; edits elsewhere (entry saves creating items or links) make the page
  // read it again the next time it renders.
  function createCorpusListState(dictionary) {
    return {
      dictionaryId: dictionary.id,
      syncedUpdatedAt: dictionary.updatedAt || "",
      groups: null,
      status: "loading",
      sources: new Map(),
      // Advances when a move fails, which drops the moves queued before.
      moveEpoch: 0,
    };
  }

  function corpusItemApiPath(dictionary, itemId, suffix = "") {
    return shell.corpusApiPath(dictionary, `/items/${encodeURIComponent(itemId)}${suffix}`);
  }

  function resetCorpusListData(dictionary) {
    corpusListState = createCorpusListState(dictionary);
    return loadCorpusGroups(dictionary);
  }

  // The overview is read after the queued moves are sent, so a list read again
  // meanwhile does not come back in the order from before them.
  async function loadCorpusGroups(dictionary) {
    const listState = corpusListState;
    try {
      await corpusMoveRequests;
      if (corpusListState !== listState) {
        return;
      }
      const { groups } = await api(shell.corpusApiPath(dictionary, "/groups"));
      if (corpusListState !== listState) {
        return;
      }
      listState.groups = groups;
      listState.status = "success";
      if (!corpusDraftState) {
        renderCorpusEditor();
      }
    } catch (error) {
      if (corpusListState !== listState) {
        return;
      }
      listState.status = "error";
      showApiErrorToast(error, "corpusLoadFailed");
    }
    renderCorpusList();
  }

  function corpusListSource(key) {
    if (!corpusListState.sources.has(key)) {
      corpusListState.sources.set(key, { total: null, pages: new Map() });
    }
    return corpusListState.sources.get(key);
  }

  function loadCorpusPage(dictionary, key, pageIndex) {
    const listState = corpusListState;
    const source = corpusListSource(key);
    if (source.pages.has(pageIndex)) {
      return source.pages.get(pageIndex).promise;
    }
    const params = new URLSearchParams({
      offset: String(pageIndex * CORPUS_PAGE_SIZE),
      limit: String(CORPUS_PAGE_SIZE),
    });
    if (key.startsWith("search:")) {
      params.set("q", key.slice("search:".length));
    } else {
      params.set("group", key.slice("group:".length));
    }
    const page = { status: "loading", items: [] };
    // A move drops the pages still loading (see queueCorpusMove), whose
    // offsets are from the order before it.
    const current = () => corpusListState === listState
      && listState.sources.get(key) === source && source.pages.get(pageIndex) === page;
    page.promise = api(`${shell.corpusApiPath(dictionary, "/items")}?${params}`)
      .then((result) => {
        if (!current()) {
          return;
        }
        page.status = "success";
        page.items = result.items;
        source.total = result.pageInfo.total;
        renderCorpusList();
      })
      .catch((error) => {
        if (!current()) {
          return;
        }
        page.status = "error";
        showApiErrorToast(error, "corpusLoadFailed");
        renderCorpusList();
      });
    source.pages.set(pageIndex, page);
    return page.promise;
  }

  function corpusSearchKey(viewState) {
    const query = viewState.query.trim();
    return query ? `search:${query}` : "";
  }

  // Rows of the list: a header per group, also when every item is ungrouped,
  // so the group menu is always reachable, and a row per item; or the flat
  // results of a search.
  function corpusListRows(viewState) {
    const searchKey = corpusSearchKey(viewState);
    if (searchKey) {
      const total = corpusListSource(searchKey).total || 0;
      return Array.from({ length: total }, (_, index) => ({ kind: "item", sourceKey: searchKey, index }));
    }
    return (corpusListState.groups || []).flatMap((group) => {
      const collapsed = viewState.collapsedGroups.has(group.name);
      const header = { kind: "group", name: group.name, count: group.count, collapsed };
      if (collapsed) {
        return [header];
      }
      const sourceKey = `group:${group.name}`;
      return [
        header,
        ...Array.from({ length: group.count }, (_, index) => ({ kind: "item", sourceKey, index })),
      ];
    });
  }

  function corpusRowItem(row) {
    const page = corpusListState.sources.get(row.sourceKey)?.pages.get(Math.floor(row.index / CORPUS_PAGE_SIZE));
    return page?.status === "success" ? page.items[row.index % CORPUS_PAGE_SIZE] || null : null;
  }

  function createCorpusRow(row, viewState) {
    if (row.kind === "group") {
      const header = document.createElement("div");
      header.className = "corpus-group-header";
      header.dataset.corpusGroupRow = row.name;
      const name = escapeHtml(row.name);
      header.innerHTML = `
        <button class="corpus-group-toggle" type="button" data-corpus-group="${name}" aria-expanded="${!row.collapsed}">
          <svg class="nav-icon corpus-group-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
          <span class="corpus-group-name">${escapeHtml(shell.corpusGroupLabel(row.name))}</span>
          <span class="corpus-group-count">${escapeHtml(String(row.count))}</span>
        </button>
        <button class="corpus-group-menu-button" type="button" data-corpus-group-menu="${name}" aria-haspopup="menu" aria-label="${escapeHtml(formatText("corpusGroupActions", { group: shell.corpusGroupLabel(row.name) }))}">⋯</button>
      `;
      return header;
    }
    const item = corpusRowItem(row);
    if (!item) {
      const placeholder = document.createElement("div");
      placeholder.className = "corpus-item-card is-placeholder";
      placeholder.setAttribute("aria-hidden", "true");
      return placeholder;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = `corpus-item-card${item.id === viewState.selectedItemId ? " selected" : ""}${corpusDrag?.itemId === item.id ? " dragging" : ""}`;
    button.dataset.corpusItemId = item.id;
    button.setAttribute("aria-current", item.id === viewState.selectedItemId ? "true" : "false");
    // Items are ordered within their group; the flat search results are not.
    if (row.sourceKey.startsWith("group:")) {
      button.draggable = true;
      button.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    }
    button.innerHTML = corpusItemCardHtml(corpusShownItem(item));
    return button;
  }

  // The item being edited shows its draft name and content in the list as it is
  // typed, before the save comes back.
  function corpusShownItem(item) {
    const draftState = corpusDraftState;
    return draftState?.itemId === item.id
      ? { ...item, name: draftState.draft.name.trim(), content: draftState.draft.content }
      : item;
  }

  function corpusItemCardHtml(item) {
    const hasIssue = glossModel.parseGloss(item.content).issues.length > 0;
    return `
      <span class="corpus-item-label">${escapeHtml(shell.corpusItemLabel(item))}</span>
      ${hasIssue ? `<svg class="nav-icon corpus-item-issue" viewBox="0 0 24 24" role="img" aria-label="${escapeHtml(t("corpusItemHasIssue"))}"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"></path></svg>` : ""}
      ${item.linkCount ? `<span class="corpus-item-link-count" role="img" aria-label="${escapeHtml(formatText("corpusItemLinkCount", { count: item.linkCount }))}"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>${escapeHtml(String(item.linkCount))}</span>` : ""}
    `;
  }

  // Only the edited row changes while typing; the label is one line, so the row
  // keeps its height and the rest of the list is left alone.
  function refreshCorpusDraftRow() {
    const draftState = corpusDraftState;
    if (!draftState) {
      return;
    }
    const card = [...dom.itemList.querySelectorAll("[data-corpus-item-id]")]
      .find((element) => element.dataset.corpusItemId === draftState.itemId);
    if (!card) {
      return;
    }
    card.innerHTML = corpusItemCardHtml(corpusShownItem(cachedCorpusItem(draftState.itemId) || draftState.item));
  }

  function corpusRowKey(row) {
    if (row.kind === "group") {
      return `group:${row.name}`;
    }
    const item = corpusRowItem(row);
    return item ? `item:${item.id}` : `slot:${row.sourceKey}:${row.index}`;
  }

  function renderCorpusList() {
    const dictionary = shell.activeDictionary();
    if (!dictionary || !corpusListState || corpusListState.dictionaryId !== dictionary.id) {
      return;
    }
    const viewState = activeCorpusViewState();
    const searchKey = corpusSearchKey(viewState);
    const listKey = `${dictionary.id}|${searchKey}`;
    if (searchKey && !corpusListSource(searchKey).pages.has(0)) {
      void loadCorpusPage(dictionary, searchKey, 0);
    }
    const rows = corpusListRows(viewState);
    const loading = searchKey
      ? corpusListSource(searchKey).total === null
      : corpusListState.status === "loading";
    dom.panel.classList.toggle("is-empty", !loading && !rows.length && !searchKey);
    if (!rows.length) {
      // Keep the current window while a save refreshes the same list.
      if (loading && corpusVirtualList.resetToken === listKey && corpusVirtualList.items.length) {
        return;
      }
      const empty = document.createElement("p");
      empty.className = "corpus-empty-list";
      empty.textContent = loading ? t("loading") : t(searchKey ? "noCorpusMatches" : "noCorpusItems");
      shell.renderVirtualListEmpty(dom.itemList, corpusVirtualList, empty);
      return;
    }
    shell.renderVirtualList(dom.itemList, corpusVirtualList, rows, {
      resetToken: listKey,
      getKey: corpusRowKey,
      getEstimatedHeight: (row) => (row.kind === "group" ? CORPUS_GROUP_ROW_HEIGHT : CORPUS_ITEM_ROW_HEIGHT),
      getSizeCacheKey: (row, key) => {
        const item = row.kind === "item" ? corpusRowItem(row) : null;
        return item ? `${key}|${item.updatedAt}|${item.name}|${item.linkCount}` : key;
      },
      renderItem: (row) => createCorpusRow(row, viewState),
      // Selection only changes classes, so the focused row is kept; changed text
      // or counts replace the row.
      updateItem: (card, row) => {
        const next = createCorpusRow(row, viewState);
        if (card.tagName !== next.tagName || card.innerHTML !== next.innerHTML) {
          card.replaceWith(next);
          return true;
        }
        card.className = next.className;
        ["aria-current", "aria-expanded"].forEach((name) => {
          if (next.hasAttribute(name)) {
            card.setAttribute(name, next.getAttribute(name));
          }
        });
        return true;
      },
      onRangeChange: (range) => {
        const missing = new Map();
        range.items.forEach((row) => {
          if (row.kind === "item" && !corpusRowItem(row)) {
            missing.set(`${row.sourceKey}|${Math.floor(row.index / CORPUS_PAGE_SIZE)}`, row);
          }
        });
        missing.forEach((row) => {
          void loadCorpusPage(dictionary, row.sourceKey, Math.floor(row.index / CORPUS_PAGE_SIZE));
        });
      },
    });
  }

  function corpusTextOf(item) {
    return {
      name: String(item.name || "").trim(),
      group: String(item.group || "").trim(),
      content: String(item.content || ""),
    };
  }

  function corpusTextsEqual(left, right) {
    const a = corpusTextOf(left);
    const b = corpusTextOf(right);
    return a.name === b.name && a.group === b.group && a.content === b.content;
  }

  // A new draft has an empty item ID and uses its initial fields as the baseline.
  // Saved items use the last server response as the baseline. A new draft's
  // anchor is the item it is created after, if it is still in that group.
  function setCorpusDraft(dictionary, item, { anchorItemId = "" } = {}) {
    corpusDraftState = {
      dictionaryId: dictionary.id,
      itemId: item.id,
      item,
      saved: corpusTextOf(item),
      draft: { name: item.name, group: item.group, content: item.content },
      anchorItemId,
      creating: null,
      links: [],
      linksStatus: item.id ? "loading" : "success",
    };
    renderCorpusEditor();
    if (item.id) {
      void loadCorpusItemLinks(dictionary, corpusDraftState);
    }
  }

  function cachedCorpusItem(itemId) {
    for (const source of corpusListState?.sources.values() || []) {
      for (const page of source.pages.values()) {
        const item = page.items.find((candidate) => candidate.id === itemId);
        if (item) {
          return item;
        }
      }
    }
    return null;
  }

  async function openCorpusDraft(dictionary, itemId) {
    const cached = cachedCorpusItem(itemId);
    if (cached) {
      setCorpusDraft(dictionary, cached);
      return true;
    }
    try {
      const { item } = await api(corpusItemApiPath(dictionary, itemId));
      if (shell.activeDictionary()?.id !== dictionary.id || activeCorpusViewState().selectedItemId !== itemId) {
        return false;
      }
      setCorpusDraft(dictionary, item);
      return true;
    } catch (error) {
      if (shell.activeDictionary()?.id !== dictionary.id || activeCorpusViewState().selectedItemId !== itemId) {
        return false;
      }
      if (error.code === "corpus_item_not_found") {
        activeCorpusViewState().selectedItemId = "";
        renderCorpusEditor();
        return false;
      }
      showApiErrorToast(error, "corpusLoadFailed");
      return false;
    }
  }

  async function loadCorpusItemLinks(dictionary, draftState) {
    try {
      const { links } = await api(corpusItemApiPath(dictionary, draftState.itemId, "/links"));
      if (corpusDraftState !== draftState) {
        return;
      }
      draftState.links = links;
      draftState.linksStatus = "success";
    } catch (error) {
      if (corpusDraftState !== draftState) {
        return;
      }
      draftState.linksStatus = "error";
      console.error(error);
    }
    renderCorpusLinks();
  }

  // Leaving the edited item saves it under auto-save; otherwise the user
  // chooses to save, discard or stay. Resolves false when the user stays.
  async function resolveCorpusDraft() {
    syncCorpusEditorToDraft();
    try {
      if (corpusSavePromise) {
        await corpusSavePromise;
      }
      if (!corpusFormIsDirty()) {
        if (corpusDraftState?.itemId === "") {
          discardCorpusDraft();
        }
        return true;
      }
      if (shell.dictionarySettings().corpusAutoSave) {
        return await saveCorpus(false);
      }
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
      return false;
    }
    return shell.confirmUnsavedChanges(t("unsavedCorpusConfirm"), {
      save: () => saveCorpus(false),
      discard: discardCorpusDraft,
    });
  }

  async function selectCorpusItem(itemId) {
    const dictionary = shell.activeDictionary();
    if (!dictionary || corpusDraftState?.itemId === itemId) {
      return;
    }
    if (!(await resolveCorpusDraft())) {
      return;
    }
    activeCorpusViewState().selectedItemId = itemId;
    corpusDraftState = null;
    renderCorpusList();
    await openCorpusDraft(dictionary, itemId);
  }

  // Opens the group holding an item, loads its window and scrolls to it.
  async function revealCorpusItem(dictionary, itemId) {
    const { location } = await api(corpusItemApiPath(dictionary, itemId));
    const viewState = activeCorpusViewState();
    viewState.query = "";
    dom.searchInput.value = "";
    viewState.collapsedGroups.delete(location.group);
    if (!corpusListState.groups) {
      await loadCorpusGroups(dictionary);
    }
    await loadCorpusPage(dictionary, `group:${location.group}`, Math.floor(location.index / CORPUS_PAGE_SIZE));
    renderCorpusList();
    requestAnimationFrame(() => {
      shell.scrollVirtualListItemIntoView(corpusVirtualList, `item:${itemId}`, "auto");
    });
  }

  async function openCorpusItem(itemId) {
    await shell.showView("corpus");
    const dictionary = shell.activeDictionary();
    if (shell.activeView() !== "corpus" || !dictionary) {
      return;
    }
    await selectCorpusItem(itemId);
    if (corpusDraftState?.itemId === itemId) {
      await revealCorpusItem(dictionary, itemId);
    }
  }

  // ---- Order within a group ----
  // A move is applied to the loaded pages first, then sent as "before / after
  // this neighbour", which stays valid when the windows are out of date.

  function corpusSourceItemAt(source, index) {
    const page = source.pages.get(Math.floor(index / CORPUS_PAGE_SIZE));
    return page?.status === "success" ? page.items[index % CORPUS_PAGE_SIZE] || null : null;
  }

  function corpusSourceIndexOf(source, itemId) {
    for (const [pageIndex, page] of source.pages) {
      const offset = page.status === "success" ? page.items.findIndex((item) => item.id === itemId) : -1;
      if (offset >= 0) {
        return pageIndex * CORPUS_PAGE_SIZE + offset;
      }
    }
    return -1;
  }

  function corpusGroupSourceKeyOf(itemId) {
    for (const [key, source] of corpusListState?.sources || []) {
      if (key.startsWith("group:") && corpusSourceIndexOf(source, itemId) >= 0) {
        return key;
      }
    }
    return "";
  }

  // Moves the item at `from` to `to` in the loaded pages; false when a page in
  // between is not loaded, so the order can only be read again.
  function moveCorpusSourceItem(source, from, to) {
    const step = to > from ? 1 : -1;
    for (let index = from; index !== to + step; index += step) {
      if (!corpusSourceItemAt(source, index)) {
        return false;
      }
    }
    const setAt = (index, item) => {
      source.pages.get(Math.floor(index / CORPUS_PAGE_SIZE)).items[index % CORPUS_PAGE_SIZE] = item;
    };
    const moving = corpusSourceItemAt(source, from);
    for (let index = from; index !== to; index += step) {
      setAt(index, corpusSourceItemAt(source, index + step));
    }
    setAt(to, moving);
    return true;
  }

  // Runs a move once the neighbour it needs is loaded. Keys pressed before a
  // failed move are dropped with it (`epoch`), and the next ones see the group
  // as read again.
  function queueCorpusMove(itemId, findTarget) {
    const dictionary = shell.activeDictionary();
    const listState = corpusListState;
    if (!dictionary || !listState) {
      return;
    }
    const epoch = listState.moveEpoch;
    const isCurrent = () => corpusListState === listState && listState.moveEpoch === epoch;
    corpusMoveInput = corpusMoveInput.then(async () => {
      const sourceKey = isCurrent() ? corpusGroupSourceKeyOf(itemId) : "";
      if (!sourceKey) {
        return;
      }
      const source = listState.sources.get(sourceKey);
      let move = findTarget(corpusSourceIndexOf(source, itemId), source.total);
      if (!move) {
        return;
      }
      if (!corpusSourceItemAt(source, move.to)) {
        await loadCorpusPage(dictionary, sourceKey, Math.floor(move.to / CORPUS_PAGE_SIZE));
        if (!isCurrent() || listState.sources.get(sourceKey) !== source) {
          return;
        }
        move = findTarget(corpusSourceIndexOf(source, itemId), source.total);
        if (!move || !corpusSourceItemAt(source, move.to)) {
          return;
        }
      }
      const from = corpusSourceIndexOf(source, itemId);
      const neighbour = corpusSourceItemAt(source, move.to);
      const body = move.to < from ? { beforeItemId: neighbour.id } : { afterItemId: neighbour.id };
      const moved = moveCorpusSourceItem(source, from, move.to);
      // Pages still loading were read in the old order, and search results
      // follow the group order, so both are read again when shown.
      source.pages.forEach((page, pageIndex) => {
        if (page.status !== "success") {
          source.pages.delete(pageIndex);
        }
      });
      [...listState.sources.keys()].filter((key) => key.startsWith("search:")).forEach((key) => listState.sources.delete(key));
      renderCorpusList();
      if (moved) {
        shell.scrollVirtualListItemIntoView(corpusVirtualList, `item:${itemId}`, "auto");
      }
      queueCorpusMoveRequest(listState, dictionary, sourceKey, itemId, body, moved ? move.to : -1);
    }).catch((error) => console.error(error));
  }

  function queueCorpusMoveRequest(listState, dictionary, sourceKey, itemId, body, expectedIndex) {
    const epoch = listState.moveEpoch;
    corpusMoveRequests = corpusMoveRequests.then(async () => {
      if (listState.moveEpoch !== epoch) {
        return;
      }
      let result;
      try {
        result = await api(corpusItemApiPath(dictionary, itemId, "/move"), { method: "POST", body: JSON.stringify(body) });
      } catch (error) {
        listState.moveEpoch += 1;
        showApiErrorToast(error, "saveFailed");
        reloadCorpusGroupSource(listState, dictionary, sourceKey);
        return;
      }
      shell.updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
      if (corpusListState !== listState) {
        return;
      }
      listState.syncedUpdatedAt = result.updatedAt;
      if (result.location.index !== expectedIndex) {
        reloadCorpusGroupSource(listState, dictionary, sourceKey);
      }
    }).catch((error) => console.error(error));
  }

  // Reads the loaded pages of a group again, ahead of any later key.
  function reloadCorpusGroupSource(listState, dictionary, sourceKey) {
    corpusMoveInput = corpusMoveInput.then(async () => {
      const source = listState.sources.get(sourceKey);
      if (corpusListState !== listState || !source) {
        return;
      }
      const pageIndexes = [...source.pages.keys()];
      listState.sources.delete(sourceKey);
      renderCorpusList();
      await Promise.all(pageIndexes.map((pageIndex) => loadCorpusPage(dictionary, sourceKey, pageIndex)));
    }).catch((error) => console.error(error));
  }

  function moveCorpusItemBy(itemId, delta) {
    queueCorpusMove(itemId, (index, total) => {
      const to = index + delta;
      return index >= 0 && to >= 0 && to < total ? { to } : null;
    });
  }

  // `slot` is the gap the item is dropped into, 0 being before the first item.
  function dropCorpusItem(itemId, slot) {
    queueCorpusMove(itemId, (index) => {
      if (index < 0 || slot === index || slot === index + 1) {
        return null;
      }
      return { to: slot < index ? slot : slot - 1 };
    });
  }

  // The gap under the pointer within the dragged item's group, or null outside
  // it. Offsets come from the virtual list, so rows not rendered count too.
  function corpusDropSlot(clientY) {
    const list = dom.itemList;
    const { offsets, indexByKey } = corpusVirtualList;
    const name = corpusDrag.sourceKey.slice("group:".length);
    const headerIndex = indexByKey.get(`group:${name}`);
    const itemCount = corpusListState.groups?.find((group) => group.name === name)?.count;
    if (headerIndex === undefined || !itemCount) {
      return null;
    }
    const y = clientY - list.getBoundingClientRect().top + list.scrollTop;
    const rowIndex = shell.virtualListIndexAt(offsets, y);
    if (rowIndex === headerIndex) {
      return 0;
    }
    if (rowIndex < headerIndex || rowIndex > headerIndex + itemCount) {
      return null;
    }
    const middle = (offsets[rowIndex] + offsets[rowIndex + 1]) / 2;
    return rowIndex - headerIndex - 1 + (y >= middle ? 1 : 0);
  }

  const CORPUS_DRAG_EDGE = 40;

  // The insertion line is a child of the list, so it scrolls with the rows; a
  // list render removes it and the next dragover puts it back.
  function updateCorpusDropMarker() {
    const drag = corpusDrag;
    const list = dom.itemList;
    const slot = corpusDropSlot(drag.clientY);
    const source = corpusListState.sources.get(drag.sourceKey);
    const from = source ? corpusSourceIndexOf(source, drag.itemId) : -1;
    drag.slot = slot === null || slot === from || slot === from + 1 ? null : slot;
    if (drag.slot === null) {
      drag.marker.remove();
      return;
    }
    const headerIndex = corpusVirtualList.indexByKey.get(`group:${drag.sourceKey.slice("group:".length)}`);
    // Rows end with a 2px gap; the line sits in its middle.
    drag.marker.style.top = `${corpusVirtualList.offsets[headerIndex + 1 + drag.slot] - 1}px`;
    if (drag.marker.parentElement !== list) {
      list.append(drag.marker);
    }
  }

  // Near the top or bottom edge the list scrolls, faster closer to the edge, so
  // rows outside the window can be reached.
  function runCorpusDragAutoScroll() {
    const drag = corpusDrag;
    if (!drag || drag.scrollFrame) {
      return;
    }
    const step = () => {
      drag.scrollFrame = 0;
      if (corpusDrag !== drag) {
        return;
      }
      const list = dom.itemList;
      const rect = list.getBoundingClientRect();
      const above = rect.top + CORPUS_DRAG_EDGE - drag.clientY;
      const below = drag.clientY - (rect.bottom - CORPUS_DRAG_EDGE);
      const distance = above > 0 ? -above : below > 0 ? below : 0;
      if (!distance || !drag.inside) {
        return;
      }
      list.scrollTop += Math.sign(distance) * Math.ceil(Math.min(Math.abs(distance), CORPUS_DRAG_EDGE) / 3);
      updateCorpusDropMarker();
      drag.scrollFrame = requestAnimationFrame(step);
    };
    drag.scrollFrame = requestAnimationFrame(step);
  }

  function finishCorpusDrag() {
    const drag = corpusDrag;
    if (!drag) {
      return;
    }
    corpusDrag = null;
    cancelAnimationFrame(drag.scrollFrame);
    drag.marker.remove();
    dom.itemList.querySelectorAll(".corpus-item-card.dragging").forEach((card) => card.classList.remove("dragging"));
  }

  function startCorpusDrag(event) {
    const card = event.target.closest?.(".corpus-item-card[draggable='true']");
    if (!card) {
      return;
    }
    const itemId = card.dataset.corpusItemId;
    const sourceKey = corpusGroupSourceKeyOf(itemId);
    if (!sourceKey) {
      event.preventDefault();
      return;
    }
    const marker = document.createElement("div");
    marker.className = "list-drop-marker";
    corpusDrag = { itemId, sourceKey, slot: null, clientY: event.clientY, inside: true, marker, scrollFrame: 0 };
    card.classList.add("dragging");
    // The card can be recycled while the list scrolls; dragend still reaches it.
    card.addEventListener("dragend", finishCorpusDrag, { once: true });
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-conlexicon-corpus-item", itemId);
  }

  // ---- Group menu ----

  function openCorpusGroupMenu(name, position, returnFocus) {
    showContextMenu(position, formatText("corpusGroupActions", { group: shell.corpusGroupLabel(name) }), [
      {
        key: "copy-expex",
        label: t("copyCorpusGroupExpex"),
        handler: () => copyCorpusGroupExpex(name),
      },
      ...(name ? [{
        key: "rename",
        label: t("renameCorpusGroup"),
        handler: () => renameCorpusGroup(name),
      }] : []),
    ], { returnFocus, scrollContainers: [dom.itemList] });
  }

  function openCorpusItemMenu(itemId, event, returnFocus) {
    const item = cachedCorpusItem(itemId);
    if (!item) {
      return;
    }
    showContextMenu(event, formatText("corpusItemActions", { name: shell.corpusItemLabel(corpusShownItem(item)) }), [
      {
        key: "copy-expex",
        label: t("copyExpex"),
        handler: () => copyCorpusExpex(item),
      },
      {
        key: "new-after",
        label: t("newCorpusItemAfter"),
        handler: () => startNewCorpusDraft({ after: item }),
      },
      {
        key: "delete",
        label: t("deleteCorpusItem"),
        danger: true,
        handler: () => deleteCorpusItem(item),
      },
    ], { returnFocus, scrollContainers: [dom.itemList] });
  }

  function focusCorpusGroupMenuButton(name) {
    const button = [...dom.itemList.querySelectorAll("[data-corpus-group-menu]")]
      .find((element) => element.dataset.corpusGroupMenu === name);
    button?.focus({ preventScroll: true });
  }

  // The clipboard write is started within the click, with a promise for the
  // text, because Safari only allows writes during a user action; an empty
  // group rejects that promise, so the clipboard keeps what it had.
  async function copyCorpusGroupExpex(group) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      return;
    }
    syncCorpusEditorToDraft();
    const draftState = corpusDraftState;
    const unsaved = corpusFormIsDirty(dictionary)
      && [draftState.saved.group, draftState.draft.group.trim()].includes(group);
    const request = api(`${shell.corpusApiPath(dictionary, "/expex")}?${new URLSearchParams({ group })}`);
    let result = null;
    try {
      if (typeof ClipboardItem === "function" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({
          "text/plain": request.then(({ text }) => {
            if (!text) {
              throw new Error("Nothing to copy");
            }
            return new Blob([text], { type: "text/plain" });
          }),
        })]);
        result = await request;
      } else {
        result = await request;
        if (result.text) {
          await navigator.clipboard.writeText(result.text);
        }
      }
    } catch (error) {
      try {
        result = await request;
      } catch (requestError) {
        showApiErrorToast(requestError, "corpusLoadFailed");
        return;
      }
      if (result.text) {
        console.error(error);
        showToast(t("copyFailed"));
        return;
      }
    }
    if (!result.text) {
      showToast(t("corpusGroupExpexNothing"));
      return;
    }
    let message = formatText("corpusGroupExpexCopied", { count: result.count });
    if (result.verbatimCount) {
      message += aText("，", "; ") + formatText("corpusGroupExpexVerbatim", { count: result.verbatimCount });
    }
    if (result.emptyCount) {
      message += aText("；", "; ") + formatText("corpusGroupExpexEmpty", { count: result.emptyCount });
    }
    if (unsaved) {
      message += aText("。", ". ") + t("corpusGroupExpexUnsaved");
    }
    showToast(message);
  }

  // ---- Group rename ----

  // Dialog buttons do not wrap, so a long name is shortened in the button; the
  // note above it names the group in full.
  function shortCorpusGroupName(name) {
    const characters = Array.from(name);
    return characters.length > 10 ? `${characters.slice(0, 9).join("")}…` : name;
  }

  function describeCorpusGroupRename(from, counts, value) {
    const to = value.trim();
    const count = counts.get(from) || 0;
    if (to === from) {
      return { confirmText: t("corpusGroupRenameConfirm"), disabled: true };
    }
    if (!to) {
      return { message: formatText("corpusGroupRenameUngroup", { count }), confirmText: t("corpusGroupUngroupConfirm") };
    }
    if (counts.get(to)) {
      return {
        message: formatText("corpusGroupRenameMerge", { group: to, targetCount: counts.get(to), count }),
        confirmText: formatText("corpusGroupMergeConfirm", { group: shortCorpusGroupName(to) }),
      };
    }
    return { message: formatText("corpusGroupRenameNew", { count }), confirmText: t("corpusGroupRenameConfirm") };
  }

  // The old name must not come back through any save after the rename: pending
  // auto-save changes are saved first, and while the request is in flight the
  // auto-save timer and the page-hide flush leave the corpus item alone. The
  // dialog stays busy until the result is in the draft and its saved baseline.
  async function confirmCorpusGroupRename(dictionary, from, counts, value) {
    const to = value.trim();
    try {
      syncCorpusEditorToDraft();
      if (shell.dictionarySettings(dictionary).corpusAutoSave && corpusFormIsDirty(dictionary)) {
        await saveCorpus(false);
      }
      if (corpusSavePromise) {
        await corpusSavePromise;
      }
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
      return false;
    }
    corpusGroupRenameInFlight = true;
    clearTimeout(corpusSaveTimer);
    corpusSaveTimer = null;
    try {
      let result;
      try {
        result = await api(shell.corpusApiPath(dictionary, "/groups/rename"), {
          method: "POST",
          body: JSON.stringify({ from, to, merge: Boolean(counts.get(to)) }),
        });
      } catch (error) {
        if (error.code === "corpus_group_rename_conflict") {
          // Not a failure: the dialog now describes the current target.
          showToast(t("apiErrorCorpusGroupRenameConflict"));
          counts.set(to, error.details.count);
          return false;
        }
        showApiErrorToast(error, "saveFailed");
        if (error.code === "corpus_group_not_found") {
          await resetCorpusListData(dictionary);
          return true;
        }
        return false;
      }
      await resetCorpusListData(applyCorpusGroupRenamed(dictionary, from, to, Boolean(counts.get(to)), result));
      renderCorpusEditor();
      shell.scrollVirtualListItemIntoView(corpusVirtualList, `group:${to}`, "auto");
      return true;
    } finally {
      corpusGroupRenameInFlight = false;
      scheduleCorpusSave();
    }
  }

  function applyCorpusGroupRenamed(dictionary, from, to, merged, result) {
    const draftState = corpusDraftState;
    if (draftState?.dictionaryId === dictionary.id && draftState.saved.group === from) {
      draftState.saved.group = to;
      draftState.item = { ...draftState.item, group: to };
      const groupInput = dom.editor.querySelector('.corpus-form [data-field="group"]');
      // Setting the value clears only this field's undo history.
      if (groupInput && groupInput.value.trim() === from) {
        groupInput.value = to;
      }
      syncCorpusEditorToDraft();
      if (draftState.draft.group.trim() === from) {
        draftState.draft.group = to;
      }
    }
    const { collapsedGroups } = activeCorpusViewState();
    const wasCollapsed = collapsedGroups.delete(from);
    // A merge keeps the target group's state; a new name keeps the old one's.
    if (!merged) {
      if (wasCollapsed) {
        collapsedGroups.add(to);
      } else {
        collapsedGroups.delete(to);
      }
    }
    return shell.updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
  }

  async function renameCorpusGroup(from) {
    const dictionary = shell.activeDictionary();
    if (!dictionary || !corpusListState?.groups) {
      return;
    }
    const counts = new Map(corpusListState.groups.map((group) => [group.name, group.count]));
    const renamed = await appTextPrompt({
      title: t("renameCorpusGroupTitle"),
      label: t("corpusGroupName"),
      value: from,
      maxLength: 160,
      describe: (value) => describeCorpusGroupRename(from, counts, value),
      confirm: (value) => confirmCorpusGroupRename(dictionary, from, counts, value),
    });
    requestAnimationFrame(() => focusCorpusGroupMenuButton(typeof renamed === "string" ? renamed.trim() : from));
  }


  // Ctrl/Cmd+click on an item or word of the preview puts the caret at its
  // start in the content box. A plain click or drag still selects text to copy.
  function jumpToGlossSource(event) {
    const mark = (event.ctrlKey || event.metaKey) && event.target.closest("[data-corpus-preview] [data-gloss-source]");
    if (!mark) {
      return false;
    }
    const textarea = dom.editor.querySelector('[data-field="content"]');
    const start = glossModel.glossSourceStart(textarea.value, {
      area: mark.dataset.glossSource,
      index: Number(mark.dataset.glossIndex),
      line: Number(mark.dataset.glossLine),
    });
    if (start !== -1) {
      textarea.setSelectionRange(start, start);
      textarea.focus();
    }
    return true;
  }

  // The item being edited is copied as it is in the form.
  async function copyCorpusExpex(item) {
    syncCorpusEditorToDraft();
    const result = glossModel.glossToExpex(corpusShownItem(item).content, item.id);
    if (!result) {
      showToast(t("expexNothingToCopy"));
      return;
    }
    try {
      await navigator.clipboard.writeText(result.text);
    } catch (error) {
      console.error(error);
      showToast(t("copyFailed"));
      return;
    }
    showToast(t(result.verbatim ? "expexCopiedVerbatim" : "expexCopied"));
  }

  function renderCorpusContentHtml(content) {
    const renderLines = (lines, renderLine, styleClasses = "") => {
      const rendered = lines.map((line, index) => `<span>${line ? renderLine(line, index) : "&nbsp;"}</span>`).join("");
      const classes = ["corpus-content", "corpus-content-raw", rendered && styleClasses].filter(Boolean).join(" ");
      return `<span class="${classes}">${rendered || escapeHtml(t("corpusItemFallback"))}</span>`;
    };
    const parsed = glossModel.parseGloss(content);
    if (parsed.issues.length) {
      return `${renderLines(GlossView.sourceLines(content), (line, index) => GlossView.markedWordsHtml(line, "raw", index, escapeHtml))}${GlossView.parseHintHtml(parsed.issues)}`;
    }
    const settings = shell.dictionarySettings();
    if (parsed.kind !== "gloss") {
      return renderLines(parsed.plainLines, (line, index) => GlossView.markedWordsHtml(line, "plain", index), GlossView.styleClassNames("preamble", settings));
    }
    return `<span class="corpus-content">${GlossView.bodyHtml(parsed.gloss, settings, { marked: true })}</span>`;
  }

  // The open form is kept while it shows the same item, so renders never replace
  // the fields being typed in or their undo history. Language changes and
  // explicit discards rebuild the form.
  function renderCorpusEditor({ force = false } = {}) {
    const draftState = corpusDraftState;
    if (!draftState) {
      const hasItems = Boolean(corpusListState?.groups?.length);
      const selecting = Boolean(activeCorpusViewState().selectedItemId);
      dom.editor.innerHTML = `<p class="corpus-empty-editor">${escapeHtml(t(selecting ? "loading" : hasItems ? "noCorpusSelection" : "noCorpusItems"))}</p>`;
      return;
    }
    const groupNames = (corpusListState?.groups || []).map((group) => group.name).filter(Boolean);
    const autoSave = shell.dictionarySettings().corpusAutoSave;
    const currentForm = dom.editor.querySelector(".corpus-form");
    if (!force && currentForm?.dataset.corpusItemId === draftState.itemId) {
      currentForm.querySelector("[data-corpus-meta]").textContent = shell.corpusGroupLabel(draftState.saved.group);
      currentForm.querySelector("#corpusGroupOptions").innerHTML = groupNames.map((name) => `<option value="${escapeHtml(name)}"></option>`).join("");
      currentForm.querySelector("[data-corpus-preview]").innerHTML = renderCorpusContentHtml(draftState.draft.content);
      currentForm.querySelector("[data-corpus-save-actions]").hidden = autoSave;
      renderCorpusLinks();
      return;
    }
    dom.editor.innerHTML = `
      <form class="corpus-form" data-corpus-item-id="${escapeHtml(draftState.itemId)}" autocomplete="off">
        <div class="form-heading compact-heading">
          <div>
            <p class="eyebrow" data-i18n="corpusItem">${escapeHtml(t("corpusItem"))}</p>
            <p class="corpus-item-meta" data-corpus-meta>${escapeHtml(shell.corpusGroupLabel(draftState.saved.group))}</p>
          </div>
          <div class="corpus-item-actions" data-corpus-saved-actions${draftState.itemId ? "" : " hidden"}>
            <button class="secondary-button" data-control-tone="neutral" type="button" data-action="copy-corpus-expex" data-i18n="copyExpex">${escapeHtml(t("copyExpex"))}</button>
            <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-action="delete-corpus-item" data-i18n="deleteCorpusItem">${escapeHtml(t("deleteCorpusItem"))}</button>
          </div>
        </div>
        <div class="corpus-rendered" data-corpus-preview>${renderCorpusContentHtml(draftState.draft.content)}</div>
        <div class="form-grid">
          <label><span data-i18n="corpusItemName">${escapeHtml(t("corpusItemName"))}</span><input data-field="name" maxlength="160"></label>
          <label><span data-i18n="corpusItemGroup">${escapeHtml(t("corpusItemGroup"))}</span><input data-field="group" maxlength="160" list="corpusGroupOptions"></label>
        </div>
        <datalist id="corpusGroupOptions">${groupNames.map((name) => `<option value="${escapeHtml(name)}"></option>`).join("")}</datalist>
        <div class="corpus-content-field">
          <div class="corpus-content-head">
            <label for="corpusContentInput" data-i18n="corpusItemContent">${escapeHtml(t("corpusItemContent"))}</label>
            ${GlossView.formatToolsHtml()}
          </div>
          <textarea id="corpusContentInput" data-field="content" data-gloss-format data-auto-height rows="7" spellcheck="false"></textarea>
        </div>
        <div class="form-actions" data-corpus-save-actions${autoSave ? " hidden" : ""}>
          <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="button" data-action="save-corpus-item" data-i18n="saveCorpus">${escapeHtml(t("saveCorpus"))}</button>
        </div>
        <section class="corpus-subsection">
          <div class="subsection-title"><h3 data-i18n="corpusItemLinks">${escapeHtml(t("corpusItemLinks"))}</h3></div>
          <div class="corpus-link-list" data-corpus-links></div>
        </section>
      </form>
    `;
    const form = dom.editor.querySelector(".corpus-form");
    form.querySelector('[data-field="name"]').value = draftState.draft.name;
    form.querySelector('[data-field="group"]').value = draftState.draft.group;
    form.querySelector('[data-field="content"]').value = draftState.draft.content;
    observeAutoHeightTextareas(form);
    renderCorpusLinks();
  }

  function renderCorpusLinks() {
    const host = dom.editor.querySelector("[data-corpus-links]");
    const draftState = corpusDraftState;
    if (!host || !draftState) {
      return;
    }
    if (draftState.linksStatus !== "success") {
      host.innerHTML = `<p class="muted-text">${escapeHtml(t(draftState.linksStatus === "error" ? "corpusLoadFailed" : "loading"))}</p>`;
      return;
    }
    if (!draftState.links.length) {
      host.innerHTML = `<p class="muted-text" data-i18n="noCorpusItemLinks">${escapeHtml(t("noCorpusItemLinks"))}</p>`;
      return;
    }
    host.innerHTML = `<ul>${draftState.links.map((link) => `
      <li>
        <span class="corpus-link-text"><strong>${escapeHtml(link.lemma)}</strong> ${shell.definitionSummaryItemHtml(corpusLinkSummaryItem(link))}</span>
        <span class="corpus-link-actions">
          <button class="secondary-button" data-control-tone="neutral" type="button" data-corpus-open-entry="${escapeHtml(link.entryId)}" data-i18n="openEntry">${escapeHtml(t("openEntry"))}</button>
          <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-corpus-unlink="${escapeHtml(link.definitionId)}" data-app-tooltip="always" data-i18n-aria-label="unlinkExample" aria-label="${escapeHtml(t("unlinkExample"))}">
            ${shell.UNLINK_ICON_HTML}
          </button>
        </span>
      </li>
    `).join("")}</ul>`;
  }

  // The linked definition as a summary item, numbered by its place in the entry.
  function corpusLinkSummaryItem(link) {
    return { meaning: link.meaning, number: link.definitionPosition + 1, parts: shell.definitionOwnParts(link) };
  }

  function corpusLinkText(link) {
    const { meaning, number, parts } = corpusLinkSummaryItem(link);
    return [link.lemma, `${number}.`, shell.definitionSummaryPartsText(parts), meaning].filter(Boolean).join(" ");
  }

  // Removes one definition's link to the open item; both stay. The item's own
  // text is not saved or changed.
  async function unlinkCorpusDefinition(definitionId) {
    const dictionary = shell.activeDictionary();
    const draftState = corpusDraftState;
    const link = draftState?.links.find((candidate) => candidate.definitionId === definitionId);
    if (!dictionary || !link) {
      return;
    }
    if (!(await appConfirm(formatText("unlinkCorpusDefinitionConfirm", { definition: corpusLinkText(link) }), {
      confirmText: t("unlinkExample"),
      danger: true,
    }))) {
      return;
    }
    let result;
    try {
      result = await api(corpusItemApiPath(dictionary, draftState.itemId, `/links/${encodeURIComponent(definitionId)}`), { method: "DELETE" });
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
      if (error.code === "corpus_link_not_found" && corpusDraftState === draftState) {
        await loadCorpusItemLinks(dictionary, draftState);
      }
      return;
    }
    draftState.links = result.links;
    draftState.item = { ...draftState.item, linkCount: result.links.length };
    shell.updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
    shell.resetEntryReadStateAfterSave();
    if (corpusListState?.dictionaryId === dictionary.id) {
      corpusListState.syncedUpdatedAt = result.updatedAt;
      updateCachedCorpusItem(draftState.itemId, (item) => ({ ...item, linkCount: result.links.length }));
      renderCorpusList();
    }
    if (corpusDraftState === draftState) {
      renderCorpusLinks();
    }
  }

  function updateCachedCorpusItem(itemId, change) {
    corpusListState.sources.forEach((source) => source.pages.forEach((page) => {
      page.items = page.items.map((item) => (item.id === itemId ? change(item) : item));
    }));
  }

  function syncCorpusEditorToDraft() {
    const form = dom.editor.querySelector(".corpus-form");
    const draftState = corpusDraftState;
    if (!form || !draftState || form.dataset.corpusItemId !== draftState.itemId) {
      return;
    }
    draftState.draft = {
      name: form.querySelector('[data-field="name"]').value,
      group: form.querySelector('[data-field="group"]').value,
      content: form.querySelector('[data-field="content"]').value,
    };
  }

  function scheduleCorpusPreview() {
    if (corpusPreviewFrame !== null) {
      cancelAnimationFrame(corpusPreviewFrame);
    }
    corpusPreviewFrame = requestAnimationFrame(() => {
      corpusPreviewFrame = null;
      const preview = dom.editor.querySelector("[data-corpus-preview]");
      if (preview && corpusDraftState) {
        preview.innerHTML = renderCorpusContentHtml(corpusDraftState.draft.content);
      }
      refreshCorpusDraftRow();
    });
  }

  function corpusFormIsDirty(dictionary = shell.activeDictionary()) {
    const draftState = corpusDraftState;
    return Boolean(dictionary && draftState && draftState.dictionaryId === dictionary.id
      && !corpusTextsEqual(draftState.draft, draftState.saved));
  }

  function discardCorpusDraft() {
    clearTimeout(corpusSaveTimer);
    corpusSaveTimer = null;
    if (corpusDraftState.itemId) {
      corpusDraftState.draft = { ...corpusDraftState.saved };
      refreshCorpusDraftRow();
    } else {
      corpusDraftState = null;
    }
    renderCorpusEditor({ force: true });
  }

  // Saved text goes back into every cached window; a new group changes the item
  // position, so the list is read again.
  function applyCorpusItemSaved(dictionary, draftState, result) {
    const created = !draftState.itemId;
    const groupChanged = draftState.saved.group !== result.item.group;
    draftState.itemId = result.item.id;
    draftState.item = result.item;
    draftState.saved = corpusTextOf(result.item);
    draftState.creating = null;
    if (corpusDraftState === draftState && shell.activeDictionary()?.id === dictionary.id) {
      const form = dom.editor.querySelector(".corpus-form");
      if (created) {
        // Adopt the server ID without replacing the fields or their undo history.
        activeCorpusViewState().selectedItemId = result.item.id;
        form.dataset.corpusItemId = result.item.id;
        form.querySelector("[data-corpus-saved-actions]").hidden = false;
      }
      form.querySelector("[data-corpus-meta]").textContent = shell.corpusGroupLabel(draftState.saved.group);
    }
    const savedDictionary = shell.updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
    if (savedDictionary && corpusListState?.dictionaryId === dictionary.id) {
      if (created || groupChanged) {
        void resetCorpusListData(savedDictionary);
      } else {
        corpusListState.syncedUpdatedAt = result.updatedAt;
        updateCachedCorpusItem(result.item.id, () => result.item);
        renderCorpusList();
      }
    }
    if (result.item.linkCount) {
      shell.resetEntryReadStateAfterSave();
    }
  }

  async function runCorpusSaveQueue(dictionary, draftState) {
    do {
      const snapshot = { ...draftState.draft };
      const creating = !draftState.itemId;
      const body = JSON.stringify(creating && draftState.anchorItemId
        ? { item: snapshot, afterItemId: draftState.anchorItemId }
        : { item: snapshot });
      // The browser can finish a small first auto-save after the page closes.
      const keepalive = creating && shell.dictionarySettings(dictionary).corpusAutoSave
        && new Blob([body]).size <= 64 * 1024;
      if (creating) {
        draftState.creating = { snapshot, keepalive };
      }
      const path = creating ? shell.corpusApiPath(dictionary, "/items") : corpusItemApiPath(dictionary, draftState.itemId);
      const result = await api(path, {
        method: creating ? "POST" : "PUT",
        body,
        keepalive,
      });
      if (corpusDraftState === draftState) {
        clearTimeout(corpusSaveTimer);
        corpusSaveTimer = null;
      }
      applyCorpusItemSaved(dictionary, draftState, result);
    } while (corpusDraftState === draftState && corpusFormIsDirty());
    return true;
  }

  function saveCorpus(showSavedToast = true) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return Promise.resolve(false);
    }
    syncCorpusEditorToDraft();
    clearTimeout(corpusSaveTimer);
    corpusSaveTimer = null;
    if (!corpusSavePromise) {
      const draftState = corpusDraftState;
      const saveEmptyDraft = showSavedToast && draftState?.dictionaryId === dictionary.id && !draftState.itemId;
      if (!saveEmptyDraft && !corpusFormIsDirty(dictionary)) {
        if (showSavedToast) {
          showToast(t("noChangesToSave"));
        }
        return Promise.resolve(true);
      }
      corpusSavePromise = runCorpusSaveQueue(dictionary, draftState).finally(() => {
        draftState.creating = null;
        corpusSavePromise = null;
      });
    }
    const pendingSave = corpusSavePromise;
    if (!showSavedToast) {
      return pendingSave;
    }
    return pendingSave.then((saved) => {
      if (saved) {
        showToast(t("corpusSaved"));
      }
      return saved;
    }).catch((error) => {
      showApiErrorToast(error, "saveFailed");
      return false;
    });
  }

  function scheduleCorpusSave() {
    clearTimeout(corpusSaveTimer);
    const dictionary = shell.activeDictionary();
    if (!dictionary || corpusGroupRenameInFlight || !shell.dictionarySettings(dictionary).corpusAutoSave || !corpusFormIsDirty(dictionary)) {
      return;
    }
    corpusSaveTimer = setTimeout(() => {
      saveCorpus(false).catch((error) => showApiErrorToast(error, "saveFailed"));
    }, 700);
  }

  function corpusHasUnsavedChangesOnExit(dictionary) {
    const creation = corpusDraftState?.dictionaryId === dictionary.id ? corpusDraftState.creating : null;
    return (!shell.dictionarySettings(dictionary).corpusAutoSave && corpusFormIsDirty(dictionary))
      // A first save needs its response before any newer edits can be sent by ID.
      || Boolean(creation && (!creation.keepalive || !corpusTextsEqual(creation.snapshot, corpusDraftState.draft)));
  }

  // A saved item goes into the shell's exit /autosave request. An item without an ID is
  // created through the save queue instead, so repeated exit events share one request.
  function corpusExitAutosave(dictionary) {
    syncCorpusEditorToDraft();
    // A rename in flight saved the draft before it started.
    if (!shell.dictionarySettings(dictionary).corpusAutoSave || !corpusFormIsDirty(dictionary) || corpusGroupRenameInFlight) {
      return null;
    }
    if (corpusDraftState.itemId) {
      return { corpusItem: { id: corpusDraftState.itemId, ...corpusDraftState.draft } };
    }
    saveCorpus(false).catch((error) => showApiErrorToast(error, "saveFailed"));
    return null;
  }

  // A new item follows the current one in its group, so a text can be entered
  // sentence by sentence. The anchor is taken after the unsaved check: a new
  // draft saved by it is the anchor, and a discarded new draft passes its
  // anchor and group on. The item menu names the anchor itself.
  async function startNewCorpusDraft({ after = null } = {}) {
    const dictionary = shell.activeDictionary();
    const previousDraft = corpusDraftState;
    if (!dictionary || !(await resolveCorpusDraft())) {
      return;
    }
    const current = corpusDraftState;
    // The check may have saved the named item under another group.
    const anchorItem = after && (current?.itemId === after.id ? current.item : cachedCorpusItem(after.id) || after);
    const anchorItemId = anchorItem?.id
      || current?.itemId
      || (previousDraft && !previousDraft.itemId ? previousDraft.anchorItemId : "");
    const group = (anchorItem?.group ?? (current || previousDraft)?.saved.group) || "";
    const viewState = activeCorpusViewState();
    viewState.selectedItemId = "";
    viewState.query = "";
    viewState.collapsedGroups.delete(group);
    dom.searchInput.value = "";
    setCorpusDraft(dictionary, { id: "", name: "", group, content: "" }, { anchorItemId });
    renderCorpusList();
    dom.editor.querySelector('[data-field="content"]').focus();
  }

  function corpusLinkSummary(links) {
    const shown = links.slice(0, 5).map(corpusLinkText);
    return links.length > shown.length
      ? formatText("corpusLinksMore", { links: shown.join("、"), count: links.length })
      : shown.join("、");
  }

  // Deletes the open item or, from the item menu, another one; then the open
  // item and its unsaved changes stay.
  async function deleteCorpusItem(item) {
    const dictionary = shell.activeDictionary();
    if (!dictionary || !item?.id) {
      return;
    }
    const path = corpusItemApiPath(dictionary, item.id);
    const name = shell.corpusItemLabel(corpusShownItem(item));
    try {
      // Reading the links first means the confirmation can list them and the
      // delete never meets the server's 409 for a linked item; that rejection
      // only guards a link added in between.
      const { links } = await api(corpusItemApiPath(dictionary, item.id, "/links"));
      const message = links.length
        ? formatText("deleteLinkedCorpusItemConfirm", { name, links: corpusLinkSummary(links) })
        : formatText("deleteCorpusItemConfirm", { name });
      if (!(await appConfirm(message, { danger: true }))) {
        return;
      }
      const result = await api(links.length ? `${path}?unlink=true` : path, { method: "DELETE" });
      if (corpusDraftState?.itemId === item.id) {
        clearTimeout(corpusSaveTimer);
        corpusSaveTimer = null;
        corpusDraftState = null;
        activeCorpusViewState().selectedItemId = "";
      }
      shell.updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
      if (result.entryIds.length) {
        shell.resetEntryReadStateAfterSave();
      }
      await resetCorpusListData(dictionary);
      corpusListState.syncedUpdatedAt = result.updatedAt;
      renderCorpusEditor();
      showToast(t("corpusItemDeleted"));
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
    }
  }

  function renderCorpus(dictionary = shell.activeDictionary()) {
    if (!dictionary) {
      dom.itemList.innerHTML = "";
      dom.editor.innerHTML = "";
      return;
    }
    if (corpusDraftState && corpusDraftState.dictionaryId !== dictionary.id) {
      corpusDraftState = null;
    }
    const stale = !corpusListState
      || corpusListState.dictionaryId !== dictionary.id
      || corpusListState.syncedUpdatedAt !== (dictionary.updatedAt || "");
    const viewState = activeCorpusViewState();
    dom.searchInput.value = viewState.query;
    if (stale) {
      void resetCorpusListData(dictionary);
    }
    renderCorpusList();
    const itemId = corpusDraftState?.itemId || viewState.selectedItemId;
    if (itemId && (!corpusDraftState || (stale && !corpusSavePromise && !corpusFormIsDirty(dictionary)))) {
      renderCorpusEditor();
      void openCorpusDraft(dictionary, itemId);
    } else {
      renderCorpusEditor();
    }
  }

  function renderCorpusLocale(dictionary = shell.activeDictionary()) {
    if (!dictionary) {
      return;
    }
    renderCorpusList();
    refreshCorpusEditorLocale();
  }

  // The editor keeps its form between renders, so a language change rebuilds it
  // even while the corpus page is hidden.
  function refreshCorpusEditorLocale() {
    syncCorpusEditorToDraft();
    renderCorpusEditor({ force: true });
  }

  return {
    id: "corpus",
    init,
    render: (dictionary) => renderCorpus(dictionary),
    renderLocale: (dictionary) => renderCorpusLocale(dictionary),
    updateLayout: () => updateCorpusBrowserHeight(),
    confirmLeave: () => (shell.activeDictionary() ? resolveCorpusDraft() : true),
    handleSaveShortcut(event) {
      if (dom.panel.hidden) {
        return false;
      }
      event.preventDefault();
      saveCorpus().catch((error) => console.error(error));
      return true;
    },
    hasUnsavedChangesOnExit: (dictionary) => corpusHasUnsavedChangesOnExit(dictionary),
    exitAutosave: (dictionary) => corpusExitAutosave(dictionary),
    commands: {
      openItem: openCorpusItem,
      // The editor keeps its form between renders, so a language change rebuilds it even while
      // the page is hidden.
      refreshEditorLocale: refreshCorpusEditorLocale,
      cancelScheduledSave: () => clearTimeout(corpusSaveTimer),
      forgetViewState(dictionaryId) {
        corpusViewStates.delete(dictionaryId);
        if (corpusDraftState?.dictionaryId === dictionaryId) {
          corpusDraftState = null;
        }
        if (corpusListState?.dictionaryId === dictionaryId) {
          corpusListState = null;
        }
      },
    },
  };
})();
