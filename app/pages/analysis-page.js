// The "Analytics" page: overview, lexicon, IPA, morphology and activity pages, each drawn from an
// analysis query. The query states and their loading stay in the shell, because the morphology
// template page reads the morphology query too; the shell tells this page when a query it may be
// showing has loaded (docs/APP_SHELL_SPEC.md 5.3).
import { aText, t } from "../core/i18n.js";
import { captureFocusKey, escapeHtml, restoreFocusKey, revealCheckedSegment, syncEdgeFades, updateEdgeFade } from "../core/dom.js";
import { ReportView } from "../components/report-view.js";

export default (() => {
  let shell;
  const dom = {};
  // Entry and entry-list actions of the controls on the current render.
  let reportActions;
  const defaultAnalysisViewState = {
    page: "overview",
    subpageByPage: {
      entries: "tags",
      ipa: "distribution",
      morphology: "usage",
      activity: "updated",
    },
    scrollByRoute: {},
  };
  const analysisViewStates = new Map();
  let analysisTagSetRenderState = {
    key: "",
    visibleCount: 100,
  };
  let analysisPartSetRenderState = {
    key: "",
    visibleCount: 100,
  };

  function init(shellApi) {
    shell = shellApi;
    reportActions = ReportView.createActionRegistry();
    dom.panel = document.querySelector("#analysisPanel");
    dom.headerTools = document.querySelector("#analysisHeaderTools");
    dom.panel.addEventListener("click", handleAnalysisClick);
    dom.headerTools.addEventListener("click", handleAnalysisClick);
  }

  function createAnalysisViewState() {
    return {
      page: defaultAnalysisViewState.page,
      subpageByPage: { ...defaultAnalysisViewState.subpageByPage },
      scrollByRoute: {},
    };
  }

  function activeAnalysisViewState() {
    const dictionaryId = shell.activeDictionaryId() || "__none__";
    if (!analysisViewStates.has(dictionaryId)) {
      analysisViewStates.set(dictionaryId, createAnalysisViewState());
    }
    return analysisViewStates.get(dictionaryId);
  }

  function forgetAnalysisViewState(dictionaryId) {
    if (dictionaryId) {
      analysisViewStates.delete(dictionaryId);
    }
  }

  function analysisRouteKey(page = activeAnalysisViewState().page, subpage = activeAnalysisSubpage(page)) {
    return `${page}:${subpage || ""}`;
  }

  function activeAnalysisSubpage(page = activeAnalysisViewState().page) {
    const analysisViewState = activeAnalysisViewState();
    const subpages = analysisSubpages(page);
    if (!subpages.length) {
      return "";
    }
    const current = analysisViewState.subpageByPage[page];
    return subpages.some(([subpage]) => subpage === current) ? current : subpages[0][0];
  }

  function renderAnalysis(dictionary = shell.activeDictionary()) {
    const focusedTab = dom.panel.contains(document.activeElement) ? document.activeElement.id : "";
    const headerFocus = captureFocusKey(dom.headerTools);
    const switchScroll = dom.headerTools.querySelector(".view-header-scroll")?.scrollLeft || 0;
    try {
      renderAnalysisContent(dictionary);
    } finally {
      const switchScroller = dom.headerTools.querySelector(".view-header-scroll");
      if (switchScroller) {
        switchScroller.scrollLeft = switchScroll;
        revealCheckedSegment(switchScroller);
        updateEdgeFade(switchScroller);
      }
      syncEdgeFades();
      // Async query completion and tab switches both replace the navigation DOM.
      synchronizePageTabs(dom.panel, focusedTab);
      restoreFocusKey(dom.headerTools, headerFocus);
      shell.syncOpticalSurfaces();
    }
  }

  function renderAnalysisContent(dictionary) {
    shell.disconnectMasonryLayoutsWithin(dom.panel);
    if (!dictionary) {
      dom.panel.innerHTML = "";
      dom.headerTools.innerHTML = "";
      return;
    }

    reportActions.clear();
    const page = activeAnalysisPage();
    dom.headerTools.innerHTML = analysisHeaderToolsHtml(page);
    const subpage = activeAnalysisSubpage(page);
    const view = analysisQueryView(page, subpage);
    const queryState = shell.analysisQueryStateFor(view.query, dictionary);
    dom.panel.innerHTML = view.render(queryState, subpage);
    setupAnalysisMasonryLayouts();
    if (queryState.status === "idle") {
      void shell.loadAnalysisQuery(view.query, dictionary);
    }
  }

  // Which query and renderer a page uses; also decides whether a finished load
  // is still on screen.
  function analysisQueryView(page, subpage) {
    if (page === "overview") {
      return { query: "overview", render: renderAnalysisOverviewQueryPage };
    }
    if (page === "entries") {
      return {
        tags: { query: "tags", render: renderAnalysisTagsQueryPage },
        forms: { query: "orthography", render: renderAnalysisOrthographyQueryPage },
        roots: { query: "rootFamilies", render: renderAnalysisRootFamiliesQueryPage },
      }[subpage];
    }
    if (page === "ipa") {
      return subpage === "mismatches"
        ? { query: "ipaCompare", render: renderAnalysisIpaCompareQueryPage }
        : { query: "ipaDistribution", render: renderAnalysisIpaDistributionQueryPage };
    }
    if (page === "morphology") {
      return { query: "morphology", render: renderAnalysisMorphologyQueryPage };
    }
    return { query: "activity", render: renderAnalysisActivityQueryPage };
  }

  function renderAnalysisIpaCompareQueryPage(queryState) {
    let body = "";
    if (queryState.status === "ready") {
      body = `<section class="analysis-detail-grid">${ReportView.card(
        aText("自动生成检查", "Auto Checks"),
        analysisFactList(analysisIpaCompareRows(queryState.response)),
      )}</section>`;
    } else if (queryState.status === "error") {
      body = `<div class="empty-state">
        <strong>${escapeHtml(aText("无法完成 IPA 自动生成检查", "Could not complete IPA auto checks"))}</strong>
        <span>${escapeHtml(aText("请稍后重试。", "Try again shortly."))}</span>
        <button type="button" class="secondary-button" data-control-tone="neutral" data-analysis-retry="ipaCompare">${escapeHtml(aText("重试", "Retry"))}</button>
      </div>`;
    } else {
      body = `<div class="empty-state"><strong>${escapeHtml(aText("正在检查 IPA 自动生成结果", "Checking generated IPA"))}</strong></div>`;
    }
    return `
      ${analysisSubpageNav("ipa", "mismatches")}
      <section class="analysis-page-body">${body}</section>
    `;
  }

  function renderAnalysisIpaDistributionQueryPage(queryState, subpage) {
    let body = "";
    if (queryState.status === "ready") {
      body = renderAnalysisIpaDistributionQuery(queryState.response, subpage);
    } else if (queryState.status === "error") {
      body = `<div class="empty-state">
        <strong>${escapeHtml(aText("无法加载 IPA 分布", "Could not load IPA distribution"))}</strong>
        <span>${escapeHtml(aText("请稍后重试。", "Try again shortly."))}</span>
        <button type="button" class="secondary-button" data-control-tone="neutral" data-analysis-retry="ipaDistribution">${escapeHtml(aText("重试", "Retry"))}</button>
      </div>`;
    } else {
      body = `<div class="empty-state"><strong>${escapeHtml(aText("正在加载 IPA 分布", "Loading IPA distribution"))}</strong></div>`;
    }
    return `
      ${analysisSubpageNav("ipa", subpage)}
      <section class="analysis-page-body">${body}</section>
    `;
  }

  function renderAnalysisMorphologyQueryPage(queryState, subpage) {
    let body = "";
    if (queryState.status === "ready") {
      body = renderAnalysisMorphologyQuery(queryState.response, subpage);
    } else if (queryState.status === "error") {
      body = `<div class="empty-state">
        <strong>${escapeHtml(aText("无法加载形态分析", "Could not load morphology analysis"))}</strong>
        <span>${escapeHtml(aText("请稍后重试。", "Try again shortly."))}</span>
        <button type="button" class="secondary-button" data-control-tone="neutral" data-analysis-retry="morphology">${escapeHtml(aText("重试", "Retry"))}</button>
      </div>`;
    } else {
      body = `<div class="empty-state"><strong>${escapeHtml(aText("正在加载形态分析", "Loading morphology analysis"))}</strong></div>`;
    }
    return `
      ${analysisSubpageNav("morphology", subpage)}
      <section class="analysis-page-body">${body}</section>
    `;
  }

  function renderAnalysisActivityQueryPage(queryState, subpage) {
    let body = "";
    if (queryState.status === "ready") {
      body = renderAnalysisActivityQuery(queryState.response, subpage);
    } else if (queryState.status === "error") {
      body = `<div class="empty-state">
        <strong>${escapeHtml(aText("无法加载编辑日期", "Could not load editing dates"))}</strong>
        <span>${escapeHtml(aText("请稍后重试。", "Try again shortly."))}</span>
        <button type="button" class="secondary-button" data-control-tone="neutral" data-analysis-retry="activity">${escapeHtml(aText("重试", "Retry"))}</button>
      </div>`;
    } else {
      body = `<div class="empty-state"><strong>${escapeHtml(aText("正在加载编辑日期", "Loading editing dates"))}</strong></div>`;
    }
    return `
      ${analysisSubpageNav("activity", subpage)}
      <section class="analysis-page-body">${body}</section>
    `;
  }

  function renderAnalysisRootFamiliesQueryPage(queryState) {
    let body = "";
    if (queryState.status === "ready") {
      const widget = queryState.response.widgets.families;
      const rows = widget.rows.map((row) => [
        row.lemma || aText("无词形", "No lemma"),
        row.derivedEntryCount,
        row.action || ReportView.entryAction(row.rootId),
      ]);
      body = `<section class="analysis-detail-grid">${ReportView.card(
        aText("词根家族（按衍生词数）", "Root Families by Derived Entries"),
        analysisBarList(rows, { empty: aText("暂无衍生关系", "No derivation links yet") }),
      )}</section>`;
    } else if (queryState.status === "error") {
      body = `<div class="empty-state">
        <strong>${escapeHtml(aText("无法加载词根家族", "Could not load root families"))}</strong>
        <span>${escapeHtml(aText("请稍后重试。", "Try again shortly."))}</span>
        <button type="button" class="secondary-button" data-control-tone="neutral" data-analysis-retry="rootFamilies">${escapeHtml(aText("重试", "Retry"))}</button>
      </div>`;
    } else {
      body = `<div class="empty-state"><strong>${escapeHtml(aText("正在加载词根家族", "Loading root families"))}</strong></div>`;
    }
    return `
      ${analysisSubpageNav("entries", "roots")}
      <section class="analysis-page-body">${body}</section>
    `;
  }

  function renderAnalysisOverviewQueryPage(queryState) {
    let body = "";
    if (queryState.status === "ready") {
      body = renderAnalysisOverviewQuery(queryState.response);
    } else if (queryState.status === "error") {
      body = `<div class="empty-state">
        <strong>${escapeHtml(aText("无法加载数据分析", "Could not load analysis"))}</strong>
        <span>${escapeHtml(aText("请稍后重试。", "Try again shortly."))}</span>
        <button type="button" class="secondary-button" data-control-tone="neutral" data-analysis-retry="overview">${escapeHtml(aText("重试", "Retry"))}</button>
      </div>`;
    } else {
      body = `<div class="empty-state"><strong>${escapeHtml(aText("正在加载数据分析", "Loading analysis"))}</strong></div>`;
    }
    return `
      <section class="analysis-page-body">${body}</section>
    `;
  }

  function activeAnalysisPage() {
    const analysisViewState = activeAnalysisViewState();
    const page = ["overview", "entries", "ipa", "morphology", "activity"].includes(analysisViewState.page)
      ? analysisViewState.page
      : "overview";
    analysisViewState.page = page;
    return page;
  }

  // Tabs activate manually: arrows move focus, Enter/Space retain native click.
  // Re-rendered selected content is associated with its primary and nested tabs.
  function synchronizePageTabs(host, focusedId = "") {
    const nav = host.querySelector(".analysis-subpage-tabs");
    const panel = host.querySelector(".analysis-page-body");
    if (!nav || !panel) return;
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", aText("分类", "Categories"));
    panel.id = `${host.id}-sub-panel`;
    panel.setAttribute("role", "tabpanel");
    panel.tabIndex = 0;
    nav.querySelectorAll("button").forEach((button) => {
      button.id = `${host.id}-sub-${button.dataset.analysisSubpage}`;
      button.dataset.controlTone = "neutral";
      button.dataset.controlSelection = "";
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(button.classList.contains("active")));
      button.setAttribute("aria-controls", panel.id);
      button.tabIndex = button.classList.contains("active") ? 0 : -1;
      if (button.classList.contains("active")) panel.setAttribute("aria-labelledby", button.id);
    });
    if (focusedId) {
      const target = document.getElementById(focusedId);
      if (target && nav.contains(target) && !target.disabled) {
        nav.querySelectorAll('[role="tab"]').forEach((tab) => { tab.tabIndex = tab === target ? 0 : -1; });
        target.focus({ preventScroll: true });
      }
    }
  }

  // The analysis pages switch in the view header, like the other tool pages' views. Where five
  // segments do not fit, the switch scrolls sideways.
  function analysisHeaderToolsHtml(activePage) {
    const pages = [
      ["overview", aText("总览", "Overview")],
      ["entries", aText("词汇", "Lexicon")],
      ["ipa", "IPA"],
      ["morphology", aText("形态学", "Morphology")],
      ["activity", aText("编辑进度", "Activity")],
    ];
    return `<div class="top-actions analysis-page-actions">
      <div class="view-header-scroll" data-edge-fade="inline"><div class="segmented-control view-header-switch" role="radiogroup" aria-label="${escapeHtml(aText("分析页面", "Analysis pages"))}">
        ${pages.map(([page, label]) => {
          const current = page === activePage;
          return `<button type="button" role="radio" class="${current ? "active" : ""}" data-control-tone="neutral" data-control-selection data-analysis-page="${escapeHtml(page)}" data-focus-key="page:${escapeHtml(page)}" aria-checked="${current}" tabindex="${current ? 0 : -1}">${escapeHtml(label)}</button>`;
        }).join("")}
      </div></div>
    </div>`;
  }

  function analysisSubpageNav(page, activeSubpage, report = null) {
    const subpages = analysisSubpages(page);
    if (!subpages.length) {
      return "";
    }
    return `<nav class="analysis-subpage-tabs">${subpages.map(([subpage, label]) => `
      <button type="button" class="${subpage === activeSubpage ? "active" : ""}" data-analysis-subpage="${escapeHtml(subpage)}">${escapeHtml(label)}</button>
    `).join("")}</nav>`;
  }

  function analysisSubpages(page) {
    const subpages = {
      entries: [
        ["tags", aText("标签", "Tags")],
        ["forms", aText("正写法", "Orthography")],
        ["roots", aText("词根家族", "Root Families")],
      ],
      ipa: [
        ["distribution", aText("分布", "Distribution")],
        ["units", aText("音位", "Units")],
        ["mismatches", aText("自动生成检查", "Auto Checks")],
      ],
      morphology: [
        ["usage", aText("使用情况", "Usage")],
        ["overrides", aText("覆写", "Overrides")],
      ],
      activity: [
        ["updated", aText("编辑日期", "Updated")],
        ["created", aText("新增日期", "Created")],
      ],
    };
    return subpages[page] || [];
  }

  function analysisQueryFilterAction(action, titleDescriptor, options = {}) {
    if (action?.type !== "entryFilter") {
      return null;
    }
    return shell.entryFilterAction(titleDescriptor, action.filter, {
      resultCount: action.resultCount,
      variants: options.variants || [],
    });
  }

  function analysisCoverageFieldMeta(field) {
    const fields = {
      definition: {
        label: aText("释义", "Definitions"),
        presentTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterHasDefinitions"),
        missingTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterNoDefinitions"),
      },
      example: {
        label: aText("例句", "Examples"),
        presentTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterHasExamples"),
        missingTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterNoExamples"),
      },
      entryNote: {
        label: aText("备注", "Notes"),
        presentTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterHasNotes"),
        missingTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterNoNotes"),
      },
      source: {
        label: aText("来源", "Sources"),
        presentTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterHasSources"),
        missingTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterNoSources"),
      },
      ipa: {
        label: "IPA",
        presentTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterHasIpa"),
        missingTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterNoIpa"),
      },
    };
    return fields[field] || {
      label: field,
      presentTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterMode"),
      missingTitleDescriptor: shell.activeFilterTitleDescriptor("activeFilterMode"),
    };
  }

  function analysisCoverageRowAction(row) {
    const meta = analysisCoverageFieldMeta(row?.field || "");
    return analysisQueryFilterAction(row?.action, meta.presentTitleDescriptor, {
      variants: row?.missingAction ? [{
        titleDescriptor: meta.missingTitleDescriptor,
        filter: row.missingAction.filter,
        resultCount: row.missingAction.resultCount,
      }] : [],
    });
  }

  function analysisNoPartAction(partWidget) {
    return analysisQueryFilterAction(
      partWidget?.noPartAction,
      shell.activeFilterValueTitleDescriptor("activeFilterPartOfSpeech", "", { valueKey: "noPart" }),
    );
  }

  function analysisPartTypeFactRows(partWidget) {
    return [[aText("词性种类", "Part types"), partWidget.partTypeCount]];
  }

  function analysisNoPartFactRows(partWidget) {
    return [[t("noPart"), partWidget.noPartOfSpeechCount, analysisNoPartAction(partWidget)]];
  }

  // Shown on the tag page only; the overview keeps its single no-part row.
  function analysisMultiPartFactRow(partWidget) {
    return [
      aText("多词性词条", "Multi-POS entries"),
      partWidget.multiPartEntryCount,
      analysisQueryFilterAction(partWidget.multiPartAction, shell.activeFilterTitleDescriptor("activeFilterMultiPartEntries")),
    ];
  }

  function renderAnalysisOverviewQuery(response) {
    const { widgets } = response;
    const { lexicon } = widgets;
    const { entryCount, rootEntryCount, derivedEntryCount, multiSourceEntryCount, isolatedRootEntryCount } = lexicon;
    const rootAction = analysisQueryFilterAction(
      lexicon.rootAction,
      shell.activeFilterTitleDescriptor("activeFilterRoots"),
      {
        variants: lexicon.derivedAction ? [{
          titleDescriptor: shell.activeFilterTitleDescriptor("activeFilterDerivedEntries"),
          filter: lexicon.derivedAction.filter,
          resultCount: lexicon.derivedAction.resultCount,
        }] : [],
      },
    );
    const derivedAction = analysisQueryFilterAction(
      lexicon.derivedAction,
      shell.activeFilterTitleDescriptor("activeFilterDerivedEntries"),
      {
        variants: lexicon.rootAction ? [{
          titleDescriptor: shell.activeFilterTitleDescriptor("activeFilterRoots"),
          filter: lexicon.rootAction.filter,
          resultCount: lexicon.rootAction.resultCount,
        }] : [],
      },
    );
    const isolatedRootAction = analysisQueryFilterAction(
      lexicon.isolatedRootAction,
      shell.activeFilterTitleDescriptor("activeFilterIsolatedRoots"),
    );
    const multiSourceAction = analysisQueryFilterAction(
      lexicon.multiSourceAction,
      shell.activeFilterTitleDescriptor("activeFilterMultiSourceEntries"),
    );
    const coverageRows = widgets.coverage.rows;
    const coverageOrder = ["definition", "example", "ipa", "entryNote"];
    const coverageByField = new Map(coverageRows.map((row) => [row.field, row]));
    const coverage = coverageOrder.map((field) => coverageByField.get(field)).filter(Boolean).map((row) => {
      // Only definition and example rows count items.
      const itemNote = row.itemCount === undefined
        ? ""
        : aText(`，共 ${row.itemCount} 项`, `, ${row.itemCount} items`);
      return [
        analysisCoverageFieldMeta(row.field).label,
        row.ratio,
        analysisCoverageRowAction(row),
        `${row.coveredEntryCount}/${widgets.coverage.entryTotal}${itemNote}`,
      ];
    });
    const partWidget = widgets.parts;
    const parts = partWidget.rows
      .filter((row) => row.part !== shell.NO_PART_FILTER_VALUE)
      .map((row) => {
        const identity = shell.activeTagDisplayIdentity(row.part);
        return {
          label: identity.label,
          secondaryLabel: identity.rawLabel,
          value: row.entryCount,
          action: analysisQueryFilterAction(
            row.action,
            shell.activeFilterValueTitleDescriptor("activeFilterPartOfSpeech", row.part, { valueType: "tag" }),
          ),
        };
      });
    const activityWidget = widgets.activity;
    const activity = {
      created: activityWidget.created.map((row) => [
        row.day,
        row.entryCount,
        analysisQueryFilterAction(
          row.action,
          shell.activeFilterValueTitleDescriptor("activeFilterCreatedDate", row.day),
        ),
      ]),
      updated: activityWidget.updated.map((row) => [
        row.day,
        row.entryCount,
        analysisQueryFilterAction(
          row.action,
          shell.activeFilterValueTitleDescriptor("activeFilterUpdatedDate", row.day),
        ),
      ]),
    };
    const rootRatio = entryCount ? rootEntryCount / entryCount : 0;
    const derivedRatio = entryCount ? derivedEntryCount / entryCount : 0;
    const isolatedRootRatio = rootEntryCount ? isolatedRootEntryCount / rootEntryCount : 0;
    const multiSourceRatio = derivedEntryCount ? multiSourceEntryCount / derivedEntryCount : 0;
    return `
      <section class="analysis-grid analysis-overview-grid">
        ${ReportView.card(aText("词汇构成", "Lexicon Composition"), `
          ${analysisOverviewPrimaryStat(entryCount, aText("个词条", "entries"))}
          <div class="analysis-composition-stats">
            ${analysisCompositionStat(aText("词根", "Roots"), rootEntryCount, rootRatio, rootAction, "root")}
            ${analysisCompositionStat(aText("衍生词", "Derived entries"), derivedEntryCount, derivedRatio, derivedAction, "derived")}
          </div>
          <div class="analysis-composition" aria-label="${escapeHtml(aText(
            `词根 ${rootEntryCount}，衍生词 ${derivedEntryCount}`,
            `${rootEntryCount} roots, ${derivedEntryCount} derived entries`,
          ))}">
            <span class="root" style="width: ${(rootRatio * 100).toFixed(2)}%"></span>
            <span class="derived" style="width: ${(derivedRatio * 100).toFixed(2)}%"></span>
          </div>
          ${analysisCompositionSubset(
            aText("其中孤立词根", "Isolated roots"),
            isolatedRootEntryCount,
            aText(
              `占词根 ${percentText(isolatedRootRatio)}，无来源也无衍生词`,
              `${percentText(isolatedRootRatio)} of roots, no sources and no derived entries`,
            ),
            isolatedRootAction,
          )}
          ${analysisCompositionSubset(
            aText("其中多来源词条", "Multi-source entries"),
            multiSourceEntryCount,
            aText(
              `占衍生词 ${percentText(multiSourceRatio)}`,
              `${percentText(multiSourceRatio)} of derived entries`,
            ),
            multiSourceAction,
          )}
        `)}
        ${ReportView.card(aText("资料覆盖", "Data Coverage"), analysisCoverageList(coverage))}
        ${ReportView.card(aText("词性分布", "Part-of-Speech Distribution"), `
          ${analysisFactList(analysisPartTypeFactRows(partWidget))}
          ${analysisBarList(parts, { empty: aText("暂无词性标签", "No part-of-speech tags yet") })}
          ${analysisFactList(analysisNoPartFactRows(partWidget))}
        `, { destinationPage: "entries", destinationSubpage: "tags" })}
        ${ReportView.card(aText("编辑活动", "Editing Activity"), `
          ${analysisActivityList(activity)}
        `, { destinationPage: "activity", destinationSubpage: "updated" })}
      </section>
    `;
  }

  function analysisTagPageRows(response) {
    const { widgets } = response;
    const parts = widgets.parts.rows
      .filter((row) => row.part !== shell.NO_PART_FILTER_VALUE)
      .map((row) => {
        const identity = shell.activeTagDisplayIdentity(row.part);
        return {
          label: identity.label,
          secondaryLabel: identity.rawLabel,
          value: row.entryCount,
          tag: row.part,
          action: analysisQueryFilterAction(
            row.action,
            shell.activeFilterValueTitleDescriptor(
              "activeFilterPartOfSpeech",
              row.part,
              { valueType: "tag" },
            ),
          ),
        };
      });
    const tags = widgets.tags.rows.map((row) => {
      const identity = shell.activeTagDisplayIdentity(row.tag);
      return {
        label: identity.label,
        secondaryLabel: identity.rawLabel,
        value: row.entryCount,
        tag: row.tag,
        action: analysisQueryFilterAction(
          row.action,
          shell.activeFilterValueTitleDescriptor("tags", row.tag, { valueType: "tag" }),
        ),
      };
    });
    return { parts, tags };
  }

  function analysisTagSetTitleDescriptor(tags) {
    return shell.activeFilterTitleDescriptor("activeFilterFieldValue", {
      labelKey: "activeFilterTagCombination",
      valueType: "tagList",
      values: tags,
    });
  }

  function analysisTagSetList(widget, queryKey) {
    const { rows } = widget;
    if (analysisTagSetRenderState.key !== queryKey) {
      analysisTagSetRenderState = { key: queryKey, visibleCount: 100 };
    }
    const visibleRows = rows.slice(0, analysisTagSetRenderState.visibleCount);
    const max = Math.max(...rows.map((row) => row.entryCount), 1);
    const list = visibleRows.map((row) => {
      const { tags } = row;
      const chips = tags.map((tag) => {
        const identity = shell.activeTagDisplayIdentity(tag);
        return `<span class="analysis-tag-set-chip${shell.tagIsPart(tag) ? " is-part" : ""}">
          <span>${escapeHtml(identity.label)}</span>
          ${identity.rawLabel ? `<small>${escapeHtml(identity.rawLabel)}</small>` : ""}
        </span>`;
      }).join("");
      const { entryCount } = row;
      const action = analysisQueryFilterAction(row.action, analysisTagSetTitleDescriptor(tags));
      return `
        <button type="button" class="analysis-tag-set-row"${reportActions.attributes(action)}>
          <span class="analysis-tag-set-label">${chips}</span>
          <span class="analysis-bar-track" aria-hidden="true"><span style="width: ${Math.max(4, (entryCount / max) * 100).toFixed(2)}%"></span></span>
          <strong>${escapeHtml(entryCount)}</strong>
        </button>
      `;
    }).join("");
    const remaining = rows.length - visibleRows.length;
    const taggedAction = analysisQueryFilterAction(
      widget.taggedAction,
      shell.activeFilterTitleDescriptor("activeFilterHasTags"),
    );
    const untaggedAction = analysisQueryFilterAction(
      widget.untaggedAction,
      shell.activeFilterTitleDescriptor("activeFilterNoTags"),
    );
    const multiTagAction = analysisQueryFilterAction(
      widget.multiTagAction,
      shell.activeFilterTitleDescriptor("activeFilterMultiTagEntries"),
    );
    return `
      ${analysisFactList([
        [aText("集合种类", "Tag sets"), widget.tagSetCount],
        [aText("有标签词条", "Tagged entries"), widget.taggedEntryCount, taggedAction],
        [aText("无标签词条", "Untagged entries"), widget.untaggedEntryCount, untaggedAction],
        [aText("多标签词条", "Multi-tag entries"), widget.multiTagEntryCount, multiTagAction],
      ])}
      ${rows.length
        ? `<div class="analysis-tag-set-list">${list}</div>`
        : `<p class="muted-text">${escapeHtml(aText("暂无组合", "No combinations yet"))}</p>`}
      ${remaining > 0 ? `<button type="button" class="secondary-button analysis-tag-set-more" data-control-tone="neutral" data-analysis-tag-sets-more>${escapeHtml(
        aText("再显示 {count} 项", "Show {count} more").replace("{count}", Math.min(100, remaining)),
      )}</button>` : ""}
    `;
  }

  // Parts-of-speech combinations of multi-POS entries, drawn like tag sets.
  function analysisPartSetList(widget, queryKey) {
    const { rows } = widget;
    if (analysisPartSetRenderState.key !== queryKey) {
      analysisPartSetRenderState = { key: queryKey, visibleCount: 100 };
    }
    const visibleRows = rows.slice(0, analysisPartSetRenderState.visibleCount);
    const max = Math.max(...rows.map((row) => row.entryCount), 1);
    const list = visibleRows.map((row) => {
      const chips = row.parts.map((part) => {
        const identity = shell.activeTagDisplayIdentity(part);
        return `<span class="analysis-tag-set-chip is-part">
          <span>${escapeHtml(identity.label)}</span>
          ${identity.rawLabel ? `<small>${escapeHtml(identity.rawLabel)}</small>` : ""}
        </span>`;
      }).join("");
      const action = analysisQueryFilterAction(row.action, shell.activeFilterTitleDescriptor("activeFilterFieldValue", {
        labelKey: "activeFilterPartCombination",
        valueType: "tagList",
        values: row.parts,
      }));
      return `
        <button type="button" class="analysis-tag-set-row"${reportActions.attributes(action)}>
          <span class="analysis-tag-set-label">${chips}</span>
          <span class="analysis-bar-track" aria-hidden="true"><span style="width: ${Math.max(4, (row.entryCount / max) * 100).toFixed(2)}%"></span></span>
          <strong>${escapeHtml(row.entryCount)}</strong>
        </button>
      `;
    }).join("");
    const remaining = rows.length - visibleRows.length;
    return `
      ${analysisFactList([[aText("组合种类", "Combinations"), widget.partSetCount]])}
      ${rows.length
        ? `<div class="analysis-tag-set-list">${list}</div>`
        : `<p class="muted-text">${escapeHtml(aText("暂无多词性词条", "No multi-POS entries"))}</p>`}
      ${remaining > 0 ? `<button type="button" class="secondary-button analysis-tag-set-more" data-control-tone="neutral" data-analysis-part-sets-more>${escapeHtml(
        aText("再显示 {count} 项", "Show {count} more").replace("{count}", Math.min(100, remaining)),
      )}</button>` : ""}
    `;
  }

  function renderAnalysisTagsQueryPage(queryState) {
    let body = "";
    if (queryState.status === "ready") {
      const rows = analysisTagPageRows(queryState.response);
      const partWidget = queryState.response.widgets.parts;
      const partSetWidget = queryState.response.widgets.partSets;
      const tagSetWidget = queryState.response.widgets.tagSets;
      body = `<section class="analysis-detail-grid analysis-tags-grid">
        ${ReportView.card(aText("词性分布", "Part-of-Speech Distribution"), `
          ${analysisFactList(analysisPartTypeFactRows(partWidget))}
          ${analysisBarList(rows.parts, { empty: aText("暂无词性标签", "No part-of-speech tags yet") })}
          ${analysisFactList([...analysisNoPartFactRows(partWidget), analysisMultiPartFactRow(partWidget)])}
        `)}
        ${ReportView.card(
          aText("词性组合", "Part-of-Speech Combinations"),
          analysisPartSetList(partSetWidget, queryState.key),
          { className: "analysis-tag-set-card" },
        )}
        ${ReportView.card(aText("其他标签分布", "Other Tag Distribution"), analysisBarList(rows.tags, { empty: aText("暂无其他标签", "No other tags yet") }))}
        ${ReportView.card(
          aText("标签集合分布", "Tag Set Distribution"),
          analysisTagSetList(tagSetWidget, queryState.key),
          { className: "analysis-tag-set-card" },
        )}
      </section>`;
    } else if (queryState.status === "error") {
      body = `<div class="empty-state">
        <strong>${escapeHtml(aText("无法加载标签统计", "Could not load tag statistics"))}</strong>
        <span>${escapeHtml(aText("请稍后重试。", "Try again shortly."))}</span>
        <button type="button" class="secondary-button" data-control-tone="neutral" data-analysis-retry="tags">${escapeHtml(aText("重试", "Retry"))}</button>
      </div>`;
    } else {
      body = `<div class="empty-state"><strong>${escapeHtml(aText("正在加载标签统计", "Loading tag statistics"))}</strong></div>`;
    }
    return `
      ${analysisSubpageNav("entries", "tags")}
      <section class="analysis-page-body">${body}</section>
    `;
  }

  function analysisOrthographyRows(rows, labelKey, { frequency = false } = {}) {
    return rows.map((row) => {
      const rawValue = String(row.value);
      const label = rawValue || aText("未命名", "Untitled");
      const { entryCount } = row;
      const action = analysisQueryFilterAction(
        row.action,
        shell.activeFilterValueTitleDescriptor(labelKey, label),
      );
      if (!frequency) {
        return [label, entryCount, action];
      }
      const { occurrenceCount } = row;
      return {
        label,
        value: occurrenceCount,
        valueText: `${occurrenceCount} / ${entryCount}`,
        action,
      };
    });
  }

  function renderAnalysisOrthography(response) {
    const widget = response.widgets.orthography;
    return `<section class="analysis-detail-grid">
      ${ReportView.card(aText("词长分布", "Word Length Distribution"), analysisBarList(
        analysisOrthographyRows(widget.wordLengths, "activeFilterWordLength"),
        { empty: aText("暂无词形", "No lemmas yet") },
      ))}
      ${ReportView.card(aText("首字母分布", "Initial Letter Distribution"), analysisBarList(
        analysisOrthographyRows(widget.initials, "activeFilterInitialLetter"),
        { empty: aText("暂无词形", "No lemmas yet") },
      ))}
      ${ReportView.card(aText("正写法字符频率（次数 / 词条）", "Orthographic Character Frequency (Occurrences / Entries)"), analysisBarList(
        analysisOrthographyRows(widget.characters, "activeFilterOrthographicCharacter", { frequency: true }),
        { empty: aText("暂无词形", "No lemmas yet") },
      ))}
      ${ReportView.card(aText("正写法双字符频率（次数 / 词条）", "Orthographic Bigram Frequency (Occurrences / Entries)"), analysisBarList(
        analysisOrthographyRows(widget.bigrams, "activeFilterOrthographicBigram", { frequency: true }),
        { empty: aText("暂无组合", "No bigrams yet") },
      ))}
    </section>`;
  }

  function renderAnalysisOrthographyQueryPage(queryState) {
    let body = "";
    if (queryState.status === "ready") {
      body = renderAnalysisOrthography(queryState.response);
    } else if (queryState.status === "error") {
      body = `<div class="empty-state">
        <strong>${escapeHtml(aText("无法加载正写法统计", "Could not load orthography statistics"))}</strong>
        <span>${escapeHtml(aText("请稍后重试。", "Try again shortly."))}</span>
        <button type="button" class="secondary-button" data-control-tone="neutral" data-analysis-retry="orthography">${escapeHtml(aText("重试", "Retry"))}</button>
      </div>`;
    } else {
      body = `<div class="empty-state"><strong>${escapeHtml(aText("正在加载正写法统计", "Loading orthography statistics"))}</strong></div>`;
    }
    return `
      ${analysisSubpageNav("entries", "forms")}
      <section class="analysis-page-body">${body}</section>
    `;
  }

  function ipaDistributionRows(response, facet, category, labelKey) {
    return response.summary.distributions[facet].map((row) => {
      const value = String(row.value);
      const { entryCount: resultCount, occurrenceCount } = row;
      const titleDescriptor = shell.activeFilterValueTitleDescriptor(labelKey, value);
      const action = shell.featureResultActiveFilterAction(response?.source, [{
        key: `${category}:${value}`,
        category,
        value,
        titleDescriptor,
        resultCount,
      }], category, value);
      return category === "unit"
        ? {
          label: value,
          value: occurrenceCount,
          valueText: `${occurrenceCount} / ${resultCount}`,
          action,
        }
        : [value, resultCount, action];
    });
  }

  function renderAnalysisIpaDistributionQuery(response, subpage) {
    if (subpage === "units") {
      return `<section class="analysis-detail-grid">
        ${ReportView.card(aText("IPA 音位频率（次数 / 词条）", "IPA Unit Frequency (Occurrences / Entries)"), analysisBarList(ipaDistributionRows(response, "units", "unit", "activeFilterIpaUnit"), { empty: aText("暂无 IPA", "No IPA yet") }))}
        ${ReportView.card(aText("IPA 首音分布", "IPA Initial Distribution"), analysisBarList(ipaDistributionRows(response, "initials", "initial", "activeFilterIpaInitial"), { empty: aText("暂无 IPA", "No IPA yet") }))}
        ${ReportView.card(aText("IPA 尾音分布", "IPA Final Distribution"), analysisBarList(ipaDistributionRows(response, "finals", "final", "activeFilterIpaFinal"), { empty: aText("暂无 IPA", "No IPA yet") }))}
      </section>`;
    }
    const { dictionaryEntryCount, ipaEntryCount } = response.summary;
    const noIpaEntryCount = dictionaryEntryCount - ipaEntryCount;
    const ipaCoverage = dictionaryEntryCount ? ipaEntryCount / dictionaryEntryCount : 0;
    return `<section class="analysis-detail-grid">
      ${ReportView.card(aText("音节数分布", "Syllable Count Distribution"), analysisBarList(ipaDistributionRows(response, "syllableCounts", "syllableCount", "activeFilterSyllableCount"), { empty: aText("暂无 IPA", "No IPA yet") }))}
      ${ReportView.card(aText("IPA 覆盖", "IPA Coverage"), analysisCoverageList([[
        "IPA",
        ipaCoverage,
        binaryPresenceFilterAction(
          shell.activeFilterTitleDescriptor("activeFilterHasIpa"),
          "ipa",
          ipaEntryCount,
          shell.activeFilterTitleDescriptor("activeFilterNoIpa"),
          noIpaEntryCount,
        ),
        `${ipaEntryCount}/${dictionaryEntryCount}`,
      ]]))}
    </section>`;
  }

  function morphologyScopeTitleDescriptor(scope, value) {
    const labelKeys = {
      any: "activeFilterMorphologyOverrideTable",
      active: "activeFilterMorphologyActiveOverrideTable",
      inactive: "activeFilterMorphologyInactiveOverrideTable",
    };
    return shell.activeFilterValueTitleDescriptor(labelKeys[scope], value);
  }

  function morphologyOverrideBreakdownRows(response, rows) {
    return rows.flatMap((row) => {
      const { tableId } = row;
      const baseLabel = row.title || aText("未命名表格", "Untitled table");
      return [
        ["any", aText("全部", "All"), row.entryCount],
        ["active", aText("活跃", "Active"), row.activeEntryCount],
        ["inactive", aText("休眠", "Dormant"), row.inactiveEntryCount],
      ].filter(([, , resultCount]) => resultCount > 0).map(([scope, scopeLabel, resultCount]) => {
        const variant = shell.morphologyFeatureVariant(
          "overrideTable",
          tableId,
          morphologyScopeTitleDescriptor(scope, baseLabel),
          resultCount,
          scope,
        );
        return [
          `${baseLabel} · ${scopeLabel}`,
          resultCount,
          shell.featureResultActiveFilterAction(response.source, [variant], "overrideTable", tableId, scope),
        ];
      });
    });
  }

  function renderAnalysisMorphologyQuery(response, subpage) {
    const { summary } = response;
    if (subpage === "overrides") {
      const { overrides } = summary;
      const overrideVariants = [
        shell.morphologyFeatureVariant("override", "any", shell.activeFilterTitleDescriptor("activeFilterMorphologyOverrides"), overrides.entryCount),
        shell.morphologyFeatureVariant("override", "active", shell.activeFilterTitleDescriptor("activeFilterMorphologyActiveOverrides"), overrides.activeEntryCount),
        shell.morphologyFeatureVariant("override", "inactive", shell.activeFilterTitleDescriptor("activeFilterMorphologyInactiveOverrides"), overrides.inactiveEntryCount),
      ];
      const overrideAction = (value) => shell.featureResultActiveFilterAction(
        response.source,
        overrideVariants,
        "override",
        value,
      );
      const topEntries = overrides.topEntries.map((row) => [
        row.lemma || aText("无词形", "No lemma"),
        row.storedCellCount,
        ReportView.entryAction(row.entryId),
      ]);
      return `<section class="analysis-detail-grid">
        ${ReportView.card(aText("覆写总览", "Override Overview"), analysisFactList([
          [aText("有覆写的词条", "Entries with overrides"), overrides.entryCount, overrideAction("any")],
          [aText("已保存单元格", "Stored cells"), overrides.storedCellCount],
          [aText("有活跃覆写的词条", "Entries with active overrides"), overrides.activeEntryCount, overrideAction("active")],
          [aText("活跃覆写单元格", "Active override cells"), overrides.activeCellCount],
          [aText("有休眠覆写的词条", "Entries with dormant overrides"), overrides.inactiveEntryCount, overrideAction("inactive")],
          [aText("休眠覆写单元格", "Dormant override cells"), overrides.inactiveCellCount],
        ]))}
        ${ReportView.card(aText("覆写词条（按单元格数）", "Override Entries by Stored Cells"), analysisBarList(topEntries, { empty: aText("暂无已保存覆写", "No stored overrides") }))}
        ${ReportView.card(aText("覆写词条（按表格）", "Override Entries by Table"), analysisBarList(
          morphologyOverrideBreakdownRows(response, summary.overrideTables),
          { empty: aText("暂无表格覆写", "No table overrides") },
        ))}
      </section>`;
    }

    const total = summary.inputEntryCount;
    const assigned = summary.assignment.assignedEntryCount;
    const unassigned = summary.assignment.unassignedEntryCount;
    const assignmentVariants = [
      shell.morphologyFeatureVariant("assignment", "assigned", shell.activeFilterTitleDescriptor("activeFilterMorphologyAssigned"), assigned),
      shell.morphologyFeatureVariant("assignment", "unassigned", shell.activeFilterTitleDescriptor("activeFilterMorphologyUnassigned"), unassigned),
    ];
    const modeDescriptors = {
      auto: shell.activeFilterTitleDescriptor("activeFilterMorphologyAuto"),
      manual: shell.activeFilterTitleDescriptor("activeFilterMorphologyManual"),
    };
    const modeVariants = summary.modes.map((row) => shell.morphologyFeatureVariant(
      "mode",
      row.mode,
      modeDescriptors[row.mode],
      row.entryCount,
    ));
    const tableRows = summary.tables.map((row) => {
      const label = row.title || aText("未命名表格", "Untitled table");
      const variant = shell.morphologyFeatureVariant(
        "table",
        row.tableId,
        shell.activeFilterValueTitleDescriptor("activeFilterMorphologyTable", label),
        row.assignedEntryCount,
      );
      return {
        label,
        value: row.assignedEntryCount,
        action: shell.featureResultActiveFilterAction(response.source, [variant], "table", row.tableId),
        templateTableId: row.tableId,
      };
    });
    return `<section class="analysis-detail-grid">
      ${ReportView.card(aText("模板分配", "Template Assignment"), analysisCoverageList([
        [
          aText("已分配形态表", "Assigned to a morphology table"),
          total ? assigned / total : 0,
          shell.featureResultActiveFilterAction(response.source, assignmentVariants, "assignment", "assigned"),
          `${assigned}/${total}`,
        ],
        [
          aText("未分配形态表", "No morphology table assigned"),
          total ? unassigned / total : 0,
          shell.featureResultActiveFilterAction(response.source, assignmentVariants, "assignment", "unassigned"),
          `${unassigned}/${total}`,
        ],
      ]))}
      ${ReportView.card(aText("分配模式", "Assignment Mode"), analysisFactList(summary.modes.map((row) => [
        row.mode === "manual" ? aText("手动", "Manual") : aText("自动", "Automatic"),
        row.entryCount,
        shell.featureResultActiveFilterAction(response.source, modeVariants, "mode", row.mode),
      ])))}
      ${ReportView.card(aText("形态表使用", "Morphology Table Usage"), analysisBarList(tableRows, { empty: aText("暂无形态表格", "No morphology tables") }))}
    </section>`;
  }

  function renderAnalysisActivityQuery(response, subpage) {
    const { activity } = response.widgets;
    const rowsForField = (rows, field) => rows.map((row) => [
      row.day,
      row.entryCount,
      analysisQueryFilterAction(
        row.action,
        shell.activeFilterValueTitleDescriptor(
          field === "created" ? "activeFilterCreatedDate" : "activeFilterUpdatedDate",
          row.day,
        ),
      ),
    ]);
    if (subpage === "created") {
      return `<section class="analysis-detail-grid">${ReportView.card(aText("新增词条（按日期）", "Entries by Creation Date"), analysisBarList(rowsForField(activity.created, "created"), { empty: aText("暂无创建记录", "No creation records") }))}</section>`;
    }
    return `<section class="analysis-detail-grid">${ReportView.card(aText("编辑词条（按日期）", "Entries by Update Date"), analysisBarList(rowsForField(activity.updated, "updated"), { empty: aText("暂无编辑记录", "No edit records") }))}</section>`;
  }

  function analysisIpaCompareRows(response) {
    const matchTitleDescriptor = shell.activeFilterTitleDescriptor("activeFilterAutoIpaMatches");
    const looseTitleDescriptor = shell.activeFilterTitleDescriptor("activeFilterAutoIpaLooseMismatches");
    const strictTitleDescriptor = shell.activeFilterTitleDescriptor("activeFilterAutoIpaStrictMismatches");
    const matchTitle = shell.activeFilterTitleText(matchTitleDescriptor);
    const looseTitle = shell.activeFilterTitleText(looseTitleDescriptor);
    const strictTitle = shell.activeFilterTitleText(strictTitleDescriptor);
    const viewCounts = new Map(response.summary.views.map((row) => [row.key, row.entryCount]));
    const outcomeCounts = new Map(response.summary.outcomes.map((row) => [row.key, row.entryCount]));
    const variants = [
      { key: "match", titleDescriptor: matchTitleDescriptor, resultCount: viewCounts.get("match") },
      { key: "looseMismatch", titleDescriptor: looseTitleDescriptor, resultCount: viewCounts.get("looseMismatch") },
      { key: "strictMismatch", titleDescriptor: strictTitleDescriptor, resultCount: viewCounts.get("strictMismatch") },
    ];
    const ipaFilterAction = (category) => shell.featureResultActiveFilterAction(
      response.source,
      variants,
      category,
    );
    return [
      [matchTitle, viewCounts.get("match"), ipaFilterAction("match")],
      [looseTitle, viewCounts.get("looseMismatch"), ipaFilterAction("looseMismatch")],
      [strictTitle, viewCounts.get("strictMismatch"), ipaFilterAction("strictMismatch")],
      [aText("无法生成", "Unavailable"), outcomeCounts.get("unavailable")],
      [aText("生成失败", "Failed"), outcomeCounts.get("failed")],
    ];
  }

  function analysisOverviewPrimaryStat(value, unit) {
    return `<div class="analysis-overview-primary"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(unit)}</span></div>`;
  }

  function analysisCompositionStat(label, value, ratio, action, tone) {
    const attrs = reportActions.attributes(action);
    const tag = attrs ? "button" : "div";
    const type = attrs ? ` type="button"` : "";
    return `
      <${tag} class="analysis-composition-stat ${escapeHtml(tone)}"${type}${attrs}>
        <span class="analysis-composition-stat-label"><span aria-hidden="true"></span>${escapeHtml(label)}</span>
        <strong>${escapeHtml(value)}</strong>
        <small>${escapeHtml(percentText(ratio))}</small>
      </${tag}>
    `;
  }

  function analysisCompositionSubset(label, value, note, action) {
    const attrs = reportActions.attributes(action);
    const tag = attrs ? "button" : "div";
    const type = attrs ? ` type="button"` : "";
    return `
      <${tag} class="analysis-composition-subset"${type}${attrs}>
        <span><strong>${escapeHtml(label)}</strong><small>${escapeHtml(note)}</small></span>
        <b>${escapeHtml(value)}</b>
      </${tag}>
    `;
  }

  function analysisBarList(items, options = {}) {
    if (!items.length) {
      return `<p class="muted-text">${escapeHtml(options.empty || aText("暂无数据", "No data"))}</p>`;
    }
    const rows = items.map((item) => (Array.isArray(item)
      ? { label: item[0], value: item[1], action: item[2], valueText: "", secondaryLabel: "" }
      : item));
    const max = Math.max(...rows.map((item) => item.value), 1);
    return `<div class="analysis-bars">${rows.map(({ label, value, action, valueText = "", secondaryLabel = "", tag = "", templateTableId = "" }) => {
      const attrs = reportActions.attributes(action);
      const labelTag = attrs ? "button" : "span";
      const labelAttrs = attrs ? ` type="button"` : "";
      const labelContent = secondaryLabel
        ? `<span>${escapeHtml(label)}</span><small>${escapeHtml(secondaryLabel)}</small>`
        : escapeHtml(label);
      return `
      <div class="analysis-bar-row${valueText ? " has-wide-value" : ""}${tag ? " has-tag-link" : ""}"${attrs}>
        <${labelTag} class="analysis-bar-label${secondaryLabel ? " has-secondary" : ""}"${labelAttrs}>${labelContent}</${labelTag}>
        <div class="analysis-bar-track"><span style="width: ${Math.max(4, (value / max) * 100).toFixed(2)}%"></span></div>
        <strong>${escapeHtml(valueText || value)}</strong>
        ${tag ? ReportView.tagManagerLink([tag], "analysis-tag-link") : ""}
        ${templateTableId ? `<button type="button" class="text-link-button analysis-template-link" data-morphology-template-table="${escapeHtml(templateTableId)}">${escapeHtml(aText("编辑模板", "Edit template"))}</button>` : ""}
      </div>
    `;
    }).join("")}</div>`;
  }

  function analysisCoverageList(rows) {
    return `<div class="analysis-bars analysis-coverage-list">${rows.map(([label, ratio, action, note = ""]) => {
      const attrs = reportActions.attributes(action);
      const labelTag = attrs ? "button" : "span";
      const labelAttrs = attrs ? ` type="button"` : "";
      return `
      <div class="analysis-bar-row analysis-coverage-row"${attrs}>
        <${labelTag} class="analysis-bar-label"${labelAttrs}>${escapeHtml(label)}</${labelTag}>
        <div class="analysis-bar-track"><span style="width: ${(ratio * 100).toFixed(2)}%"></span></div>
        <strong><span>${percentText(ratio)}</span>${note ? `<small>${escapeHtml(note)}</small>` : ""}</strong>
      </div>
    `;
    }).join("")}</div>`;
  }

  function analysisActivityList(activity) {
    const created = analysisBarList(activity.created, { empty: aText("暂无创建记录", "No creation records") });
    const updated = analysisBarList(activity.updated, { empty: aText("暂无编辑记录", "No edit records") });
    return `<h4>${escapeHtml(aText("新增", "Created"))}</h4>${created}<h4>${escapeHtml(aText("编辑", "Updated"))}</h4>${updated}`;
  }

  function analysisFactList(rows) {
    return `<dl class="analysis-fact-list">${rows.map(([label, value, action]) => `
      <div${reportActions.attributes(action)}>
        <dt>${escapeHtml(label)}</dt>
        <dd>${escapeHtml(value)}</dd>
      </div>
    `).join("")}</dl>`;
  }

  function percentText(value) {
    return `${Math.round((Number(value) || 0) * 100)}%`;
  }

  function binaryPresenceFilterAction(activeTitleDescriptor, field, activeCount, alternateTitleDescriptor, alternateCount) {
    return shell.entryFilterAction(activeTitleDescriptor, {
      presence: [{ field, present: true }],
    }, {
      resultCount: activeCount,
      variants: [{
        titleDescriptor: alternateTitleDescriptor,
        filter: { presence: [{ field, present: false }] },
        resultCount: alternateCount,
      }],
    });
  }

  function setupAnalysisMasonryLayouts() {
    dom.panel.querySelectorAll(
      ".analysis-grid:not(.analysis-overview-grid), .analysis-detail-grid",
    ).forEach((container) => shell.setupMasonryLayout(container, ".analysis-card", 14));
  }

  function selectAnalysisPage(page) {
    shell.rememberProcessScroll();
    const analysisViewState = activeAnalysisViewState();
    analysisViewState.page = page;
    const firstSubpage = analysisSubpages(page)[0]?.[0] || "";
    if (firstSubpage && !analysisViewState.subpageByPage[page]) {
      analysisViewState.subpageByPage[page] = firstSubpage;
    }
    renderAnalysis(shell.activeDictionary());
    shell.restoreProcessScroll();
  }

  function handleAnalysisClick(event) {
    const tagManagerLink = event.target.closest("[data-tag-manager-tags]");
    if (tagManagerLink) {
      event.preventDefault();
      shell.openTagManager(JSON.parse(tagManagerLink.dataset.tagManagerTags));
      return;
    }
    const tagSetsMoreButton = event.target.closest("[data-analysis-tag-sets-more]");
    if (tagSetsMoreButton) {
      analysisTagSetRenderState.visibleCount += 100;
      renderAnalysis(shell.activeDictionary());
      return;
    }
    const partSetsMoreButton = event.target.closest("[data-analysis-part-sets-more]");
    if (partSetsMoreButton) {
      analysisPartSetRenderState.visibleCount += 100;
      renderAnalysis(shell.activeDictionary());
      return;
    }
    const retryButton = event.target.closest("[data-analysis-retry]");
    if (retryButton) {
      void shell.loadAnalysisQuery(retryButton.dataset.analysisRetry, shell.activeDictionary(), { force: true });
      renderAnalysis(shell.activeDictionary());
      return;
    }
    const destinationButton = event.target.closest("[data-analysis-destination-page]");
    if (destinationButton) {
      shell.rememberProcessScroll();
      const analysisViewState = activeAnalysisViewState();
      const page = destinationButton.dataset.analysisDestinationPage || "overview";
      const requestedSubpage = destinationButton.dataset.analysisDestinationSubpage || "";
      analysisViewState.page = page;
      if (requestedSubpage && analysisSubpages(page).some(([subpage]) => subpage === requestedSubpage)) {
        analysisViewState.subpageByPage[page] = requestedSubpage;
      }
      renderAnalysis(shell.activeDictionary());
      shell.restoreProcessScroll();
      return;
    }
    const pageButton = event.target.closest("[data-analysis-page]");
    if (pageButton) {
      selectAnalysisPage(pageButton.dataset.analysisPage);
      return;
    }
    const subpageButton = event.target.closest("[data-analysis-subpage]");
    if (subpageButton) {
      shell.rememberProcessScroll();
      const analysisViewState = activeAnalysisViewState();
      analysisViewState.subpageByPage[analysisViewState.page] = subpageButton.dataset.analysisSubpage || "";
      renderAnalysis(shell.activeDictionary());
      shell.restoreProcessScroll();
      return;
    }
    const templateLink = event.target.closest("[data-morphology-template-table]");
    if (templateLink) {
      void shell.openTemplateTable(templateLink.dataset.morphologyTemplateTable);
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
    id: "analysis",
    init,
    render: (dictionary) => renderAnalysis(dictionary),
    renderLocale: (dictionary) => renderAnalysis(dictionary),
    onEntryDeleted: (dictionary) => renderAnalysis(dictionary),
    commands: {
      // A query finished loading for the current dictionary while this page is shown.
      queryLoaded(name) {
        const page = activeAnalysisPage();
        if (analysisQueryView(page, activeAnalysisSubpage(page)).query === name) {
          renderAnalysis(shell.activeDictionary());
        }
      },
      // The page scroll of the current analysis page and subpage, kept per dictionary.
      rememberScroll(top) {
        activeAnalysisViewState().scrollByRoute[analysisRouteKey()] = top;
      },
      rememberedScroll: () => activeAnalysisViewState().scrollByRoute[analysisRouteKey()] || 0,
      forgetViewState: forgetAnalysisViewState,
    },
  };
})();
