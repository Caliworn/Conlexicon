// The "Quality Checks" page: dictionary checks by severity and by module, and corpus checks, each
// with the affected entries or items in windows that load more on request. The dictionary check
// source, the issue texts and the per-category entry counts stay in the shell, because the entry
// list's quality badges and filters use them too (docs/APP_SHELL_SPEC.md 5.3).
import { aText, t } from "../core/i18n.js";
import { captureFocusKey, escapeHtml, restoreFocusKey, syncEdgeFades } from "../core/dom.js";
import { appInfoDialog } from "../core/dialogs.js";
import { api } from "../core/api.ts";
import { ReportView } from "../components/report-view.js";

export default (() => {
  let shell;
  const dom = {};
  // Entry and entry-list actions of the controls on the current render.
  let reportActions;
  const CORPUS_QUALITY_SOURCE = Object.freeze({ type: "corpusQuality", version: 1, options: {} });
  // Corpus subpages and the issue code each one shows; "" shows every code.
  const CORPUS_QUALITY_SUBPAGES = Object.freeze({
    corpus: "",
    "corpus-unparsed": "gloss_unparsed",
    "corpus-incomplete": "gloss_incomplete",
    "corpus-alignment": "gloss_alignment_mismatch",
    "corpus-unknown-command": "gloss_unknown_command",
  });
  const QUALITY_ISSUE_PAGE_SIZE = 200;
  let qualitySummaryState = {
    key: "",
    status: "idle",
    response: null,
    error: null,
    requestId: 0,
  };
  let qualityIssueWindowState = {
    key: "",
    status: "idle",
    items: [],
    total: 0,
    nextCursor: "",
    error: null,
    requestId: 0,
  };
  let corpusQualitySummaryState = { key: "", status: "idle", response: null, requestId: 0 };
  let corpusQualityWindowState = { key: "", status: "idle", items: [], total: 0, requestId: 0 };
  const defaultQualityViewState = {
    subpage: "issues",
    subpageBySource: {},
    scrollBySubpage: {},
  };
  const qualityViewStates = new Map();

  function init(shellApi) {
    shell = shellApi;
    reportActions = ReportView.createActionRegistry();
    dom.view = document.querySelector("#qualityView");
    dom.panel = document.querySelector("#qualityPanel");
    dom.headerTools = document.querySelector("#qualityHeaderTools");
    dom.panel.addEventListener("click", handleQualityClick);
    dom.headerTools.addEventListener("click", handleQualityClick);
    dom.headerTools.addEventListener("change", (event) => {
      if (event.target.matches("[data-quality-category]")) selectQualitySubpage(event.target.value);
    });
  }

  function createQualityViewState() {
    return {
      subpage: defaultQualityViewState.subpage,
      subpageBySource: {},
      scrollBySubpage: {},
    };
  }

  function activeQualityViewState() {
    const dictionaryId = shell.activeDictionaryId() || "__none__";
    if (!qualityViewStates.has(dictionaryId)) {
      qualityViewStates.set(dictionaryId, createQualityViewState());
    }
    return qualityViewStates.get(dictionaryId);
  }

  function forgetQualityViewState(dictionaryId) {
    if (dictionaryId) {
      qualityViewStates.delete(dictionaryId);
    }
  }

  function setupQualityMasonryLayouts() {
    dom.panel.querySelectorAll(
      ".analysis-grid, .analysis-detail-grid",
    ).forEach((container) => shell.setupMasonryLayout(container, ".analysis-card", 14));
  }

  function renderQuality(dictionary = shell.activeDictionary()) {
    const focusKey = captureFocusKey(dom.view);
    shell.disconnectMasonryLayoutsWithin(dom.panel);
    if (!dictionary) {
      dom.panel.innerHTML = "";
      dom.headerTools.innerHTML = "";
      syncEdgeFades();
      shell.syncOpticalSurfaces();
      return;
    }

    reportActions.clear();
    const subpage = activeQualitySubpage();
    void loadQualitySummary(dictionary);
    void loadCorpusQualitySummary(dictionary);
    if (isCorpusQualitySubpage(subpage)) {
      void loadCorpusQualityWindow(dictionary, subpage);
    } else {
      void loadQualityIssueWindow(dictionary, subpage);
    }
    const summary = qualitySummaryState.status === "ready" ? qualitySummaryState.response.summary : null;
    dom.headerTools.innerHTML = qualityHeaderToolsHtml(subpage, summary);
    dom.panel.innerHTML = renderQualityPage(subpage, summary);
    syncEdgeFades();
    restoreFocusKey(dom.view, focusKey);
    setupQualityMasonryLayouts();
    shell.syncOpticalSurfaces();
  }

  // Quality results are server sessions keyed by dictionary generation; the UI
  // language only changes how codes and params are rendered.
  function qualityResultKey(dictionary) {
    return shell.stableJson({
      dictionaryId: dictionary.id,
      updatedAt: dictionary.updatedAt || "",
    });
  }

  function qualityQueryPath(dictionary, action = "query") {
    return `/api/dictionaries/${encodeURIComponent(dictionary.id)}/quality/${action}`;
  }

  function rerenderQualityIfVisible(dictionary) {
    if (shell.activeView() === "quality" && shell.activeDictionary()?.id === dictionary.id) {
      renderQuality(shell.activeDictionary());
    }
  }

  async function loadQualitySummary(dictionary, { force = false } = {}) {
    const key = qualityResultKey(dictionary);
    // Renders call this freely; only a new key or an explicit retry requests again.
    if (!force && qualitySummaryState.key === key) {
      return;
    }
    const requestId = qualitySummaryState.requestId + 1;
    qualitySummaryState = { key, status: "loading", response: null, error: null, requestId };
    try {
      const response = await api(qualityQueryPath(dictionary), {
        method: "POST",
        body: JSON.stringify({ source: shell.QUALITY_SOURCE, responseMode: "summary" }),
      });
      if (qualitySummaryState.requestId !== requestId) {
        return;
      }
      qualitySummaryState = { key, status: "ready", response, error: null, requestId };
    } catch (error) {
      if (qualitySummaryState.requestId !== requestId) {
        return;
      }
      qualitySummaryState = { key, status: "error", response: null, error, requestId };
      console.error(error);
    }
    rerenderQualityIfVisible(dictionary);
  }

  function qualityIssueWindowKey(dictionary, subpage) {
    return shell.stableJson({
      result: qualityResultKey(dictionary),
      selector: qualitySubpageSelector(subpage),
    });
  }

  async function loadQualityIssueWindow(dictionary, subpage, { more = false, force = false } = {}) {
    const key = qualityIssueWindowKey(dictionary, subpage);
    const current = qualityIssueWindowState;
    if (more) {
      if (current.key !== key || !current.nextCursor || current.status === "loading-more") {
        return;
      }
    } else if (!force && current.key === key) {
      return;
    }
    const requestId = current.requestId + 1;
    const keptItems = more ? current.items : [];
    qualityIssueWindowState = {
      key,
      status: more ? "loading-more" : "loading",
      items: keptItems,
      total: more ? current.total : 0,
      nextCursor: more ? current.nextCursor : "",
      error: null,
      requestId,
    };
    try {
      const response = await api(qualityQueryPath(dictionary), {
        method: "POST",
        body: JSON.stringify({
          source: shell.QUALITY_SOURCE,
          responseMode: "items",
          view: { itemKind: "issue", selector: qualitySubpageSelector(subpage) },
          page: { limit: QUALITY_ISSUE_PAGE_SIZE, cursor: more ? current.nextCursor : "" },
        }),
      });
      if (qualityIssueWindowState.requestId !== requestId) {
        return;
      }
      qualityIssueWindowState = {
        key,
        status: "ready",
        items: [...keptItems, ...response.items],
        total: response.pageInfo.total,
        nextCursor: response.pageInfo.nextCursor,
        error: null,
        requestId,
      };
    } catch (error) {
      if (qualityIssueWindowState.requestId !== requestId) {
        return;
      }
      if (more && error.code === "query_cursor_stale") {
        // The dictionary changed elsewhere since the first page; start over.
        void loadQualityIssueWindow(dictionary, subpage, { force: true });
        return;
      }
      qualityIssueWindowState = {
        key,
        status: "error",
        items: keptItems,
        total: more ? current.total : 0,
        nextCursor: more ? current.nextCursor : "",
        error,
        requestId,
      };
      console.error(error);
    }
    rerenderQualityIfVisible(dictionary);
  }

  function retryQuality(dictionary) {
    if (qualitySummaryState.status === "error") {
      void loadQualitySummary(dictionary, { force: true });
    }
    if (corpusQualitySummaryState.status === "error") {
      void loadCorpusQualitySummary(dictionary, { force: true });
    }
    if (corpusQualityWindowState.status === "error") {
      void loadCorpusQualityWindow(dictionary, activeQualitySubpage(), corpusQualityWindowState.items.length
        ? { more: true }
        : { force: true });
    }
    if (qualityIssueWindowState.status === "error") {
      const subpage = activeQualitySubpage();
      void loadQualityIssueWindow(dictionary, subpage, qualityIssueWindowState.items.length
        ? { more: true }
        : { force: true });
    }
    renderQuality(dictionary);
  }

  // The header switches between the dictionary and corpus checks; a side list (a dropdown in the
  // header on narrow pages) picks the category within the current source.
  function qualitySource(subpage) {
    return isCorpusQualitySubpage(subpage) ? "corpus" : "dictionary";
  }

  function qualitySourceGroups(source) {
    const groups = qualitySubpageGroups().filter((group) => group.source === source);
    return groups.length > 1 ? groups : groups.map((group) => ({ ...group, label: "" }));
  }

  function qualityCategoryCount(subpage, summary) {
    if (isCorpusQualitySubpage(subpage)) return corpusQualitySubpageCount(subpage);
    return summary ? qualitySubpageEntryCount(summary, subpage) : null;
  }

  // Counts are affected entries or corpus items (what the entry list filter returns), not issues;
  // the unit is spoken but not shown.
  function qualityCountHtml(className, source, count) {
    const unit = source === "corpus"
      ? aText(" 条语料", count === 1 ? " corpus item" : " corpus items")
      : aText(" 个词条", count === 1 ? " entry" : " entries");
    return `<span class="${className}">${escapeHtml(count)}<span class="visually-hidden">${escapeHtml(unit)}</span></span>`;
  }

  function qualityHeaderToolsHtml(subpage, summary) {
    const source = qualitySource(subpage);
    const sources = [
      ["dictionary", aText("词典", "Dictionary"), summary ? summary.affectedEntryCount : null],
      ["corpus", aText("语料库", "Corpus"), corpusQualitySubpageCount("corpus")],
    ];
    const options = qualitySourceGroups(source).map((group) => {
      const items = group.subpages.map(([key, label]) => {
        const count = qualityCategoryCount(key, summary);
        const text = count === null ? label : aText(`${label}（${count}）`, `${label} (${count})`);
        return `<option value="${escapeHtml(key)}"${key === subpage ? " selected" : ""}${count === 0 && key !== subpage ? " disabled" : ""}>${escapeHtml(text)}</option>`;
      }).join("");
      return group.label ? `<optgroup label="${escapeHtml(group.label)}">${items}</optgroup>` : items;
    }).join("");
    return `<div class="top-actions quality-page-actions">
        <div class="segmented-control view-header-switch" role="radiogroup" aria-label="${escapeHtml(aText("检查对象", "Checked content"))}">
          ${sources.map(([key, label, count]) => {
            const current = key === source;
            return `<button type="button" role="radio" class="${current ? "active" : ""}" data-control-tone="neutral" data-control-selection data-quality-source="${key}" data-focus-key="source:${key}" aria-checked="${current}" tabindex="${current ? 0 : -1}">${escapeHtml(label)}${count === null ? "" : qualityCountHtml("view-header-switch-count", key, count)}</button>`;
          }).join("")}
        </div>
      </div>
      <div class="view-header-row quality-category-select-row">
        <label class="quality-category-select"><span class="visually-hidden">${escapeHtml(aText("分类", "Category"))}</span><select data-quality-category data-focus-key="category-select">${options}</select></label>
      </div>`;
  }

  function renderQualityPage(subpage, summary) {
    const items = (group) => group.subpages.map(([key, label]) => {
      const count = qualityCategoryCount(key, summary);
      const active = key === subpage;
      return `<li><button type="button" class="page-side-list-item${active ? " active" : ""}" data-quality-subpage="${escapeHtml(key)}" data-focus-key="category:${escapeHtml(key)}" aria-current="${active}"${count === 0 && !active ? " disabled" : ""}><span>${escapeHtml(label)}</span>${count === null ? "" : qualityCountHtml("page-side-list-count", qualitySource(key), count)}</button></li>`;
    }).join("");
    return `<div class="quality-layout">
      <nav class="quality-category-rail" data-edge-fade aria-label="${escapeHtml(aText("分类", "Categories"))}">
        <ul class="page-side-list">${qualitySourceGroups(qualitySource(subpage)).map((group) => (
          group.label ? `<li class="page-side-list-group"><span>${escapeHtml(group.label)}</span><ul>${items(group)}</ul></li>` : items(group)
        )).join("")}</ul>
      </nav>
      <section class="analysis-page-body">
        ${qualityPageBody(subpage, summary)}
      </section>
    </div>`;
  }

  function selectQualitySubpage(subpage) {
    shell.rememberProcessScroll();
    const qualityViewState = activeQualityViewState();
    qualityViewState.subpage = subpage;
    qualityViewState.subpageBySource[qualitySource(subpage)] = subpage;
    renderQuality(shell.activeDictionary());
    shell.restoreProcessScroll();
  }

  function activeQualitySubpage() {
    const qualityViewState = activeQualityViewState();
    const subpages = qualitySubpageGroups().flatMap((group) => group.subpages);
    return subpages.some(([subpage]) => subpage === qualityViewState.subpage)
      ? qualityViewState.subpage
      : subpages[0]?.[0] || "issues";
  }

  function qualitySubpageGroups() {
    return [
      {
        source: "dictionary",
        label: aText("按优先度", "By priority"),
        subpages: [
          ["issues", aText("全部问题", "All Issues")],
          ["high", aText("高优先级", "High")],
          ["medium", aText("中优先级", "Medium")],
          ["low", aText("低优先级", "Low")],
        ],
      },
      {
        source: "dictionary",
        label: aText("按检查模块", "By check module"),
        subpages: [
          ["lemma", aText("词形问题", "Word Forms")],
          ["tags", aText("标签问题", "Tags")],
          ["ipa", "IPA"],
          ["network", aText("词源网络", "Etymology")],
          ["other", aText("其他问题", "Other")],
        ],
      },
      {
        source: "corpus",
        label: aText("语料库", "Corpus"),
        subpages: [
          ["corpus", aText("全部语料问题", "All Corpus Issues")],
          ["corpus-unparsed", aText("无法完整解析", "Not Fully Readable")],
          ["corpus-incomplete", aText("Gloss 不完整", "Incomplete Gloss")],
          ["corpus-alignment", aText("对齐数量不一致", "Alignment Mismatch")],
          ["corpus-unknown-command", aText("未识别的命令", "Unrecognized Commands")],
        ],
      },
    ];
  }

  function isCorpusQualitySubpage(subpage) {
    return Object.hasOwn(CORPUS_QUALITY_SUBPAGES, subpage);
  }

  function corpusQualitySelector(subpage) {
    const code = CORPUS_QUALITY_SUBPAGES[subpage];
    return code ? { group: "code", value: code } : { group: "all" };
  }

  function corpusQualitySubpageCount(subpage) {
    const summary = corpusQualitySummaryState.response?.summary;
    if (corpusQualitySummaryState.status !== "ready" || !summary) {
      return null;
    }
    const code = CORPUS_QUALITY_SUBPAGES[subpage];
    return code ? summary.codes.find((row) => row.key === code).itemCount : summary.itemCount;
  }

  async function loadCorpusQualitySummary(dictionary, { force = false } = {}) {
    const key = qualityResultKey(dictionary);
    if (!force && corpusQualitySummaryState.key === key) {
      return;
    }
    const requestId = corpusQualitySummaryState.requestId + 1;
    corpusQualitySummaryState = { key, status: "loading", response: null, requestId };
    try {
      const response = await api(qualityQueryPath(dictionary), {
        method: "POST",
        body: JSON.stringify({ source: CORPUS_QUALITY_SOURCE, responseMode: "summary" }),
      });
      if (corpusQualitySummaryState.requestId !== requestId) {
        return;
      }
      corpusQualitySummaryState = { key, status: "ready", response, requestId };
    } catch (error) {
      if (corpusQualitySummaryState.requestId !== requestId) {
        return;
      }
      corpusQualitySummaryState = { key, status: "error", response: null, requestId };
      console.error(error);
    }
    rerenderQualityIfVisible(dictionary);
  }

  async function loadCorpusQualityWindow(dictionary, subpage, { more = false, force = false } = {}) {
    const key = shell.stableJson({ result: qualityResultKey(dictionary), subpage });
    const current = corpusQualityWindowState;
    if (more) {
      if (current.key !== key || current.status === "loading-more" || current.items.length >= current.total) {
        return;
      }
    } else if (!force && current.key === key) {
      return;
    }
    const requestId = current.requestId + 1;
    const keptItems = more ? current.items : [];
    corpusQualityWindowState = { key, status: more ? "loading-more" : "loading", items: keptItems, total: more ? current.total : 0, requestId };
    try {
      const response = await api(qualityQueryPath(dictionary), {
        method: "POST",
        body: JSON.stringify({
          source: CORPUS_QUALITY_SOURCE,
          view: { itemKind: "corpusItem", selector: corpusQualitySelector(subpage) },
          page: { limit: QUALITY_ISSUE_PAGE_SIZE, offset: keptItems.length },
        }),
      });
      if (corpusQualityWindowState.requestId !== requestId) {
        return;
      }
      corpusQualityWindowState = { key, status: "ready", items: [...keptItems, ...response.items], total: response.pageInfo.total, requestId };
    } catch (error) {
      if (corpusQualityWindowState.requestId !== requestId) {
        return;
      }
      corpusQualityWindowState = { key, status: "error", items: keptItems, total: more ? current.total : 0, requestId };
      console.error(error);
    }
    rerenderQualityIfVisible(dictionary);
  }

  function renderCorpusQualityWindow() {
    const windowState = corpusQualityWindowState;
    if (windowState.status === "loading" || windowState.status === "idle") {
      return `<p class="muted-text">${escapeHtml(aText("正在检查语料", "Checking the corpus"))}</p>`;
    }
    if (windowState.status === "error" && !windowState.items.length) {
      return qualityErrorState(aText("无法加载语料问题", "Could not load corpus issues"));
    }
    if (!windowState.items.length) {
      return `<p class="muted-text">${escapeHtml(aText("未发现问题", "No issues found"))}</p>`;
    }
    const remaining = windowState.total - windowState.items.length;
    const footer = windowState.status === "error"
      ? qualityErrorState(aText("无法加载更多问题", "Could not load more issues"))
      : remaining > 0
        ? `<button type="button" class="secondary-button analysis-tag-set-more" data-control-tone="neutral" data-corpus-quality-more ${windowState.status === "loading-more" ? "disabled" : ""}>${escapeHtml(
          aText("再显示 {count} 项", "Show {count} more").replace("{count}", Math.min(QUALITY_ISSUE_PAGE_SIZE, remaining)),
        )}</button>`
        : "";
    return `<ul class="analysis-issue-list">${windowState.items.map(({ item, issues }) => {
      const severity = issues.some((issue) => issue.severity === "medium") ? "medium" : "low";
      return `
      <li class="analysis-issue ${severity}">
        <span>${severity}</span>
        <div>
          <button type="button" data-corpus-quality-item="${escapeHtml(item.id)}">${escapeHtml(shell.corpusItemLabel(item))}</button>
          ${issues.map((issue) => {
            const { title, detail } = shell.qualityIssueText(issue);
            return `<strong>${escapeHtml(title)}</strong>${detail ? `<small>${escapeHtml(detail)}</small>` : ""}`;
          }).join("")}
        </div>
      </li>
    `;
    }).join("")}</ul>${footer}`;
  }

  function qualityPageBody(subpage, summary) {
    if (isCorpusQualitySubpage(subpage)) {
      if (corpusQualitySummaryState.status === "error") {
        return qualityErrorState(aText("无法加载语料质量检查", "Could not load corpus quality checks"));
      }
      return `<section class="analysis-detail-grid">${ReportView.card(qualitySubpageLabel(subpage), renderCorpusQualityWindow())}</section>`;
    }
    if (qualitySummaryState.status === "error") {
      return qualityErrorState(aText("无法加载质量检查", "Could not load quality checks"));
    }
    // The entry-list action belongs to the list it filters, so it sits in the card header and the
    // header switch stays put when the corpus part, which has no such action, is shown.
    const attrs = reportActions.attributes(summary ? qualityFilterAction(summary, subpage) : null);
    const actions = `<span class="quality-entry-actions"><button class="secondary-button" data-control-tone="neutral" type="button" data-focus-key="view-entries"${attrs} ${attrs ? "" : "disabled"}>${escapeHtml(t("viewQualityEntries"))}</button><button class="info-button" type="button" data-control-tone="neutral" data-action="quality-filter-info" data-focus-key="filter-info" data-app-tooltip="always" aria-label="${escapeHtml(t("qualityFilterInfo"))}">i</button></span>`;
    return `<section class="analysis-detail-grid">${ReportView.card(qualitySubpageLabel(subpage), renderQualityIssueWindow(), { actions })}</section>`;
  }

  function qualityErrorState(title) {
    return `<div class="empty-state">
      <strong>${escapeHtml(title)}</strong>
      <span>${escapeHtml(aText("请稍后重试。", "Try again shortly."))}</span>
      <button type="button" class="secondary-button" data-control-tone="neutral" data-quality-retry>${escapeHtml(aText("重试", "Retry"))}</button>
    </div>`;
  }

  function renderQualityIssueWindow() {
    const windowState = qualityIssueWindowState;
    if (windowState.status === "loading" || windowState.status === "idle") {
      return `<p class="muted-text">${escapeHtml(aText("正在检查质量问题", "Checking quality issues"))}</p>`;
    }
    if (windowState.status === "error" && !windowState.items.length) {
      return qualityErrorState(aText("无法加载问题列表", "Could not load the issue list"));
    }
    const remaining = windowState.total - windowState.items.length;
    const footer = windowState.status === "error"
      ? qualityErrorState(aText("无法加载更多问题", "Could not load more issues"))
      : remaining > 0
        ? `<button type="button" class="secondary-button analysis-tag-set-more" data-control-tone="neutral" data-quality-issues-more ${windowState.status === "loading-more" ? "disabled" : ""}>${escapeHtml(
          aText("再显示 {count} 项", "Show {count} more").replace("{count}", Math.min(QUALITY_ISSUE_PAGE_SIZE, remaining)),
        )}</button>`
        : "";
    return `${qualityIssueList(windowState.items)}${footer}`;
  }

  function qualityIssueList(items) {
    if (!items.length) {
      return `<p class="muted-text">${escapeHtml(aText("未发现问题", "No issues found"))}</p>`;
    }
    return `<ul class="analysis-issue-list">${items.map(({ issue, entry }) => {
      const { title, detail } = shell.qualityIssueText(issue);
      const tags = issue.params.forms || (issue.code === "tag_too_long" ? [issue.params.tag] : null);
      return `
      <li class="analysis-issue ${escapeHtml(issue.severity)}"${entry ? ` data-entry-id="${escapeHtml(entry.id)}"` : ""}>
        <span>${escapeHtml(issue.severity)}</span>
        <div>
          ${entry ? `<button type="button" data-entry-id="${escapeHtml(entry.id)}">${escapeHtml(entry.lemma || aText("无词形", "No lemma"))}</button>` : ""}
          <strong>${escapeHtml(title)}</strong>
          ${detail ? `<small>${escapeHtml(detail)}</small>` : ""}
        </div>
        ${tags ? ReportView.tagManagerLink(tags, "quality-tag-link") : ""}
      </li>
    `;
    }).join("")}</ul>`;
  }

  function qualitySubpageSelector(subpage) {
    if (shell.QUALITY_SEVERITY_SUBPAGES.includes(subpage)) {
      return { group: "severity", value: subpage };
    }
    if (shell.QUALITY_MODULE_SUBPAGES.includes(subpage)) {
      return { group: "module", value: subpage };
    }
    return { group: "all" };
  }

  function qualitySubpageLabel(subpage) {
    const labels = Object.fromEntries(qualitySubpageGroups().flatMap((group) => group.subpages));
    return labels[subpage];
  }

  function qualitySubpageEntryCount(summary, subpage) {
    const selector = qualitySubpageSelector(subpage);
    return shell.qualitySelectorEntryCount(summary, selector.group, selector.value);
  }

  // The entry list consumes the same server session through the feature-result
  // filter family; variants cycle within the subpage's priority or module group.
  function qualityFilterAction(summary, subpage) {
    const keys = shell.QUALITY_MODULE_SUBPAGES.includes(subpage)
      ? shell.QUALITY_MODULE_SUBPAGES
      : ["issues", ...shell.QUALITY_SEVERITY_SUBPAGES];
    const variants = keys.map((key) => {
      const selector = qualitySubpageSelector(key);
      return {
        key,
        titleDescriptor: qualityFilterTitleDescriptor(key),
        category: selector.group,
        value: selector.value || "",
        resultCount: qualitySubpageEntryCount(summary, key),
      };
    });
    const active = qualitySubpageSelector(subpage);
    return shell.featureResultActiveFilterAction(shell.QUALITY_SOURCE, variants, active.group, active.value || "");
  }

  function qualityFilterTitleDescriptor(subpage) {
    const keys = {
      issues: "activeFilterQualityIssues",
      high: "activeFilterHighQualityIssues",
      medium: "activeFilterMediumQualityIssues",
      low: "activeFilterLowQualityIssues",
      lemma: "activeFilterWordFormIssues",
      tags: "activeFilterTagIssues",
      ipa: "activeFilterIpaIssues",
      network: "activeFilterEtymologyIssues",
      other: "activeFilterOtherIssues",
    };
    return shell.activeFilterTitleDescriptor(keys[subpage]);
  }

  function handleQualityClick(event) {
    const tagManagerLink = event.target.closest("[data-tag-manager-tags]");
    if (tagManagerLink) {
      event.preventDefault();
      shell.openTagManager(JSON.parse(tagManagerLink.dataset.tagManagerTags));
      return;
    }
    const qualityInfoButton = event.target.closest('[data-action="quality-filter-info"]');
    if (qualityInfoButton) {
      appInfoDialog(t("qualityFilterInfoTitle"), {
        text: t("qualityFilterInfoBody"),
      });
      return;
    }
    if (event.target.closest("[data-quality-retry]")) {
      retryQuality(shell.activeDictionary());
      return;
    }
    if (event.target.closest("[data-quality-issues-more]")) {
      void loadQualityIssueWindow(shell.activeDictionary(), activeQualitySubpage(), { more: true });
      renderQuality(shell.activeDictionary());
      return;
    }
    if (event.target.closest("[data-corpus-quality-more]")) {
      void loadCorpusQualityWindow(shell.activeDictionary(), activeQualitySubpage(), { more: true });
      renderQuality(shell.activeDictionary());
      return;
    }
    const corpusItemButton = event.target.closest("[data-corpus-quality-item]");
    if (corpusItemButton) {
      shell.openCorpusItem(corpusItemButton.dataset.corpusQualityItem).catch((error) => console.error(error));
      return;
    }
    const sourceButton = event.target.closest("[data-quality-source]");
    if (sourceButton) {
      const source = sourceButton.dataset.qualitySource;
      selectQualitySubpage(activeQualityViewState().subpageBySource[source] || (source === "corpus" ? "corpus" : "issues"));
      return;
    }
    const subpageButton = event.target.closest("[data-quality-subpage]");
    if (subpageButton) {
      selectQualitySubpage(subpageButton.dataset.qualitySubpage);
      return;
    }
    const filterTarget = event.target.closest("[data-active-filter-id]");
    if (filterTarget) {
      const action = reportActions.get(filterTarget.dataset.activeFilterId);
      shell.activateFilter(action);
      return;
    }
    const target = event.target.closest("[data-entry-id]");
    if (!target) {
      return;
    }
    void shell.navigateToEntryFromReport(target.dataset.entryId);
  }

  return {
    id: "quality",
    init,
    render: (dictionary) => renderQuality(dictionary),
    renderLocale: (dictionary) => renderQuality(dictionary),
    onEntryDeleted: (dictionary) => renderQuality(dictionary),
    commands: {
      // The page scroll of the current category, kept per dictionary.
      rememberScroll(top) {
        const viewState = activeQualityViewState();
        viewState.scrollBySubpage[viewState.subpage] = top;
      },
      rememberedScroll() {
        const viewState = activeQualityViewState();
        return viewState.scrollBySubpage[viewState.subpage] || 0;
      },
      forgetViewState: forgetQualityViewState,
    },
  };
})();
