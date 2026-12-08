let state = {
  activeDictionaryId: "",
  selectedEntryId: "",
  selectedDictionaryConfigId: "",
  activeView: "editor",
  uiLanguage: "zh",
  uiTheme: "light",
  uiSkin: "classic",
  uiDensity: "auto",
  dictionaries: [],
};

// The pages still implemented in this file. Hooks only run after startup, so they may use
// anything declared below; nothing is read at registration. Except on the dictionary manager,
// the leave checks and form state only apply while a dictionary is active.
[
  {
    id: "editor",
    render(dictionary, options) {
      renderPartFilter();
      renderEntries();
      if (!options.preserveEditorSurface) {
        renderDetail();
        renderLexicalNetwork();
      }
    },
    renderLocale() {
      renderPartFilterLocale();
      renderEntries({ allowQueryStart: false });
      renderDetail({ preserveEditorForm: true });
      renderLexicalNetwork();
    },
  },
  {
    id: "manager",
    render() {
      renderDictionaryManager();
      fillDictionaryForm(selectedDictionaryConfig());
    },
    renderLocale: () => renderDictionaryManager(),
    formIsDirty: () => dictionaryFormIsDirty(),
    confirmLeave() {
      return this.formIsDirty()
        ? confirmUnsavedChanges(t("unsavedDictionaryConfirm"), { save: () => saveDictionary({ preventDefault() {} }) })
        : true;
    },
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(elements.dictionaryForm, event),
  },
  {
    id: "settings",
    render: (dictionary) => fillSettingsForm(dictionary),
    renderLocale: () => setupMasonryLayout(elements.settingsForm, ".settings-section, .form-actions", 18),
    formIsDirty: () => Boolean(activeDictionary()) && settingsFormIsDirty(),
    confirmLeave() {
      return this.formIsDirty()
        ? confirmUnsavedChanges(t("unsavedSettingsConfirm"), { save: () => saveSettings({ preventDefault() {} }) })
        : true;
    },
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(elements.settingsForm, event),
  },
  {
    id: "docs",
    render: (dictionary) => renderLanguageDocs(dictionary),
    renderLocale: (dictionary) => renderLanguageDocs(dictionary),
    async confirmLeave() {
      if (!activeDictionary() || !docsFormIsDirty()) {
        return true;
      }
      if (dictionarySettings().docsAutoSave) {
        try {
          return await saveLanguageDocs(false);
        } catch (error) {
          console.error(error);
          return false;
        }
      }
      return confirmUnsavedChanges(t("unsavedDocsConfirm"), {
        save: () => saveLanguageDocs(false),
        discard: discardDocsDraft,
      });
    },
    handleSaveShortcut(event) {
      if (elements.docsPanel.hidden) {
        return false;
      }
      event.preventDefault();
      clearTimeout(docsSaveTimer);
      saveLanguageDocs(true).catch((error) => console.error(error));
      return true;
    },
    hasUnsavedChangesOnExit: (dictionary) => docsHasUnsavedChangesOnExit(dictionary),
    exitAutosave: (dictionary) => docsExitAutosave(dictionary),
  },
  {
    id: "corpus",
    render: (dictionary) => renderCorpus(dictionary),
    renderLocale: (dictionary) => renderCorpusLocale(dictionary),
    updateLayout: () => updateCorpusBrowserHeight(),
    confirmLeave: () => (activeDictionary() ? resolveCorpusDraft() : true),
    handleSaveShortcut(event) {
      if (elements.corpusPanel.hidden) {
        return false;
      }
      event.preventDefault();
      saveCorpus().catch((error) => console.error(error));
      return true;
    },
    hasUnsavedChangesOnExit: (dictionary) => corpusHasUnsavedChangesOnExit(dictionary),
    exitAutosave: (dictionary) => corpusExitAutosave(dictionary),
  },
  {
    // applyLocale() covers this page's text; refilling the form would drop unsaved input.
    id: "morphology-functions",
    render: (dictionary) => fillMorphologyFunctionsForm(dictionary),
    formIsDirty: () => Boolean(activeDictionary()) && morphologyFunctionsFormIsDirty(),
    confirmLeave() {
      return this.formIsDirty()
        ? confirmUnsavedChanges(t("unsavedMorphologyConfirm"), { save: () => saveMorphologyFunctions({ preventDefault() {} }) })
        : true;
    },
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(elements.morphologyFunctionsForm, event),
  },
  {
    id: "morphology-tables",
    render: (dictionary) => renderMorphologyTemplatePage(dictionary),
    renderLocale: (dictionary) => renderMorphologyTemplatePage(dictionary),
    onTagUsageLoaded: () => renderMorphologyTemplateDerived(),
    updateLayout: () => updateMorphologyTableListHeight(),
    confirmLeave: () => (activeDictionary() ? confirmLeaveMorphologyTemplates() : true),
    // Held or repeated presses and presses during a save are only kept from the browser.
    handleSaveShortcut(event) {
      if (elements.morphologyTablesPanel.hidden) {
        return false;
      }
      event.preventDefault();
      if (!event.repeat && !elements.morphologyTablesPanel.inert) {
        saveMorphologyTemplates().catch((error) => console.error(error));
      }
      return true;
    },
    hasUnsavedChangesOnExit: (dictionary) => morphologyTemplatesAreDirty(dictionary),
  },
  {
    id: "ipa",
    render(dictionary) {
      fillIpaForm(dictionary);
      renderIpaSandbox();
    },
    renderLocale: () => renderIpaSandbox(),
    formIsDirty: () => Boolean(activeDictionary()) && ipaFormIsDirty(),
    confirmLeave() {
      return this.formIsDirty()
        ? confirmUnsavedChanges(t("unsavedIpaConfirm"), { save: () => saveIpaSettings({ preventDefault() {} }) })
        : true;
    },
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(elements.ipaForm, event),
  },
  {
    id: "tags",
    render: (dictionary) => renderTagManager(dictionary),
    renderLocale: () => renderTagManagerZones(),
    onTagUsageLoaded: () => renderTagManagerZones(),
    // openTagManager() sets the highlight before switching; any later switch elsewhere clears it.
    onOtherPageShown() {
      tagManagerState.highlighted = new Set();
    },
  },
  {
    id: "analysis",
    render: (dictionary) => renderAnalysis(dictionary),
    renderLocale: (dictionary) => renderAnalysis(dictionary),
  },
  {
    id: "quality",
    render: (dictionary) => renderQuality(dictionary),
    renderLocale: (dictionary) => renderQuality(dictionary),
  },
].forEach((page) => appPages.register(page));

let backendAvailable = true;
let backendMessage = "";
let searchQuery = "";
const runtimeEntrySearchProfiles = new Map();
let entrySearchConfigOpen = false;
let entryFilterMenuOpen = false;
let skinPickerOpen = false;
const ENTRY_SEARCH_DEBOUNCE_MS = 250;
const ENTRY_QUERY_WINDOW_PAGE_SIZE = 200;
const ROOT_GROUP_QUERY_WINDOW_PAGE_SIZE = 100;
const QUERY_WINDOW_MAX_LOADED_PAGES = 5;
let entrySearchDebounceTimer = 0;
let entrySort = "lemmaAsc";
let toastTimer = null;
let editorMode = "display";
let currentTheme = "light";
let themeChangePending = false;
let currentSkin = "classic";
let currentDensity = "auto";
let currentLanguage = "zh";
let loadedDictionaryIds = new Set();
const UI_PREFERENCES_STORAGE_KEY = "conlexicon:ui-preferences";
const shellState = {
  navCollapsed: false,
  wideNavCollapsed: false,
  navDrawerOpen: false,
  browserDrawerOpen: false,
};
let activeAppTooltipTarget = null;
const desktopNavMediaQuery = window.matchMedia("(min-width: 800px)");
const stackedCorpusMediaQuery = window.matchMedia("(max-width: 980px)");
const stackedIpaMediaQuery = window.matchMedia("(max-width: 980px)");
const dockedTagDisplayMediaQuery = window.matchMedia("(min-width: 1025px)");
const wideNavMediaQuery = window.matchMedia("(min-width: 1280px)");
// The "auto" density is compact in desktop windows up to 920px tall.
const compactDensityMediaQuery = window.matchMedia("(min-width: 800px) and (max-height: 920px)");
const glassReducedTransparencyMediaQuery = window.matchMedia("(prefers-reduced-transparency: reduce)");
const glassForcedColorsMediaQuery = window.matchMedia("(forced-colors: active)");
const SKIN_OPTIONS = [
  { id: "classic", labelKey: "classicSkin" },
  { id: "layered-glass", labelKey: "layeredGlassSkin" },
  { id: "liquid-glass", labelKey: "liquidGlassSkin" },
];
const DENSITY_OPTIONS = [
  { id: "auto", labelKey: "densityAuto" },
  { id: "compact", labelKey: "densityCompact" },
  { id: "comfortable", labelKey: "densityComfortable" },
];
const entryQueryModel = window.ConlexiconEntryQuery;
const ipaModel = window.ConlexiconIpa;
const IPA_STRESS_MARKER = ipaModel.IPA_STRESS_MARKER;
const DEFAULT_ENTRY_LIST_TAG_DISPLAY_LIMIT = 3;
const MIN_ENTRY_LIST_TAG_DISPLAY_LIMIT = 2;
const MAX_ENTRY_LIST_TAG_DISPLAY_LIMIT = 10;
const NO_PART_FILTER_VALUE = "__conlexicon_no_part__";
const tagModel = window.ConlexiconTags;
const morphologyModel = window.ConlexiconMorphology;
const entrySearchModel = window.ConlexiconEntrySearch;
const searchNormalizationModel = window.ConlexiconSearchNormalization;
const ENTRY_SEARCH_FIELD_KEYS = entrySearchModel.ENTRY_SEARCH_FIELD_KEYS;
const glossModel = window.ConlexiconGloss;
const sourceReferenceModel = window.ConlexiconSourceReferences;
const rootGroupLayout = window.ConlexiconRootGroupLayout;
const dictionaryDataModel = window.ConlexiconDictionaryData;
const {
  DEFAULT_ENTRY_SECTION_ORDER,
  DEFAULT_TOOL_NAV_ORDER,
  ensureEntityId,
  normalizeDefinition,
  normalizeDictionarySettings,
  normalizeDocs,
  normalizeEditPageSwitchAction,
  normalizeEntrySectionOrder,
  normalizeGlossFontFamily,
  normalizeGlossFontSize,
  normalizeGlossStyles,
  normalizeNewEntryButtonAction,
  normalizeToolNavOrder,
  normalizeUiDensity,
  normalizeUiLanguage,
  normalizeUiSkin,
  normalizeUiTheme,
  uid,
} = dictionaryDataModel;
const sourceInputReferences = new WeakMap();
const QueryPageCache = window.ConlexiconQueryPageCache.QueryPageCache;
const queryPageCache = new QueryPageCache({
  maxEntries: 4,
  maxBytes: 16 * 1024 * 1024,
});
const entryDetailCache = new QueryPageCache({
  maxEntries: 12,
  maxBytes: 12 * 1024 * 1024,
});
const liquidGlassOpticalEngine = window.ConlexiconLiquidGlassEngine?.createEngine({
  workerUrl: "lib/liquid-glass-map-worker.js",
  maxBytes: 32 * 1024 * 1024,
  // The product keeps baked highlights only; refraction stays in the Lab.
  refraction: false,
}) || null;
if (liquidGlassOpticalEngine) {
  window.ConlexiconLiquidGlassRuntime = liquidGlassOpticalEngine;
}
const entryFilterFactsByDictionaryVersion = new Map();
const entryFilterFactsInFlight = new Map();
let docsViewMode = "split";
let docsSaveTimer = null;
let docsSavePromise = null;
let docsSaveRequested = false;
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
let docsDraftState = null;
let confirmDialogResolver = null;
let confirmDialogLayer = null;
// The open right-side drawers (tag display, morphology tables) and their overlay layers.
const sideDrawerLayers = new Map();
let infoDialogLayer = null;
let infoDialogReturnFocus = null;
let confirmDialogResults = { cancel: false, alternate: false, accept: true };
// Set while the confirmation shows a text field (appTextPrompt).
let confirmDialogPrompt = null;
const viewScrollMemory = {
  docsPage: 0,
  docsEditor: 0,
  docsPreview: 0,
  analysisPage: 0,
};
const sourceCompletionControllers = new WeakMap();
const SOURCE_COMPLETION_DEBOUNCE_MS = 100;
const SOURCE_COMPLETION_LOADING_DELAY_MS = 200;
let lastPointerPosition = "";
let networkEntryId = "";
// Set while the lexical network is open.
let networkLayer = null;
let networkPreviousFocusId = "";
let networkLayoutFrame = 0;
const networkNodeElements = new Map();
const networkEdgeElements = new Map();
let networkScene = {
  focusEntryId: "",
  nodes: new Map(),
  edges: new Map(),
  positions: new Map(),
};
let partialEditSection = "";
let partialEditHost = null;
let rootMode = false;
let rootExpansionMode = "manual";
// Root groups the user toggled against the mode: expanded by hand, or collapsed
// under "expand all". A value records where the group sits in the query it was
// last loaded in (null until then), so a window that is no longer loaded can
// still be sized (recordRootToggledGroups).
const rootToggledGroups = new Map();
let rootNavigationContextId = "";
let entryDraft = null;
// Summaries for sources prefilled into an unsaved draft, which has no relation DTO yet.
const entryDraftSourceSummaries = new WeakMap();
const sourceCreationContexts = new WeakMap();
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
const defaultQualityViewState = {
  subpage: "issues",
  subpageBySource: {},
  scrollBySubpage: {},
};
const analysisViewStates = new Map();
const qualityViewStates = new Map();
const corpusViewStates = new Map();
let corpusDraftState = null;
let activeFilter = null;
let entryQueryState = {
  key: "",
  status: "idle",
  items: [],
  pageInfo: null,
  searchSummary: null,
  error: null,
  requestId: 0,
  pages: [],
  visiblePageIndexes: new Set(),
  windowCursor: "",
  updateToken: 0,
};
let tagManagerState = {
  query: "",
  adding: false,
  addError: "",
  focusAdd: false,
  activeTags: { part: "", general: "" },
  highlighted: new Set(),
  pendingReveal: "",
  view: "list",
};
let tagManagerRenderedSignature = "";
let tagManagerChangeQueue = Promise.resolve();
let tagDragState = null;
// The registry with usage counts. The filter menu's parts and the tag manager
// read the same rows.
let tagUsageState = {
  key: "",
  status: "idle",
  rows: [],
  requestId: 0,
};
let rootGroupsQueryState = {
  key: "",
  status: "idle",
  groups: [],
  pageInfo: null,
  searchSummary: null,
  error: null,
  requestId: 0,
  pages: [],
  visiblePageIndexes: new Set(),
  windowCursor: "",
  updateToken: 0,
};
const rootGroupDerivedStates = new Map();
let selectedEntryDetailState = {
  dictionaryId: "",
  entryId: "",
  status: "idle",
  entry: null,
  staleEntry: null,
  error: null,
  requestId: 0,
};
let selectedEntryDetailLoadPromise = null;
const entryRelationsCache = new Map();
const ENTRY_RELATIONS_CACHE_MAX = 24;
const QUALITY_SOURCE = Object.freeze({ type: "dictionaryQuality", version: 1, options: {} });
const QUALITY_SEVERITY_SUBPAGES = Object.freeze(["high", "medium", "low"]);
const QUALITY_MODULE_SUBPAGES = Object.freeze(["lemma", "tags", "ipa", "network", "other"]);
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
let analysisTagSetRenderState = {
  key: "",
  visibleCount: 100,
};
let analysisPartSetRenderState = {
  key: "",
  visibleCount: 100,
};
let analysisFilterCounter = 0;
const analysisFilterRegistry = new Map();
let entryCardScrollRequestId = 0;
let pendingEntryCardScroll = null;
let listSidebarHeightFrame = 0;
let listSidebarLayoutRefreshFrame = 0;
let listSidebarLayoutRefreshUntil = 0;
let activeEntryContextMenu = null;
// Estimated entry card heights per density; measured cards replace them.
// The compact card is about 91px with a one-line definition (styles.css
// "Compact density"); both keep the comfortable estimate's ~10% margin.
const ENTRY_CARD_ESTIMATED_HEIGHT = { comfortable: 145, compact: 100 };
// The viewer's density preference resolved to the body attribute's value.
function resolvedUiDensity() {
  if (currentDensity === "auto") {
    return compactDensityMediaQuery.matches ? "compact" : "comfortable";
  }
  return currentDensity;
}
function entryCardEstimatedHeight() {
  return ENTRY_CARD_ESTIMATED_HEIGHT[resolvedUiDensity()];
}
// Sets body[data-density] (styles.css) and the matching card estimate;
// measured sizes were taken at the old density, so they are dropped.
function applyUiDensity() {
  document.body.dataset.density = resolvedUiDensity();
  const estimate = entryCardEstimatedHeight();
  if (entryVirtualList.estimatedItemHeight === estimate) {
    return false;
  }
  entryVirtualList.estimatedItemHeight = estimate;
  entryVirtualList.sizes.clear();
  return true;
}
function syncUiDensity() {
  if (!applyUiDensity()) {
    return;
  }
  renderEntryListContent({ allowQueryStart: false });
  scheduleListSidebarLayoutRefresh();
}
const entryVirtualList = createVirtualListState(entryCardEstimatedHeight());
// The entry list's navigator replaces its native scrollbar. Root mode has the
// thumb alone for now, positioned by estimated row heights.
let entryListNavigator = null;
let entryListNavigatorHoldsLoads = false;
let entryListNavigatorLayout = { items: null, rows: [], total: 0 };
// Segments for the navigator's ticks and bubble, per entry query (key).
let entryListOverview = { key: "", status: "idle", data: null, labeled: null, signature: "" };
// A tick press waiting for its window to load: { index, queryKey }.
let entryListPendingJump = null;
// Corpus rows have fixed heights in styles.css (item card 44px, group header
// 32px, each plus the row's 2px gap), so these estimates are exact.
const CORPUS_ITEM_ROW_HEIGHT = 46;
const CORPUS_GROUP_ROW_HEIGHT = 34;
const corpusVirtualList = createVirtualListState(CORPUS_ITEM_ROW_HEIGHT);
const CORPUS_PAGE_SIZE = 100;
const masonryLayouts = new WeakMap();
const VIRTUAL_LIST_RESIZE_EPSILON = 0.5;
const VIRTUAL_LIST_RENDER_THROTTLE_MS = 50;
const VIRTUAL_LIST_HEIGHT_CACHE_WIDTH_BUCKET = 24;
const VIRTUAL_LIST_HEIGHT_CACHE_LIMIT = 50000;
const STALE_CONTENT_UPDATE_DELAY_MS = 200;
const ANALYSIS_OVERVIEW_QUERY_WIDGETS = [
  { id: "lexicon", type: "lexiconSummary" },
  { id: "coverage", type: "coverageBreakdown" },
  { id: "parts", type: "partDistribution" },
  { id: "activity", type: "activityPreview", limit: 5 },
];
const ANALYSIS_TAG_QUERY_WIDGETS = [
  { id: "parts", type: "partDistribution" },
  { id: "partSets", type: "partSetDistribution" },
  { id: "tags", type: "tagFrequency" },
  { id: "tagSets", type: "tagSetDistribution" },
];
const ANALYSIS_ORTHOGRAPHY_QUERY_WIDGETS = [
  { id: "orthography", type: "orthographyDistribution" },
];
let staleContentUpdateSequence = 0;
let entryListHasSettledContent = false;
let entryDetailHasSettledContent = false;
const staleContentUpdates = {
  list: { token: 0, timer: 0, pending: false, hasStaleContent: false, showing: false },
  detail: { token: 0, timer: 0, pending: false, hasStaleContent: false, showing: false },
};

const i18n = {
  zh: {
    appTitle: "构典",
    toolNavigation: "工具导航",
    collapseNavigation: "收起工具导航",
    expandNavigation: "展开工具导航",
    openToolNavigation: "打开工具导航",
    closeToolNavigation: "关闭工具导航",
    entryBrowser: "词条列表",
    entryDetail: "词条详情",
    partFilterLabel: "词性条件",
    filter: "筛选",
    filterEntries: "筛选词条",
    filterAny: "不限",
    resetFilter: "重置",
    applyFilter: "应用",
    clearFilter: "清除筛选",
    entrySortLabel: "词条排序",
    openEntryList: "打开词条列表",
    closeEntryList: "关闭词条列表",
    focusCurrentEntryInList: "在词条列表中定位当前词条",
    currentEntryNotInList: "当前词条不在列表结果中",
    entryEditor: "词条编辑",
    dictionaryConfig: "词典配置",
    docsModeLabel: "文档模式",
    current: "当前",
    ipaConfig: "IPA",
    analysis: "数据分析",
    qualityCheck: "质量检查",
    languageDocs: "语言文档",
    corpus: "语料库",
    morphologyFunctions: "形态函数",
    morphologyDisplay: "形态学",
    morphologyTables: "形态表格",
    morphologyFunctionObjects: "函数识别对象",
    morphologyFunctionObjectsHelp: "为 leftV/rightV 配置它们会识别的对象。函数被规则使用时必须先配置；函数会先找到最近的已配置对象，再判断它是否属于括号中的候选项。多个对象用逗号分隔。",
    morphologyLeftVObjects: "leftV 识别对象",
    morphologyRightVObjects: "rightV 识别对象",
    invalidMorphologyFunctionObjects: "形态配置中存在未配置的函数对象",
    morphologyTableNote: "形态表备注",
    morphologyTablesInfoTitle: "形态表格说明",
    morphologyTablesInfo: "查看形态表格说明",
    morphologyRuleMatchingHelp: "同一行的条件要全部满足，任一行成立就匹配。",
    morphologySlotAssignmentHelp: "不同槽位分别匹配，生效的表会叠加。同一槽位内，更具体的匹配行覆盖较宽泛的行。条件相同或互不包含的匹配行可以让多张表同时生效。",
    morphologySavedCountsHelp: "词条数基于已保存的配置。",
    morphologySyntaxTitle: "形态语法",
    corpusSyntaxTitle: "语料格式说明",
    corpusSyntaxInfo: "查看语料格式说明",
    morphologySyntaxIntro: "每个单元格最终输出一个字符串。普通字符会原样输出，{} 会引用当前词条的词形。系统会先展开所有 {} / {X = Y}，然后再执行 /.../ 条件判断。",
    morphologySyntaxLemma: "{}：直接引用词形。例如 {}-ka 会输出 lemma-ka。",
    morphologySyntaxReplace: "{X = Y}：引用词形并把第一个 X 替换为 Y，等同于 {X[1] = Y}。{X[n] = Y} 替换从左到右第 n 个 X；{X[-n] = Y} 替换从右到左第 n 个 X；{X[*] = Y} 替换所有 X。多条规则都只在原始词形上定位，不会使用其他规则生成后的结果。",
    morphologySyntaxCondition: "/条件 = 输出; 条件 = 输出; else = 输出/：从左到右判断，命中第一条后输出对应内容。",
    morphologySyntaxContext: "leftV(a,o,u) 检测当前位置左侧最近的已配置对象；rightV(e,i,ö,ü) 检测右侧最近的已配置对象。left(a,o,u)(n) / right(a,o,u)(n) 检测左侧或右侧第 n 个字符，n 只能填入正整数。当第二个括号留空时，默认 n = 1。由于引用会先展开，左侧使用已经生成的展开结果，右侧使用后续展开结果的预览。",
    morphologySyntaxElse: "else 可以留空，留空表示不插入任何内容。调试时可写 else = ! 来标记未命中规则。",
    morphologySyntaxSpacing: "等号和逗号周围的空格会被忽略。替换目标两端空格也会被去掉。",
    morphologySyntaxExamples: "示例：{}/leftV(a,o,u) = lar; leftV(e,i,ö,ü) = ler; else = !/。前缀可写 /rightV(a,o,u) = ka; rightV(e,i,ö,ü) = ke; else = !/{}。字符检查可写 {}r/left(r) = a; left(n)(2) = b; else = !/。显式替换可写 {a[1] = e, a[-1] = o, n[*] = m}。",
    close: "关闭",
    expand: "展开",
    collapse: "收起",
    otherSettings: "其他设置",
    settings: "设置",
    darkMode: "暗黑模式",
    classicSkin: "经典皮肤",
    layeredGlassSkin: "层叠玻璃",
    liquidGlassSkin: "液态玻璃",
    appearanceCurrent: "外观，当前：{skin}，界面密度：{density}",
    quickNewEntryTooltip: "快速录入",
    quickEntryTitle: "快速录入",
    quickEntryKeyNext: "下一项",
    quickEntryKeyMove: "切换",
    quickEntryKeySuggest: "填入建议",
    quickEntryFullEdit: "完整编辑",
    quickEntrySubmit: "提交",
    quickEntryDefinitionLabel: "释义 {n}",
    quickEntryDefinitionTagsLabel: "释义 {n} 标签",
    quickEntryDefinitionTagsLocked: "清空所有释义标签后才能关闭",
    quickEntryRecentTitle: "最近创建",
    quickEntryRecentThisSession: "本次",
    quickEntryRecentEarlier: "更早",
    quickEntryRecentSessionCount: "本次 {count}",
    quickEntryRecentEmpty: "还没有词条",
    quickEntryRecentLoadFailed: "最近创建加载失败",
    quickEntryRecentRetry: "重试",
    quickEntryRecentAnnouncement: "已创建 {lemma}",
    quickEntryHintIpa: "Tab 填入自动 IPA",
    quickEntryHintTags: "Tab 沿用：{tags}",
    quickEntryHintRemoveDefinition: "Backspace 删除此行",
    quickEntryHintSubmit: "Ctrl+Enter 提交",
    quickEntryRequiredPlaceholder: "必填",
    quickEntryUnsaved: "快速录入中有未提交的草稿。",
    insertSymbol: "插入 {symbol}",
    backendOffline: "后端未连接",
    openViaServer: "请通过本地服务打开 Conlexicon",
    backendFileMessage: "当前是 file:// 页面，无法调用后端 API。",
    backendApiMessage: "无法连接后端 API。",
    backendHint: "启动后端后，请访问 http://localhost:4173/。",
    noDictionary: "还没有词典",
    openDictionaryManager: "打开词典管理",
    searchPlaceholder: "搜索词条",
    noPart: "无词性",
    rootMode: "词根模式",
    expandAll: "全部展开",
    collapseAll: "全部收起",
    activeFilterMode: "筛选",
    activeFilterFieldValue: "{label}: {value}",
    activeFilterRoots: "词根",
    activeFilterDerivedEntries: "衍生词",
    activeFilterQualityIssues: "质量问题",
    activeFilterHighQualityIssues: "高优先级质量问题",
    activeFilterMediumQualityIssues: "中优先级质量问题",
    activeFilterLowQualityIssues: "低优先级质量问题",
    activeFilterHasDefinitions: "有释义",
    activeFilterNoDefinitions: "无释义",
    activeFilterHasIpa: "有 IPA",
    activeFilterNoIpa: "无 IPA",
    activeFilterMorphologyAssigned: "已分配形态模板",
    activeFilterMorphologyUnassigned: "未分配形态模板",
    activeFilterMorphologyAuto: "自动形态模式",
    activeFilterMorphologyManual: "手动形态模式",
    activeFilterMorphologyTable: "形态表格",
    activeFilterMorphologyOverrides: "有形态覆写",
    activeFilterMorphologyActiveOverrides: "有活跃形态覆写",
    activeFilterMorphologyInactiveOverrides: "有休眠形态覆写",
    activeFilterMorphologyOverrideTable: "形态覆写表格",
    activeFilterMorphologyActiveOverrideTable: "活跃覆写表格",
    activeFilterMorphologyInactiveOverrideTable: "休眠覆写表格",
    activeFilterMultiSourceEntries: "多来源词条",
    activeFilterIsolatedRoots: "孤立词根",
    activeFilterHasExamples: "有例句",
    activeFilterNoExamples: "无例句",
    activeFilterHasNotes: "有备注",
    activeFilterNoNotes: "无备注",
    activeFilterHasSources: "有来源",
    activeFilterNoSources: "无来源",
    activeFilterAutoIpaMatches: "IPA 自动生成一致",
    activeFilterAutoIpaLooseMismatches: "IPA 自动生成不一致（宽松）",
    activeFilterAutoIpaStrictMismatches: "IPA 自动生成不一致（严格）",
    activeFilterWordFormIssues: "词形问题",
    activeFilterTagIssues: "标签问题",
    activeFilterIpaIssues: "IPA 问题",
    activeFilterEtymologyIssues: "词源网络问题",
    activeFilterOtherIssues: "其他问题",
    activeFilterPartOfSpeech: "词性",
    activeFilterTagCombination: "标签集合",
    activeFilterHasTags: "有标签词条",
    activeFilterNoTags: "无标签词条",
    activeFilterMultiTagEntries: "多标签词条",
    activeFilterMultiPartEntries: "多词性词条",
    activeFilterPartCombination: "词性组合",
    activeFilterInitialLetter: "首字母",
    activeFilterWordLength: "词长",
    activeFilterOrthographicCharacter: "正写法字符",
    activeFilterOrthographicBigram: "正写法双字符组合",
    activeFilterIpaUnit: "IPA 音位",
    activeFilterIpaInitial: "IPA 首音",
    activeFilterIpaFinal: "IPA 尾音",
    activeFilterSyllableCount: "音节数",
    activeFilterCreatedDate: "新增日期",
    activeFilterUpdatedDate: "编辑日期",
    refreshActiveFilter: "刷新筛选",
    retryActiveFilter: "重试筛选",
    cycleActiveFilter: "切换筛选条件",
    qualityFilterInfo: "查看质量筛选说明",
    qualityFilterInfoTitle: "质量筛选说明",
    qualityFilterInfoBody: "左侧的分类（窄屏时为页头的下拉框）只切换本页显示的问题。点“在词条列表查看”会按当前分类筛选词条，在词条列表里列出所有相关词条；词条卡片下方显示问题类型，悬浮可查看具体问题。在词条列表里，筛选栏的“切换筛选条件”按钮在当前分类所在的组内依次切换：按优先度为全部问题、高、中、低优先级，按检查模块为词形问题、标签问题、IPA、词源网络和其他问题，没有问题的分类会跳过。",
    viewQualityEntries: "在词条列表查看",
    sortLemmaAsc: "首字母正序",
    sortLemmaDesc: "首字母倒序",
    sortUpdatedAsc: "编辑时间正序",
    sortUpdatedDesc: "编辑时间倒序",
    sortCreatedAsc: "创建时间正序",
    sortCreatedDesc: "创建时间倒序",
    sortGroupKey: "排序依据",
    sortGroupOrder: "顺序",
    sortKeyLemma: "词形",
    sortKeyUpdated: "编辑时间",
    sortKeyUpdatedShort: "编辑时间",
    sortKeyCreated: "创建时间",
    sortAToZ: "A → Z",
    sortZToA: "Z → A",
    sortNewestFirst: "最新在前",
    sortOldestFirst: "最早在前",
    sortNewestFirstShort: "最新在前",
    sortOldestFirstShort: "最早在前",
    editEntry: "编辑词条",
    entryContextMenu: "词条操作",
    createDerivedEntry: "新建衍生条目",
    partialEditing: "编辑中",
    basicInfo: "基本信息",
    definitions: "释义",
    etymology: "词源",
    entryNotes: "词条备注",
    displayNotes: "备注",
    delete: "删除",
    deleteEntry: "删除词条",
    lemma: "词形",
    pronunciation: "发音",
    autoIpa: "自动 IPA",
    tagsLabel: "标签",
    tagsHelp: "用逗号或顿号分隔。词性也写在这里。",
    addDefinition: "添加释义",
    sourceEntry: "来源词条",
    sourceReferenceHint: "选择候选以连接词条；纯文本保留在输入框，以逗号或顿号分隔。拖动卡片排序，或聚焦卡片后按 Alt+方向键。",
    sourceReferenceHintShort: "选择候选以连接词条，纯文本用逗号或顿号分隔。",
    sourceCandidatesLoading: "正在查找…",
    sourceCandidatesMore: "共 {total} 项，继续输入以缩小范围",
    sourceCandidatesFailed: "候选加载失败",
    sourceCandidatesRetry: "重试",
    removeSource: "移除此来源",
    duplicateSourceTarget: "已引用该词条，不能重复添加。",
    selfSourceReference: "词条不能将自己作为来源。请移除此引用后保存。",
    sourceBindingConflict: "原来源已变化或已删除，未创建词条。请返回原词条后重新发起。",
    addSource: "输入或搜索来源",
    etymologyDescription: "说明",
    corpusRendering: "Gloss 样式",
    glossFontFamily: "渲染字体",
    glossFontSize: "渲染字号",
    glossStyleBold: "粗体",
    glossStyleItalic: "斜体",
    fontSerif: "衬线",
    fontSans: "无衬线",
    fontMono: "等宽",
    fontSizeSmall: "小",
    fontSizeMedium: "中",
    fontSizeLarge: "大",
    glossShownAsSource: "按原文显示：{reason}",
    glossIssueDuplicateLevel: "第 {line} 行重复了 {level}",
    glossIssueStrayLine: "第 {line} 行的文字在 // 之后，不属于任何层",
    searchSettings: "搜索",
    searchDisplay: "显示",
    save: "保存",
    searchFields: "搜索字段",
    defaultSearchFields: "默认搜索字段",
    searchDefaultsHelp: "设置当前词典在新会话中使用的默认搜索字段和匹配方式。列表控制栏中的调整仅在本次运行期间生效。",
    clearSearch: "清空搜索",
    currentSearchSettings: "当前搜索设置",
    searchFieldMatchCount: "{count} 个命中词条",
    searchFieldMatchLoading: "正在统计命中词条",
    searchFieldMatchUnavailable: "暂无当前搜索统计",
    restoreSearchDefaults: "恢复词典默认值",
    restoreDefaultOrder: "恢复默认顺序",
    searchSettingsSummary: "搜索范围：{fields}；{matching}",
    searchSettingsAllFields: "全部字段",
    searchSettingsFieldCount: "{count} 个字段",
    searchSettingsMixedMatching: "混合匹配",
    searchSettingsFuzzyMatching: "模糊匹配",
    searchSettingsStrictMatching: "严格匹配",
    searchField: "字段",
    searchFieldEnabled: "参与搜索",
    searchFieldFuzzy: "模糊匹配",
    searchFieldLemma: "词形",
    searchFieldPronunciation: "IPA",
    searchFieldTags: "标签",
    searchFieldDefinitions: "释义",
    searchFieldExamples: "例句",
    searchFieldNotes: "备注",
    searchFieldEtymology: "词源",
    searchFieldMorphology: "形态学",
    searchFieldMorphologyHelp: "形态字段由规则动态生成，启用搜索可能明显增加大型词典的搜索耗时。",
    searchNormalization: "搜索规范化",
    searchNfcHelp: "将等价的 Unicode 组合形式统一为 NFC",
    searchCaseFoldingHelp: "忽略 Unicode 字符的大小写差异",
    searchCustomRules: "自定义等价规则",
    searchCustomRulesHelp: "将每行变体统一匹配为一个标准形式。规则按最长变体优先，且不会递归套用。",
    searchCanonical: "标准形式",
    searchVariants: "等价变体（每行一个）",
    addSearchNormalizationRule: "添加规则",
    removeSearchNormalizationRule: "删除规则",
    searchNormalizationInvalidRule: "自定义搜索规则无效。",
    searchNormalizationEmptyCanonical: "请填写规则的标准形式。",
    searchNormalizationEmptyVariants: "请至少填写一个等价变体。",
    searchNormalizationConflictingVariant: "同一个等价变体不能对应多个标准形式。",
    etymologyAutocomplete: "词源自动补全",
    sourceFuzzyHelp: "在词源来源补全中启用模糊匹配",
    searchFieldRequired: "请至少启用一个搜索字段。",
    searchHighlightHelp: "搜索时高亮显示匹配结果",
    switchEntrySettings: "切换词条",
    editEntrySettings: "编辑词条",
    savePartialOnSwitch: "切换页面时处理局部编辑",
    saveFullOnSwitch: "切换页面时处理完整编辑",
    editSwitchSave: "保存",
    editSwitchDiscard: "放弃更改",
    editSwitchPrompt: "弹窗提示",
    partialEditSwitchPrompt: "当前局部编辑尚未处理。请选择保存更改、放弃更改，或取消当前操作。",
    fullEditSwitchPrompt: "当前完整编辑尚未处理。请选择保存更改、放弃更改，或取消当前操作。",
    autoSaveSettings: "自动保存",
    corpusAutoSave: "语料库自动保存",
    docsAutoSave: "语言文档自动保存",
    allowEmptyPronunciation: "允许发音留空时保存",
    allowEmptyTags: "允许标签留空时保存",
    allowEmptyDefinitions: "允许释义留空时保存",
    requiredPronunciation: "请填写发音",
    requiredTags: "请填写至少一个标签",
    requiredDefinition: "请填写至少一条释义",
    unsavedSettingsConfirm: "其他设置中有未保存的更改。请选择保存、放弃更改，或取消当前操作。",
    unsavedIpaConfirm: "IPA 设置中有未保存的更改。请选择保存、放弃更改，或取消当前操作。",
    unsavedDictionaryConfirm: "词典设置中有未保存的更改。请选择保存、放弃更改，或取消当前操作。",
    unsavedMorphologyConfirm: "自动形态学中有未保存的更改。请选择保存、放弃更改，或取消当前操作。",
    unsavedMorphologyTablesConfirm: "形态表格中有未保存的更改。请选择保存、放弃更改，或取消当前操作。",
    unsavedCorpusConfirm: "当前语料有未保存的更改。请选择保存、放弃更改，或取消当前操作。",
    unsavedDocsConfirm: "语言文档中有未保存的更改。请选择保存、放弃更改，或取消当前操作。",
    tags: "标签",
    rootModeNeedsNoFilter: "清除筛选后可用",
    entryListTagDisplayLimitHelp: "设为 n 时，超过 n 个标签会显示前 n-1 个和省略号。默认为 3。",
    entryListTagDisplayLimitInvalid: "词条列表标签显示上限必须是 2 到 10 之间的整数。",
    tagTooltipRawTag: "原始标签",
    tagTooltipDisplayReplacement: "显示替换",
    tagManager: "标签",
    tagManagerSearch: "搜索标签",
    tagManagerViewLabel: "标签视图",
    tagManagerViewList: "列表",
    tagManagerViewCompact: "压缩",
    tagManagerViewEntries: "查看 {count} 个词条",
    tagManagerAdd: "添加标签",
    tagManagerAddPlaceholder: "新标签",
    tagManagerAddSeparator: "标签不能包含逗号或顿号。",
    tagManagerDisplay: "显示",
    tagManagerDisplayOptions: "显示选项",
    tagManagerSummary: "共 {count} 个标签 · {unused} 个未使用",
    tagManagerPartZone: "词性",
    tagManagerPartZoneHelp: "放在这里的标签会被识别为词性。",
    tagManagerPartZoneEmpty: "拖到这里设为词性",
    tagManagerGeneralZone: "普通标签",
    tagManagerGeneralZoneHelp: "新出现的标签会添加到末尾。",
    tagManagerGeneralZoneEmpty: "还没有普通标签",
    tagManagerNoMatch: "没有匹配的标签",
    tagManagerLoadFailed: "无法加载标签。",
    tagManagerDrag: "拖动调整顺序",
    tagManagerDragDisabled: "搜索时不能拖动",
    tagManagerLabelFor: "{tag} 的显示名",
    tagManagerCountFor: "查看使用 {tag} 的 {count} 个词条",
    tagManagerMoreFor: "{tag} 的更多操作",
    tagManagerRed: "红色",
    tagManagerSameDisplay: "与标签「{tag}」显示相同",
    tagManagerMoveTop: "移到顶部",
    tagManagerMoveBottom: "移到底部",
    tagManagerMoveToParts: "设为词性",
    tagManagerMoveOutOfParts: "移出词性",
    tagManagerDeleteInUse: "有词条在使用这个标签，不能删除。",
    tagManagerDeleteTitle: "删除标签",
    tagManagerDeleteConfirm: "确定从登记表删除标签「{tag}」吗？",
    tagManagerViewInManager: "在标签管理中查看",
    tagDisplayGroupInput: "标签输入",
    tagDisplayGroupList: "词条列表",
    tagDisplayGroupFilter: "筛选菜单",
    tagDisplayGroupHover: "词条悬浮卡片",
    tagDisplayLimit: "标签显示上限",
    tagDisplayIncludeParts: "标签行包含词性",
    tagDisplayFiltering: "点击标签时筛选",
    tagDisplayRawTags: "标签行显示原始标签",
    tagDisplayRawParts: "词性文本显示原始标签",
    tagDisplayRaw: "显示原始标签",
    tagListSeparator: "分隔符",
    tagListSeparatorHelp: "选择各标签输入框显示多个标签时使用的分隔符。无论选择哪项，输入时均可使用半角逗号、全角逗号或顿号。",
    tagListSeparatorCommaSpace: "半角逗号和空格（n, v）",
    tagListSeparatorFullwidthComma: "全角逗号（n，v）",
    tagListSeparatorIdeographicComma: "顿号（n、v）",
    tagWithSource: "{tag}（{source}）",
    tagStateDefinition: "来自释义",
    tagStateRepeatsDefinition: "与释义重复",
    tagStateRepeatsEntry: "与词条重复",
    tagStateMixedPart: "词性层级混用",
    displaySettings: "显示",
    emptyEntrySections: "空栏目",
    showEmptyEntrySections: "在词条浏览界面显示空栏目",
    entrySectionOrder: "词条栏目排序",
    entrySectionOrderHelp: "拖动卡片，或聚焦卡片后按 Alt+↑/↓，以调整词条详情和完整编辑中栏目顺序。衍生词只在有内容时显示，且不可在完整编辑中修改。",
    ipaKeyboardSettings: "IPA 虚拟键盘",
    ipaKeyboardSymbols: "键盘符号",
    ipaKeyboardHelp: "以空格、逗号或换行分隔。",
    toolNavigationOrder: "工具导航排序",
    toolNavigationOrderHelp: "拖动卡片，或聚焦卡片后按 Alt+↑/↓，来调整左侧导航栏顺序。该顺序保存到当前词典文件中。",
    cancel: "取消",
    confirm: "确认",
    confirmTitle: "确认操作",
    saveEntry: "保存词条",
    dictionaryManagerEyebrow: "多个词典",
    dictionaryManager: "词典管理",
    newDictionary: "新建词典",
    managerNeedsBackend: "词典管理需要本地后端",
    deleteDictionary: "删除词典",
    name: "名称",
    language: "语言",
    description: "描述",
    exportJson: "导出 JSON",
    importJson: "导入 JSON",
    saveConfig: "保存配置",
    unnamedDictionary: "未命名词典",
    entries: "个词条",
    roots: "个词根",
    noEntries: "还没有词条",
    noEntriesBody: "新建的词条会显示在这里。",
    noMatch: "没有匹配的词条",
    noMatchBody: "可以新建词条，或调整搜索与筛选条件。",
    entryResultsTruncated: "当前仅加载 {loaded} / {total} 个词条",
    rootGroupsTruncated: "当前仅加载 {loaded} / {total} 个词根组",
    noDescription: "暂无描述",
    config: "配置",
    setCurrent: "设为当前",
    new: "新建",
    edit: "编辑",
    entry: "词条",
    meaning: "释义",
    example: "例句",
    definitionNote: "释义备注",
    definitionTags: "释义标签",
    removeDefinition: "删除释义",
    none: "无",
    requiredEntry: "请填写词形",
    missingDefinition: "尚未填写释义",
    savedEntry: "词条已保存",
    noChangesToSave: "没有需要保存的更改",
    derivedEntryDraft: "已创建衍生词草稿",
    deletedEntry: "词条已删除",
    createDictionaryFirstToast: "请先创建词典",
    saveFailed: "保存失败",
    deleteConfirmEntry: "删除词条",
    deleteConfirmDictionary: "删除词典",
    andItsEntries: "及其中",
    switchToolPlanned: "该功能入口已预留，后续实装",
    dictionarySaved: "词典配置已保存",
    dictionaryCreated: "词典已创建",
    dictionaryDeleted: "词典已删除",
    dictionarySaveFailed: "保存词典失败",
    dictionaryDeleteFailed: "删除词典失败",
    dictionarySwitchFailed: "切换词典失败",
    switchedTo: "已切换到",
    imported: "数据已导入",
    importFailed: "无法读取这个 JSON 文件",
    languageSaveFailed: "界面语言保存失败",
    themeSaveFailed: "界面主题保存失败",
    skinSaveFailed: "界面皮肤保存失败",
    densityGroup: "界面密度",
    skinGroup: "皮肤",
    appearance: "外观",
    densityAuto: "自动（随窗口高度）",
    densityCompact: "紧凑",
    densityComfortable: "舒适",
    densitySaveFailed: "界面密度保存失败",
    apiErrorRequestBodyTooLarge: "保存内容过大",
    apiErrorInvalidJsonBody: "请求内容不是有效 JSON",
    apiErrorInvalidUiLanguage: "界面语言值无效",
    apiErrorInvalidUiTheme: "界面主题值无效",
    apiErrorInvalidUiSkin: "界面皮肤值无效",
    apiErrorInvalidImportPayload: "导入文件格式无效",
    apiErrorInvalidDictionaryId: "词典 ID 格式无效",
    apiErrorDictionaryNotFound: "词典不存在或已被删除",
    apiErrorDictionaryIdExists: "词典 ID 已存在，需要确认覆盖",
    apiErrorDuplicateEntityIds: "词典中存在重复 ID",
    apiErrorDuplicateEntityIdsScoped: "当前保存范围存在重复 ID",
    apiErrorInvalidTagRegistry: "文件中的标签登记表无效",
    apiErrorInvalidEntryPayload: "词条保存请求格式无效",
    apiErrorInvalidEntryUpdatesPayload: "批量词条更新格式无效",
    apiErrorEntryNotFound: "词条不存在或已被删除",
    apiErrorInvalidSettingsPayload: "设置保存请求格式无效",
    apiErrorInvalidDocsPayload: "语言文档保存请求格式无效",
    apiErrorInvalidCorpusPayload: "语料保存请求格式无效",
    openEntry: "打开词条",
    loading: "正在加载",
    openCorpusItem: "打开语料",
    unlinkExample: "解除连接",
    writeNewExample: "写新例句",
    newExamplePlaceholder: "写下例句，保存词条时会存入语料库",
    removeNewExample: "移除这条新例句",
    exampleSearchPlaceholder: "搜索语料，空白时按 Tab 填入词形",
    exampleSearchLabel: "搜索要连接的语料",
    exampleAlreadyLinked: "已连接",
    noExampleMatches: "没有包含这段文字的语料",
    apiErrorCorpusItemNotFound: "这条语料已不存在",
    apiErrorCorpusItemLinked: "这条语料仍被释义连接",
    apiErrorCorpusLinkNotFound: "这个连接已不存在",
    apiErrorInvalidCorpusMove: "无法移到这个位置",
    apiErrorInvalidCorpusGroupRename: "分组名称无效",
    apiErrorCorpusGroupNotFound: "分组已不存在",
    apiErrorCorpusGroupRenameConflict: "目标分组刚有变化，请重新确认",
    apiErrorInvalidCorpusQuery: "语料查询参数无效",
    apiErrorInvalidExampleReference: "导入文件中的例句指向不存在的语料",
    apiErrorInvalidMorphologyPayload: "形态学保存请求格式无效",
    apiErrorInvalidEntryMorphology: "词条的形态配置无效",
    apiErrorInvalidMorphologySlot: "形态槽位无效",
    apiErrorInvalidMorphologyMatchRule: "形态匹配规则无效",
    apiErrorInvalidMorphologyShape: "形态表的行列无效",
    apiErrorInvalidMorphologyInheritance: "形态表的继承设置无效",
    apiErrorMorphologyCoordinatesChanged: "这张表已更新。请重新载入词典后再迁移。",
    apiErrorInvalidMorphologyCell: "形态表格的单元格无效",
    apiErrorInvalidMorphologyOverride: "形态覆写无效",
    apiErrorMorphologyReferencesInUse: "删除会移除词条中的形态配置或覆写",
    apiErrorMorphologyTableHasChildren: "此表仍被其他形态表继承",
    apiErrorIncompatibleSqliteSchema: "请用旧版导出词典 JSON，再导入新库",
    apiErrorInvalidIpaSettingsPayload: "IPA 设置保存请求格式无效",
    apiErrorUnsupportedEntryPatchFields: "批量词条更新包含不支持的字段",
    apiErrorEntryPatchTagsInvalid: "批量标签更新格式无效",
    apiErrorEntryPatchPronunciationInvalid: "批量 IPA 更新格式无效",
    apiErrorSystemFilePermission: "文件权限不足，无法写入",
    apiErrorSystemDiskFull: "磁盘空间不足，无法保存",
    apiErrorSystemFileBusy: "文件正被占用，无法保存",
    apiErrorSystemFileMissing: "目标文件不存在或已被移动",
    apiErrorSystemJsonParse: "本地数据损坏或无法解析",
    apiErrorNetwork: "无法连接到本地服务",
    apiErrorUnknown: "发生未知错误",
    importOverwriteTitle: "词典 ID 已存在",
    importOverwriteMessage: "词典 ID“{id}”已经存在。导入“{name}”将覆盖现有词典及其全部数据。",
    importAndOverwrite: "导入并覆盖",
    importInvalidIdTitle: "词典 ID 格式无效",
    importInvalidIdMessage: "词典 ID“{id}”格式无效。是否作为新词典导入并重新生成 ID？",
    importAndRegenerateId: "重新生成 ID 并导入",
    updatedAt: "修订日期",
    source: "来源",
    derivedEntries: "衍生",
    mappingRules: "映射规则",
    addMapping: "添加映射",
    ipaMappingHelpTitle: "映射规则说明",
    ipaMappingHelpInfo: "查看映射规则说明",
    ipaMappingHelpBody: "匹配顺序：从词形左侧开始，优先使用输入最长的规则；输入相同时，带前后条件的规则优先；都带条件时才按列表顺序。已匹配的字符不会再参与匹配，没有规则匹配的字符原样保留。\n\n读取范围：输入与前后条件始终只读取原始词形，生成结果不会被后续规则再次读取。\n\n前后条件：支持正则表达式，内容紧贴规则位置匹配。例如 a|b 或 [ab] 表示 a 或 b，(?!a) 表示后面不是 a；前接条件写 ^ 表示词形开头，后接条件写 $ 表示词形结尾。前后条件都填写时必须同时满足。正则写错时按普通文字匹配。\n\n重音写法：在规则输出中写入 ˈ，或让输出以 ' 开头，可把对应音节标为重读，并覆盖默认重音。只有规则的输出才算：词形里直接写的 ˈ 不算，不在开头的 ' 是普通字符，次重音 ˌ 不处理。\n\n重音位置：标记不影响音节切分，切分完成后 ˈ 写在目标音节开头。ˈ 永远标它后面那个字符所在的音节，这个字符可以不属于这条规则；后面没有字符时标最后一个音节。\n\n重音数量：一个词条只有一个重音，有多处标记时取第一处，含空格的词条也一样。开启“单音节词不标重音”后，单音节词条不标重音，规则里写的重音也会被忽略。",
    syllableRules: "音节规则",
    ipaSyllableHelpTitle: "音节划分逻辑",
    ipaSyllableHelpInfo: "查看音节划分逻辑",
    ipaSyllableHelpBody: "自动 IPA 会先执行正写法映射。映射后的结果按空格分成词，每个词单独划分音节；空格本身就是词的边界，不再加音节分隔符。\n\n每个词会切成单位：多字符音位、多字符元音和连续的调字母始终作为一个单位参与后续判断。\n\n随后系统用元音音位寻找音节核心。两个元音核心之间的辅音串会被分配到相邻音节边界；其中最后一个调字母及它之前的内容都留给前一个音节，只有其后的辅音串继续往下判断。\n\n优先级为：按空格分词 → 多字符单位分词 → 寻找元音核心 → 调字母归前一音节 → 检查合法音节尾辅音簇 → 检查合法音节首辅音簇 → 默认中间切分。\n\n音节首辅音簇用于把匹配到的末段辅音串整体分给后一个音节；音节尾辅音簇用于把匹配到的前段辅音串整体留给前一个音节。若无法命中配置，就按默认逻辑把中间辅音串尽量居中切开。\n\n音节分隔符只影响输出显示，不改变内部识别单位。重音标注在音节划分之后执行，含空格的词条整体只算一个默认重音。\n\n填写方式：元音音位、音节首／尾辅音簇和多字符音位都用空格分隔；也可以输入逗号或顿号，离开输入框时会统一成空格。多字符音位是用多个字符书写、但算作一个音位的符号，例如 t͡s、t͡ɕʰ。多字符元音（例如 ə̃、ai）写进元音音位即可，不用再写进多字符音位。\n\n调字母不用登记：˥ ˦ ˧ ˨ ˩、左竖线形式 ꜒ ꜓ ꜔ ꜕ ꜖ 和带点形式 ꜈ ꜉ ꜊ ꜋ ꜌ ꜍ ꜎ ꜏ ꜐ ꜑ 都会自动识别。连续的调字母算一个单位，例如 ˥˧，IPA 分布也按一个单位统计；它们始终留在前一个音节。数字和上标数字不算调字母，需要先映射成调字母。",
    vowels: "元音音位",
    syllableSeparator: "音节分隔符",
    onsetClusters: "音节首辅音簇",
    codaClusters: "音节尾辅音簇",
    complexPhonemes: "多字符音位",
    defaultStressPosition: "默认重音位置",
    stressRules: "重音规则",
    defaultStressHelp: "整数。正数为正数第几音节，负数为倒数第几音节；0 表示不标默认重音。词更短时落在可达到的最远位置。",
    unstressMonosyllables: "单音节词不标重音",
    batchIpaAll: "重写全部发音",
    batchIpaMissing: "补全空发音",
    batchIpaAllConfirm: "将为当前词典所有有词形的词条重新生成发音，并覆盖已有发音。确定继续吗？",
    batchIpaMissingConfirm: "将为当前词典所有尚未填写发音且有词形的词条生成发音。确定继续吗？",
    batchIpaUnsavedSettingsConfirm: "当前 IPA 设置有未保存更改。请先保存设置后再批量生成。",
    saveAndGenerate: "保存并生成",
    batchIpaUpdated: "已更新发音",
    batchIpaNoMissing: "当前词典无发音为空的条目",
    ruleFrom: "输入",
    ruleTo: "输出",
    ruleBefore: "前接条件",
    ruleAfter: "后接条件",
    reorderIpaRule: "拖动或按 Alt+↑/↓ 调整规则顺序",
    removeRule: "删除规则",
    ipaSaved: "IPA 设置已保存",
    ipaGenerated: "已生成 IPA",
    ipaNeedsLemma: "请先填写词形",
    ipaDefaultStressInvalid: "默认重音必须是整数",
    ipaSandbox: "IPA 沙盒",
    ipaSandboxInput: "输入",
    ipaSandboxStepsToggle: "映射和音节划分",
    ipaSandboxMapped: "映射",
    ipaSandboxSyllables: "音节划分",
    ipaSandboxFinal: "最终输出",
    docsPreviewEmpty: "还没有文档内容",
    splitMode: "分栏",
    editMode: "编辑",
    previewMode: "查看",
    saveDocs: "保存文档",
    docsSaved: "文档已保存",
    saveCorpus: "保存语料",
    corpusSaved: "语料已保存",
    newCorpusItem: "新建语料",
    noCorpusItems: "还没有语料",
    noCorpusMatches: "没有匹配的语料",
    corpusItem: "语料",
    corpusItemName: "名称（可选）",
    corpusItemGroup: "分组（可选）",
    corpusItemContent: "内容",
    corpusItemLinks: "连接的释义",
    noCorpusItemLinks: "还没有释义连接这条语料。",
    corpusUngrouped: "未分组",
    corpusItemFallback: "空语料",
    corpusItemHasIssue: "有解析提示",
    corpusItemLinkCount: "{count} 个释义连接",
    deleteCorpusItem: "删除语料",
    copyExpex: "复制 ExPex",
    expexCopied: "已复制 ExPex",
    expexCopiedVerbatim: "这条语料有无法解析的部分，已按原文复制",
    expexNothingToCopy: "这条语料没有可复制的内容",
    copyFailed: "无法写入剪贴板",
    glossFormatTools: "格式",
    glossFormatBold: "粗体",
    glossFormatItalic: "斜体",
    glossFormatSmallCaps: "小型大写",
    reorderExample: "调整例句顺序",
    newCorpusItemAfter: "在此之后新建",
    corpusItemActions: "“{name}”语料操作",
    unlinkCorpusDefinitionConfirm: "解除这条语料与“{definition}”的连接？语料和释义都会保留。",
    deleteCorpusItemConfirm: "删除语料“{name}”？",
    deleteLinkedCorpusItemConfirm: "删除语料“{name}”？它被以下释义连接：{links}。删除后这些连接会一并解除。",
    corpusLinksMore: "{links} 等 {count} 个释义",
    corpusItemDeleted: "语料已删除",
    corpusLoadFailed: "无法读取语料",
    corpusGroupActions: "“{group}”分组操作",
    copyCorpusGroupExpex: "复制本组 ExPex",
    renameCorpusGroup: "重命名分组…",
    renameCorpusGroupTitle: "重命名分组",
    corpusGroupName: "分组名称",
    corpusGroupRenameNew: "这 {count} 条语料会改到新名称下。",
    corpusGroupRenameMerge: "已有分组“{group}”（{targetCount} 条），这 {count} 条会并入它，排在末尾。",
    corpusGroupRenameUngroup: "这 {count} 条会移到未分组，排在末尾。",
    corpusGroupRenameConfirm: "重命名",
    corpusGroupMergeConfirm: "并入“{group}”",
    corpusGroupUngroupConfirm: "移到未分组",
    corpusGroupExpexCopied: "已复制 {count} 条语料的 ExPex",
    corpusGroupExpexVerbatim: "其中 {count} 条无法解析，已注释掉",
    corpusGroupExpexEmpty: "{count} 条空语料未复制",
    corpusGroupExpexUnsaved: "当前语料未保存的改动不在其中",
    corpusGroupExpexNothing: "这一组没有可复制的内容",
    corpusSearchPlaceholder: "搜索语料",
    noCorpusSelection: "从左侧选择一条语料，或新建一条。",
    moveUp: "上移",
    moveDown: "下移",
    duplicateEntityIdsTitle: "检测到重复 ID",
    duplicateEntityIdsMessage: "以下 ID 被多个词典对象使用，保存或导入已停止：\n{details}",
    entryEntity: "词条",
    definitionEntity: "释义",
    morphologyTemplateGroupEntity: "形态模板组",
    morphologyTemplateTableEntity: "形态模板表",
    morphologySlotEntity: "形态槽位",
    morphologyRowEntity: "形态表行",
    morphologyColumnEntity: "形态表列",
    lexicalNetwork: "词汇网络",
    closeNetwork: "关闭网络",
    networkRelationSummary: "网络关系统计",
    networkCurrentEntry: "当前词条",
    lexicalNetworkLoading: "正在加载词汇网络",
    contentUpdating: "正在更新",
    lexicalNetworkLoadFailed: "无法加载词汇网络",
    newEntryButtonAction: "新建按钮默认打开",
    fullNewEntryTooltip: "在完整编辑器中新建",
    newEntryShiftClickHint: "Shift+点击：{action}",
    shortcutHelpTitle: "快捷键",
    shortcutHelpIntro: "macOS 上用 Cmd 代替 Ctrl。",
    shortcutGroupGeneral: "全局",
    shortcutGroupEditing: "词条编辑",
    shortcutGroupQuickEntry: "快速录入",
    shortcutGroupReorder: "排序",
    shortcutGroupSources: "来源输入框",
    shortcutGroupGlossFormat: "语料内容和新例句",
    shortcutSearch: "搜索词条",
    shortcutQuickEntry: "打开快速录入",
    shortcutNewFullEntry: "在完整编辑器中新建词条",
    shortcutShiftClickNew: "点击“+”时改用另一种新建方式",
    shortcutSave: "保存当前页面或编辑",
    shortcutHelp: "显示此列表",
    shortcutClose: "关闭弹窗、菜单或抽屉",
    shortcutEditEntry: "编辑当前词条",
    shortcutEditSave: "保存编辑",
    shortcutEditCancel: "取消编辑，有未保存改动时先确认",
    shortcutSingleLineSave: "在单行输入框中保存",
    shortcutQuickNext: "下一项；在释义上新起一条",
    shortcutQuickFill: "在空字段上填入建议",
    shortcutQuickMove: "在字段间移动",
    shortcutQuickRemove: "删除空的多余释义",
    shortcutQuickSubmit: "提交",
    shortcutQuickTransfer: "转入完整编辑器",
    shortcutQuickTags: "显示或隐藏释义标签行",
    shortcutQuickClose: "关闭，草稿非空时先确认",
    shortcutReorderVertical: "移动聚焦的卡片或拖动把手",
    shortcutReorderHorizontal: "移动压缩视图的标签块和来源卡片",
    shortcutSourceMove: "移动当前候选",
    shortcutSourceLink: "绑定当前候选",
    shortcutSourceClose: "关闭候选",
    shortcutTagMove: "在标签间移动",
    shortcutTagConfirm: "确认输入",
    shortcutTagCancel: "取消输入",
    shortcutGlossBold: "粗体",
    shortcutGlossItalic: "斜体",
    shortcutGlossSmallCaps: "小型大写（在这里代替搜索词条）",
    shortcutGlossJump: "点语料预览里的词：光标跳到内容框里的对应位置",
  },
  en: {
    appTitle: "Constructed Language Dictionary",
    toolNavigation: "Tool navigation",
    collapseNavigation: "Collapse tool navigation",
    expandNavigation: "Expand tool navigation",
    openToolNavigation: "Open tool navigation",
    closeToolNavigation: "Close tool navigation",
    entryBrowser: "Entry list",
    entryDetail: "Entry details",
    partFilterLabel: "Part-of-speech condition",
    filter: "Filter",
    filterEntries: "Filter entries",
    filterAny: "Any",
    resetFilter: "Reset",
    applyFilter: "Apply",
    clearFilter: "Clear filter",
    entrySortLabel: "Entry sorting",
    openEntryList: "Open entry list",
    closeEntryList: "Close entry list",
    focusCurrentEntryInList: "Locate current entry in the list",
    currentEntryNotInList: "The current entry is not in the list results",
    entryEditor: "Entries",
    dictionaryConfig: "Dictionary configuration",
    docsModeLabel: "Document view mode",
    current: "Current",
    ipaConfig: "IPA",
    analysis: "Analytics",
    qualityCheck: "Quality Checks",
    languageDocs: "Language Docs",
    corpus: "Corpus",
    morphologyFunctions: "Morphology Functions",
    morphologyDisplay: "Morphology",
    morphologyTables: "Morphology Tables",
    morphologyFunctionObjects: "Function Recognition Objects",
    morphologyFunctionObjectsHelp: "Configure the objects recognized by leftV/rightV. A function must be configured before rules can use it; the function finds the nearest configured object first, then checks whether it is in the candidates inside parentheses. Separate objects with commas.",
    morphologyLeftVObjects: "leftV Objects",
    morphologyRightVObjects: "rightV Objects",
    invalidMorphologyFunctionObjects: "Morphology config contains unconfigured function objects",
    morphologyTableNote: "Morphology Table Note",
    morphologyTablesInfoTitle: "Table Help",
    morphologyTablesInfo: "Show morphology table help",
    morphologyRuleMatchingHelp: "A table matches when all conditions in at least one of its rule rows are met.",
    morphologySlotAssignmentHelp: "Slots are matched independently, and their applicable tables are combined. Within a slot, a more specific matching row overrides a broader one. Matching rows that do not outrank each other can make their tables apply together.",
    morphologySavedCountsHelp: "Entry counts reflect the saved configuration.",
    morphologySyntaxTitle: "Morphology Syntax",
    corpusSyntaxTitle: "Corpus Syntax",
    corpusSyntaxInfo: "Show corpus syntax",
    morphologySyntaxIntro: "Each cell outputs one string. Plain text is emitted as written, and {} references the current entry lemma. All {} / {X = Y} references are expanded first, then /.../ conditions are evaluated.",
    morphologySyntaxLemma: "{}: reference the lemma directly. For example, {}-ka outputs lemma-ka.",
    morphologySyntaxReplace: "{X = Y}: reference the lemma and replace the first X with Y, equivalent to {X[1] = Y}. {X[n] = Y} replaces the nth X from the left; {X[-n] = Y} replaces the nth X from the right; {X[*] = Y} replaces every X. Multiple rules locate targets only in the original lemma, never in another rule's output.",
    morphologySyntaxCondition: "/condition = output; condition = output; else = output/: checks clauses from left to right and emits the first matching output.",
    morphologySyntaxContext: "leftV(a,o,u) checks the nearest configured object to the left; rightV(e,i,ö,ü) checks the nearest configured object to the right. left(a,o,u)(n) / right(a,o,u)(n) checks the nth character to the left or right; n must be a positive integer. If the second parentheses are omitted, n defaults to 1. Because references expand first, the left side uses already generated expanded output, and the right side previews later expanded output.",
    morphologySyntaxElse: "else may be empty; an empty else inserts nothing. For debugging, use else = ! to mark a rule that did not match.",
    morphologySyntaxSpacing: "Spaces around equals signs and commas are ignored. Leading and trailing spaces inside replacement targets are trimmed.",
    morphologySyntaxExamples: "Examples: {}/leftV(a,o,u) = lar; leftV(e,i,ö,ü) = ler; else = !/. For prefixes: /rightV(a,o,u) = ka; rightV(e,i,ö,ü) = ke; else = !/{}. Character checks can use {}r/left(r) = a; left(n)(2) = b; else = !/. Explicit replacements can use {a[1] = e, a[-1] = o, n[*] = m}.",
    close: "Close",
    expand: "Expand",
    collapse: "Collapse",
    otherSettings: "Other Settings",
    settings: "Settings",
    darkMode: "Dark Mode",
    classicSkin: "Classic Skin",
    layeredGlassSkin: "Layered Glass",
    liquidGlassSkin: "Liquid Glass",
    appearanceCurrent: "Appearance, current: {skin}, density: {density}",
    quickNewEntryTooltip: "Quick Entry",
    quickEntryTitle: "Quick Entry",
    quickEntryKeyNext: "Next",
    quickEntryKeyMove: "Move",
    quickEntryKeySuggest: "Fill suggestion",
    quickEntryFullEdit: "Full Edit",
    quickEntrySubmit: "Submit",
    quickEntryDefinitionLabel: "Definition {n}",
    quickEntryDefinitionTagsLabel: "Definition {n} tags",
    quickEntryDefinitionTagsLocked: "Clear all definition tags to turn this off",
    quickEntryRecentTitle: "Recent entries",
    quickEntryRecentThisSession: "This session",
    quickEntryRecentEarlier: "Earlier",
    quickEntryRecentSessionCount: "{count} this session",
    quickEntryRecentEmpty: "No entries yet",
    quickEntryRecentLoadFailed: "Couldn't load recent entries",
    quickEntryRecentRetry: "Retry",
    quickEntryRecentAnnouncement: "Created {lemma}",
    quickEntryHintIpa: "Tab: auto IPA",
    quickEntryHintTags: "Tab: reuse {tags}",
    quickEntryHintRemoveDefinition: "Backspace removes this line",
    quickEntryHintSubmit: "Ctrl+Enter submits",
    quickEntryRequiredPlaceholder: "Required",
    quickEntryUnsaved: "Quick entry has an unsubmitted draft.",
    insertSymbol: "Insert {symbol}",
    backendOffline: "Backend Offline",
    openViaServer: "Open Conlexicon Through Local Service",
    backendFileMessage: "This file:// page cannot call the backend API.",
    backendApiMessage: "Cannot connect to the backend API.",
    backendHint: "Start the backend, then visit http://localhost:4173/.",
    noDictionary: "No dictionaries yet",
    openDictionaryManager: "Open Dictionary Manager",
    searchPlaceholder: "Search entries",
    noPart: "No Part",
    rootMode: "Root Mode",
    expandAll: "Expand All",
    collapseAll: "Collapse All",
    activeFilterMode: "Filter",
    activeFilterFieldValue: "{label}: {value}",
    activeFilterRoots: "Roots",
    activeFilterDerivedEntries: "Derived entries",
    activeFilterQualityIssues: "Quality issues",
    activeFilterHighQualityIssues: "High-priority quality issues",
    activeFilterMediumQualityIssues: "Medium-priority quality issues",
    activeFilterLowQualityIssues: "Low-priority quality issues",
    activeFilterHasDefinitions: "Has definitions",
    activeFilterNoDefinitions: "No definitions",
    activeFilterHasIpa: "Has IPA",
    activeFilterNoIpa: "No IPA",
    activeFilterMorphologyAssigned: "Morphology template assigned",
    activeFilterMorphologyUnassigned: "No morphology template assigned",
    activeFilterMorphologyAuto: "Automatic morphology mode",
    activeFilterMorphologyManual: "Manual morphology mode",
    activeFilterMorphologyTable: "Morphology table",
    activeFilterMorphologyOverrides: "Has morphology overrides",
    activeFilterMorphologyActiveOverrides: "Has active morphology overrides",
    activeFilterMorphologyInactiveOverrides: "Has dormant morphology overrides",
    activeFilterMorphologyOverrideTable: "Morphology override table",
    activeFilterMorphologyActiveOverrideTable: "Active override table",
    activeFilterMorphologyInactiveOverrideTable: "Dormant override table",
    activeFilterMultiSourceEntries: "Multi-source entries",
    activeFilterIsolatedRoots: "Isolated roots",
    activeFilterHasExamples: "Has examples",
    activeFilterNoExamples: "No examples",
    activeFilterHasNotes: "Has notes",
    activeFilterNoNotes: "No notes",
    activeFilterHasSources: "Has sources",
    activeFilterNoSources: "No sources",
    activeFilterAutoIpaMatches: "Auto IPA matches",
    activeFilterAutoIpaLooseMismatches: "Auto IPA mismatches (loose)",
    activeFilterAutoIpaStrictMismatches: "Auto IPA mismatches (strict)",
    activeFilterWordFormIssues: "Word-form issues",
    activeFilterTagIssues: "Tag issues",
    activeFilterIpaIssues: "IPA issues",
    activeFilterEtymologyIssues: "Etymology network issues",
    activeFilterOtherIssues: "Other issues",
    activeFilterPartOfSpeech: "Part of Speech",
    activeFilterTagCombination: "Tag Set",
    activeFilterHasTags: "Tagged entries",
    activeFilterNoTags: "Untagged entries",
    activeFilterMultiTagEntries: "Multi-tag entries",
    activeFilterMultiPartEntries: "Multi-POS entries",
    activeFilterPartCombination: "POS combination",
    activeFilterInitialLetter: "Initial Letter",
    activeFilterWordLength: "Word Length",
    activeFilterOrthographicCharacter: "Orthographic Character",
    activeFilterOrthographicBigram: "Orthographic Bigram",
    activeFilterIpaUnit: "IPA Unit",
    activeFilterIpaInitial: "IPA Initial",
    activeFilterIpaFinal: "IPA Final",
    activeFilterSyllableCount: "Syllable Count",
    activeFilterCreatedDate: "Created Date",
    activeFilterUpdatedDate: "Updated Date",
    refreshActiveFilter: "Refresh Filter",
    retryActiveFilter: "Retry Filter",
    cycleActiveFilter: "Cycle Filter Condition",
    qualityFilterInfo: "Show quality filter help",
    qualityFilterInfoTitle: "Quality filter help",
    qualityFilterInfoBody: "The categories on the left (a dropdown in the header on narrow screens) only switch the issues shown on this page. “View in Entry List” filters the entry list by the current category and lists every affected entry; entry cards show the issue types below the card, and hovering one shows the exact issue. In the entry list, the filter bar’s Cycle Filter Condition button steps through the current category’s group: All Issues, High, Medium, and Low for priority; Word Forms, Tags, IPA, Etymology, and Other for check modules. Categories without issues are skipped.",
    viewQualityEntries: "View in Entry List",
    sortLemmaAsc: "Lemma A-Z",
    sortLemmaDesc: "Lemma Z-A",
    sortUpdatedAsc: "Updated Oldest",
    sortUpdatedDesc: "Updated Newest",
    sortCreatedAsc: "Created Oldest",
    sortCreatedDesc: "Created Newest",
    sortGroupKey: "Sort by",
    sortGroupOrder: "Order",
    sortKeyLemma: "Lemma",
    sortKeyUpdated: "Last edited",
    sortKeyUpdatedShort: "Edited",
    sortKeyCreated: "Created",
    sortAToZ: "A → Z",
    sortZToA: "Z → A",
    sortNewestFirst: "Newest first",
    sortOldestFirst: "Oldest first",
    sortNewestFirstShort: "Newest",
    sortOldestFirstShort: "Oldest",
    editEntry: "Edit Entry",
    entryContextMenu: "Entry Actions",
    createDerivedEntry: "New Derived Entry",
    partialEditing: "Editing",
    basicInfo: "Basics",
    definitions: "Definitions",
    etymology: "Etymology",
    entryNotes: "Entry Notes",
    displayNotes: "Notes",
    delete: "Delete",
    deleteEntry: "Delete Entry",
    lemma: "Lemma",
    pronunciation: "Pronunciation",
    autoIpa: "Auto IPA",
    tagsLabel: "Tags",
    tagsHelp: "Separate with commas. Parts of speech go here too.",
    addDefinition: "Add Definition",
    sourceEntry: "Source Entry",
    sourceReferenceHint: "Choose a suggestion to link an entry. Keep plain text here, separated by commas. Drag a card, or focus it and press Alt+arrow keys to reorder.",
    sourceReferenceHintShort: "Pick a suggestion to link an entry; separate plain text with commas.",
    sourceCandidatesLoading: "Searching…",
    sourceCandidatesMore: "{total} matches. Keep typing to narrow them down.",
    sourceCandidatesFailed: "Couldn't load suggestions",
    sourceCandidatesRetry: "Retry",
    removeSource: "Remove this source",
    duplicateSourceTarget: "This entry is already referenced and cannot be added again.",
    selfSourceReference: "An entry cannot reference itself as a source. Remove this reference before saving.",
    sourceBindingConflict: "The original source changed or was deleted. No entry was created. Return to the original entry and try again.",
    addSource: "Type or search for a source",
    etymologyDescription: "Description",
    corpusRendering: "Gloss Styles",
    glossFontFamily: "Rendering Font",
    glossFontSize: "Rendering Size",
    glossStyleBold: "Bold",
    glossStyleItalic: "Italic",
    fontSerif: "Serif",
    fontSans: "Sans",
    fontMono: "Mono",
    fontSizeSmall: "Small",
    fontSizeMedium: "Medium",
    fontSizeLarge: "Large",
    glossShownAsSource: "Shown as written: {reason}",
    glossIssueDuplicateLevel: "line {line} repeats {level}",
    glossIssueStrayLine: "line {line} has text after // that belongs to no level",
    searchSettings: "Search",
    searchDisplay: "Display",
    save: "Save",
    searchFields: "Search Fields",
    defaultSearchFields: "Default Search Fields",
    searchDefaultsHelp: "Set the default search fields and matching behavior for this dictionary in new sessions. Changes in the entry-list toolbar last only for the current run.",
    clearSearch: "Clear Search",
    currentSearchSettings: "Current Search Settings",
    searchFieldMatchCount: "{count} matching entries",
    searchFieldMatchLoading: "Counting matching entries",
    searchFieldMatchUnavailable: "No current search count",
    restoreSearchDefaults: "Restore Dictionary Defaults",
    restoreDefaultOrder: "Restore Default Order",
    searchSettingsSummary: "Search scope: {fields}; {matching}",
    searchSettingsAllFields: "All fields",
    searchSettingsFieldCount: "{count} fields",
    searchSettingsMixedMatching: "Mixed matching",
    searchSettingsFuzzyMatching: "Fuzzy matching",
    searchSettingsStrictMatching: "Strict matching",
    searchField: "Field",
    searchFieldEnabled: "Search",
    searchFieldFuzzy: "Fuzzy",
    searchFieldLemma: "Lemma",
    searchFieldPronunciation: "IPA",
    searchFieldTags: "Tags",
    searchFieldDefinitions: "Definitions",
    searchFieldExamples: "Examples",
    searchFieldNotes: "Notes",
    searchFieldEtymology: "Etymology",
    searchFieldMorphology: "Morphology",
    searchFieldMorphologyHelp: "Morphology is generated dynamically; searching it can noticeably slow large dictionaries.",
    searchNormalization: "Search normalization",
    searchNfcHelp: "Treat canonically equivalent Unicode forms as NFC",
    searchCaseFoldingHelp: "Ignore Unicode case differences",
    searchCustomRules: "Custom equivalence rules",
    searchCustomRulesHelp: "Match each line of variants as one canonical form. Longest variants take priority and rules are not applied recursively.",
    searchCanonical: "Canonical form",
    searchVariants: "Equivalent variants (one per line)",
    addSearchNormalizationRule: "Add rule",
    removeSearchNormalizationRule: "Remove rule",
    searchNormalizationInvalidRule: "The custom search rule is invalid.",
    searchNormalizationEmptyCanonical: "Enter a canonical form for the rule.",
    searchNormalizationEmptyVariants: "Enter at least one equivalent variant.",
    searchNormalizationConflictingVariant: "An equivalent variant cannot map to multiple canonical forms.",
    etymologyAutocomplete: "Etymology Autocomplete",
    sourceFuzzyHelp: "Enable fuzzy matching in etymology source completion",
    searchFieldRequired: "Enable at least one search field.",
    searchHighlightHelp: "Highlight matches while searching",
    switchEntrySettings: "Entry Switching",
    editEntrySettings: "Entry Editing",
    savePartialOnSwitch: "Handle local edits when switching pages",
    saveFullOnSwitch: "Handle full edits when switching pages",
    editSwitchSave: "Save",
    editSwitchDiscard: "Discard Changes",
    editSwitchPrompt: "Show Prompt",
    partialEditSwitchPrompt: "The current local edit has not been handled. Save it, discard it, or cancel the current action.",
    fullEditSwitchPrompt: "The current full edit has not been handled. Save it, discard it, or cancel the current action.",
    autoSaveSettings: "Auto Save",
    corpusAutoSave: "Auto-save corpus",
    docsAutoSave: "Auto-save language docs",
    allowEmptyPronunciation: "Allow saving without pronunciation",
    allowEmptyTags: "Allow saving without tags",
    allowEmptyDefinitions: "Allow saving without definitions",
    requiredPronunciation: "Fill pronunciation",
    requiredTags: "Fill at least one tag",
    requiredDefinition: "Fill at least one definition",
    unsavedSettingsConfirm: "Other Settings has unsaved changes. Save them, discard them, or cancel the current action.",
    unsavedIpaConfirm: "IPA settings have unsaved changes. Save them, discard them, or cancel the current action.",
    unsavedDictionaryConfirm: "Dictionary settings has unsaved changes. Save them, discard them, or cancel the current action.",
    unsavedMorphologyConfirm: "Auto Morphology has unsaved changes. Save them, discard them, or cancel the current action.",
    unsavedMorphologyTablesConfirm: "Morphology Tables has unsaved changes. Save them, discard them, or cancel the current action.",
    unsavedCorpusConfirm: "The current corpus item has unsaved changes. Save them, discard them, or cancel the current action.",
    unsavedDocsConfirm: "Language Docs has unsaved changes. Save them, discard them, or cancel the current action.",
    tags: "Tags",
    rootModeNeedsNoFilter: "Clear the filter to use it",
    entryListTagDisplayLimitHelp: "Set to n: entries with more than n tags show the first n-1 tags and an ellipsis. Default: 3.",
    entryListTagDisplayLimitInvalid: "Entry list tag display limit must be an integer from 2 to 10.",
    tagTooltipRawTag: "Raw tag",
    tagTooltipDisplayReplacement: "Display",
    tagManager: "Tags",
    tagManagerSearch: "Search tags",
    tagManagerViewLabel: "Tag view",
    tagManagerViewList: "List",
    tagManagerViewCompact: "Compact",
    tagManagerViewEntries: "View Entries ({count})",
    tagManagerAdd: "Add Tag",
    tagManagerAddPlaceholder: "New tag",
    tagManagerAddSeparator: "Tags cannot contain commas or ideographic commas.",
    tagManagerDisplay: "Display",
    tagManagerDisplayOptions: "Display Options",
    tagManagerSummary: "{count} tags · {unused} unused",
    tagManagerPartZone: "Parts of Speech",
    tagManagerPartZoneHelp: "Tags placed here are recognized as parts of speech.",
    tagManagerPartZoneEmpty: "Drag a tag here to make it a part of speech",
    tagManagerGeneralZone: "General Tags",
    tagManagerGeneralZoneHelp: "New tags are added at the end.",
    tagManagerGeneralZoneEmpty: "No general tags yet",
    tagManagerNoMatch: "No matching tags",
    tagManagerLoadFailed: "Could not load tags.",
    tagManagerDrag: "Drag to reorder",
    tagManagerDragDisabled: "Dragging is off while searching",
    tagManagerLabelFor: "Display name of {tag}",
    tagManagerCountFor: "View {count} entries using {tag}",
    tagManagerMoreFor: "More actions for {tag}",
    tagManagerRed: "Red",
    tagManagerSameDisplay: "Shown the same as “{tag}”",
    tagManagerMoveTop: "Move to Top",
    tagManagerMoveBottom: "Move to Bottom",
    tagManagerMoveToParts: "Make Part of Speech",
    tagManagerMoveOutOfParts: "Remove from Parts of Speech",
    tagManagerDeleteInUse: "Entries use this tag, so it cannot be deleted.",
    tagManagerDeleteTitle: "Delete Tag",
    tagManagerDeleteConfirm: "Delete the tag “{tag}” from the registry?",
    tagManagerViewInManager: "View in Tags",
    tagDisplayGroupInput: "Tag Input",
    tagDisplayGroupList: "Entry List",
    tagDisplayGroupFilter: "Filter Menu",
    tagDisplayGroupHover: "Entry Hover Card",
    tagDisplayLimit: "Tag display limit",
    tagDisplayIncludeParts: "Include parts of speech in the tag row",
    tagDisplayFiltering: "Filter when a tag is clicked",
    tagDisplayRawTags: "Show raw tags in the tag row",
    tagDisplayRawParts: "Show raw tags in part-of-speech text",
    tagDisplayRaw: "Show raw tags",
    tagListSeparator: "Separator",
    tagListSeparatorHelp: "Choose the separator used to display multiple tags in tag input fields. Regardless of this choice, input accepts halfwidth commas, fullwidth commas, or ideographic commas.",
    tagListSeparatorCommaSpace: "Comma and space (n, v)",
    tagListSeparatorFullwidthComma: "Fullwidth comma (n，v)",
    tagListSeparatorIdeographicComma: "Ideographic comma (n、v)",
    tagWithSource: "{tag} ({source})",
    tagStateDefinition: "From definitions",
    tagStateRepeatsDefinition: "Repeats a definition tag",
    tagStateRepeatsEntry: "Repeats an entry tag",
    tagStateMixedPart: "Parts of speech on both levels",
    displaySettings: "Display",
    emptyEntrySections: "Empty Sections",
    showEmptyEntrySections: "Show empty sections in the entry view",
    entrySectionOrder: "Entry Section Order",
    entrySectionOrderHelp: "Drag cards, or focus one and press Alt+Up/Down, to reorder sections in entry display and full editing. Derived entries appear only when present and remain read-only in full editing.",
    ipaKeyboardSettings: "IPA Virtual Keyboard",
    ipaKeyboardSymbols: "Keyboard Symbols",
    ipaKeyboardHelp: "Separate symbols with spaces, commas, or line breaks.",
    toolNavigationOrder: "Tool Navigation Order",
    toolNavigationOrderHelp: "Drag cards, or focus one and press Alt+Up/Down, to reorder the left navigation. The order is saved in the current dictionary file.",
    cancel: "Cancel",
    confirm: "Confirm",
    confirmTitle: "Confirm Action",
    saveEntry: "Save Entry",
    dictionaryManagerEyebrow: "Multi Dictionary",
    dictionaryManager: "Dictionary Manager",
    newDictionary: "New Dictionary",
    managerNeedsBackend: "Dictionary Management Needs Backend",
    deleteDictionary: "Delete Dictionary",
    name: "Name",
    language: "Language",
    description: "Description",
    exportJson: "Export JSON",
    importJson: "Import JSON",
    saveConfig: "Save Config",
    unnamedDictionary: "Untitled Dictionary",
    entries: "entries",
    roots: "roots",
    noEntries: "No entries yet",
    noEntriesBody: "New entries appear here.",
    noMatch: "No matching entries",
    noMatchBody: "Create an entry, or adjust search and filters.",
    entryResultsTruncated: "Loaded {loaded} of {total} entries",
    rootGroupsTruncated: "Loaded {loaded} of {total} root groups",
    noDescription: "No description",
    config: "Configure",
    setCurrent: "Set Current",
    new: "New",
    edit: "Edit",
    entry: "Entry",
    meaning: "Definition",
    example: "Example",
    definitionNote: "Definition Note",
    addExample: "Add Example",
    addDefinitionNote: "Add Definition Note",
    definitionTags: "Definition Tags",
    removeDefinition: "Remove Definition",
    none: "None",
    requiredEntry: "Fill lemma",
    missingDefinition: "No definition yet",
    savedEntry: "Entry saved",
    noChangesToSave: "No changes to save",
    derivedEntryDraft: "Derived entry draft created",
    deletedEntry: "Entry deleted",
    createDictionaryFirstToast: "Create a dictionary first",
    saveFailed: "Save failed",
    deleteConfirmEntry: "Delete entry",
    deleteConfirmDictionary: "Delete dictionary",
    andItsEntries: "and its",
    switchToolPlanned: "This tool is reserved for later implementation",
    dictionarySaved: "Dictionary config saved",
    dictionaryCreated: "Dictionary created",
    dictionaryDeleted: "Dictionary deleted",
    dictionarySaveFailed: "Failed to save dictionary",
    dictionaryDeleteFailed: "Failed to delete dictionary",
    dictionarySwitchFailed: "Failed to switch dictionary",
    switchedTo: "Switched to",
    imported: "Data imported",
    importFailed: "Cannot read this JSON file",
    languageSaveFailed: "Failed to save the interface language",
    themeSaveFailed: "Failed to save the interface theme",
    skinSaveFailed: "Failed to save the interface skin",
    densityGroup: "Density",
    skinGroup: "Skin",
    appearance: "Appearance",
    densityAuto: "Auto (window height)",
    densityCompact: "Compact",
    densityComfortable: "Comfortable",
    densitySaveFailed: "Failed to save the density",
    apiErrorRequestBodyTooLarge: "Saved content is too large",
    apiErrorInvalidJsonBody: "Request body is not valid JSON",
    apiErrorInvalidUiLanguage: "Invalid interface language value",
    apiErrorInvalidUiTheme: "Invalid interface theme value",
    apiErrorInvalidUiSkin: "Invalid interface skin value",
    apiErrorInvalidImportPayload: "Invalid import file format",
    apiErrorInvalidDictionaryId: "Invalid dictionary ID",
    apiErrorDictionaryNotFound: "Dictionary not found or already deleted",
    apiErrorDictionaryIdExists: "Dictionary ID already exists and needs overwrite confirmation",
    apiErrorDuplicateEntityIds: "The dictionary contains duplicate IDs",
    apiErrorDuplicateEntityIdsScoped: "The current save scope contains duplicate IDs",
    apiErrorInvalidTagRegistry: "The tag registry in this file is invalid",
    apiErrorInvalidEntryPayload: "Invalid entry save request",
    apiErrorInvalidEntryUpdatesPayload: "Invalid batch entry update request",
    apiErrorEntryNotFound: "Entry not found or already deleted",
    apiErrorInvalidSettingsPayload: "Invalid settings save request",
    apiErrorInvalidDocsPayload: "Invalid language docs save request",
    apiErrorInvalidCorpusPayload: "Invalid corpus item save request",
    openEntry: "Open Entry",
    loading: "Loading",
    openCorpusItem: "Open in Corpus",
    unlinkExample: "Remove link",
    writeNewExample: "Write New Example",
    newExamplePlaceholder: "Write an example; saving the entry adds it to the corpus",
    removeNewExample: "Remove this new example",
    exampleSearchPlaceholder: "Search the corpus; Tab in an empty box fills in the lemma",
    exampleSearchLabel: "Search corpus items to link",
    exampleAlreadyLinked: "Linked",
    noExampleMatches: "No corpus item contains this text",
    apiErrorCorpusItemNotFound: "This corpus item no longer exists",
    apiErrorCorpusItemLinked: "Definitions still link to this corpus item",
    apiErrorCorpusLinkNotFound: "The link no longer exists",
    apiErrorInvalidCorpusMove: "The item cannot be moved there",
    apiErrorInvalidCorpusGroupRename: "Invalid group name",
    apiErrorCorpusGroupNotFound: "The group no longer exists",
    apiErrorCorpusGroupRenameConflict: "The target group just changed; confirm again",
    apiErrorInvalidCorpusQuery: "Invalid corpus query",
    apiErrorInvalidExampleReference: "Examples in the imported file point at missing corpus items",
    apiErrorInvalidMorphologyPayload: "Invalid morphology save request",
    apiErrorInvalidEntryMorphology: "Invalid entry morphology settings",
    apiErrorInvalidMorphologySlot: "Invalid morphology slot",
    apiErrorInvalidMorphologyMatchRule: "Invalid morphology match rule",
    apiErrorInvalidMorphologyShape: "Invalid morphology table rows or columns",
    apiErrorInvalidMorphologyInheritance: "Invalid morphology table inheritance",
    apiErrorMorphologyCoordinatesChanged: "This table has been updated. Reload the dictionary before moving the table.",
    apiErrorInvalidMorphologyCell: "Invalid morphology table cell",
    apiErrorInvalidMorphologyOverride: "Invalid morphology override",
    apiErrorMorphologyReferencesInUse: "Deleting will remove entry morphology selections or overrides",
    apiErrorMorphologyTableHasChildren: "Other morphology tables still inherit from this table",
    apiErrorIncompatibleSqliteSchema: "Export the dictionary as JSON with the previous version, then import it into a new database",
    apiErrorInvalidIpaSettingsPayload: "Invalid IPA settings save request",
    apiErrorUnsupportedEntryPatchFields: "Batch entry update contains unsupported fields",
    apiErrorEntryPatchTagsInvalid: "Invalid batch tag update format",
    apiErrorEntryPatchPronunciationInvalid: "Invalid batch IPA update format",
    apiErrorSystemFilePermission: "File permission denied; cannot save",
    apiErrorSystemDiskFull: "Disk is full; cannot save",
    apiErrorSystemFileBusy: "File is busy; cannot save",
    apiErrorSystemFileMissing: "Target file is missing or was moved",
    apiErrorSystemJsonParse: "Local data is damaged or cannot be parsed",
    apiErrorNetwork: "Cannot connect to the local service",
    apiErrorUnknown: "An unknown error occurred",
    importOverwriteTitle: "Dictionary ID already exists",
    importOverwriteMessage: "Dictionary ID “{id}” already exists. Importing “{name}” will overwrite the existing dictionary and all of its data.",
    importAndOverwrite: "Import and Overwrite",
    importInvalidIdTitle: "Invalid Dictionary ID",
    importInvalidIdMessage: "Dictionary ID “{id}” is invalid. Import it as a new dictionary and generate a new ID?",
    importAndRegenerateId: "Generate New ID and Import",
    updatedAt: "Updated",
    source: "Source",
    createSourceEntry: "Create Source Entry: {source}",
    derivedEntries: "Derived",
    mappingRules: "Mapping Rules",
    addMapping: "Add Mapping",
    ipaMappingHelpTitle: "Mapping Rules",
    ipaMappingHelpInfo: "Show mapping rule details",
    ipaMappingHelpBody: "Matching order: matching starts at the left of the lemma and prefers the rule with the longest input. For equal inputs, rules with contexts come first, and list order only decides between rules that both have contexts. Matched characters are not matched again, and characters no rule matches stay as they are.\n\nWhat rules read: inputs and contexts always read the original lemma; generated output is never fed into later rules.\n\nContexts: contexts are regular expressions matched right next to the rule's position. For example, a|b or [ab] means a or b, and (?!a) means not followed by a. Use ^ in the preceding context for the start of the lemma, and $ in the following context for its end. When both contexts are filled in, both must match. An invalid expression is matched as plain text.\n\nStress marks: put ˈ in a rule's output, or start the output with ', to mark the matching syllable as stressed and override default stress. Only rule outputs count: a ˈ typed in the lemma does not, a ' anywhere but the start is an ordinary character, and secondary stress ˌ is not processed.\n\nStress position: marks do not affect syllabification, and ˈ is written at the start of the target syllable afterwards. A ˈ always marks the syllable of the character after it, even when that character comes from outside the rule; with nothing after it, ˈ marks the last syllable.\n\nNumber of stresses: an entry has one stress, and the first mark wins, including in entries with spaces. With “Do not mark stress on monosyllables” on, single-syllable entries take no stress, even when a rule marks one.",
    syllableRules: "Syllabification Rules",
    ipaSyllableHelpTitle: "Syllabification Logic",
    ipaSyllableHelpInfo: "Show syllabification logic",
    ipaSyllableHelpBody: "Auto IPA runs orthographic mapping first. The mapped result is then divided into words at spaces, and each word is syllabified on its own; a space is already a word boundary, so no syllable separator is added there.\n\nEach word is tokenized into units: multi-character phonemes, multi-character vowels, and runs of tone letters always stay as one unit for later decisions.\n\nThe system then finds syllable nuclei using vowel phonemes. Consonant strings between two vowel nuclei are assigned across the syllable boundary; the last tone letter and everything before it stay with the preceding syllable, and only the consonants after it go through the remaining checks.\n\nPriority: word division at spaces → multi-character tokenization → vowel nucleus detection → tone letters stay with the preceding syllable → legal coda cluster check → legal onset cluster check → default midpoint split.\n\nOnset clusters assign the matching final part of the consonant string to the following syllable. Coda clusters keep the matching initial part with the preceding syllable. If no configured cluster applies, the fallback splits the intervening consonant string as close to the middle as possible.\n\nThe syllable separator only affects output display; it does not change internal units. Stress is applied after syllabification, and an entry containing spaces still gets one default stress overall.\n\nEntering lists: separate vowel phonemes, onset and coda clusters, and multi-character phonemes with spaces. Commas also work and become spaces when you leave the field. A multi-character phoneme is written with several characters but counts as one phoneme, such as t͡s or t͡ɕʰ. Multi-character vowels such as ə̃ or ai go under vowel phonemes and do not need to be listed as multi-character phonemes too.\n\nTone letters need no registration: ˥ ˦ ˧ ˨ ˩, the left-stem forms ꜒ ꜓ ꜔ ꜕ ꜖, and the dotted forms ꜈ ꜉ ꜊ ꜋ ꜌ ꜍ ꜎ ꜏ ꜐ ꜑ are all recognized automatically. A run of tone letters counts as one unit, such as ˥˧, including in the IPA distribution, and always stays with the preceding syllable. Digits and superscript digits are not tone letters; map them to tone letters first.",
    vowels: "Vowel Phonemes",
    syllableSeparator: "Syllable Separator",
    onsetClusters: "Onset Clusters",
    codaClusters: "Coda Clusters",
    complexPhonemes: "Multi-character Phonemes",
    defaultStressPosition: "Default Stress Position",
    stressRules: "Stress Rules",
    defaultStressHelp: "Integer. Positive counts from the start; negative counts from the end; 0 adds no default stress. Shorter words clamp to the farthest reachable syllable.",
    unstressMonosyllables: "Do not mark stress on monosyllables",
    batchIpaAll: "Rewrite All Pronunciations",
    batchIpaMissing: "Fill Missing Pronunciations",
    batchIpaAllConfirm: "Regenerate pronunciations for every entry with a lemma in the current dictionary, overwriting existing pronunciations. Continue?",
    batchIpaMissingConfirm: "Generate pronunciations for entries with a lemma and no pronunciation in the current dictionary. Continue?",
    batchIpaUnsavedSettingsConfirm: "IPA settings have unsaved changes. Save the settings before batch generation.",
    saveAndGenerate: "Save and Generate",
    batchIpaUpdated: "Pronunciations updated",
    batchIpaNoMissing: "No entries with empty pronunciation in the current dictionary",
    ruleFrom: "Input",
    ruleTo: "Output",
    ruleBefore: "Before",
    ruleAfter: "After",
    reorderIpaRule: "Drag or press Alt+Up/Down to reorder rule",
    removeRule: "Remove Rule",
    ipaSaved: "IPA settings saved",
    ipaGenerated: "IPA generated",
    ipaNeedsLemma: "Fill the lemma first",
    ipaDefaultStressInvalid: "Default stress must be an integer",
    ipaSandbox: "IPA Sandbox",
    ipaSandboxInput: "Input",
    ipaSandboxStepsToggle: "Mapping and syllabification",
    ipaSandboxMapped: "Mapping",
    ipaSandboxSyllables: "Syllabification",
    ipaSandboxFinal: "Final Output",
    docsPreviewEmpty: "No document content yet",
    splitMode: "Split",
    editMode: "Edit",
    previewMode: "Preview",
    saveDocs: "Save Docs",
    docsSaved: "Docs saved",
    saveCorpus: "Save Item",
    corpusSaved: "Corpus item saved",
    newCorpusItem: "New corpus item",
    noCorpusItems: "No corpus items yet",
    noCorpusMatches: "No matching corpus items",
    corpusItem: "Corpus Item",
    corpusItemName: "Name (optional)",
    corpusItemGroup: "Group (optional)",
    corpusItemContent: "Content",
    corpusItemLinks: "Linked Definitions",
    noCorpusItemLinks: "No definition links to this item yet.",
    corpusUngrouped: "Ungrouped",
    corpusItemFallback: "Empty item",
    corpusItemHasIssue: "Has a parsing note",
    corpusItemLinkCount: "{count} linked definitions",
    deleteCorpusItem: "Delete Item",
    copyExpex: "Copy ExPex",
    expexCopied: "ExPex copied",
    expexCopiedVerbatim: "Part of this item could not be read, so it was copied as written",
    expexNothingToCopy: "This item has nothing to copy",
    copyFailed: "Could not write to the clipboard",
    glossFormatTools: "Formatting",
    glossFormatBold: "Bold",
    glossFormatItalic: "Italic",
    glossFormatSmallCaps: "Small caps",
    reorderExample: "Reorder example",
    newCorpusItemAfter: "New item after this",
    corpusItemActions: "Actions for item “{name}”",
    unlinkCorpusDefinitionConfirm: "Remove the link between this item and “{definition}”? Both are kept.",
    deleteCorpusItemConfirm: "Delete corpus item “{name}”?",
    deleteLinkedCorpusItemConfirm: "Delete corpus item “{name}”? These definitions link to it: {links}. Deleting it removes those links too.",
    corpusLinksMore: "{links}, and {count} definitions in all",
    corpusItemDeleted: "Corpus item deleted",
    corpusLoadFailed: "Could not read the corpus",
    corpusGroupActions: "Actions for group “{group}”",
    copyCorpusGroupExpex: "Copy group ExPex",
    renameCorpusGroup: "Rename group…",
    renameCorpusGroupTitle: "Rename group",
    corpusGroupName: "Group name",
    corpusGroupRenameNew: "These {count} items will move to the new name.",
    corpusGroupRenameMerge: "Group “{group}” already exists ({targetCount} items). These {count} items will join it at the end.",
    corpusGroupRenameUngroup: "These {count} items will move to Ungrouped, at the end.",
    corpusGroupRenameConfirm: "Rename",
    corpusGroupMergeConfirm: "Merge into “{group}”",
    corpusGroupUngroupConfirm: "Move to Ungrouped",
    corpusGroupExpexCopied: "Copied ExPex for {count} items",
    corpusGroupExpexVerbatim: "{count} could not be read and are commented out",
    corpusGroupExpexEmpty: "{count} empty items were left out",
    corpusGroupExpexUnsaved: "Unsaved changes to the current item are not included",
    corpusGroupExpexNothing: "This group has nothing to copy",
    corpusSearchPlaceholder: "Search corpus",
    noCorpusSelection: "Select an item on the left, or create one.",
    moveUp: "Move Up",
    moveDown: "Move Down",
    duplicateEntityIdsTitle: "Duplicate IDs detected",
    duplicateEntityIdsMessage: "These IDs are used by multiple dictionary objects. Saving or importing has been stopped:\n{details}",
    entryEntity: "Entry",
    definitionEntity: "Definition",
    morphologyTemplateGroupEntity: "Morphology template group",
    morphologyTemplateTableEntity: "Morphology template table",
    morphologySlotEntity: "Morphology slot",
    morphologyRowEntity: "Morphology table row",
    morphologyColumnEntity: "Morphology table column",
    lexicalNetwork: "Lexical Network",
    closeNetwork: "Close Network",
    networkRelationSummary: "Network relation summary",
    networkCurrentEntry: "Current entry",
    lexicalNetworkLoading: "Loading lexical network",
    contentUpdating: "Updating",
    lexicalNetworkLoadFailed: "Could not load lexical network",
    newEntryButtonAction: "New entry button opens",
    fullNewEntryTooltip: "New Entry in Full Editor",
    newEntryShiftClickHint: "Shift+click: {action}",
    shortcutHelpTitle: "Keyboard Shortcuts",
    shortcutHelpIntro: "On macOS, use Cmd instead of Ctrl.",
    shortcutGroupGeneral: "General",
    shortcutGroupEditing: "Entry editing",
    shortcutGroupQuickEntry: "Quick entry",
    shortcutGroupReorder: "Reordering",
    shortcutGroupSources: "Source field",
    shortcutGroupGlossFormat: "Corpus content and new examples",
    shortcutSearch: "Search entries",
    shortcutQuickEntry: "Open quick entry",
    shortcutNewFullEntry: "New entry in the full editor",
    shortcutShiftClickNew: "Click + to use the other way of adding an entry",
    shortcutSave: "Save the current page or edit",
    shortcutHelp: "Show this list",
    shortcutClose: "Close a dialog, menu or drawer",
    shortcutEditEntry: "Edit the current entry",
    shortcutEditSave: "Save the edit",
    shortcutEditCancel: "Cancel the edit, asking first if there are unsaved changes",
    shortcutSingleLineSave: "Save from a single-line field",
    shortcutQuickNext: "Next field; on a definition, add another",
    shortcutQuickFill: "Fill the suggestion in an empty field",
    shortcutQuickMove: "Move between fields",
    shortcutQuickRemove: "Remove an empty extra definition",
    shortcutQuickSubmit: "Submit",
    shortcutQuickTransfer: "Move to the full editor",
    shortcutQuickTags: "Show or hide definition tag lines",
    shortcutQuickClose: "Close, asking first if the draft is not empty",
    shortcutReorderVertical: "Move the focused card or drag handle",
    shortcutReorderHorizontal: "Move compact tag tiles and source cards",
    shortcutSourceMove: "Move through suggestions",
    shortcutSourceLink: "Link the current suggestion",
    shortcutSourceClose: "Close suggestions",
    shortcutTagMove: "Move between tags",
    shortcutTagConfirm: "Confirm the input",
    shortcutTagCancel: "Cancel the input",
    shortcutGlossBold: "Bold",
    shortcutGlossItalic: "Italic",
    shortcutGlossSmallCaps: "Small caps (instead of the entry search here)",
    shortcutGlossJump: "On a word of the corpus preview: move the caret to it in the content box",
  },
};

i18n.zh.addExample = "添加例句";
i18n.zh.addDefinitionNote = "添加释义备注";
i18n.zh.createSourceEntry = "新建来源词条：{source}";

const SHORTCUT_HELP_GROUPS = Object.freeze([
  {
    title: "shortcutGroupGeneral",
    rows: [
      ["Ctrl K", "shortcutSearch"],
      ["Ctrl Enter", "shortcutQuickEntry"],
      ["Ctrl Shift Enter", "shortcutNewFullEntry"],
      ["Shift Click", "shortcutShiftClickNew"],
      ["Ctrl S", "shortcutSave"],
      ["?", "shortcutHelp"],
      ["Esc", "shortcutClose"],
    ],
  },
  {
    title: "shortcutGroupEditing",
    rows: [
      ["Ctrl E", "shortcutEditEntry"],
      ["Ctrl Enter", "shortcutEditSave"],
      ["Esc", "shortcutEditCancel"],
      ["Enter", "shortcutSingleLineSave"],
    ],
  },
  {
    title: "shortcutGroupQuickEntry",
    rows: [
      ["Enter", "shortcutQuickNext"],
      ["Tab", "shortcutQuickFill"],
      ["↑ / ↓", "shortcutQuickMove"],
      ["Backspace", "shortcutQuickRemove"],
      ["Ctrl Enter", "shortcutQuickSubmit"],
      ["Ctrl S", "shortcutQuickSubmit"],
      ["Ctrl Shift Enter", "shortcutQuickTransfer"],
      ["Ctrl /", "shortcutQuickTags"],
      ["Esc", "shortcutQuickClose"],
    ],
  },
  {
    title: "shortcutGroupReorder",
    rows: [
      ["Alt ↑ / ↓", "shortcutReorderVertical"],
      ["Alt ← / →", "shortcutReorderHorizontal"],
    ],
  },
  {
    title: "shortcutGroupGlossFormat",
    rows: [
      ["Ctrl B", "shortcutGlossBold"],
      ["Ctrl I", "shortcutGlossItalic"],
      ["Ctrl K", "shortcutGlossSmallCaps"],
      ["Ctrl Click", "shortcutGlossJump"],
    ],
  },
  {
    title: "shortcutGroupSources",
    rows: [
      ["↑ / ↓", "shortcutSourceMove"],
      ["Enter", "shortcutSourceLink"],
      ["Esc", "shortcutSourceClose"],
    ],
  },
  {
    title: "tagManager",
    rows: [
      ["↑ / ↓", "shortcutTagMove"],
      ["Enter", "shortcutTagConfirm"],
      ["Esc", "shortcutTagCancel"],
    ],
  },
]);

const elements = {
  appShell: document.querySelector("#appShell"),
  workspace: document.querySelector(".workspace"),
  mobileAppBar: document.querySelector("#mobileAppBar"),
  mobileNavButton: document.querySelector("#mobileNavButton"),
  mobileCurrentViewLabel: document.querySelector("#mobileCurrentViewLabel"),
  mobileEntryListButton: document.querySelector("#mobileEntryListButton"),
  mobileNewEntryButton: document.querySelector("#mobileNewEntryButton"),
  mobileDrawerBackdrop: document.querySelector("#mobileDrawerBackdrop"),
  appNav: document.querySelector("#appNav"),
  navCollapseButton: document.querySelector("#navCollapseButton"),
  appTooltip: document.querySelector("#appTooltip"),
  editorView: document.querySelector("#editorView"),
  editorTopBar: document.querySelector("#editorTopBar"),
  entryBrowserSlot: document.querySelector("#entryBrowserSlot"),
  entryBrowser: document.querySelector("#entryBrowser"),
  dictionaryManagerView: document.querySelector("#dictionaryManagerView"),
  analysisView: document.querySelector("#analysisView"),
  qualityView: document.querySelector("#qualityView"),
  settingsView: document.querySelector("#settingsView"),
  docsView: document.querySelector("#docsView"),
  corpusView: document.querySelector("#corpusView"),
  morphologyFunctionsView: document.querySelector("#morphologyFunctionsView"),
  morphologyTablesView: document.querySelector("#morphologyTablesView"),
  ipaView: document.querySelector("#ipaView"),
  batchIpaAllButton: document.querySelector("#batchIpaAllButton"),
  batchIpaMissingButton: document.querySelector("#batchIpaMissingButton"),
  addDictionaryButton: document.querySelector("#addDictionaryButton"),
  themeToggleButton: document.querySelector("#themeToggleButton"),
  themeToggleLabel: document.querySelector("#themeToggleLabel"),
  skinToggleButton: document.querySelector("#skinToggleButton"),
  skinToggleLabel: document.querySelector("#skinToggleLabel"),
  skinPickerMenu: document.querySelector("#skinPickerMenu"),
  languageToggleButton: document.querySelector("#languageToggleButton"),
  brandEyebrow: document.querySelector("#brandEyebrow"),
  brandTitle: document.querySelector('[data-i18n="appTitle"]'),
  toolList: document.querySelector(".tool-list"),
  toolButtons: document.querySelectorAll(".tool-button"),
  toolNavOrderList: document.querySelector("#toolNavOrderList"),
  toolNavOrderResetButton: document.querySelector("#toolNavOrderResetButton"),
  entrySectionOrderList: document.querySelector("#entrySectionOrderList"),
  entrySectionOrderResetButton: document.querySelector("#entrySectionOrderResetButton"),
  dictionaryManagerList: document.querySelector("#dictionaryManagerList"),
  dictionaryMeta: document.querySelector("#dictionaryMeta"),
  dictionaryTitle: document.querySelector("#dictionaryTitle"),
  entryListUpdateFrame: document.querySelector("#entryListUpdateFrame"),
  entryListUpdateOverlay: document.querySelector("#entryListUpdateOverlay"),
  entryList: document.querySelector("#entryList"),
  searchInput: document.querySelector("#searchInput"),
  rootModeToggleButton: document.querySelector("#rootModeToggleButton"),
  expandAllRootsButton: document.querySelector("#expandAllRootsButton"),
  collapseAllRootsButton: document.querySelector("#collapseAllRootsButton"),
  entryListStatus: document.querySelector("#entryListStatus"),
  entryListStatusCount: document.querySelector("#entryListStatusCount"),
  activeFilterLabel: document.querySelector("#activeFilterLabel"),
  activeFilterRefreshButton: document.querySelector("#activeFilterRefreshButton"),
  activeFilterCycleButton: document.querySelector("#activeFilterCycleButton"),
  activeFilterExitButton: document.querySelector("#activeFilterExitButton"),
  entryFilterControl: document.querySelector("#entryFilterControl"),
  entryFilterButton: document.querySelector("#entryFilterButton"),
  entryFilterMenu: document.querySelector("#entryFilterMenu"),
  entryFilterResetButton: document.querySelector("#entryFilterResetButton"),
  entryFilterCancelButton: document.querySelector("#entryFilterCancelButton"),
  entryFilterApplyButton: document.querySelector("#entryFilterApplyButton"),
  entrySearchControl: document.querySelector("#entrySearchControl"),
  entrySearchConfigButton: document.querySelector("#entrySearchConfigButton"),
  entrySearchConfigMenu: document.querySelector("#entrySearchConfigMenu"),
  entrySearchConfigFields: document.querySelector("#entrySearchConfigFields"),
  entrySearchDefaultButton: document.querySelector("#entrySearchDefaultButton"),
  partFilter: document.querySelector("#partFilter"),
  partFilterChips: document.querySelector("#partFilterChips"),
  sortSelect: document.querySelector("#sortSelect"),
  entryListNewEntryButton: document.querySelector("#entryListNewEntryButton"),
  importInput: document.querySelector("#importInput"),
  entryDetailPanel: document.querySelector("#entryDetailPanel"),
  entryDetailUpdateOverlay: document.querySelector("#entryDetailUpdateOverlay"),
  entryDisplay: document.querySelector("#entryDisplay"),
  displayLemma: document.querySelector("#displayLemma"),
  displayPronunciation: document.querySelector("#displayPronunciation"),
  displayPart: document.querySelector("#displayPart"),
  displayTags: document.querySelector("#displayTags"),
  displayDefinitionsSection: document.querySelector("#displayDefinitionsSection"),
  displayDefinitions: document.querySelector("#displayDefinitions"),
  displayEtymologySection: document.querySelector("#displayEtymologySection"),
  displayEtymology: document.querySelector("#displayEtymology"),
  displayDerivedSection: document.querySelector("#displayDerivedSection"),
  displayDerived: document.querySelector("#displayDerived"),
  displayMorphologySection: document.querySelector("#displayMorphologySection"),
  displayMorphology: document.querySelector("#displayMorphology"),
  displayEntryNotesSection: document.querySelector("#displayEntryNotesSection"),
  displayEntryNotes: document.querySelector("#displayEntryNotes"),
  editEntryButton: document.querySelector("#editEntryButton"),
  focusEntryListButton: document.querySelector("#focusEntryListButton"),
  openLexicalNetworkButton: document.querySelector("#openLexicalNetworkButton"),
  entryForm: document.querySelector("#entryForm"),
  entryId: document.querySelector("#entryId"),
  entryMode: document.querySelector("#entryMode"),
  entryFormTitle: document.querySelector("#entryFormTitle"),
  lemmaInput: document.querySelector("#lemmaInput"),
  pronunciationInput: document.querySelector("#pronunciationInput"),
  autoIpaButton: document.querySelector("#autoIpaButton"),
  ipaKeyboard: document.querySelector("#ipaKeyboard"),
  tagsInput: document.querySelector("#tagsInput"),
  fullEditDerivedSection: document.querySelector("#fullEditDerivedSection"),
  fullEditDerived: document.querySelector("#fullEditDerived"),
  definitionFormList: document.querySelector("#definitionFormList"),
  entryMorphologyControls: document.querySelector("#entryMorphologyControls"),
  addDefinitionButton: document.querySelector("#addDefinitionButton"),
  sourceEntryInput: document.querySelector("#sourceEntryInput"),
  sourceSuggestionBox: document.querySelector("#sourceSuggestionBox"),
  etymologyDescriptionInput: document.querySelector("#etymologyDescriptionInput"),
  notesInput: document.querySelector("#notesInput"),
  deleteEntryButton: document.querySelector("#deleteEntryButton"),
  cancelEditButton: document.querySelector("#cancelEditButton"),
  dictionaryForm: document.querySelector("#dictionaryForm"),
  dictionaryId: document.querySelector("#dictionaryId"),
  dictionaryMode: document.querySelector("#dictionaryMode"),
  dictionaryFormTitle: document.querySelector("#dictionaryFormTitle"),
  dictionaryNameInput: document.querySelector("#dictionaryNameInput"),
  dictionaryLanguageInput: document.querySelector("#dictionaryLanguageInput"),
  dictionaryDescriptionInput: document.querySelector("#dictionaryDescriptionInput"),
  deleteDictionaryButton: document.querySelector("#deleteDictionaryButton"),
  backendNotice: document.querySelector("#backendNotice"),
  backendNoticeText: document.querySelector("#backendNoticeText"),
  managerBackendNotice: document.querySelector("#managerBackendNotice"),
  managerBackendNoticeText: document.querySelector("#managerBackendNoticeText"),
  emptyDictionaryNotice: document.querySelector("#emptyDictionaryNotice"),
  emptyCreateDictionaryButton: document.querySelector("#emptyCreateDictionaryButton"),
  settingsNoDictionaryNotice: document.querySelector("#settingsNoDictionaryNotice"),
  settingsOpenDictionaryManagerButton: document.querySelector("#settingsOpenDictionaryManagerButton"),
  settingsPanel: document.querySelector("#settingsPanel"),
  analysisNoDictionaryNotice: document.querySelector("#analysisNoDictionaryNotice"),
  analysisOpenDictionaryManagerButton: document.querySelector("#analysisOpenDictionaryManagerButton"),
  analysisPanel: document.querySelector("#analysisPanel"),
  analysisHeaderTools: document.querySelector("#analysisHeaderTools"),
  qualityNoDictionaryNotice: document.querySelector("#qualityNoDictionaryNotice"),
  qualityOpenDictionaryManagerButton: document.querySelector("#qualityOpenDictionaryManagerButton"),
  qualityPanel: document.querySelector("#qualityPanel"),
  qualityHeaderTools: document.querySelector("#qualityHeaderTools"),
  settingsForm: document.querySelector("#settingsForm"),
  glossStyleRows: [...document.querySelectorAll("[data-gloss-style]")],
  showEmptyEntrySectionsInput: document.querySelector("#showEmptyEntrySectionsInput"),
  searchFieldEnabledInputs: [...document.querySelectorAll("[data-search-enabled]")],
  searchFieldFuzzyInputs: [...document.querySelectorAll("[data-search-fuzzy]")],
  searchNfcInput: document.querySelector("#searchNfcInput"),
  searchCaseFoldingInput: document.querySelector("#searchCaseFoldingInput"),
  searchNormalizationRuleList: document.querySelector("#searchNormalizationRuleList"),
  addSearchNormalizationRuleButton: document.querySelector("#addSearchNormalizationRuleButton"),
  sourceFuzzyInput: document.querySelector("#sourceFuzzyInput"),
  searchHighlightInput: document.querySelector("#searchHighlightInput"),
  savePartialOnSwitchInput: document.querySelector("#savePartialOnSwitchInput"),
  saveFullOnSwitchInput: document.querySelector("#saveFullOnSwitchInput"),
  newEntryButtonActionInput: document.querySelector("#newEntryButtonActionInput"),
  corpusAutoSaveInput: document.querySelector("#corpusAutoSaveInput"),
  docsAutoSaveInput: document.querySelector("#docsAutoSaveInput"),
  allowEmptyPronunciationInput: document.querySelector("#allowEmptyPronunciationInput"),
  allowEmptyTagsInput: document.querySelector("#allowEmptyTagsInput"),
  allowEmptyDefinitionsInput: document.querySelector("#allowEmptyDefinitionsInput"),
  ipaKeyboardInput: document.querySelector("#ipaKeyboardInput"),
  docsNoDictionaryNotice: document.querySelector("#docsNoDictionaryNotice"),
  docsOpenDictionaryManagerButton: document.querySelector("#docsOpenDictionaryManagerButton"),
  docsPanel: document.querySelector("#docsPanel"),
  docsModeControl: document.querySelector("#docsModeControl"),
  docsMarkdownInput: document.querySelector("#docsMarkdownInput"),
  docsPreview: document.querySelector("#docsPreview"),
  saveDocsButton: document.querySelector("#saveDocsButton"),
  corpusNoDictionaryNotice: document.querySelector("#corpusNoDictionaryNotice"),
  corpusOpenDictionaryManagerButton: document.querySelector("#corpusOpenDictionaryManagerButton"),
  corpusPanel: document.querySelector("#corpusPanel"),
  corpusBrowserSlot: document.querySelector("#corpusBrowserSlot"),
  newCorpusItemButton: document.querySelector("#newCorpusItemButton"),
  corpusSearchInput: document.querySelector("#corpusSearchInput"),
  corpusItemList: document.querySelector("#corpusItemList"),
  corpusEditor: document.querySelector("#corpusEditor"),
  morphologyFunctionsNoDictionaryNotice: document.querySelector("#morphologyFunctionsNoDictionaryNotice"),
  morphologyFunctionsOpenDictionaryManagerButton: document.querySelector("#morphologyFunctionsOpenDictionaryManagerButton"),
  morphologyFunctionsPanel: document.querySelector("#morphologyFunctionsPanel"),
  morphologyFunctionsForm: document.querySelector("#morphologyFunctionsForm"),
  morphologyTablesNoDictionaryNotice: document.querySelector("#morphologyTablesNoDictionaryNotice"),
  morphologyTablesOpenDictionaryManagerButton: document.querySelector("#morphologyTablesOpenDictionaryManagerButton"),
  morphologyTablesPanel: document.querySelector("#morphologyTablesPanel"),
  morphologyTablesHeader: document.querySelector("#morphologyTablesHeader"),
  morphologyTablesHeaderTools: document.querySelector("#morphologyTablesHeaderTools"),
  morphologyLeftVObjectsInput: document.querySelector("#morphologyLeftVObjectsInput"),
  morphologyRightVObjectsInput: document.querySelector("#morphologyRightVObjectsInput"),
  morphologyTablesInfoButton: document.querySelector("#morphologyTablesInfoButton"),
  corpusSyntaxButton: document.querySelector("#corpusSyntaxButton"),
  infoDialog: document.querySelector("#infoDialog"),
  infoDialogTitle: document.querySelector("#infoDialogTitle"),
  infoDialogBody: document.querySelector("#infoDialogBody"),
  closeInfoDialogButton: document.querySelector("#closeInfoDialogButton"),
  quickEntryDialog: document.querySelector("#quickEntryDialog"),
  quickEntryPanel: document.querySelector("#quickEntryPanel"),
  quickEntryRecentToggle: document.querySelector("#quickEntryRecentToggle"),
  quickEntryRecentSummary: document.querySelector("#quickEntryRecentSummary"),
  quickEntryRecentScroller: document.querySelector("#quickEntryRecentScroller"),
  quickEntryRecentList: document.querySelector("#quickEntryRecentList"),
  quickEntryRecentStatus: document.querySelector("#quickEntryRecentStatus"),
  quickEntryAnnouncement: document.querySelector("#quickEntryAnnouncement"),
  quickEntryFields: document.querySelector("#quickEntryFields"),
  quickEntryDefinitionTagsInput: document.querySelector("#quickEntryDefinitionTagsInput"),
  quickEntryMessage: document.querySelector("#quickEntryMessage"),
  closeQuickEntryButton: document.querySelector("#closeQuickEntryButton"),
  quickEntryFullEditButton: document.querySelector("#quickEntryFullEditButton"),
  quickEntrySubmitButton: document.querySelector("#quickEntrySubmitButton"),
  ipaNoDictionaryNotice: document.querySelector("#ipaNoDictionaryNotice"),
  ipaOpenDictionaryManagerButton: document.querySelector("#ipaOpenDictionaryManagerButton"),
  ipaPanel: document.querySelector("#ipaPanel"),
  ipaHeader: document.querySelector("#ipaHeader"),
  ipaSandboxRow: document.querySelector("#ipaSandboxRow"),
  ipaSandboxPanel: document.querySelector("#ipaSandboxPanel"),
  ipaSandboxToggle: document.querySelector("#ipaSandboxToggle"),
  tagsView: document.querySelector("#tagsView"),
  tagsPanel: document.querySelector("#tagsPanel"),
  tagsNoDictionaryNotice: document.querySelector("#tagsNoDictionaryNotice"),
  tagsOpenDictionaryManagerButton: document.querySelector("#tagsOpenDictionaryManagerButton"),
  tagManagerSummary: document.querySelector("#tagManagerSummary"),
  tagManagerSearchInput: document.querySelector("#tagManagerSearchInput"),
  tagManagerViewControl: document.querySelector("#tagManagerViewControl"),
  tagManagerAddButton: document.querySelector("#tagManagerAddButton"),
  tagManagerDisplayToggle: document.querySelector("#tagManagerDisplayToggle"),
  tagManagerDisplayPanel: document.querySelector("#tagManagerDisplayPanel"),
  tagDisplayDrawer: document.querySelector("#tagDisplayDrawer"),
  tagDisplayCloseButton: document.querySelector("#tagDisplayCloseButton"),
  tagManagerZones: document.querySelector("#tagManagerZones"),
  entryListTagDisplayLimitHint: document.querySelector("#entryListTagDisplayLimitHint"),
  ipaForm: document.querySelector("#ipaForm"),
  ipaMappingList: document.querySelector("#ipaMappingList"),
  addIpaMappingButton: document.querySelector("#addIpaMappingButton"),
  ipaMappingHelpButton: document.querySelector("#ipaMappingHelpButton"),
  ipaSyllableHelpButton: document.querySelector("#ipaSyllableHelpButton"),
  ipaVowelsInput: document.querySelector("#ipaVowelsInput"),
  ipaSyllableSeparatorInput: document.querySelector("#ipaSyllableSeparatorInput"),
  ipaOnsetClustersInput: document.querySelector("#ipaOnsetClustersInput"),
  ipaCodaClustersInput: document.querySelector("#ipaCodaClustersInput"),
  ipaComplexPhonemesInput: document.querySelector("#ipaComplexPhonemesInput"),
  ipaDefaultStressInput: document.querySelector("#ipaDefaultStressInput"),
  ipaUnstressMonosyllablesInput: document.querySelector("#ipaUnstressMonosyllablesInput"),
  ipaSandboxInput: document.querySelector("#ipaSandboxInput"),
  ipaSandboxMapped: document.querySelector("#ipaSandboxMapped"),
  ipaSandboxSyllables: document.querySelector("#ipaSandboxSyllables"),
  ipaSandboxFinal: document.querySelector("#ipaSandboxFinal"),
  contentGrid: document.querySelector(".content-grid"),
  managerGrid: document.querySelector("#managerGrid"),
  lexicalNetworkOverlay: document.querySelector("#lexicalNetworkOverlay"),
  lexicalNetworkPanel: document.querySelector("#lexicalNetworkPanel"),
  closeLexicalNetworkButton: document.querySelector("#closeLexicalNetworkButton"),
  networkTitle: document.querySelector("#networkTitle"),
  networkViewport: document.querySelector("#networkViewport"),
  networkSvg: document.querySelector("#networkSvg"),
  networkSections: document.querySelector("#networkSections"),
  networkEdges: document.querySelector("#networkEdges"),
  networkNodes: document.querySelector("#networkNodes"),
  networkStatus: document.querySelector("#networkStatus"),
  networkSourceCount: document.querySelector("#networkSourceCount"),
  networkDerivedCount: document.querySelector("#networkDerivedCount"),
  confirmDialog: document.querySelector("#confirmDialog"),
  confirmDialogTitle: document.querySelector("#confirmDialogTitle"),
  confirmDialogMessage: document.querySelector("#confirmDialogMessage"),
  confirmDialogInput: document.querySelector("#confirmDialogInput"),
  confirmCancelButton: document.querySelector("#confirmCancelButton"),
  confirmAlternateButton: document.querySelector("#confirmAlternateButton"),
  confirmAcceptButton: document.querySelector("#confirmAcceptButton"),
  toast: document.querySelector("#toast"),
};

function staleContentUpdateElements(surface) {
  return surface === "detail"
    ? { frame: elements.entryDetailPanel, overlay: elements.entryDetailUpdateOverlay }
    : { frame: elements.entryListUpdateFrame, overlay: elements.entryListUpdateOverlay };
}

function syncStaleContentUpdate(surface) {
  const update = staleContentUpdates[surface];
  const { frame, overlay } = staleContentUpdateElements(surface);
  if (!update || !frame || !overlay) {
    return;
  }
  frame.classList.toggle("content-updating", update.showing);
  frame.setAttribute("aria-busy", String(update.pending));
  overlay.hidden = !update.showing;
  if (surface === "detail" && elements.entryDisplay) {
    elements.entryDisplay.inert = update.pending && update.hasStaleContent;
  }
}

function beginStaleContentUpdate(surface, hasStaleContent) {
  const update = staleContentUpdates[surface];
  if (!update) {
    return 0;
  }
  if (update.timer) {
    window.clearTimeout(update.timer);
  }
  const token = ++staleContentUpdateSequence;
  update.token = token;
  update.timer = 0;
  update.pending = true;
  update.hasStaleContent = Boolean(hasStaleContent);
  update.showing = false;
  syncStaleContentUpdate(surface);
  if (update.hasStaleContent) {
    update.timer = window.setTimeout(() => {
      if (update.token !== token || !update.pending) {
        return;
      }
      update.timer = 0;
      update.showing = true;
      syncStaleContentUpdate(surface);
    }, STALE_CONTENT_UPDATE_DELAY_MS);
  }
  return token;
}

function finishStaleContentUpdate(surface, token = null) {
  const update = staleContentUpdates[surface];
  if (!update || (token !== null && update.token !== token)) {
    return;
  }
  if (update.timer) {
    window.clearTimeout(update.timer);
  }
  update.timer = 0;
  update.pending = false;
  update.hasStaleContent = false;
  update.showing = false;
  syncStaleContentUpdate(surface);
}

function staleContentUpdateRetainsContent(surface) {
  const update = staleContentUpdates[surface];
  return Boolean(update?.pending && update.hasStaleContent);
}

function t(key) {
  return i18n[currentLanguage][key] || i18n.zh[key] || key;
}

function readCachedUiPreferences() {
  try {
    const raw = localStorage.getItem(UI_PREFERENCES_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const preferences = JSON.parse(raw);
    return {
      ...(preferences.uiTheme === "dark" || preferences.uiTheme === "light"
        ? { uiTheme: preferences.uiTheme }
        : {}),
      ...(SKIN_OPTIONS.some((option) => option.id === preferences.uiSkin)
        ? { uiSkin: preferences.uiSkin }
        : {}),
      ...(DENSITY_OPTIONS.some((option) => option.id === preferences.uiDensity)
        ? { uiDensity: preferences.uiDensity }
        : {}),
    };
  } catch (error) {
    return {};
  }
}

function cacheUiPreferences(preferences = {}) {
  const cached = readCachedUiPreferences();
  const next = {
    uiTheme: normalizeUiTheme(preferences.uiTheme ?? cached.uiTheme ?? currentTheme),
    uiSkin: normalizeUiSkin(preferences.uiSkin ?? cached.uiSkin ?? currentSkin),
    uiDensity: normalizeUiDensity(
      preferences.uiDensity ?? cached.uiDensity ?? currentDensity,
    ),
  };
  try {
    localStorage.setItem(UI_PREFERENCES_STORAGE_KEY, JSON.stringify(next));
  } catch (error) {
    // Ignore storage failures; server-side preferences remain authoritative.
  }
}

function hydrateInitialUiPreferences() {
  const cached = readCachedUiPreferences();
  currentTheme = normalizeUiTheme(cached.uiTheme ?? currentTheme);
  currentSkin = normalizeUiSkin(cached.uiSkin ?? currentSkin);
  currentDensity = normalizeUiDensity(cached.uiDensity ?? currentDensity);
  state.uiTheme = currentTheme;
  state.uiSkin = currentSkin;
  state.uiDensity = currentDensity;
  applyAppearance();
}

function finishAppBoot() {
  requestAnimationFrame(() => {
    updateListSidebarHeight();
    document.body.classList.remove("app-booting");
    document.body.classList.add("app-boot-settling");
    requestAnimationFrame(() => {
      document.body.classList.remove("app-boot-settling");
    });
  });
}

function formatText(key, values = {}) {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    t(key),
  );
}

function closeConfirmDialog(result) {
  if (!confirmDialogResolver) {
    return;
  }
  elements.confirmDialog.hidden = true;
  elements.confirmAlternateButton.hidden = true;
  if (confirmDialogPrompt) {
    confirmDialogPrompt = null;
    elements.confirmDialogInput.hidden = true;
    elements.confirmDialogInput.value = "";
    elements.confirmDialogMessage.hidden = false;
    [elements.confirmDialogInput, elements.confirmCancelButton, elements.confirmAcceptButton].forEach((control) => {
      control.disabled = false;
    });
  }
  confirmDialogLayer.close();
  confirmDialogLayer = null;
  const resolver = confirmDialogResolver;
  confirmDialogResolver = null;
  resolver(result);
}

// Every prompt shares one dialog; a new prompt closes the previous one before it shows.
function showConfirmDialog() {
  elements.confirmDialog.hidden = false;
  confirmDialogLayer = appOverlays.open({
    element: elements.confirmDialog,
    trapFocus: true,
    shortcuts: { newEntry: "swallow", app: "pass", pageSave: "swallow" },
    onEscape() {
      if (!confirmDialogPrompt?.busy) {
        closeConfirmDialog(confirmDialogResults.cancel);
      }
    },
    // In a save / discard / cancel prompt the save shortcut answers Save; in other
    // confirmations it does nothing, so it never saves the form underneath.
    onKeydown(event) {
      if (!isSaveShortcutEvent(event)) {
        return false;
      }
      event.preventDefault();
      if (confirmDialogResults.accept === "save" && !event.repeat) {
        closeConfirmDialog("save");
      }
      return true;
    },
  });
}

function closeInfoDialog() {
  infoDialogLayer.close();
  infoDialogLayer = null;
  elements.infoDialog.hidden = true;
  elements.infoDialogTitle.textContent = "";
  elements.infoDialogBody.innerHTML = "";
  infoDialogReturnFocus?.focus({ preventScroll: true });
  infoDialogReturnFocus = null;
}

function infoDialogTextHtml(text) {
  return String(text || "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function morphologyTablesInfoHtml() {
  return `
    <p>${escapeHtml(t("morphologyRuleMatchingHelp"))}</p>
    <p>${escapeHtml(t("morphologySlotAssignmentHelp"))}</p>
    <p>${escapeHtml(t("morphologySavedCountsHelp"))}</p>
    <div class="syntax-help">
      <h3>${escapeHtml(t("morphologySyntaxTitle"))}</h3>
      <p>${escapeHtml(t("morphologySyntaxIntro"))}</p>
      <ul>
        <li>${escapeHtml(t("morphologySyntaxLemma"))}</li>
        <li>${escapeHtml(t("morphologySyntaxReplace"))}</li>
        <li>${escapeHtml(t("morphologySyntaxCondition"))}</li>
        <li>${escapeHtml(t("morphologySyntaxContext"))}</li>
        <li>${escapeHtml(t("morphologySyntaxElse"))}</li>
        <li>${escapeHtml(t("morphologySyntaxSpacing"))}</li>
      </ul>
      <p>${escapeHtml(t("morphologySyntaxExamples"))}</p>
    </div>
  `;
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

function shortcutHelpHtml() {
  const groups = SHORTCUT_HELP_GROUPS.map(({ title, rows }) => `
    <section class="shortcut-help-group">
      <h3>${escapeHtml(t(title))}</h3>
      <dl>
        ${rows.map(([keys, label]) => `<div><dt><kbd>${escapeHtml(keys)}</kbd></dt><dd>${escapeHtml(t(label))}</dd></div>`).join("")}
      </dl>
    </section>
  `).join("");
  return `<div class="shortcut-help"><p>${escapeHtml(t("shortcutHelpIntro"))}</p>${groups}</div>`;
}

function appInfoDialog(title, options = {}) {
  infoDialogReturnFocus = document.activeElement;
  elements.infoDialogTitle.textContent = title;
  elements.infoDialogBody.innerHTML = options.html || infoDialogTextHtml(options.text);
  elements.infoDialog.hidden = false;
  infoDialogLayer = appOverlays.open({
    element: elements.infoDialog,
    trapFocus: true,
    shortcuts: { newEntry: "swallow", app: "pass", pageSave: "swallow" },
    onEscape: closeInfoDialog,
  });
  elements.closeInfoDialogButton.focus();
}

function appConfirm(message, options = {}) {
  return new Promise((resolve) => {
    if (confirmDialogResolver) {
      closeConfirmDialog(false);
    }
    confirmDialogResolver = resolve;
    elements.confirmDialogTitle.textContent = options.title || t("confirmTitle");
    elements.confirmDialogMessage.textContent = message;
    elements.confirmCancelButton.textContent = options.cancelText || t("cancel");
    elements.confirmAlternateButton.hidden = true;
    elements.confirmAcceptButton.textContent = options.confirmText || t("confirm");
    elements.confirmCancelButton.hidden = Boolean(options.alert);
    confirmDialogResults = { cancel: false, alternate: false, accept: true };
    elements.confirmAcceptButton.dataset.controlTone = options.danger ? "danger" : "accent";
    elements.confirmAcceptButton.dataset.controlEmphasis = "solid";
    showConfirmDialog();
    elements.confirmAcceptButton.focus();
  });
}

// A confirmation with a one-line text field. describe(value) gives the note
// under the field and the confirm button's label, or disabled: true.
// confirm(value) runs with the dialog busy (field and buttons disabled, Esc
// and outside clicks ignored) and resolves true to close the dialog with the
// value, or false to stay open, after an error or a changed description.
// Cancelling resolves null.
function appTextPrompt({ title, label, value = "", maxLength, describe, confirm }) {
  return new Promise((resolve) => {
    if (confirmDialogResolver) {
      closeConfirmDialog(confirmDialogResults.cancel);
    }
    confirmDialogResolver = resolve;
    confirmDialogResults = { cancel: null, alternate: null, accept: null };
    confirmDialogPrompt = { describe, confirm, busy: false, disabled: false };
    elements.confirmDialogTitle.textContent = title;
    const input = elements.confirmDialogInput;
    input.hidden = false;
    input.value = value;
    if (maxLength) {
      input.maxLength = maxLength;
    } else {
      input.removeAttribute("maxlength");
    }
    input.setAttribute("aria-label", label);
    elements.confirmCancelButton.textContent = t("cancel");
    elements.confirmCancelButton.hidden = false;
    elements.confirmAlternateButton.hidden = true;
    elements.confirmAcceptButton.dataset.controlTone = "accent";
    elements.confirmAcceptButton.dataset.controlEmphasis = "solid";
    refreshConfirmDialogPrompt();
    showConfirmDialog();
    input.focus();
    input.select();
  });
}

function refreshConfirmDialogPrompt() {
  const prompt = confirmDialogPrompt;
  const { message = "", confirmText, disabled = false } = prompt.describe(elements.confirmDialogInput.value);
  elements.confirmDialogMessage.textContent = message;
  elements.confirmDialogMessage.hidden = !message;
  elements.confirmAcceptButton.textContent = confirmText;
  prompt.disabled = disabled;
  elements.confirmDialogInput.disabled = prompt.busy;
  elements.confirmCancelButton.disabled = prompt.busy;
  elements.confirmAcceptButton.disabled = prompt.busy || disabled;
}

async function acceptConfirmDialogPrompt() {
  const prompt = confirmDialogPrompt;
  if (!prompt || prompt.busy || prompt.disabled) {
    return;
  }
  const { value } = elements.confirmDialogInput;
  prompt.busy = true;
  refreshConfirmDialogPrompt();
  let done = false;
  try {
    done = await prompt.confirm(value);
  } finally {
    if (confirmDialogPrompt === prompt) {
      prompt.busy = false;
      if (done) {
        closeConfirmDialog(value);
      } else {
        refreshConfirmDialogPrompt();
        elements.confirmDialogInput.focus();
      }
    }
  }
}

function appEditSwitchPrompt(message) {
  return new Promise((resolve) => {
    if (confirmDialogResolver) {
      closeConfirmDialog(false);
    }
    confirmDialogResolver = resolve;
    confirmDialogResults = { cancel: "cancel", alternate: "discard", accept: "save" };
    elements.confirmDialogTitle.textContent = t("confirmTitle");
    elements.confirmDialogMessage.textContent = message;
    elements.confirmCancelButton.textContent = t("cancel");
    elements.confirmCancelButton.hidden = false;
    elements.confirmAlternateButton.textContent = t("editSwitchDiscard");
    elements.confirmAlternateButton.hidden = false;
    elements.confirmAcceptButton.textContent = t("editSwitchSave");
    elements.confirmAcceptButton.dataset.controlTone = "accent";
    elements.confirmAcceptButton.dataset.controlEmphasis = "solid";
    showConfirmDialog();
    elements.confirmAcceptButton.focus();
  });
}

const API_ERROR_TOAST_KEYS = {
  request_body_too_large: "apiErrorRequestBodyTooLarge",
  invalid_json_body: "apiErrorInvalidJsonBody",
  invalid_ui_language: "apiErrorInvalidUiLanguage",
  invalid_ui_theme: "apiErrorInvalidUiTheme",
  invalid_ui_skin: "apiErrorInvalidUiSkin",
  invalid_import_payload: "apiErrorInvalidImportPayload",
  invalid_dictionary_id: "apiErrorInvalidDictionaryId",
  dictionary_not_found: "apiErrorDictionaryNotFound",
  dictionary_id_exists: "apiErrorDictionaryIdExists",
  duplicate_entity_ids: "apiErrorDuplicateEntityIds",
  duplicate_entity_ids_scoped: "apiErrorDuplicateEntityIdsScoped",
  invalid_entry_payload: "apiErrorInvalidEntryPayload",
  invalid_source_reference: "apiErrorInvalidEntryPayload",
  invalid_source_target: "apiErrorEntryNotFound",
  duplicate_source_target: "duplicateSourceTarget",
  self_source_reference: "selfSourceReference",
  source_binding_conflict: "sourceBindingConflict",
  invalid_source_binding: "apiErrorInvalidEntryPayload",
  invalid_tag_registry: "apiErrorInvalidTagRegistry",
  invalid_entry_updates_payload: "apiErrorInvalidEntryUpdatesPayload",
  entry_not_found: "apiErrorEntryNotFound",
  invalid_settings_payload: "apiErrorInvalidSettingsPayload",
  invalid_docs_payload: "apiErrorInvalidDocsPayload",
  invalid_corpus_payload: "apiErrorInvalidCorpusPayload",
  invalid_corpus_query: "apiErrorInvalidCorpusQuery",
  corpus_item_not_found: "apiErrorCorpusItemNotFound",
  corpus_item_linked: "apiErrorCorpusItemLinked",
  corpus_link_not_found: "apiErrorCorpusLinkNotFound",
  invalid_corpus_move: "apiErrorInvalidCorpusMove",
  invalid_corpus_group_rename: "apiErrorInvalidCorpusGroupRename",
  corpus_group_not_found: "apiErrorCorpusGroupNotFound",
  corpus_group_rename_conflict: "apiErrorCorpusGroupRenameConflict",
  invalid_example_reference: "apiErrorInvalidExampleReference",
  invalid_morphology_payload: "apiErrorInvalidMorphologyPayload",
  invalid_entry_morphology: "apiErrorInvalidEntryMorphology",
  invalid_morphology_slot: "apiErrorInvalidMorphologySlot",
  invalid_morphology_match_rule: "apiErrorInvalidMorphologyMatchRule",
  invalid_morphology_shape: "apiErrorInvalidMorphologyShape",
  invalid_morphology_inheritance: "apiErrorInvalidMorphologyInheritance",
  morphology_coordinates_changed: "apiErrorMorphologyCoordinatesChanged",
  invalid_morphology_cell: "apiErrorInvalidMorphologyCell",
  invalid_morphology_override: "apiErrorInvalidMorphologyOverride",
  morphology_references_in_use: "apiErrorMorphologyReferencesInUse",
  morphology_table_has_children: "apiErrorMorphologyTableHasChildren",
  incompatible_sqlite_schema: "apiErrorIncompatibleSqliteSchema",
  invalid_ipa_settings_payload: "apiErrorInvalidIpaSettingsPayload",
  unsupported_entry_patch_fields: "apiErrorUnsupportedEntryPatchFields",
  entry_patch_tags_invalid: "apiErrorEntryPatchTagsInvalid",
  entry_patch_pronunciation_invalid: "apiErrorEntryPatchPronunciationInvalid",
  system_file_permission: "apiErrorSystemFilePermission",
  system_disk_full: "apiErrorSystemDiskFull",
  system_file_busy: "apiErrorSystemFileBusy",
  system_file_missing: "apiErrorSystemFileMissing",
  system_json_parse: "apiErrorSystemJsonParse",
  unknown_error: "apiErrorUnknown",
};

function apiErrorToastMessage(error, fallbackKey = "saveFailed") {
  // The server reports the same rule error codes as the settings form check.
  if (error?.code === "invalid_search_normalization_rule") {
    return `${t(fallbackKey)}：${searchNormalizationValidationMessage(error.details?.errors?.[0])}`;
  }
  const key = API_ERROR_TOAST_KEYS[error?.code] || (error instanceof TypeError ? "apiErrorNetwork" : "");
  const detail = key ? t(key) : "";
  if (!detail) {
    return t(fallbackKey);
  }
  return `${t(fallbackKey)}：${detail}`;
}

function showApiErrorToast(error, fallbackKey = "saveFailed") {
  if (showDuplicateEntityIdError(error)) {
    console.error(error);
    return;
  }
  showToast(apiErrorToastMessage(error, fallbackKey));
  console.error(error);
}

function duplicateEntityTypeLabel(type) {
  const keys = {
    entry: "entryEntity",
    definition: "definitionEntity",
    morphologyTemplateGroup: "morphologyTemplateGroupEntity",
    morphologyTemplateTable: "morphologyTemplateTableEntity",
    morphologySlot: "morphologySlotEntity",
    morphologyRow: "morphologyRowEntity",
    morphologyColumn: "morphologyColumnEntity",
    corpusItem: "corpusItem",
  };
  return keys[type] ? t(keys[type]) : String(type || "");
}

function showDuplicateEntityIdError(error) {
  if (!["duplicate_entity_ids", "duplicate_entity_ids_scoped"].includes(error?.code)) {
    return false;
  }
  const duplicates = Array.isArray(error?.details?.duplicates) ? error.details.duplicates : [];
  if (!duplicates.length) {
    return false;
  }
  const details = duplicates.map((duplicate) => {
    const types = [...new Set((duplicate.types || []).map(duplicateEntityTypeLabel).filter(Boolean))].join(", ");
    return types ? `${duplicate.id} (${types})` : String(duplicate.id || "");
  }).filter(Boolean).join("\n");
  appConfirm(formatText("duplicateEntityIdsMessage", { details }), {
    title: t("duplicateEntityIdsTitle"),
    alert: true,
  });
  return true;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  if (!response.ok) {
    const text = await response.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch (error) {
      payload = null;
    }
    const apiError = new Error(payload?.error?.message || text || `HTTP ${response.status}`);
    apiError.status = response.status;
    apiError.code = payload?.error?.code || "";
    apiError.details = payload?.error?.details;
    throw apiError;
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}

async function loadState() {
  try {
    const serverState = await api("/api/state");
    backendAvailable = true;
    backendMessage = "";
    currentLanguage = serverState.uiLanguage;
    currentTheme = serverState.uiTheme;
    currentSkin = serverState.uiSkin;
    currentDensity = serverState.uiDensity;
    cacheUiPreferences({ uiTheme: currentTheme, uiSkin: currentSkin, uiDensity: currentDensity });
    await applyServerState({
      ...serverState,
      selectedEntryId: state.selectedEntryId,
      selectedDictionaryConfigId: state.selectedDictionaryConfigId || serverState.activeDictionaryId,
      activeView: state.activeView,
    });
  } catch (error) {
    backendAvailable = false;
    backendMessage = location.protocol === "file:" ? t("backendFileMessage") : t("backendApiMessage");
    console.error(error);
  }

  render();
  finishAppBoot();
}

function normalizeDictionarySummary(summary) {
  return summary ? { entryCount: summary.entryCount, rootCount: summary.rootCount } : null;
}

function mergeDictionaryMetadataSnapshot(previous, metadata) {
  return {
    ...previous,
    id: metadata.id,
    name: metadata.name,
    language: metadata.language,
    description: metadata.description,
    createdAt: metadata.createdAt,
    updatedAt: metadata.updatedAt,
    summary: metadata.summary || previous.summary || null,
  };
}

async function fetchDictionaryWorkspace(dictionaryId) {
  return api(`/api/dictionaries/${encodeURIComponent(dictionaryId)}`);
}

async function ensureDictionarySnapshotLoaded(dictionaryId) {
  if (!dictionaryId || loadedDictionaryIds.has(dictionaryId)) {
    return null;
  }
  const workspace = await fetchDictionaryWorkspace(dictionaryId);
  const normalized = replaceDictionaryInState(workspace);
  loadedDictionaryIds.add(normalized.id);
  return normalized;
}

async function applyServerState(source) {
  const previousDictionaryIds = new Set(state.dictionaries.map((dictionary) => dictionary.id));
  const previousLoadedById = new Map(
    state.dictionaries
      .filter((dictionary) => loadedDictionaryIds.has(dictionary.id))
      .map((dictionary) => [dictionary.id, dictionary]),
  );
  const normalizedState = normalizeState(source);
  const nextLoadedDictionaryIds = new Set();
  const nextDictionaryIds = new Set(normalizedState.dictionaries.map((dictionary) => dictionary.id));

  previousDictionaryIds.forEach((dictionaryId) => {
    if (!nextDictionaryIds.has(dictionaryId)) {
      invalidateDictionaryQueryCache(dictionaryId);
    }
  });

  normalizedState.dictionaries = normalizedState.dictionaries.map((dictionary) => {
    const previous = previousLoadedById.get(dictionary.id);
    if (previous && previous.updatedAt === dictionary.updatedAt) {
      nextLoadedDictionaryIds.add(dictionary.id);
      return mergeDictionaryMetadataSnapshot(previous, dictionary);
    }
    if (previous) {
      invalidateDictionaryQueryCache(dictionary.id);
    }

    return dictionary;
  });

  state = normalizedState;
  loadedDictionaryIds = nextLoadedDictionaryIds;
  await ensureDictionarySnapshotLoaded(state.activeDictionaryId);
}

function normalizeState(source) {
  return {
    activeDictionaryId: source.activeDictionaryId || "",
    selectedEntryId: source.selectedEntryId || "",
    selectedDictionaryConfigId: source.selectedDictionaryConfigId || source.activeDictionaryId || "",
    activeView: source.activeView || "editor",
    uiLanguage: source.uiLanguage,
    uiTheme: source.uiTheme,
    uiSkin: source.uiSkin,
    uiDensity: source.uiDensity,
    dictionaries: source.dictionaries.map(normalizeDictionaryMetadata),
  };
}

// An empty name is valid data; only its display falls back to the localized default.
function normalizeDictionaryMetadata(dictionary) {
  return {
    id: dictionary.id,
    name: dictionary.name || t("unnamedDictionary"),
    language: dictionary.language,
    description: dictionary.description,
    createdAt: dictionary.createdAt,
    updatedAt: dictionary.updatedAt,
    summary: normalizeDictionarySummary(dictionary.summary),
  };
}

function normalizeDictionary(dictionary) {
  return {
    id: dictionary.id || uid("dict"),
    name: dictionary.name || t("unnamedDictionary"),
    language: dictionary.language || "",
    description: dictionary.description || "",
    settings: normalizeDictionarySettings(dictionary.settings),
    tagRegistry: dictionary.tagRegistry,
    docs: normalizeDocs(dictionary.docs),
    morphology: normalizeMorphology(dictionary.morphology),
    createdAt: dictionary.createdAt || new Date().toISOString(),
    updatedAt: dictionary.updatedAt || new Date().toISOString(),
    summary: normalizeDictionarySummary(dictionary.summary),
  };
}

function defaultEntrySearchProfile(dictionary = activeDictionary()) {
  const search = dictionarySettings(dictionary).search;
  return {
    fields: Object.fromEntries(ENTRY_SEARCH_FIELD_KEYS.map((field) => [
      field,
      {
        enabled: search.fields[field].enabled,
        fuzzy: search.fields[field].fuzzy,
      },
    ])),
  };
}

function normalizeRuntimeEntrySearchProfile(profile, dictionary = activeDictionary()) {
  const defaults = defaultEntrySearchProfile(dictionary);
  const normalized = entrySearchModel.normalizeEntrySearchSettings({
    fields: profile?.fields || defaults.fields,
  });
  if (!entrySearchModel.searchSettingsHaveEnabledField(normalized)) {
    return defaults;
  }
  return {
    fields: Object.fromEntries(ENTRY_SEARCH_FIELD_KEYS.map((field) => [
      field,
      {
        enabled: normalized.fields[field].enabled,
        fuzzy: normalized.fields[field].fuzzy,
      },
    ])),
  };
}

function runtimeEntrySearchProfile(dictionary = activeDictionary()) {
  if (!dictionary?.id) {
    return defaultEntrySearchProfile(dictionary);
  }
  if (!runtimeEntrySearchProfiles.has(dictionary.id)) {
    runtimeEntrySearchProfiles.set(dictionary.id, defaultEntrySearchProfile(dictionary));
  }
  return runtimeEntrySearchProfiles.get(dictionary.id);
}

function setRuntimeEntrySearchProfile(profile, dictionary = activeDictionary()) {
  if (!dictionary?.id) {
    return;
  }
  runtimeEntrySearchProfiles.set(
    dictionary.id,
    normalizeRuntimeEntrySearchProfile(profile, dictionary),
  );
  entrySearchRuntimeCache = {
    dictionary: null,
    search: null,
    profile: null,
    options: null,
  };
}

function runtimeEntrySearchProfileIsDefault(dictionary = activeDictionary()) {
  if (!dictionary) {
    return true;
  }
  return stableJson(runtimeEntrySearchProfile(dictionary))
    === stableJson(defaultEntrySearchProfile(dictionary));
}

let entrySearchRuntimeCache = {
  dictionary: null,
  search: null,
  profile: null,
  options: null,
};

function entrySearchQueryOptions(dictionary = activeDictionary()) {
  const search = dictionary?.settings?.search;
  const profile = runtimeEntrySearchProfile(dictionary);
  if (entrySearchRuntimeCache.dictionary === dictionary
    && entrySearchRuntimeCache.search === search
    && entrySearchRuntimeCache.profile === profile
    && entrySearchRuntimeCache.options) {
    return entrySearchRuntimeCache.options;
  }
  const normalizedSearch = entrySearchModel.normalizeEntrySearchSettings({
    ...search,
    fields: profile.fields,
  });
  const options = entrySearchModel.searchSettingsQueryOptions(normalizedSearch);
  entrySearchRuntimeCache = {
    dictionary,
    search,
    profile,
    options,
  };
  return options;
}

function normalizeEntrySearchText(value, dictionary = activeDictionary()) {
  return entrySearchQueryOptions(dictionary).normalizeText(value);
}

function entrySearchQuerySignature(dictionary = activeDictionary()) {
  const { fields, fuzzyFields, normalization } = entrySearchQueryOptions(dictionary);
  return [
    [...fields].join(","),
    [...fuzzyFields].join(","),
    stableJson(normalization),
  ].join("|");
}

function entrySectionLabel(section) {
  const labels = {
    definitions: t("definitions"),
    etymology: t("etymology"),
    derived: t("derivedEntries"),
    morphology: t("morphologyDisplay"),
    notes: t("entryNotes"),
  };
  return labels[section] || section;
}

function toolNavLabel(view) {
  const labels = {
    editor: t("entryEditor"),
    docs: t("languageDocs"),
    corpus: t("corpus"),
    analysis: t("analysis"),
    quality: t("qualityCheck"),
    ipa: t("ipaConfig"),
    tags: t("tagManager"),
    "morphology-functions": t("morphologyFunctions"),
    "morphology-tables": t("morphologyTables"),
    settings: t("otherSettings"),
    manager: t("dictionaryManager"),
  };
  return labels[view] || view;
}

function normalizeTagList(value) {
  return tagModel.normalizeTagList(value);
}

function parseTagListText(value) {
  return tagModel.parseTagListText(value);
}

function normalizeTagListSeparatorStyle(value) {
  return tagModel.normalizeTagListSeparatorStyle(value);
}

function serializeTagList(value, dictionaryOrSettings = activeDictionary()) {
  const settings = dictionaryOrSettings?.settings || dictionaryOrSettings || {};
  return tagModel.serializeTagList(value, settings.tagListSeparatorStyle);
}

function normalizeMorphology(morphology = {}) {
  return morphologyModel.normalizeMorphology(morphology, { ensureEntityId });
}

function normalizeIpaKeyboard(symbols) {
  return ipaModel.normalizeIpaKeyboard(symbols);
}

function splitSymbolList(value) {
  return ipaModel.splitSymbolList(value);
}

function normalizeIpaSettings(ipa = {}) {
  return ipaModel.normalizeIpaSettings(ipa);
}

function normalizeClusterList(value) {
  return ipaModel.normalizeClusterList(value);
}

function normalizeOnsetClusters(value) {
  return ipaModel.normalizeOnsetClusters(value);
}

function hasStressOutput(value) {
  return ipaModel.hasStressOutput(value);
}

function normalizeIpaRule(rule = {}) {
  return ipaModel.normalizeIpaRule(rule);
}

function activeDictionary() {
  return state.dictionaries.find((dictionary) => dictionary.id === state.activeDictionaryId) || null;
}

let defaultDictionarySettingsSnapshot = null;

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

// Loaded dictionaries carry settings normalized when they enter state; metadata
// placeholders and "no dictionary" have none. The shared defaults are frozen:
// forms and sort logic must copy before editing.
function dictionarySettings(dictionary = activeDictionary()) {
  if (dictionary?.settings) {
    return dictionary.settings;
  }
  defaultDictionarySettingsSnapshot ||= deepFreeze(normalizeDictionarySettings());
  return defaultDictionarySettingsSnapshot;
}

function selectedEntry() {
  const dictionary = activeDictionary();
  if (
    !dictionary
    || !state.selectedEntryId
    || selectedEntryDetailState.dictionaryId !== dictionary.id
    || selectedEntryDetailState.entryId !== state.selectedEntryId
    || selectedEntryDetailState.status !== "success"
  ) {
    return null;
  }
  return selectedEntryDetailState.entry;
}

function entryDetailCacheKey(dictionaryId, entryId) {
  return `entry-detail\u0000${dictionaryId}\u0000${entryId}`;
}

function resetSelectedEntryDetailState() {
  finishStaleContentUpdate("detail");
  entryDetailHasSettledContent = false;
  selectedEntryDetailLoadPromise = null;
  selectedEntryDetailState = {
    dictionaryId: "",
    entryId: "",
    status: "idle",
    entry: null,
    staleEntry: null,
    error: null,
    requestId: selectedEntryDetailState.requestId + 1,
  };
}

function cacheSavedEntryDetail(dictionaryId, entry) {
  if (!dictionaryId || !entry?.id) {
    return;
  }
  entryDetailCache.set(entryDetailCacheKey(dictionaryId, entry.id), entry, { dictionaryId });
  if (state.activeDictionaryId === dictionaryId && state.selectedEntryId === entry.id) {
    selectedEntryDetailState = {
      dictionaryId,
      entryId: entry.id,
      status: "success",
      entry,
      staleEntry: null,
      error: null,
      requestId: selectedEntryDetailState.requestId + 1,
    };
    finishStaleContentUpdate("detail");
  }
}

async function ensureSelectedEntryDetailLoaded() {
  const dictionary = activeDictionary();
  const entryId = state.selectedEntryId;
  if (!dictionary || !entryId) {
    resetSelectedEntryDetailState();
    return null;
  }
  if (
    selectedEntryDetailState.dictionaryId === dictionary.id
    && selectedEntryDetailState.entryId === entryId
    && selectedEntryDetailState.status === "success"
  ) {
    return selectedEntryDetailState.entry;
  }
  if (
    selectedEntryDetailState.dictionaryId === dictionary.id
    && selectedEntryDetailState.entryId === entryId
    && selectedEntryDetailState.status === "loading"
  ) {
    return selectedEntryDetailLoadPromise;
  }
  const requestId = selectedEntryDetailState.requestId + 1;
  const staleEntry = selectedEntryDetailState.status === "success"
    ? selectedEntryDetailState.entry
    : selectedEntryDetailState.staleEntry;
  const updateToken = beginStaleContentUpdate(
    "detail",
    Boolean(staleEntry && entryDetailHasSettledContent),
  );
  selectedEntryDetailState = {
    dictionaryId: dictionary.id,
    entryId,
    status: "loading",
    entry: null,
    staleEntry,
    error: null,
    requestId,
  };
  try {
    selectedEntryDetailLoadPromise = entryDetailCache.load({
      key: entryDetailCacheKey(dictionary.id, entryId),
      dictionaryId: dictionary.id,
      load: () => api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/${encodeURIComponent(entryId)}`),
    });
    const entry = await selectedEntryDetailLoadPromise;
    if (
      selectedEntryDetailState.requestId !== requestId
      || state.activeDictionaryId !== dictionary.id
      || state.selectedEntryId !== entryId
    ) {
      return entry;
    }
    selectedEntryDetailState = {
      dictionaryId: dictionary.id,
      entryId,
      status: "success",
      entry,
      staleEntry: null,
      error: null,
      requestId,
    };
    finishStaleContentUpdate("detail", updateToken);
    renderDetail();
    return entry;
  } catch (error) {
    if (selectedEntryDetailState.requestId === requestId) {
      selectedEntryDetailState = {
        dictionaryId: dictionary.id,
        entryId,
        status: "error",
        entry: null,
        staleEntry: null,
        error,
        requestId,
      };
      finishStaleContentUpdate("detail", updateToken);
      console.error(error);
      renderDetail();
    }
    return null;
  } finally {
    if (selectedEntryDetailState.requestId === requestId) {
      selectedEntryDetailLoadPromise = null;
    }
  }
}

function selectedDictionaryConfig() {
  return state.dictionaries.find((dictionary) => dictionary.id === state.selectedDictionaryConfigId) || null;
}

function tagRegistry(dictionary = activeDictionary()) {
  return dictionary?.tagRegistry;
}

function arrangedTags(tags, dictionary = activeDictionary()) {
  return tagModel.arrangeTags(tags, tagRegistry(dictionary));
}

// Changes when anything a tag shows or sorts by changes. Serialized once per
// registry array: arrays are replaced, never changed in place.
const tagRegistrySignatures = new WeakMap();
function tagRegistrySignature(dictionary = activeDictionary()) {
  const registry = tagRegistry(dictionary);
  if (!registry) {
    return "";
  }
  if (!tagRegistrySignatures.has(registry)) {
    tagRegistrySignatures.set(registry, stableJson(registry));
  }
  return tagRegistrySignatures.get(registry);
}

// The entry as a whole, in registry order: its own tags plus its definitions'
// tags. Summaries carry the server's `effectiveTags`; detail entries compute them.
function entryEffectiveTags(entry, dictionary = activeDictionary()) {
  return arrangedTags(
    Array.isArray(entry.effectiveTags) ? entry.effectiveTags : tagModel.effectiveEntryTags(entry),
    dictionary,
  );
}

function entryParts(entry, dictionary = activeDictionary()) {
  return tagModel.entryParts({ tags: entryEffectiveTags(entry, dictionary) }, tagRegistry(dictionary));
}

function entryPartText(entry, dictionary = activeDictionary(), { raw = false } = {}) {
  return entryParts(entry, dictionary)
    .map((part) => partLabelText(part, raw, dictionary))
    .join(", ");
}

// Definition parts of speech appear with their meanings in list and hover cards.
function entryOwnPartText(entry, dictionary, options) {
  return entryPartText({ tags: entry.tags || [] }, dictionary, options);
}

// Part-of-speech text shows the display replacement unless the raw tag is asked for.
function partLabelText(part, raw = false, dictionary = activeDictionary()) {
  return raw ? part : tagIdentityText(activeTagDisplayIdentity(part, dictionary));
}

function tagIsPart(tag, dictionary = activeDictionary()) {
  return tagModel.tagIsPart(tag, tagRegistry(dictionary));
}

function displayTag(tag, dictionary = activeDictionary()) {
  return tagModel.displayTag(tag, tagRegistry(dictionary));
}

function activeTagDisplayIdentity(tag, dictionary = activeDictionary()) {
  const value = String(tag || "");
  const row = tagModel.tagRegistryIndex(tagRegistry(dictionary)).get(value);
  return tagModel.displayIdentity(value, row?.displayLabel, row?.displayAmbiguous);
}

function entryListTagDisplayIdentity(tag, dictionary = activeDictionary()) {
  const settings = dictionarySettings(dictionary);
  if (settings.entryListRawTagDisplay) {
    return tagModel.displayIdentity(tag, tag, false);
  }
  return activeTagDisplayIdentity(tag, dictionary);
}

function tagIdentityText(identity) {
  return identity.rawLabel ? `${identity.label} (${identity.rawLabel})` : identity.label;
}

function tagIdentityHtml(identity) {
  return `<span>${escapeHtml(identity.label)}</span>${identity.rawLabel
    ? `<small class="tag-identity-raw">${escapeHtml(identity.rawLabel)}</small>`
    : ""}`;
}

function tagIsRedHighlighted(tag, dictionary = activeDictionary()) {
  return tagModel.tagColor(tag, tagRegistry(dictionary)) === "red";
}

function normalize(value) {
  return searchNormalizationModel.normalizeSearchText(value, {
    locale: currentLanguage === "zh" ? "zh-CN" : "en-US",
  });
}

function splitSourceText(value) {
  return String(value || "")
    .split(/[,，、]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function render(options = {}) {
  closeEntryContextMenu();
  ensureValidAppState();
  if (state.activeView !== "editor") {
    setEntrySearchConfigOpen(false);
    entryToolbarMenus?.closeMenus();
  }
  applyLocale();
  applyAppearance();
  renderShellNav();
  renderView();
  renderAvailability();
  renderShellEntryBrowser();
  renderMobileAppBar();
  renderHeader();
  renderToolNav();
  renderActiveView(options);
  restoreProcessScroll();
  scheduleListSidebarHeightUpdate();
  liquidGlassOpticalEngine?.syncMappedSurfaces();
}

function renderLocaleChange() {
  closeEntryContextMenu();
  applyLocale();
  applyAppearance();
  refreshEditableSurfaceLocale();
  renderShellNav();
  renderAvailability();
  renderShellEntryBrowser();
  renderMobileAppBar();
  renderHeader();
  renderToolNav();
  renderLocaleActiveView();
  restoreProcessScroll();
  scheduleListSidebarHeightUpdate();
  liquidGlassOpticalEngine?.syncMappedSurfaces();
}

function renderAppearanceChange() {
  hideAppTooltip();
  applyAppearance();
  applyLocale();
  liquidGlassOpticalEngine?.syncMappedSurfaces();
}

function changeThemeAppearance(theme, animate = false) {
  const root = document.documentElement;
  const update = () => {
    currentTheme = theme;
    state.uiTheme = theme;
    cacheUiPreferences({ uiTheme: theme });
    renderAppearanceChange();
  };
  const canAnimate = animate && !document.hidden
    && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    && typeof document.startViewTransition === "function"
    && CSS.supports("mask-image", "linear-gradient(black, transparent)");

  const scope = canAnimate ? "theme-switching" : "theme-switching-instant";
  let transition = null;
  root.classList.add(scope);
  try {
    if (canAnimate) {
      transition = document.startViewTransition(update);
      return {
        applied: transition.updateCallbackDone,
        finished: transition.finished.finally(() => root.classList.remove(scope)),
      };
    }
    update();
    // Commit the new styles before restoring component transitions in this task.
    void document.body.offsetHeight;
    return null;
  } finally {
    if (!transition) root.classList.remove(scope);
  }
}

function renderActiveView(options = {}) {
  appPages.get(state.activeView).render(activeDictionary(), options);
}

function renderLocaleActiveView() {
  appPages.get(state.activeView).renderLocale?.(activeDictionary());
}

// The page scrolls the window on desktop and the workspace in the mobile shell.
function pageScrollTop() {
  return mobileShellMode() ? elements.workspace.scrollTop : window.scrollY;
}

function scrollPageTo(top) {
  (mobileShellMode() ? elements.workspace : window).scrollTo({ top, behavior: "auto" });
}

function rememberProcessScroll() {
  if (state.activeView === "docs") {
    viewScrollMemory.docsPage = pageScrollTop();
  } else if (state.activeView === "analysis") {
    const analysisViewState = activeAnalysisViewState();
    analysisViewState.scrollByRoute[analysisRouteKey()] = pageScrollTop();
  } else if (state.activeView === "quality") {
    const qualityViewState = activeQualityViewState();
    qualityViewState.scrollBySubpage[qualityViewState.subpage] = pageScrollTop();
  }
}

function restoreProcessScroll() {
  if (state.activeView !== "docs" && state.activeView !== "analysis" && state.activeView !== "quality") {
    return;
  }
  requestAnimationFrame(() => {
    if (state.activeView === "docs") {
      scrollPageTo(viewScrollMemory.docsPage);
      elements.docsMarkdownInput.scrollTop = viewScrollMemory.docsEditor;
      elements.docsPreview.scrollTop = viewScrollMemory.docsPreview;
    } else if (state.activeView === "analysis") {
      const analysisViewState = activeAnalysisViewState();
      scrollPageTo(analysisViewState.scrollByRoute[analysisRouteKey()] || 0);
    } else if (state.activeView === "quality") {
      const qualityViewState = activeQualityViewState();
      scrollPageTo(qualityViewState.scrollBySubpage[qualityViewState.subpage] || 0);
    }
  });
}

function rememberDocsPaneScroll() {
  viewScrollMemory.docsEditor = elements.docsMarkdownInput.scrollTop;
  viewScrollMemory.docsPreview = elements.docsPreview.scrollTop;
}

function createAnalysisViewState() {
  return {
    page: defaultAnalysisViewState.page,
    subpageByPage: { ...defaultAnalysisViewState.subpageByPage },
    scrollByRoute: {},
  };
}

function activeAnalysisViewState() {
  const dictionaryId = state.activeDictionaryId || "__none__";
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

function createQualityViewState() {
  return {
    subpage: defaultQualityViewState.subpage,
    subpageBySource: {},
    scrollBySubpage: {},
  };
}

function activeQualityViewState() {
  const dictionaryId = state.activeDictionaryId || "__none__";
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

function ensureValidAppState() {
  if (!state.dictionaries.length) {
    state.activeDictionaryId = "";
    state.selectedEntryId = "";
    state.selectedDictionaryConfigId = "";
    editorMode = "display";
    return;
  }

  if (!state.dictionaries.some((dictionary) => dictionary.id === state.activeDictionaryId)) {
    state.activeDictionaryId = state.dictionaries[0].id;
    state.selectedEntryId = "";
  }

  if (!state.dictionaries.some((item) => item.id === state.selectedDictionaryConfigId)) {
    state.selectedDictionaryConfigId = state.activeDictionaryId;
  }

  if (!["editor", "manager", "analysis", "quality", "settings", "docs", "corpus", "morphology-functions", "morphology-tables", "ipa", "tags"].includes(state.activeView)) {
    state.activeView = "editor";
  }

  if (!["display", "edit"].includes(editorMode)) {
    editorMode = "display";
  }
}

function applyLocale(root = document) {
  document.documentElement.lang = currentLanguage === "zh" ? "zh-CN" : "en";
  root.querySelectorAll("[data-i18n]").forEach((node) => {
    node.textContent = t(node.dataset.i18n);
  });
  root.querySelectorAll("[data-i18n-placeholder]").forEach((node) => {
    node.placeholder = t(node.dataset.i18nPlaceholder);
  });
  root.querySelectorAll("[data-i18n-aria-label]").forEach((node) => {
    node.setAttribute("aria-label", t(node.dataset.i18nAriaLabel));
  });
  root.querySelectorAll("[data-source-reference-input]").forEach((node) => {
    node.setAttribute("aria-description", t("sourceReferenceHint"));
  });
  root.querySelectorAll("[data-source-reference-remove-label]").forEach((node) => {
    node.setAttribute("aria-label", `${t("removeSource")}: ${node.dataset.sourceReferenceRemoveLabel}`);
  });
  document.body.classList.toggle("english-locale", currentLanguage === "en");
  elements.brandEyebrow.hidden = currentLanguage === "en";
  elements.brandTitle.textContent = currentLanguage === "en" ? "CONLEXICON" : t("appTitle");
  elements.languageToggleButton.textContent = currentLanguage === "zh" ? "EN" : "中";
  const themeToggleLabel = t("darkMode");
  elements.themeToggleLabel.textContent = themeToggleLabel;
  elements.themeToggleButton.removeAttribute("title");
  elements.themeToggleButton.setAttribute("aria-label", themeToggleLabel);
  renderSkinPicker();
  renderAppearanceButton();
  const nextLanguageLabel = currentLanguage === "zh" ? "English" : "中文";
  elements.languageToggleButton.removeAttribute("title");
  elements.languageToggleButton.setAttribute("aria-label", nextLanguageLabel);
  elements.rootModeToggleButton.querySelector("span").textContent = t("rootMode");
  elements.rootModeToggleButton.setAttribute("aria-pressed", String(rootMode));
  entryToolbarMenus?.sync();
  entrySortControl?.sync();
}

// The appearance button keeps a fixed label; the current skin and density are
// in its accessible name, which is also its tooltip when the label is hidden.
function renderAppearanceButton() {
  const density = DENSITY_OPTIONS.find((option) => option.id === currentDensity);
  elements.skinToggleLabel.textContent = t("appearance");
  elements.skinToggleButton.removeAttribute("title");
  elements.skinToggleButton.setAttribute("aria-label", formatText("appearanceCurrent", {
    skin: skinOptionLabel(currentSkin),
    density: t(density.labelKey),
  }));
}

function skinOptionLabel(skinId) {
  const option = SKIN_OPTIONS.find((item) => item.id === skinId) || SKIN_OPTIONS[0];
  return t(option.labelKey);
}

const SKIN_PICKER_CHECK_ICON = '<svg class="skin-picker-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"></path></svg>';

// The appearance menu: skins, then the density. Arrow keys move
// through both groups; only the selected skin is in the Tab order.
function renderSkinPicker() {
  if (!elements.skinPickerMenu.firstElementChild) {
    elements.skinPickerMenu.innerHTML = `
      <div class="skin-picker-group" role="group" aria-labelledby="skinGroupLabel">
        <div class="skin-picker-group-label" id="skinGroupLabel"></div>
      ${SKIN_OPTIONS.map((option) => `
        <button class="skin-picker-option" type="button" role="menuitemradio" data-skin-option="${option.id}" aria-checked="false" tabindex="-1">
          <span class="skin-picker-preview skin-picker-preview-${option.id}" aria-hidden="true"></span>
          <span class="skin-picker-option-label"></span>
          ${SKIN_PICKER_CHECK_ICON}
        </button>
      `).join("")}
      </div>
      <div class="skin-picker-separator" role="separator"></div>
      <div class="skin-picker-group" role="group" aria-labelledby="densityGroupLabel">
        <div class="skin-picker-group-label" id="densityGroupLabel"></div>
        ${DENSITY_OPTIONS.map((option) => `
          <button class="skin-picker-option density-option" type="button" role="menuitemradio" data-density-option="${option.id}" aria-checked="false" tabindex="-1">
            <span class="skin-picker-option-label"></span>
            ${SKIN_PICKER_CHECK_ICON}
          </button>
        `).join("")}
      </div>
    `;
  }
  elements.skinPickerMenu.querySelectorAll("[data-skin-option]").forEach((button) => {
    const option = SKIN_OPTIONS.find((item) => item.id === button.dataset.skinOption);
    const selected = option.id === currentSkin;
    button.querySelector(".skin-picker-option-label").textContent = t(option.labelKey);
    button.setAttribute("aria-checked", String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
  elements.skinPickerMenu.querySelector("#skinGroupLabel").textContent = t("skinGroup");
  elements.skinPickerMenu.querySelector("#densityGroupLabel").textContent = t("densityGroup");
  elements.skinPickerMenu.querySelectorAll("[data-density-option]").forEach((button) => {
    const option = DENSITY_OPTIONS.find((item) => item.id === button.dataset.densityOption);
    button.querySelector(".skin-picker-option-label").textContent = t(option.labelKey);
    button.setAttribute("aria-checked", String(option.id === currentDensity));
    button.tabIndex = -1;
  });
}

function positionSkinPickerMenu() {
  if (!skinPickerOpen || !elements.skinPickerMenu || !elements.skinToggleButton) {
    return;
  }
  const margin = 12;
  const gap = 8;
  const triggerRect = elements.skinToggleButton.getBoundingClientRect();
  const menuRect = elements.skinPickerMenu.getBoundingClientRect();
  const railMode = desktopNavMediaQuery.matches && elements.appNav.dataset.navState === "rail";
  let left = railMode ? triggerRect.right + gap : triggerRect.left;
  let top = railMode ? triggerRect.bottom - menuRect.height : triggerRect.top - menuRect.height - gap;

  if (!railMode && top < margin && triggerRect.bottom + gap + menuRect.height <= window.innerHeight - margin) {
    top = triggerRect.bottom + gap;
  }
  left = Math.max(margin, Math.min(left, window.innerWidth - menuRect.width - margin));
  top = Math.max(margin, Math.min(top, window.innerHeight - menuRect.height - margin));
  elements.skinPickerMenu.style.left = `${Math.round(left)}px`;
  elements.skinPickerMenu.style.top = `${Math.round(top)}px`;
}

function setSkinPickerOpen(open, focusMenu = false) {
  skinPickerOpen = Boolean(open);
  elements.skinToggleButton.setAttribute("aria-expanded", String(skinPickerOpen));
  elements.skinPickerMenu.hidden = !skinPickerOpen;
  if (!skinPickerOpen) {
    return;
  }
  hideAppTooltip();
  renderSkinPicker();
  elements.skinPickerMenu.style.visibility = "hidden";
  positionSkinPickerMenu();
  elements.skinPickerMenu.style.removeProperty("visibility");
  if (focusMenu) {
    elements.skinPickerMenu.querySelector('[aria-checked="true"]')?.focus();
  }
}

async function selectUiSkin(nextSkin) {
  const normalizedSkin = normalizeUiSkin(nextSkin);
  if (normalizedSkin === currentSkin) {
    setSkinPickerOpen(false);
    elements.skinToggleButton.focus();
    return;
  }
  const previousSkin = currentSkin;
  currentSkin = normalizedSkin;
  state.uiSkin = normalizedSkin;
  cacheUiPreferences({ uiSkin: normalizedSkin });
  renderAppearanceChange();
  if (!backendAvailable) {
    setSkinPickerOpen(false);
    elements.skinToggleButton.focus();
    return;
  }
  elements.skinToggleButton.disabled = true;
  elements.skinPickerMenu.querySelectorAll("button").forEach((button) => {
    button.disabled = true;
  });
  try {
    const saved = await api("/api/preferences", {
      method: "PUT",
      body: JSON.stringify({ uiSkin: normalizedSkin }),
    });
    currentSkin = normalizeUiSkin(saved.uiSkin);
    state.uiSkin = currentSkin;
    cacheUiPreferences({ uiSkin: currentSkin });
    renderAppearanceChange();
    setSkinPickerOpen(false);
    elements.skinToggleButton.focus();
  } catch (error) {
    currentSkin = previousSkin;
    state.uiSkin = previousSkin;
    cacheUiPreferences({ uiSkin: previousSkin });
    renderAppearanceChange();
    showApiErrorToast(error, "skinSaveFailed");
  } finally {
    elements.skinToggleButton.disabled = false;
    elements.skinPickerMenu.querySelectorAll("button").forEach((button) => {
      button.disabled = false;
    });
    if (skinPickerOpen) {
      elements.skinPickerMenu.querySelector('[aria-checked="true"]')?.focus();
    }
  }
}

function setSkinPickerBusy(busy) {
  elements.skinToggleButton.disabled = busy;
  elements.skinPickerMenu.querySelectorAll("button").forEach((button) => {
    button.disabled = busy;
  });
}

async function selectUiDensity(nextDensity) {
  const density = normalizeUiDensity(nextDensity);
  if (density === currentDensity) {
    setSkinPickerOpen(false);
    elements.skinToggleButton.focus();
    return;
  }
  const previousDensity = currentDensity;
  const setDensity = (value) => {
    currentDensity = value;
    state.uiDensity = value;
    cacheUiPreferences({ uiDensity: value });
    syncUiDensity();
    renderSkinPicker();
    renderAppearanceButton();
  };
  setDensity(density);
  if (!backendAvailable) {
    setSkinPickerOpen(false);
    elements.skinToggleButton.focus();
    return;
  }
  setSkinPickerBusy(true);
  try {
    const saved = await api("/api/preferences", {
      method: "PUT",
      body: JSON.stringify({ uiDensity: density }),
    });
    setDensity(normalizeUiDensity(saved.uiDensity));
    setSkinPickerOpen(false);
    elements.skinToggleButton.focus();
  } catch (error) {
    setDensity(previousDensity);
    showApiErrorToast(error, "densitySaveFailed");
  } finally {
    setSkinPickerBusy(false);
    if (skinPickerOpen) {
      elements.skinPickerMenu.querySelector(`[data-density-option="${currentDensity}"]`)?.focus();
    }
  }
}

function refreshEditableSurfaceLocale() {
  const entryIsExisting = Boolean(elements.entryId.value);
  elements.entryMode.textContent = entryIsExisting ? t("edit") : t("new");
  if (!entryIsExisting) {
    elements.entryFormTitle.textContent = t("entry");
  }

  const configuredDictionary = selectedDictionaryConfig();
  elements.dictionaryMode.textContent = configuredDictionary ? t("config") : t("new");
  if (!configuredDictionary) {
    elements.dictionaryFormTitle.textContent = t("newDictionary");
  }

  elements.toolNavOrderList.querySelectorAll(".tool-order-card[data-view]").forEach((card) => {
    const label = card.querySelector("strong");
    if (label) {
      label.textContent = toolNavLabel(card.dataset.view);
    }
  });
  elements.entrySectionOrderList.querySelectorAll(".tool-order-card[data-entry-section]").forEach((card) => {
    const label = card.querySelector("strong");
    if (label) {
      label.textContent = entrySectionLabel(card.dataset.entrySection);
    }
  });

  document.querySelectorAll(".ipa-key").forEach((button) => {
    button.setAttribute("aria-label", formatText("insertSymbol", { symbol: button.textContent || "" }));
  });
  refreshCorpusEditorLocale();
}

let entryToolbarMenus;
let entrySortControl;

function applyAppearance() {
  const darkThemeActive = currentTheme === "dark";
  document.body.classList.toggle("dark-theme", darkThemeActive);
  elements.themeToggleButton.dataset.themeState = darkThemeActive ? "dark" : "light";
  elements.themeToggleButton.setAttribute("aria-pressed", String(darkThemeActive));
  if (currentSkin !== "classic") {
    document.body.dataset.uiSkin = currentSkin;
  } else {
    delete document.body.dataset.uiSkin;
  }
  applyUiDensity();
  entryToolbarMenus ||= window.createEntryToolbarMenus(document, {
    closeSort: () => entrySortControl?.close(),
  });
  entrySortControl ||= window.createEntrySortControl(document, {
    translate: t,
    onMenuOpen: () => {
      hideAppTooltip();
      setEntrySearchConfigOpen(false);
      setEntryFilterMenuOpen(false);
    },
    positionMenu: (menu, trigger) => entryToolbarMenus?.positionMenu(menu, trigger),
  });
  entryToolbarMenus.sync();
  entrySortControl.sync();
  liquidGlassOpticalEngine?.setEnabled(currentSkin === "liquid-glass");
}

function mobileShellMode() {
  return !desktopNavMediaQuery.matches;
}

function syncMobileDrawerBodyState() {
  const drawerOpen = mobileShellMode() && (shellState.navDrawerOpen || shellState.browserDrawerOpen);
  document.body.classList.toggle("mobile-drawer-open", drawerOpen);
  elements.appShell.dataset.navDrawer = shellState.navDrawerOpen ? "open" : "closed";
  elements.appShell.dataset.browserDrawer = shellState.browserDrawerOpen ? "open" : "closed";
  elements.mobileDrawerBackdrop.hidden = !drawerOpen;
}

function closeMobileDrawers() {
  if (!shellState.navDrawerOpen && !shellState.browserDrawerOpen) {
    syncMobileDrawerBodyState();
    return false;
  }
  shellState.navDrawerOpen = false;
  shellState.browserDrawerOpen = false;
  renderShellNav();
  renderShellEntryBrowser();
  renderMobileAppBar();
  return true;
}

function openMobileNavDrawer() {
  if (!mobileShellMode()) {
    return;
  }
  shellState.navDrawerOpen = true;
  shellState.browserDrawerOpen = false;
  renderShellNav();
  renderShellEntryBrowser();
  renderMobileAppBar();
}

function openMobileEntryBrowserDrawer() {
  if (!mobileShellMode() || state.activeView !== "editor" || !activeDictionary()) {
    return;
  }
  shellState.browserDrawerOpen = true;
  shellState.navDrawerOpen = false;
  renderShellNav();
  renderShellEntryBrowser();
  renderMobileAppBar();
  requestAnimationFrame(() => {
    remeasureEntryVirtualList();
    flushPendingEntryCardScroll();
  });
}

function closeMobileEntryBrowserDrawer() {
  if (!shellState.browserDrawerOpen) {
    return;
  }
  shellState.browserDrawerOpen = false;
  renderShellEntryBrowser();
  renderMobileAppBar();
}

function entryBrowserCanScrollNow() {
  const container = entryVirtualList.container;
  return Boolean(
    container
    && !elements.entryBrowser.hidden
    && container.offsetParent !== null
    && container.clientHeight > 0
  );
}

function entryCardScrollQueryIsReady() {
  const dictionary = activeDictionary();
  if (!dictionary) {
    return true;
  }
  if (rootMode && rootGroupsQueryCanUseApi(dictionary)) {
    return rootGroupsQueryState.status === "success"
      && rootGroupsQueryState.key === rootGroupsQueryApiKey(dictionary);
  }
  if (!rootMode && entryQueryCanUseApi(dictionary)) {
    return entryQueryState.status === "success"
      && entryQueryState.key === entryQueryApiKey(dictionary);
  }
  return true;
}

function flushPendingEntryCardScroll() {
  if (!pendingEntryCardScroll) {
    return;
  }
  const { entryId, options } = pendingEntryCardScroll;
  ensureQueryWindowForEntryScroll(entryId, options);
  const requestId = entryCardScrollRequestId += 1;
  requestAnimationFrame(() => {
    if (requestId !== entryCardScrollRequestId || !pendingEntryCardScroll) {
      return;
    }
    if (!entryBrowserCanScrollNow() || !entryCardScrollQueryIsReady()) {
      return;
    }
    let key = `entry:${entryId}`;
    if (rootMode && !activeFilter) {
      key = options.rootId && options.rootId !== entryId
        ? `derived:${options.rootId}:${entryId}`
        : `root:${options.rootId || entryId}`;
    }
    const stableScrollOptions = {
      isCurrent: () => requestId === entryCardScrollRequestId,
    };
    // Until the row is rendered (its window or its group's derived entries
    // still loading), the request stays pending and a later render flushes it.
    if (
      scrollVirtualListItemIntoViewStable(entryVirtualList, key, stableScrollOptions)
      && pendingEntryCardScroll?.entryId === entryId
    ) {
      pendingEntryCardScroll = null;
    }
  });
}

function revealEntryBrowserForResults() {
  if (!activeDictionary()) {
    return;
  }
  if (mobileShellMode()) {
    shellState.navDrawerOpen = false;
    shellState.browserDrawerOpen = true;
    return;
  }
  shellState.browserDrawerOpen = false;
}

function focusCurrentEntryInBrowser() {
  const entryId = state.selectedEntryId;
  if (!entryId) {
    return;
  }
  scheduleEntryCardScroll(entryId, { reportMissing: true });
  if (mobileShellMode()) {
    openMobileEntryBrowserDrawer();
    return;
  }
  revealEntryBrowserForResults();
  renderShellEntryBrowser();
  scheduleListSidebarLayoutRefresh();
  requestAnimationFrame(() => {
    remeasureEntryVirtualList();
    flushPendingEntryCardScroll();
  });
}

function renderMobileAppBar() {
  const isMobile = mobileShellMode();
  elements.mobileAppBar.hidden = !isMobile;
  if (!isMobile) {
    shellState.navDrawerOpen = false;
    shellState.browserDrawerOpen = false;
    syncMobileDrawerBodyState();
    return;
  }

  const hasDictionary = Boolean(activeDictionary());
  const canOpenEntryList = backendAvailable && hasDictionary && state.activeView === "editor";
  const navLabel = t(shellState.navDrawerOpen ? "closeToolNavigation" : "openToolNavigation");
  const listLabel = t(shellState.browserDrawerOpen ? "closeEntryList" : "openEntryList");
  elements.mobileCurrentViewLabel.textContent = toolNavLabel(state.activeView);
  elements.mobileNavButton.setAttribute("aria-expanded", String(shellState.navDrawerOpen));
  elements.mobileNavButton.setAttribute("aria-label", navLabel);
  elements.mobileEntryListButton.hidden = state.activeView !== "editor";
  elements.mobileEntryListButton.disabled = !canOpenEntryList;
  elements.mobileEntryListButton.setAttribute("aria-expanded", String(shellState.browserDrawerOpen));
  elements.mobileEntryListButton.setAttribute("aria-label", listLabel);
  elements.mobileNewEntryButton.hidden = state.activeView !== "editor";
  elements.mobileNewEntryButton.disabled = !backendAvailable || !hasDictionary;
  syncMobileDrawerBodyState();
}

function effectiveNavCollapsed() {
  if (!desktopNavMediaQuery.matches) {
    return false;
  }
  return wideNavMediaQuery.matches ? shellState.wideNavCollapsed : true;
}

function renderShellNav() {
  hideAppTooltip();
  if (mobileShellMode()) {
    const navState = "drawer";
    elements.appShell.dataset.navState = navState;
    elements.appNav.dataset.navState = navState;
    elements.appNav.hidden = !shellState.navDrawerOpen;
    elements.navCollapseButton.hidden = true;
    elements.mobileNavButton.setAttribute("aria-expanded", String(shellState.navDrawerOpen));
    syncMobileDrawerBodyState();
    return;
  }
  const collapsed = effectiveNavCollapsed();
  shellState.navCollapsed = collapsed;
  const navState = collapsed ? "rail" : "expanded";
  elements.appShell.dataset.navState = navState;
  elements.appNav.dataset.navState = navState;
  elements.appNav.hidden = false;
  shellState.navDrawerOpen = false;
  elements.navCollapseButton.hidden = !wideNavMediaQuery.matches;
  elements.navCollapseButton.setAttribute("aria-expanded", String(!collapsed));
  const controlLabel = t(collapsed ? "expandNavigation" : "collapseNavigation");
  elements.navCollapseButton.setAttribute("aria-label", controlLabel);
  syncMobileDrawerBodyState();
}

function appTooltipEnabledFor(target) {
  if (!target) {
    return false;
  }
  if (target.dataset.appTooltip === "always") {
    return true;
  }
  if (target.dataset.appTooltip === "overflow") {
    return appTooltipTargetOverflows(target);
  }
  return elements.appNav.contains(target)
    && (shellState.navCollapsed || target.classList.contains("icon-button") || navLabelHidden(target));
}

// The compact density hides the utility buttons' labels while the navigation
// stays expanded (styles.css), so their names move to the tooltip.
function navLabelHidden(target) {
  const label = target.querySelector(".utility-label");
  return Boolean(label) && label.getClientRects().length === 0;
}

function appTooltipTargetOverflows(target) {
  const content = target.querySelector("[data-tooltip-overflow]") || target;
  return content.scrollWidth > content.clientWidth + 1
    || content.scrollHeight > content.clientHeight + 1;
}

function appTooltipLabelFor(target) {
  return target.dataset.appTooltipLabel || target.getAttribute("aria-label") || "";
}

function appTooltipHtmlFor(target) {
  return target.dataset.appTooltipHtml || "";
}

function appTooltipTargetIsVisible(target) {
  return Boolean(target)
    && target.isConnected
    && !target.hidden
    && target.getClientRects().length > 0;
}

function appTooltipTargetHasKeyboardFocus(target) {
  return document.activeElement === target && target.matches(":focus-visible");
}

function appTooltipTargetFromEvent(event) {
  return event.target instanceof Element
    ? event.target.closest("#appNav button, [data-app-tooltip]")
    : null;
}

function showAppTooltip(target) {
  if (!appTooltipEnabledFor(target) || target.hidden) {
    return;
  }
  const label = appTooltipLabelFor(target);
  if (!label) {
    return;
  }
  hideAppTooltip();
  activeAppTooltipTarget = target;
  const html = appTooltipHtmlFor(target);
  if (html) {
    elements.appTooltip.innerHTML = html;
  } else {
    elements.appTooltip.textContent = label;
  }
  elements.appTooltip.classList.toggle("wrap", target.dataset.appTooltipWrap === "true");
  elements.appTooltip.classList.toggle("chip-list-tooltip", target.dataset.appTooltipVariant === "chip-list");
  elements.appTooltip.classList.toggle("tag-info-tooltip", target.dataset.appTooltipVariant === "tag-info");
  elements.appTooltip.classList.toggle("rich-tooltip", target.dataset.appTooltipVariant === "rich");
  elements.appTooltip.hidden = false;
  target.setAttribute("aria-describedby", "appTooltip");
  requestAnimationFrame(() => {
    if (activeAppTooltipTarget !== target || elements.appTooltip.hidden) {
      return;
    }
    if (!appTooltipTargetIsVisible(target)) {
      hideAppTooltip();
      return;
    }
    const targetRect = target.getBoundingClientRect();
    const tooltipRect = elements.appTooltip.getBoundingClientRect();
    const isNavTarget = elements.appNav.contains(target);
    let left;
    let top;
    if (isNavTarget) {
      left = targetRect.right + 10;
      top = targetRect.top + (targetRect.height - tooltipRect.height) / 2;
    } else {
      left = targetRect.left + (targetRect.width - tooltipRect.width) / 2;
      top = targetRect.bottom + 8;
      if (top + tooltipRect.height > window.innerHeight - 8) {
        top = targetRect.top - tooltipRect.height - 8;
      }
    }
    left = Math.max(8, Math.min(window.innerWidth - tooltipRect.width - 8, left));
    top = Math.max(8, Math.min(window.innerHeight - tooltipRect.height - 8, top));
    elements.appTooltip.style.left = `${left}px`;
    elements.appTooltip.style.top = `${top}px`;
  });
}

function hideAppTooltip() {
  if (activeAppTooltipTarget) {
    activeAppTooltipTarget.removeAttribute("aria-describedby");
  }
  activeAppTooltipTarget = null;
  elements.appTooltip.classList.remove("wrap");
  elements.appTooltip.classList.remove("chip-list-tooltip");
  elements.appTooltip.classList.remove("tag-info-tooltip");
  elements.appTooltip.classList.remove("rich-tooltip");
  elements.appTooltip.textContent = "";
  elements.appTooltip.hidden = true;
}

function syncAppTooltipVisibility() {
  const target = activeAppTooltipTarget;
  if (!target) {
    return;
  }
  if (!appTooltipTargetIsVisible(target) || !appTooltipEnabledFor(target)) {
    hideAppTooltip();
    return;
  }
  if (target.matches(":hover") || appTooltipTargetHasKeyboardFocus(target)) {
    return;
  }
  hideAppTooltip();
}

function renderShellEntryBrowser() {
  hideAppTooltip();
  if (mobileShellMode()) {
    const canOpenDrawer = backendAvailable && Boolean(activeDictionary()) && state.activeView === "editor";
    if (!canOpenDrawer) {
      shellState.browserDrawerOpen = false;
    }
    elements.appShell.dataset.browserState = shellState.browserDrawerOpen ? "drawer" : "expanded";
    elements.contentGrid.dataset.browserState = "expanded";
    elements.entryBrowser.hidden = !canOpenDrawer || !shellState.browserDrawerOpen;
    entryToolbarMenus?.syncVisibility();
    elements.mobileEntryListButton.setAttribute("aria-expanded", String(shellState.browserDrawerOpen));
    elements.mobileEntryListButton.setAttribute("aria-label", t(shellState.browserDrawerOpen ? "closeEntryList" : "openEntryList"));
    syncMobileDrawerBodyState();
    if (shellState.browserDrawerOpen) {
      requestAnimationFrame(() => {
        remeasureEntryVirtualList();
        flushPendingEntryCardScroll();
      });
    }
    return;
  }
  shellState.browserDrawerOpen = false;
  elements.appShell.dataset.browserState = "expanded";
  elements.contentGrid.dataset.browserState = "expanded";
  elements.entryBrowser.hidden = false;
  entryToolbarMenus?.syncVisibility();
  syncMobileDrawerBodyState();
  scheduleListSidebarHeightUpdate();
}

// The slot's resting height keeps the sticky sidebar from lengthening its own scroll container.
function measureStickySidebarHeights(anchor, stickyOffset, { minHeight = 0, minBottomGap = 20 } = {}) {
  const workspace = elements.workspace;
  const scrollsInWorkspace = mobileShellMode();
  const viewportTop = scrollsInWorkspace ? workspace.getBoundingClientRect().top + workspace.clientTop : 0;
  const viewportHeight = scrollsInWorkspace ? workspace.clientHeight : window.innerHeight;
  const scrollTop = pageScrollTop();
  const top = anchor.getBoundingClientRect().top;
  const bottomPadding = Number.parseFloat(getComputedStyle(workspace).paddingBottom) || 0;
  const bottom = viewportTop + viewportHeight - Math.max(minBottomGap, bottomPadding);
  const stickyTop = viewportTop + stickyOffset;
  const heightAt = (anchorTop) => Math.round(Math.max(minHeight, bottom - Math.max(stickyTop, anchorTop)));
  return { height: heightAt(top), restingHeight: heightAt(top + scrollTop) };
}

// Sticky view headers (styles.css): when the controls wrap below the title, the title scrolls
// away and only the controls stick. Publishes the stuck height for sidebars below the header.
function measureStickyViewHeader(header) {
  if (!header.getClientRects().length) return;
  const top = header.getBoundingClientRect().top;
  const title = header.firstElementChild.getBoundingClientRect();
  // A view that renders its tools may not have rendered them yet.
  const actions = header.querySelector(".top-actions");
  // A row marked data-sticky-keep is all that stays; otherwise the wrapped controls do.
  const kept = header.querySelector("[data-sticky-keep]");
  let hidden = actions && actions.getBoundingClientRect().top >= title.bottom ? title.bottom - top : 0;
  if (kept) {
    hidden = kept.getClientRects().length
      ? kept.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(header).rowGap) - top
      : 0;
  }
  header.style.setProperty("--sticky-header-offset", `${-hidden}px`);
  header.parentElement.style.setProperty("--sticky-header-height", `${header.offsetHeight - hidden}px`);
}

// Classic scrollbars take this much width; overlay scrollbars take none (styles.css keeps some
// pages' layout steady with it). Browser zoom changes it, and zooming fires resize.
function measureScrollbarWidth() {
  const probe = document.createElement("div");
  probe.style.cssText = "position: absolute; visibility: hidden; overflow: scroll; width: 100px; height: 100px;";
  document.body.append(probe);
  document.documentElement.style.setProperty("--scrollbar-width", `${probe.offsetWidth - probe.clientWidth}px`);
  probe.remove();
}
measureScrollbarWidth();
window.addEventListener("resize", measureScrollbarWidth);

const stickyViewHeaderObserver = new ResizeObserver((entries) => {
  for (const { target } of entries) measureStickyViewHeader(target);
});
document.querySelectorAll(".top-bar[data-sticky-header]").forEach((header) => stickyViewHeaderObserver.observe(header));

// The sandbox shows what the rules being edited produce. In one column it would come after every
// rule, so it becomes a row of the page header, which then sticks; the panel itself moves.
function placeIpaSandbox() {
  const { ipaHeader: header, ipaSandboxPanel: sandbox, ipaSandboxInput: input } = elements;
  const focused = sandbox.contains(document.activeElement) ? document.activeElement : null;
  header.toggleAttribute("data-sticky-header", stackedIpaMediaQuery.matches);
  if (stackedIpaMediaQuery.matches) {
    sandbox.removeAttribute("data-surface");
    input.dataset.i18nPlaceholder = "ipaSandbox";
    input.placeholder = t("ipaSandbox");
    elements.ipaSandboxRow.append(sandbox);
    stickyViewHeaderObserver.observe(header);
  } else {
    sandbox.dataset.surface = "content-shell";
    delete input.dataset.i18nPlaceholder;
    input.placeholder = "";
    elements.ipaPanel.append(sandbox);
    stickyViewHeaderObserver.unobserve(header);
    header.style.removeProperty("--sticky-header-offset");
    header.parentElement.style.removeProperty("--sticky-header-height");
  }
  focused?.focus({ preventScroll: true });
}
placeIpaSandbox();
stackedIpaMediaQuery.addEventListener("change", placeIpaSandbox);

function updateEntryBrowserHeight() {
  const browser = elements.entryBrowser;
  const slot = elements.entryBrowserSlot;
  if (!browser || !slot || browser.hidden || state.activeView !== "editor" || !desktopNavMediaQuery.matches) {
    clearEntryBrowserLayoutVariables();
    return;
  }
  const { height, restingHeight } = measureStickySidebarHeights(elements.contentGrid, 20, { minHeight: 220 });
  const nextHeight = `${height}px`;
  const nextSlotMinHeight = `${restingHeight}px`;
  if (
    browser.style.getPropertyValue("--entry-browser-height") === nextHeight
    && slot.style.getPropertyValue("--entry-browser-slot-min-height") === nextSlotMinHeight
  ) {
    return;
  }
  const scrollPin = entryVirtualListScrollPin();
  browser.style.setProperty("--entry-browser-height", nextHeight);
  slot.style.setProperty("--entry-browser-slot-min-height", nextSlotMinHeight);
  syncEntryVirtualListAfterBrowserLayoutChange({ scrollPin });
}

function updateCorpusBrowserHeight() {
  if (elements.corpusPanel.hidden) return;
  if (stackedCorpusMediaQuery.matches) {
    const list = elements.corpusItemList;
    const { restingHeight } = measureStickySidebarHeights(list, 0);
    // In one column, leave a third of the available space for the editor below the list.
    list.style.setProperty("--corpus-item-list-height", `${Math.floor(restingHeight * 2 / 3)}px`);
    return;
  }
  const slot = elements.corpusBrowserSlot;
  const { height, restingHeight } = measureStickySidebarHeights(slot, 20);
  slot.style.setProperty("--corpus-browser-height", `${height}px`);
  slot.style.setProperty("--corpus-browser-slot-min-height", `${restingHeight}px`);
}

function updateListSidebarHeight() {
  updateEntryBrowserHeight();
  appPages.get(state.activeView).updateLayout?.();
}

function clearEntryBrowserLayoutVariables() {
  const browser = elements.entryBrowser;
  const slot = elements.entryBrowserSlot;
  if (!browser || !slot) {
    return;
  }
  browser.style.removeProperty("--entry-browser-height");
  slot.style.removeProperty("--entry-browser-slot-min-height");
}

function scheduleListSidebarHeightUpdate() {
  if (listSidebarHeightFrame) {
    return;
  }
  listSidebarHeightFrame = requestAnimationFrame(() => {
    listSidebarHeightFrame = 0;
    updateListSidebarHeight();
  });
}

function scheduleListSidebarLayoutRefresh(duration = 240) {
  listSidebarLayoutRefreshUntil = Math.max(listSidebarLayoutRefreshUntil, performance.now() + duration);
  if (listSidebarLayoutRefreshFrame) {
    return;
  }
  const refresh = () => {
    listSidebarLayoutRefreshFrame = 0;
    updateListSidebarHeight();
    if (performance.now() < listSidebarLayoutRefreshUntil) {
      listSidebarLayoutRefreshFrame = requestAnimationFrame(refresh);
    }
  };
  listSidebarLayoutRefreshFrame = requestAnimationFrame(refresh);
}

function remeasureEntryVirtualList() {
  const container = entryVirtualList.container;
  if (!container || container.offsetParent === null) {
    return;
  }
  const anchor = virtualListAnchor(entryVirtualList);
  const width = Math.round(container.clientWidth);
  if (entryVirtualList.width && width && entryVirtualList.width !== width) {
    entryVirtualList.sizes.clear();
  }
  entryVirtualList.width = width;
  rebuildVirtualListOffsets(entryVirtualList);
  restoreVirtualListAnchor(entryVirtualList, anchor);
  clampVirtualListScroll(entryVirtualList);
  renderVirtualListWindow(entryVirtualList);
}

function entryVirtualListScrollPin() {
  const container = entryVirtualList.container;
  if (!container) {
    return null;
  }
  const totalHeight = entryVirtualList.offsets[entryVirtualList.offsets.length - 1] || 0;
  const maxScrollTop = Math.max(0, totalHeight - container.clientHeight);
  return {
    scrollTop: container.scrollTop,
    wasAtBottom: maxScrollTop > 0 && container.scrollTop >= maxScrollTop - 2,
  };
}

function syncEntryVirtualListAfterBrowserLayoutChange(options = {}) {
  const container = entryVirtualList.container;
  if (!container || container.offsetParent === null) {
    return;
  }
  const scrollPin = options.scrollPin || entryVirtualListScrollPin();
  if (options.widthChanged) {
    const anchor = virtualListAnchor(entryVirtualList);
    entryVirtualList.sizes.clear();
    entryVirtualList.width = Math.round(container.clientWidth);
    rebuildVirtualListOffsets(entryVirtualList);
    restoreVirtualListAnchor(entryVirtualList, anchor);
  } else if (scrollPin?.wasAtBottom) {
    container.scrollTop = Math.max(0, (entryVirtualList.offsets[entryVirtualList.offsets.length - 1] || 0) - container.clientHeight);
  } else {
    container.scrollTop = scrollPin?.scrollTop || 0;
  }
  clampVirtualListScroll(entryVirtualList);
  renderVirtualListWindow(entryVirtualList);
}

function renderAvailability() {
  const hasDictionary = Boolean(activeDictionary());
  const settings = dictionarySettings();
  elements.backendNotice.hidden = backendAvailable;
  elements.managerBackendNotice.hidden = backendAvailable;
  elements.emptyDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "editor";
  elements.settingsNoDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "settings";
  elements.settingsPanel.hidden = !backendAvailable || !hasDictionary || state.activeView !== "settings";
  elements.analysisNoDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "analysis";
  elements.analysisPanel.hidden = !backendAvailable || !hasDictionary || state.activeView !== "analysis";
  elements.analysisHeaderTools.hidden = elements.analysisPanel.hidden;
  elements.qualityNoDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "quality";
  elements.qualityPanel.hidden = !backendAvailable || !hasDictionary || state.activeView !== "quality";
  elements.qualityHeaderTools.hidden = elements.qualityPanel.hidden;
  elements.docsNoDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "docs";
  elements.docsPanel.hidden = !backendAvailable || !hasDictionary || state.activeView !== "docs";
  elements.saveDocsButton.hidden = !backendAvailable || !hasDictionary || state.activeView !== "docs" || settings.docsAutoSave;
  elements.corpusNoDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "corpus";
  elements.corpusPanel.hidden = !backendAvailable || !hasDictionary || state.activeView !== "corpus";
  elements.morphologyFunctionsNoDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "morphology-functions";
  elements.morphologyFunctionsPanel.hidden = !backendAvailable || !hasDictionary || state.activeView !== "morphology-functions";
  elements.morphologyTablesNoDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "morphology-tables";
  elements.morphologyTablesPanel.hidden = !backendAvailable || !hasDictionary || state.activeView !== "morphology-tables";
  elements.morphologyTablesHeaderTools.hidden = elements.morphologyTablesPanel.hidden;
  elements.ipaNoDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "ipa";
  elements.ipaPanel.hidden = !backendAvailable || !hasDictionary || state.activeView !== "ipa";
  elements.ipaSandboxRow.hidden = elements.ipaPanel.hidden;
  elements.tagsNoDictionaryNotice.hidden = !backendAvailable || hasDictionary || state.activeView !== "tags";
  elements.tagsPanel.hidden = !backendAvailable || !hasDictionary || state.activeView !== "tags";
  elements.tagManagerSearchInput.disabled = !backendAvailable || !hasDictionary;
  elements.tagManagerViewControl.querySelectorAll("button").forEach((button) => {
    button.disabled = !backendAvailable || !hasDictionary;
  });
  elements.tagManagerAddButton.disabled = !backendAvailable || !hasDictionary;
  elements.tagManagerDisplayToggle.disabled = !backendAvailable || !hasDictionary;
  elements.batchIpaAllButton.disabled = !backendAvailable || !hasDictionary;
  elements.batchIpaMissingButton.disabled = !backendAvailable || !hasDictionary;
  elements.editorTopBar.hidden = !backendAvailable || !hasDictionary;
  elements.contentGrid.hidden = !backendAvailable || !hasDictionary;
  elements.toolList.hidden = !backendAvailable;
  elements.managerGrid.hidden = !backendAvailable;
  elements.addDictionaryButton.disabled = !backendAvailable;
  elements.importInput.disabled = !backendAvailable;

  if (!backendAvailable) {
    const message = `${backendMessage} ${t("backendHint")}`;
    elements.backendNoticeText.textContent = message;
    elements.managerBackendNoticeText.textContent = message;
  }
}

function renderView() {
  elements.editorView.classList.toggle("active", state.activeView === "editor");
  elements.dictionaryManagerView.classList.toggle("active", state.activeView === "manager");
  elements.analysisView.classList.toggle("active", state.activeView === "analysis");
  elements.qualityView.classList.toggle("active", state.activeView === "quality");
  elements.settingsView.classList.toggle("active", state.activeView === "settings");
  elements.docsView.classList.toggle("active", state.activeView === "docs");
  elements.corpusView.classList.toggle("active", state.activeView === "corpus");
  elements.morphologyFunctionsView.classList.toggle("active", state.activeView === "morphology-functions");
  elements.morphologyTablesView.classList.toggle("active", state.activeView === "morphology-tables");
  elements.ipaView.classList.toggle("active", state.activeView === "ipa");
  elements.tagsView.classList.toggle("active", state.activeView === "tags");
}

function renderToolNav() {
  const order = dictionarySettings().toolNavOrder;
  order.forEach((view) => {
    const button = [...elements.toolButtons].find((item) => item.dataset.view === view);
    if (button) {
      elements.toolList.append(button);
    }
  });
  elements.toolButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.view === state.activeView);
  });
}

// The setting swaps what a click and Shift+click on "+" do, so the name always
// describes the plain click and the hint describes the Shift+click.
function renderNewEntryButtons() {
  const [labelKey, shiftLabelKey] = dictionarySettings().newEntryButtonAction === "full"
    ? ["fullNewEntryTooltip", "quickNewEntryTooltip"]
    : ["quickNewEntryTooltip", "fullNewEntryTooltip"];
  const hint = formatText("newEntryShiftClickHint", { action: t(shiftLabelKey) });
  [elements.entryListNewEntryButton, elements.mobileNewEntryButton].forEach((button) => {
    button.dataset.i18nAriaLabel = labelKey;
    button.setAttribute("aria-label", t(labelKey));
    button.setAttribute("aria-description", hint);
    button.dataset.appTooltipLabel = `${t(labelKey)} · ${hint}`;
    button.dataset.appTooltipWrap = "true";
  });
}

function renderHeader() {
  const dictionary = activeDictionary();
  elements.entryListNewEntryButton.disabled = !dictionary;
  renderNewEntryButtons();
  document.querySelectorAll("[data-active-dictionary-name]").forEach((eyebrow) => {
    eyebrow.textContent = dictionary?.name || "";
    eyebrow.hidden = !dictionary;
  });

  // The editor top bar is hidden without a backend or a dictionary (renderAvailability).
  if (!backendAvailable || !dictionary) {
    return;
  }

  elements.dictionaryTitle.textContent = dictionary.name;
  const details = dictionary.language ? ` · ${dictionary.language}` : "";
  elements.dictionaryMeta.textContent = `${dictionaryStatsText(dictionary)}${details}`;
}

function entrySearchFieldLabel(field) {
  const labels = {
    lemma: "searchFieldLemma",
    pronunciation: "searchFieldPronunciation",
    tags: "searchFieldTags",
    definitions: "searchFieldDefinitions",
    examples: "searchFieldExamples",
    notes: "searchFieldNotes",
    etymology: "searchFieldEtymology",
    morphology: "searchFieldMorphology",
  };
  return t(labels[field] || field);
}

function entrySearchProfileSummary(profile) {
  const enabledFields = ENTRY_SEARCH_FIELD_KEYS.filter((field) => profile.fields[field]?.enabled);
  const fuzzyCount = enabledFields.filter((field) => profile.fields[field]?.fuzzy).length;
  const fields = enabledFields.length === ENTRY_SEARCH_FIELD_KEYS.length
    ? t("searchSettingsAllFields")
    : (enabledFields.length === 1
      ? entrySearchFieldLabel(enabledFields[0])
      : formatText("searchSettingsFieldCount", { count: enabledFields.length }));
  const matching = fuzzyCount === 0
    ? t("searchSettingsStrictMatching")
    : (fuzzyCount === enabledFields.length
      ? t("searchSettingsFuzzyMatching")
      : t("searchSettingsMixedMatching"));
  return formatText("searchSettingsSummary", { fields, matching });
}

function setEntrySearchConfigOpen(open) {
  entrySearchConfigOpen = Boolean(open);
  elements.entrySearchConfigButton.setAttribute("aria-expanded", String(entrySearchConfigOpen));
  elements.entrySearchConfigMenu.hidden = !entrySearchConfigOpen;
  if (entrySearchConfigOpen) {
    entrySortControl?.close();
    setEntryFilterMenuOpen(false);
    entryToolbarMenus?.positionMenu(elements.entrySearchConfigMenu, elements.entrySearchConfigButton);
  }
}

function setEntryFilterMenuOpen(open) {
  entryFilterMenuOpen = Boolean(open && activeDictionary());
  if (entryFilterMenuOpen) {
    entrySortControl?.close();
    setEntrySearchConfigOpen(false);
    setPartFilterDraft(currentEntryPartFilter());
  }
  elements.entryFilterButton.setAttribute("aria-expanded", String(entryFilterMenuOpen));
  elements.entryFilterMenu.hidden = !entryFilterMenuOpen;
  if (entryFilterMenuOpen) entryToolbarMenus?.positionMenu(elements.entryFilterMenu, elements.entryFilterButton);
}

function currentFilterDisplayTitle(dictionary = activeDictionary()) {
  return activeFilter ? activeFilterDisplayTitle(dictionary) : "";
}

async function applyEntryFilterDraft() {
  const dictionary = activeDictionary();
  if (!dictionary) {
    return;
  }
  const part = elements.partFilter.value || "";
  if (!part) {
    activeFilter = null;
    rootMode = false;
    setEntryFilterMenuOpen(false);
    resetEntryQueryState();
    revealEntryBrowserForResults();
    render();
    return;
  }
  if (await activateFilter(entryPartFilterAction(part))) {
    setEntryFilterMenuOpen(false);
  }
}

function currentEntrySearchSummary(dictionary) {
  if (!normalizeEntrySearchText(searchQuery, dictionary)) {
    return { status: "empty", summary: null };
  }
  const queryState = rootMode ? rootGroupsQueryState : entryQueryState;
  const expectedKey = rootMode
    ? rootGroupsQueryApiKey(dictionary)
    : entryQueryApiKey(dictionary);
  if (queryState.key !== expectedKey || queryState.status === "loading") {
    return { status: "loading", summary: null };
  }
  if (queryState.status !== "success" || !queryState.searchSummary) {
    return { status: "unavailable", summary: null };
  }
  return { status: "success", summary: queryState.searchSummary };
}

function renderEntrySearchConfig() {
  const dictionary = activeDictionary();
  const unavailable = !dictionary;
  if (!dictionary) {
    setEntrySearchConfigOpen(false);
    elements.entrySearchConfigButton.disabled = true;
    elements.entrySearchConfigFields.innerHTML = "";
    return;
  }

  const profile = runtimeEntrySearchProfile(dictionary);
  const matchState = currentEntrySearchSummary(dictionary);
  const countByField = new Map(
    (matchState.summary?.fields || []).map((item) => [item.field, item.entryCount]),
  );
  const focusedControl = document.activeElement?.dataset.runtimeSearchEnabled
    ? { type: "enabled", field: document.activeElement.dataset.runtimeSearchEnabled }
    : (document.activeElement?.dataset.runtimeSearchFuzzy
      ? { type: "fuzzy", field: document.activeElement.dataset.runtimeSearchFuzzy }
      : null);
  elements.entrySearchConfigFields.innerHTML = ENTRY_SEARCH_FIELD_KEYS.map((field) => {
    const config = profile.fields[field];
    const label = entrySearchFieldLabel(field);
    const hasCount = config.enabled && countByField.has(field);
    const countText = hasCount ? String(countByField.get(field)) : "–";
    const countLabel = hasCount
      ? formatText("searchFieldMatchCount", { count: countText })
      : (matchState.status === "loading" && config.enabled
        ? t("searchFieldMatchLoading")
        : t("searchFieldMatchUnavailable"));
    return `
      <div class="entry-search-config-field${config.enabled ? "" : " is-search-disabled"}" data-runtime-search-field="${escapeHtml(field)}">
        <span class="entry-search-config-field-name">
          <span>${escapeHtml(label)}</span>
          <small aria-label="${escapeHtml(countLabel)}" title="${escapeHtml(countLabel)}">${matchState.status === "loading" && config.enabled ? "…" : escapeHtml(countText)}</small>
        </span>
        <label>
          <span class="visually-hidden">${escapeHtml(`${label}: ${t("searchFieldEnabled")}`)}</span>
          <input type="checkbox" data-runtime-search-enabled="${escapeHtml(field)}"${config.enabled ? " checked" : ""}>
        </label>
        <label>
          <span class="visually-hidden">${escapeHtml(`${label}: ${t("searchFieldFuzzy")}`)}</span>
          <input type="checkbox" data-runtime-search-fuzzy="${escapeHtml(field)}"${config.fuzzy ? " checked" : ""}${config.enabled ? "" : " disabled"}>
        </label>
      </div>
    `;
  }).join("");

  const isDefault = runtimeEntrySearchProfileIsDefault(dictionary);
  const summary = entrySearchProfileSummary(profile);
  elements.entrySearchConfigButton.disabled = unavailable;
  elements.entrySearchConfigButton.classList.toggle("active", !isDefault);
  elements.entrySearchConfigButton.setAttribute("aria-label", summary);
  elements.entrySearchDefaultButton.disabled = isDefault;
  if (focusedControl) {
    const attribute = focusedControl.type === "enabled"
      ? "data-runtime-search-enabled"
      : "data-runtime-search-fuzzy";
    elements.entrySearchConfigFields
      .querySelector(`[${attribute}="${focusedControl.field}"]:not(:disabled)`)
      ?.focus();
  }
  if (unavailable) {
    setEntrySearchConfigOpen(false);
  } else {
    setEntrySearchConfigOpen(entrySearchConfigOpen);
  }
}

function renderPartFilter() {
  const dictionary = activeDictionary();
  if (activeFilter) {
    rootMode = false;
  } else if (rootMode) {
    setPartFilterDraft("");
  }
  if (activeFilterUsesEntryQuery()) {
    refreshActiveFilterFacts(dictionary);
  }
  startTagUsageCheck(dictionary);
  const usedParts = tagUsagePartsForRender(dictionary);
  renderPartFilterControls(dictionary, usedParts);
}

function renderPartFilterLocale() {
  const dictionary = activeDictionary();
  const usedParts = tagUsagePartsForRender(dictionary);
  renderPartFilterControls(dictionary, usedParts);
}

function renderPartFilterChips() {
  const chips = [...elements.partFilter.options].map((option) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "entry-filter-part-chip";
    chip.setAttribute("role", "radio");
    chip.dataset.partValue = option.value;
    chip.textContent = option.textContent;
    chip.disabled = elements.partFilter.disabled;
    if (option.value && option.value !== NO_PART_FILTER_VALUE) {
      // Same raw/replacement tooltip as entry list tags.
      const chipClasses = ["chip", "part-chip", tagIsRedHighlighted(option.value) ? "highlight-tag" : ""].filter(Boolean).join(" ");
      chip.dataset.appTooltip = "always";
      chip.dataset.appTooltipWrap = "true";
      chip.dataset.appTooltipVariant = "tag-info";
      chip.dataset.appTooltipLabel = option.textContent;
      chip.dataset.appTooltipHtml = renderEntryListTagTooltipHtml(option.value, chipClasses);
    }
    return chip;
  });
  elements.partFilterChips.replaceChildren(...chips);
  syncPartFilterChips();
}

function syncPartFilterChips() {
  const chips = [...elements.partFilterChips.children];
  const checked = chips.find((chip) => chip.dataset.partValue === elements.partFilter.value) || chips[0];
  for (const chip of chips) {
    chip.setAttribute("aria-checked", String(chip === checked));
    chip.tabIndex = chip === checked ? 0 : -1;
  }
}

function setPartFilterDraft(value, { focus = false } = {}) {
  elements.partFilter.value = value;
  syncPartFilterChips();
  if (focus) {
    elements.partFilterChips.querySelector('[aria-checked="true"]')?.focus();
  }
}

function renderPartFilterControls(dictionary, usedParts = null) {
  const current = currentEntryPartFilter();
  const usageReady = Array.isArray(usedParts);
  const pendingSelection = !usageReady && current && current !== NO_PART_FILTER_VALUE ? [current] : [];
  const options = ["", NO_PART_FILTER_VALUE, ...(usageReady ? usedParts : pendingSelection)];

  const rawTags = dictionarySettings(dictionary).filterMenuRawTagDisplay;
  elements.partFilter.innerHTML = options
    .map((part) => {
      const label = part === NO_PART_FILTER_VALUE
        ? t("noPart")
        : (part
          ? (rawTags ? part : tagIdentityText(activeTagDisplayIdentity(part, dictionary)))
          : t("filterAny"));
      return `<option value="${escapeHtml(part)}">${escapeHtml(label)}</option>`;
    })
    .join("");

  elements.partFilter.value = options.includes(current) ? current : "";
  elements.partFilter.disabled = !dictionary;
  renderPartFilterChips();
  elements.searchInput.disabled = !dictionary;
  renderEntrySearchConfig();
  const hasCurrentFilter = Boolean(activeFilter);
  elements.entryFilterButton.disabled = !dictionary;
  elements.entryFilterButton.classList.toggle("active", hasCurrentFilter);
  elements.rootModeToggleButton.querySelector("span").textContent = t("rootMode");
  elements.rootModeToggleButton.setAttribute("aria-pressed", String(rootMode));
  elements.entryListStatus.toggleAttribute("data-filtered", hasCurrentFilter);
  renderActiveFilterRefreshAvailability();
  elements.activeFilterCycleButton.hidden = !activeFilter || !canCycleActiveFilter();
  const filterTitle = currentFilterDisplayTitle(dictionary);
  elements.activeFilterLabel.innerHTML = filterTitle
    ? `<span data-tooltip-overflow>${escapeHtml(filterTitle)}</span>`
    : "";
  if (filterTitle) {
    elements.activeFilterLabel.setAttribute("aria-label", filterTitle);
    elements.entryFilterButton.setAttribute("aria-label", `${t("filterEntries")}: ${filterTitle}`);
  } else {
    elements.activeFilterLabel.removeAttribute("aria-label");
    elements.entryFilterButton.setAttribute("aria-label", t("filterEntries"));
  }
  renderRootModeControls();
  entryToolbarMenus?.sync();
  entrySortControl?.sync();
}

// The root-mode toggle stays in place and is disabled while a filter applies,
// so applying a filter never shifts the toolbar under the pointer.
// Expand/collapse only appear in root mode, in the row the filter status uses
// otherwise.
function renderRootModeControls() {
  const filtered = Boolean(activeFilter);
  const rootAvailable = rootMode && !filtered;
  const hasRootSearch = Boolean(normalizeEntrySearchText(searchQuery));
  const rootGroupsReady = rootMode && rootGroupsQueryState.status === "success";
  if (filtered) {
    elements.rootModeToggleButton.setAttribute("aria-disabled", "true");
    elements.rootModeToggleButton.dataset.appTooltipLabel = `${t("rootMode")} · ${t("rootModeNeedsNoFilter")}`;
  } else {
    elements.rootModeToggleButton.removeAttribute("aria-disabled");
    delete elements.rootModeToggleButton.dataset.appTooltipLabel;
  }
  // A search expands the matching groups itself, so neither button applies.
  elements.expandAllRootsButton.hidden = !rootAvailable || hasRootSearch;
  elements.collapseAllRootsButton.hidden = !rootAvailable || hasRootSearch;
  elements.expandAllRootsButton.disabled = !rootGroupsReady
    || (rootExpansionMode === "all" && !rootToggledGroups.size);
  elements.collapseAllRootsButton.disabled = !rootGroupsReady
    || (rootExpansionMode === "manual" && !rootToggledGroups.size);
  renderEntryListStatus();
}

// The row under the list header: shown while a search, a filter or root mode
// applies, with the number of results (root groups in root mode).
function renderEntryListStatus() {
  const dictionary = activeDictionary();
  const root = rootMode && !activeFilter;
  const searching = Boolean(dictionary && normalizeEntrySearchText(searchQuery, dictionary));
  const shown = Boolean(dictionary) && (root || searching || Boolean(activeFilter));
  const count = elements.entryListStatusCount;
  elements.entryListStatus.hidden = !shown;
  if (!shown) {
    count.textContent = "";
    count.dataset.kind = "";
    return;
  }
  const kind = root ? "root" : "entries";
  const queryState = root ? rootGroupsQueryState : entryQueryState;
  const current = queryState.status === "success"
    && queryState.key === (root ? rootGroupsQueryApiKey(dictionary) : entryQueryApiKey(dictionary));
  if (!current) {
    // While the next query loads, the previous count of the same kind stays, dimmed.
    if (queryState.status === "error" || count.dataset.kind !== kind) {
      count.textContent = "";
    }
    count.toggleAttribute("data-stale", Boolean(count.textContent));
    return;
  }
  const total = queryState.pageInfo.total;
  const number = total.toLocaleString();
  count.dataset.kind = kind;
  count.removeAttribute("data-stale");
  if (root) {
    count.textContent = searching
      ? aText(`命中 ${number} 个词根组`, `${number} matching root ${total === 1 ? "group" : "groups"}`)
      : aText(`${number} 个词根组`, `${number} root ${total === 1 ? "group" : "groups"}`);
  } else if (activeFilter) {
    count.textContent = aText(`${number} 条`, `${number} ${total === 1 ? "entry" : "entries"}`);
  } else {
    count.textContent = aText(`${number} 条结果`, `${number} ${total === 1 ? "result" : "results"}`);
  }
}

function renderActiveFilterRefreshAvailability() {
  const remoteQueryFailed = activeFilterUsesRemoteQuery() && entryQueryState.status === "error";
  elements.activeFilterRefreshButton.hidden = !activeFilter
    || (activeFilterUsesRemoteQuery() && !remoteQueryFailed);
  elements.activeFilterRefreshButton.setAttribute(
    "aria-label",
    t(remoteQueryFailed ? "retryActiveFilter" : "refreshActiveFilter"),
  );
}

function createVirtualListState(estimatedItemHeight) {
  return {
    container: null,
    topSpacer: null,
    bottomSpacer: null,
    items: [],
    indexByKey: new Map(),
    offsets: [0],
    sizes: new Map(),
    estimatedItemHeight,
    resetToken: "",
    renderItem: null,
    frame: 0,
    width: 0,
    resizeObserver: null,
    viewportObserver: null,
    scrollHandler: null,
    lastRenderAt: 0,
    renderThrottleTimer: 0,
    sizeCacheKeys: new Map(),
    heightCache: new Map(),
    onRangeChange: null,
  };
}

function clampVirtualListScroll(virtualList) {
  const container = virtualList.container;
  if (!container) {
    return;
  }
  const totalHeight = virtualList.offsets[virtualList.offsets.length - 1] || 0;
  const maxScrollTop = Math.max(0, totalHeight - container.clientHeight);
  if (container.scrollTop > maxScrollTop) {
    container.scrollTop = maxScrollTop;
  }
}

function initializeVirtualList(virtualList, container) {
  if (virtualList.container === container) {
    return;
  }
  if (virtualList.container && virtualList.scrollHandler) {
    virtualList.container.removeEventListener("scroll", virtualList.scrollHandler);
  }
  virtualList.resizeObserver?.disconnect();
  virtualList.viewportObserver?.disconnect();
  if (virtualList.renderThrottleTimer) {
    clearTimeout(virtualList.renderThrottleTimer);
    virtualList.renderThrottleTimer = 0;
  }
  virtualList.container = container;
  virtualList.topSpacer = document.createElement("div");
  virtualList.topSpacer.className = "virtual-list-spacer";
  virtualList.bottomSpacer = document.createElement("div");
  virtualList.bottomSpacer.className = "virtual-list-spacer";
  virtualList.scrollHandler = () => scheduleVirtualListThrottledRender(virtualList);
  container.addEventListener("scroll", virtualList.scrollHandler, { passive: true });
  if (typeof ResizeObserver === "undefined") {
    return;
  }
  // A measured height applies at once, also mid-scroll. The observer runs after
  // layout and before paint, so the position corrected for it is the first one
  // painted; holding heights back until scrolling stops made content jump when
  // rows rendered above the viewport differed from their estimates.
  virtualList.resizeObserver = new ResizeObserver((entries) => {
    // Read before any size changes: scrollTop still matches the old offsets.
    const anchor = virtualListAnchor(virtualList);
    let changed = false;
    entries.forEach((entry) => {
      const key = entry.target.dataset.virtualKey;
      const sizeCacheKey = entry.target.dataset.virtualSizeKey || "";
      const item = virtualListItemByKey(virtualList, key);
      if (!item || (sizeCacheKey && item.sizeCacheKey !== sizeCacheKey)) {
        return;
      }
      const height = entry.borderBoxSize?.[0]?.blockSize || entry.target.getBoundingClientRect().height;
      const current = virtualList.sizes.get(key) || 0;
      if (key && height > 0 && Math.abs(current - height) > VIRTUAL_LIST_RESIZE_EPSILON) {
        rememberVirtualListHeight(virtualList, item.sizeCacheKey, height);
        virtualList.sizes.set(key, height);
        changed = true;
      }
    });
    if (!changed) {
      return;
    }
    rebuildVirtualListOffsets(virtualList);
    restoreVirtualListAnchor(virtualList, anchor);
    clampVirtualListScroll(virtualList);
    scheduleVirtualListRender(virtualList);
  });
  virtualList.viewportObserver = new ResizeObserver((entries) => {
    const width = Math.round(entries[0]?.contentRect?.width || container.clientWidth);
    if (virtualList.width && width && width !== virtualList.width) {
      virtualList.width = width;
      virtualList.sizes.clear();
      refreshVirtualListCachedSizes(virtualList);
      rebuildVirtualListOffsets(virtualList);
    } else {
      virtualList.width = width;
    }
    scheduleVirtualListRender(virtualList);
  });
  virtualList.viewportObserver.observe(container);
}

function virtualListWidthBucket(virtualList, container = virtualList.container) {
  const width = Math.round(virtualList.width || container?.clientWidth || 0);
  if (!width) {
    return 0;
  }
  return Math.max(0, Math.round(width / VIRTUAL_LIST_HEIGHT_CACHE_WIDTH_BUCKET) * VIRTUAL_LIST_HEIGHT_CACHE_WIDTH_BUCKET);
}

function virtualListSizeCacheKey(virtualList, rawKey, container = virtualList.container) {
  if (!rawKey) {
    return "";
  }
  return `${virtualListWidthBucket(virtualList, container)}|${rawKey}`;
}

function virtualListItemByKey(virtualList, key) {
  const index = virtualList.indexByKey.get(key);
  return index === undefined ? null : virtualList.items[index] || null;
}

function rememberVirtualListHeight(virtualList, sizeCacheKey, height) {
  if (!sizeCacheKey || !(height > 0)) {
    return;
  }
  if (virtualList.heightCache.has(sizeCacheKey)) {
    virtualList.heightCache.delete(sizeCacheKey);
  }
  virtualList.heightCache.set(sizeCacheKey, height);
  while (virtualList.heightCache.size > VIRTUAL_LIST_HEIGHT_CACHE_LIMIT) {
    const oldestKey = virtualList.heightCache.keys().next().value;
    virtualList.heightCache.delete(oldestKey);
  }
}

function cachedVirtualListHeight(virtualList, sizeCacheKey) {
  const height = virtualList.heightCache.get(sizeCacheKey);
  return height > 0 ? height : 0;
}

function refreshVirtualListCachedSizes(virtualList) {
  virtualList.sizeCacheKeys.clear();
  virtualList.items.forEach((item) => {
    item.sizeCacheKey = virtualListSizeCacheKey(virtualList, item.rawSizeCacheKey);
    if (item.sizeCacheKey) {
      virtualList.sizeCacheKeys.set(item.key, item.sizeCacheKey);
      const cachedHeight = cachedVirtualListHeight(virtualList, item.sizeCacheKey);
      if (cachedHeight) {
        virtualList.sizes.set(item.key, cachedHeight);
      }
    }
  });
}

function rebuildVirtualListOffsets(virtualList) {
  const offsets = new Array(virtualList.items.length + 1);
  offsets[0] = 0;
  virtualList.items.forEach((item, index) => {
    const height = virtualList.sizes.get(item.key) || item.estimatedHeight || virtualList.estimatedItemHeight;
    offsets[index + 1] = offsets[index] + height;
  });
  virtualList.offsets = offsets;
}

function virtualListIndexAt(offsets, position) {
  let low = 0;
  let high = Math.max(0, offsets.length - 2);
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle + 1] <= position) {
      low = middle + 1;
    } else if (offsets[middle] > position) {
      high = middle - 1;
    } else {
      return middle;
    }
  }
  return Math.min(low, Math.max(0, offsets.length - 2));
}

function virtualListAnchor(virtualList) {
  if (!virtualList.container || !virtualList.items.length) {
    return null;
  }
  // "At the bottom" is read from the rendered list, not the offsets: rows not yet
  // measured can make the two differ, and the browser has already clamped
  // scrollTop to the rendered height.
  const container = virtualList.container;
  const renderedBottom = container.scrollHeight - (container.scrollTop + container.clientHeight);
  const stickToBottom = container.scrollHeight > container.clientHeight && renderedBottom <= 2;
  const index = virtualListIndexAt(virtualList.offsets, container.scrollTop);
  return {
    key: virtualList.items[index]?.key || "",
    offset: container.scrollTop - virtualList.offsets[index],
    bottomOffset: Math.max(0, renderedBottom),
    stickToBottom,
  };
}

function restoreVirtualListAnchor(virtualList, anchor) {
  if (!anchor?.key || !virtualList.container) {
    return;
  }
  if (anchor.stickToBottom) {
    const totalHeight = virtualList.offsets[virtualList.offsets.length - 1] || 0;
    virtualList.container.scrollTop = Math.max(0, totalHeight - virtualList.container.clientHeight - Math.max(0, anchor.bottomOffset || 0));
    return;
  }
  const index = virtualList.indexByKey.get(anchor.key);
  if (index !== undefined) {
    virtualList.container.scrollTop = Math.max(0, virtualList.offsets[index] + anchor.offset);
  }
}

function scheduleVirtualListRender(virtualList) {
  if (virtualList.frame) {
    return;
  }
  virtualList.frame = requestAnimationFrame(() => {
    virtualList.frame = 0;
    virtualList.lastRenderAt = performance.now();
    renderVirtualListWindow(virtualList);
  });
}

function scheduleVirtualListThrottledRender(virtualList) {
  const elapsed = performance.now() - (virtualList.lastRenderAt || 0);
  if (elapsed >= VIRTUAL_LIST_RENDER_THROTTLE_MS) {
    scheduleVirtualListRender(virtualList);
    return;
  }
  if (virtualList.renderThrottleTimer) {
    return;
  }
  virtualList.renderThrottleTimer = setTimeout(() => {
    virtualList.renderThrottleTimer = 0;
    scheduleVirtualListRender(virtualList);
  }, Math.max(0, VIRTUAL_LIST_RENDER_THROTTLE_MS - elapsed));
}

const VIRTUAL_LIST_FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
const virtualCardSignatures = new WeakMap();
const entryCardContexts = new WeakMap();

// Selection is synced in place, so it is left out of the content signature.
function signVirtualCard(card) {
  const clone = card.cloneNode(true);
  clone.classList.remove("active", "selected");
  clone.removeAttribute("aria-current");
  virtualCardSignatures.set(card, clone.outerHTML);
  return card;
}

// Window renders keep an unchanged card, so keyboard focus, transitions and
// optical resources survive scrolling; changed content replaces the card.
function reconcileVirtualCard(current, next) {
  if (virtualCardSignatures.get(current) !== virtualCardSignatures.get(next)) {
    current.replaceWith(next);
    return;
  }
  current.className = next.className;
  if (next.hasAttribute("aria-current")) {
    current.setAttribute("aria-current", next.getAttribute("aria-current"));
  } else {
    current.removeAttribute("aria-current");
  }
  const context = entryCardContexts.get(next);
  if (context) entryCardContexts.set(current, context);
}

function renderVirtualListWindow(virtualList) {
  const { container, items, offsets, topSpacer, bottomSpacer } = virtualList;
  if (!container || !items.length || !virtualList.renderItem) {
    return;
  }
  const viewportHeight = Math.max(container.clientHeight, 1);
  const overscan = Math.max(500, viewportHeight);
  const start = virtualListIndexAt(offsets, Math.max(0, container.scrollTop - overscan));
  const end = Math.min(items.length, virtualListIndexAt(offsets, container.scrollTop + viewportHeight + overscan) + 1);
  const previousRows = virtualList.updateItem
    ? new Map([...container.querySelectorAll(":scope > .virtual-list-row")].map((row) => [row.dataset.virtualKey, row]))
    : new Map();
  const oldDisclosureButtons = container === elements.entryList
    ? new Set(container.querySelectorAll(".content-disclosure-button"))
    : new Set();
  const focused = container.contains(document.activeElement) ? document.activeElement : null;
  const focusedRow = focused?.closest(".virtual-list-row");
  const focusedKey = focusedRow?.dataset.virtualKey;
  const focusedIndex = focusedRow ? [...focusedRow.querySelectorAll(VIRTUAL_LIST_FOCUSABLE)].indexOf(focused) : -1;
  const nextNodes = [topSpacer];
  topSpacer.style.height = `${offsets[start]}px`;
  for (let index = start; index < end; index += 1) {
    const item = items[index];
    let row = previousRows.get(item.key);
    if (!row || !virtualList.updateItem(row.firstElementChild, item.value)) {
      row = document.createElement("div");
      row.append(virtualList.renderItem(item.value));
    }
    row.className = "virtual-list-row";
    row.dataset.virtualKey = item.key;
    if (item.sizeCacheKey) {
      row.dataset.virtualSizeKey = item.sizeCacheKey;
    } else {
      delete row.dataset.virtualSizeKey;
    }
    nextNodes.push(row);
  }
  bottomSpacer.style.height = `${Math.max(0, offsets[offsets.length - 1] - offsets[end])}px`;
  nextNodes.push(bottomSpacer);
  virtualList.resizeObserver?.disconnect();
  // Leave retained roots connected: detaching them would cancel CSS transitions
  // and keyboard focus even if the same button object were inserted again.
  // Keep the spacers in place as well. Removing a focused row can force layout
  // and clamp scrollTop if a spacer is temporarily missing.
  if (virtualList.updateItem) {
    const retained = new Set(nextNodes);
    [...container.children].forEach((node) => {
      if (!retained.has(node)) node.remove();
    });
    let cursor = container.firstElementChild;
    nextNodes.forEach((node) => {
      if (node === cursor) {
        cursor = cursor.nextElementSibling;
      } else if (node.parentElement === container && container.moveBefore) {
        container.moveBefore(node, cursor);
      } else {
        container.insertBefore(node, cursor);
      }
    });
  } else {
    container.replaceChildren(...nextNodes);
  }
  if (container === elements.entryList) {
    const nextButtons = new Set(container.querySelectorAll(".content-disclosure-button"));
    oldDisclosureButtons.forEach((button) => {
      if (!nextButtons.has(button)) liquidGlassOpticalEngine?.unregisterMappedSurface(button);
    });
    nextButtons.forEach((button) => {
      if (!oldDisclosureButtons.has(button)) liquidGlassOpticalEngine?.registerMappedSurface(button);
    });
  }
  // A replaced (or, without moveBefore, moved) card drops focus to the body and
  // Tab would restart at the list top.
  if (focusedKey && document.activeElement !== focused) {
    const row = nextNodes.find((node) => node.dataset.virtualKey === focusedKey);
    const targets = row ? [...row.querySelectorAll(VIRTUAL_LIST_FOCUSABLE)] : [];
    (targets[focusedIndex] || targets[0])?.focus({ preventScroll: true });
  }
  container.querySelectorAll(".virtual-list-row").forEach((row) => virtualList.resizeObserver?.observe(row));
  virtualList.onRangeChange?.({
    start,
    end,
    visibleStart: virtualListIndexAt(offsets, container.scrollTop),
    visibleEnd: Math.min(items.length, virtualListIndexAt(offsets, container.scrollTop + viewportHeight) + 1),
    items: items.slice(start, end).map((item) => item.value),
  });
  if (container === elements.entryList) {
    entryListNavigator?.update();
  }
  // The rendered window changes the content height without resizing the list.
  if (container.hasAttribute("data-edge-fade")) {
    scheduleEdgeFade(container);
  }
}

// ---- Edge fades ----
// A scroller marked data-edge-fade fades its content at an edge only while more is
// hidden past it. Scrolling is caught for every scroller in the capture phase;
// syncEdgeFades() watches the size of scrollers a render added and lets go of removed
// ones. A render that changes a scroller's content height without resizing it calls
// scheduleEdgeFade() itself.
const edgeFadeFrames = new Map();
const edgeFadeTargets = new Set();
const edgeFadeResizeObserver = new ResizeObserver((entries) => {
  entries.forEach(({ target }) => {
    if (target.dataset.edgeFade === "inline") {
      revealCheckedSegment(target);
    }
    scheduleEdgeFade(target);
  });
});

// A scroller marked data-edge-fade="inline" scrolls sideways; its start and end fades reuse the
// top and bottom ones.
function updateEdgeFade(element) {
  if (element.dataset.edgeFade === "inline") {
    element.toggleAttribute("data-fade-top", element.scrollLeft > 1);
    element.toggleAttribute("data-fade-bottom", element.scrollLeft + element.clientWidth < element.scrollWidth - 1);
    return;
  }
  element.toggleAttribute("data-fade-top", element.scrollTop > 1);
  element.toggleAttribute("data-fade-bottom", element.scrollTop + element.clientHeight < element.scrollHeight - 1);
}

function scheduleEdgeFade(element) {
  if (edgeFadeFrames.has(element)) {
    return;
  }
  edgeFadeFrames.set(element, requestAnimationFrame(() => {
    edgeFadeFrames.delete(element);
    updateEdgeFade(element);
  }));
}

// Scrolls a switch just enough to show its current segment clear of the fades. Only the switch
// scrolls; scrollIntoView() could also move the page.
function revealCheckedSegment(scroller) {
  const segment = scroller.querySelector('[aria-checked="true"]');
  const fade = Number.parseFloat(getComputedStyle(scroller).getPropertyValue("--edge-fade-size"));
  const box = scroller.getBoundingClientRect();
  const rect = segment.getBoundingClientRect();
  if (rect.left < box.left + fade) {
    scroller.scrollLeft -= box.left + fade - rect.left;
  } else if (rect.right > box.right - fade) {
    scroller.scrollLeft += rect.right - box.right + fade;
  }
}

function syncEdgeFades() {
  edgeFadeTargets.forEach((element) => {
    if (!element.isConnected) {
      edgeFadeResizeObserver.unobserve(element);
      edgeFadeTargets.delete(element);
    }
  });
  document.querySelectorAll("[data-edge-fade]").forEach((element) => {
    if (!edgeFadeTargets.has(element)) {
      edgeFadeTargets.add(element);
      // The first observation reports the current size, which sets the initial fades.
      edgeFadeResizeObserver.observe(element);
    }
  });
}

// Positioning a virtual list row keeps it clear of the edge fades.
function virtualListEdgeInset(virtualList) {
  const container = virtualList.container;
  if (!container?.hasAttribute("data-edge-fade")) {
    return 0;
  }
  const fade = Number.parseFloat(getComputedStyle(container).getPropertyValue("--edge-fade-size"));
  return Math.min(fade, container.clientHeight / 4);
}

// Normal mode positions by result index: an entry covers one result and an
// unloaded window its whole range. Root mode rows carry a weight instead, their
// estimated height (lib/root-group-layout.js), and cover that much each.
function entryListNavigatorRows() {
  const { items } = entryVirtualList;
  if (entryListNavigatorLayout.items !== items) {
    let end = 0;
    const rows = items.map(({ value }) => {
      const weighted = Number.isFinite(value.weight);
      const start = !weighted && Number.isInteger(value.resultIndex) ? value.resultIndex : end;
      const count = weighted
        ? value.weight
        : value.kind === "window-placeholder" ? value.resultCount : value.kind === "entry" ? 1 : 0;
      end = start + count;
      return { start, count };
    });
    entryListNavigatorLayout = { items, rows, total: end };
  }
  return { rows: entryListNavigatorLayout.rows, offsets: entryVirtualList.offsets, total: entryListNavigatorLayout.total };
}

function setEntryListNavigatorActive(active) {
  entryListNavigator ||= window.ConlexiconListNavigator.createListNavigator({
    frame: elements.entryListUpdateFrame,
    list: elements.entryList,
    getLayout: entryListNavigatorRows,
    renderWindow: () => renderVirtualListWindow(entryVirtualList),
    setLoadsHeld: (held) => {
      entryListNavigatorHoldsLoads = held;
      if (held) {
        entryListPendingJump = null;
      }
    },
    requestOverview: requestEntryListOverview,
    jumpToSegment: jumpEntryListToSegment,
    formatCount: (buckets) => {
      const count = buckets.reduce((total, bucket) => total + bucket.items, 0);
      return rootMode
        ? aText(`${count.toLocaleString()} 组`, `${count.toLocaleString()} ${count === 1 ? "group" : "groups"}`)
        : aText(`${count.toLocaleString()} 条`, `${count.toLocaleString()} ${count === 1 ? "entry" : "entries"}`);
    },
    formatPosition: entryListPositionText,
  });
  entryListNavigator.setActive(active);
  if (active) {
    syncEntryListOverview();
  }
}

// Plain entry queries and root mode have segments; feature and quality results
// show the thumb alone (plan D21).
function entryListOverviewApplies() {
  return rootMode
    ? rootGroupsQueryState.status === "success"
    : entryQueryState.status === "success" && !activeFilterUsesFeatureQuery();
}

// The two modes build their query keys alike, so the mode is part of the key.
function entryListOverviewKey() {
  return rootMode ? `root\u0000${rootGroupsQueryState.key}` : `entries\u0000${entryQueryState.key}`;
}

// The bubble's position. Normal mode counts results. Root mode positions by
// weight but reads in groups: exact on a loaded row, and inside a window that
// has not loaded an even share of its groups, which is approximate while its
// groups differ in height (expand all, or a search).
function entryListPositionText(index) {
  const { rows, total } = entryListNavigatorRows();
  if (!rootMode) {
    return `${Math.min(total, Math.floor(index) + 1).toLocaleString()} / ${total.toLocaleString()}`;
  }
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (rows[middle].start <= index) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  const groupIndex = rootRowGroupIndex(entryVirtualList.items[low].value, (index - rows[low].start) / rows[low].count);
  const position = (groupIndex + 1).toLocaleString();
  const groups = rootGroupsQueryState.pageInfo.total.toLocaleString();
  return aText(`${position} / ${groups} 组`, `${position} / ${groups} groups`);
}

// The group a root-mode row belongs to. A window placeholder stands for many
// groups; `fraction` (0–1) is how far into it the position falls.
function rootRowGroupIndex(value, fraction) {
  return value.kind === "window-placeholder"
    ? value.groupStart + Math.min(value.groupCount - 1, Math.floor(fraction * value.groupCount))
    : value.groupIndex;
}

// The group at the middle of the list's viewport. Locating an entry that
// belongs to several root groups picks the group nearest to it.
function rootViewportGroupIndex() {
  const { container, offsets, items } = entryVirtualList;
  if (!items.length) {
    return 0;
  }
  const position = container.scrollTop + container.clientHeight / 2;
  const index = virtualListIndexAt(offsets, position);
  const height = offsets[index + 1] - offsets[index];
  return rootRowGroupIndex(items[index].value, height > 0 ? (position - offsets[index]) / height : 0);
}

function requestEntryListOverview() {
  const dictionary = activeDictionary();
  if (!dictionary || !entryListOverviewApplies()) {
    return;
  }
  const key = entryListOverviewKey();
  if (entryListOverview.key === key && entryListOverview.status !== "error") {
    return;
  }
  entryListOverview = { key, status: "loading", data: null, labeled: null, signature: "" };
  const params = rootMode ? rootGroupsQueryParams(dictionary) : entryQueryParams(dictionary);
  params.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone);
  api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/${rootMode ? "root-group-overview" : "entry-overview"}?${params}`)
    .then((data) => {
      if (entryListOverview.key !== key) {
        return;
      }
      entryListOverview = { ...entryListOverview, status: "success", data };
      syncEntryListOverview();
    })
    .catch((error) => {
      if (entryListOverview.key !== key) {
        return;
      }
      // The thumb works without segments; the next hover asks again.
      entryListOverview = { ...entryListOverview, status: "error" };
      console.error("Entry list overview request failed", error);
    });
}

const OVERVIEW_MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// `full` is the bubble's label, `short` the tick's.
function entryListOverviewLabels(key, grain) {
  if (!grain) {
    return { full: key || "—", short: key || "—" };
  }
  if (key === "none") {
    return { full: aText("无日期", "No date"), short: "—" };
  }
  const [year, month, day] = key.split("-").map(Number);
  const monthName = OVERVIEW_MONTHS_EN[month - 1];
  if (grain === "year") {
    return { full: aText(`${year} 年`, `${year}`), short: `${year}` };
  }
  if (grain === "month") {
    return {
      full: aText(`${year} 年 ${month} 月`, `${monthName} ${year}`),
      short: month === 1 ? `${year}` : aText(`${month}月`, monthName),
    };
  }
  return {
    full: aText(`${year} 年 ${month} 月 ${day} 日`, `${monthName} ${day}, ${year}`),
    short: day === 1 ? aText(`${month}月`, monthName) : `${day}`,
  };
}

/* The navigator's segments: `start` and `count` in its layout's units, `items`
   the size its tick tip states, `target` the result or group a tick press
   lands on. In normal mode all of these count results. Root mode places a
   segment by weight, which follows the expansion state, so the segments are
   laid out again whenever that changes; the overview itself is not asked again. */
function syncEntryListOverview() {
  const { data } = entryListOverview;
  const current = entryListOverview.status === "success"
    && entryListOverview.key === entryListOverviewKey()
    && entryListOverviewApplies();
  if (current) {
    const cardHeight = entryVirtualList.estimatedItemHeight;
    const toggled = rootMode ? rootToggledGroupRecords() : [];
    const signature = rootMode
      ? [
        currentLanguage,
        cardHeight,
        rootExpansionMode,
        rootSearchExpandsGroups(),
        ...toggled.map((record) => `${record.groupIndex}:${record.derivedCount}:${record.matchedDerivedCount}`),
      ].join("|")
      : currentLanguage;
    if (entryListOverview.signature !== signature) {
      const starts = rootMode
        ? rootGroupLayout.segmentStarts(cardHeight, data.buckets, rootExpansionState(), toggled)
        : null;
      entryListOverview.labeled = {
        size: data.total,
        buckets: data.buckets.map(({ key, start, count }, index) => ({
          start: starts ? starts[index] : start,
          count: starts ? starts[index + 1] - starts[index] : count,
          items: count,
          target: start,
          ...entryListOverviewLabels(key, data.grain),
        })),
      };
      entryListOverview.signature = signature;
    }
  }
  entryListNavigator.setOverview(current ? entryListOverview.labeled : null);
}

// A tick press scrolls to the estimate at once, then lands on the segment's
// first entry, or first root, once its window has loaded.
function jumpEntryListToSegment(bucket) {
  elements.entryList.scrollTop = window.ConlexiconListNavigator.scrollTopForIndex(entryListNavigatorRows(), bucket.start);
  // Bound to the query it was made in: the same index in another query is another entry.
  entryListPendingJump = { kind: rootMode ? "root" : "entry", index: bucket.target, queryKey: entryListOverviewKey() };
  renderVirtualListWindow(entryVirtualList);
  alignEntryListJump();
}

function alignEntryListJump() {
  if (entryListPendingJump === null) {
    return;
  }
  if (entryListPendingJump.queryKey !== entryListOverviewKey()) {
    entryListPendingJump = null;
    return;
  }
  const target = entryListPendingJump;
  const index = entryVirtualList.items.findIndex(({ value }) => (
    value.kind === target.kind && (value.kind === "root" ? value.groupIndex : value.resultIndex) === target.index
  ));
  if (index < 0) {
    return;
  }
  entryListPendingJump = null;
  // At the very top the row anchors measurement fixes; the stable scroll then
  // clears it of the top edge fade.
  elements.entryList.scrollTop = entryVirtualList.offsets[index];
  scrollVirtualListItemIntoViewStable(entryVirtualList, entryVirtualList.items[index].key);
}

function renderVirtualList(container, virtualList, items, options) {
  initializeVirtualList(virtualList, container);
  // Also while the list is scrolling: rows that change height above the
  // viewport would otherwise move what is on screen.
  const preservedAnchor = virtualList.resetToken === options.resetToken
    ? virtualListAnchor(virtualList)
    : null;
  if (virtualList.renderThrottleTimer) {
    clearTimeout(virtualList.renderThrottleTimer);
    virtualList.renderThrottleTimer = 0;
  }
  container.classList.add("virtualized-list");
  const resetScroll = virtualList.resetToken !== options.resetToken;
  if (resetScroll) {
    container.querySelectorAll(".virtual-list-row").forEach((row) => {
      delete row.dataset.virtualKey;
    });
  }
  virtualList.resetToken = options.resetToken;
  virtualList.renderItem = options.renderItem;
  virtualList.updateItem = options.updateItem || null;
  virtualList.onRangeChange = typeof options.onRangeChange === "function" ? options.onRangeChange : null;
  const previousSizeCacheKeys = virtualList.sizeCacheKeys;
  const nextSizeCacheKeys = new Map();
  virtualList.items = items.map((value) => {
    const key = String(options.getKey(value));
    const estimatedHeight = options.getEstimatedHeight?.(value) || virtualList.estimatedItemHeight;
    const rawSizeCacheKey = String(options.getSizeCacheKey?.(value, key) || `${options.resetToken}|${key}|${estimatedHeight}`);
    const sizeCacheKey = virtualListSizeCacheKey(virtualList, rawSizeCacheKey, container);
    nextSizeCacheKeys.set(key, sizeCacheKey);
    const previousSizeCacheKey = previousSizeCacheKeys.get(key);
    if (previousSizeCacheKey !== sizeCacheKey) {
      virtualList.sizes.delete(key);
    }
    const cachedHeight = cachedVirtualListHeight(virtualList, sizeCacheKey);
    if (cachedHeight && (!virtualList.sizes.get(key) || previousSizeCacheKey !== sizeCacheKey)) {
      virtualList.sizes.set(key, cachedHeight);
    }
    return {
      key,
      estimatedHeight,
      rawSizeCacheKey,
      sizeCacheKey,
      value,
    };
  });
  virtualList.sizeCacheKeys = nextSizeCacheKeys;
  virtualList.indexByKey = new Map(virtualList.items.map((item, index) => [item.key, index]));
  if (resetScroll) {
    virtualList.sizes.clear();
    refreshVirtualListCachedSizes(virtualList);
  }
  rebuildVirtualListOffsets(virtualList);
  if (resetScroll) {
    container.scrollTop = 0;
  }
  clampVirtualListScroll(virtualList);
  restoreVirtualListAnchor(virtualList, preservedAnchor);
  renderVirtualListWindow(virtualList);
  // Before the window rendered, the old spacers could be shorter than the new
  // offsets and the browser clamped the bottom position; reapply it.
  if (preservedAnchor?.stickToBottom) {
    restoreVirtualListAnchor(virtualList, preservedAnchor);
  }
}

function renderVirtualListEmpty(container, virtualList, content) {
  initializeVirtualList(virtualList, container);
  if (virtualList.renderThrottleTimer) {
    clearTimeout(virtualList.renderThrottleTimer);
    virtualList.renderThrottleTimer = 0;
  }
  virtualList.resizeObserver?.disconnect();
  virtualList.items = [];
  virtualList.onRangeChange = null;
  virtualList.indexByKey.clear();
  virtualList.sizeCacheKeys.clear();
  virtualList.offsets = [0];
  container.classList.remove("virtualized-list");
  if (container === elements.entryList) {
    container.querySelectorAll(".content-disclosure-button").forEach((button) =>
      liquidGlassOpticalEngine?.unregisterMappedSurface(button));
    setEntryListNavigatorActive(false);
  }
  container.replaceChildren(content);
  if (container.hasAttribute("data-edge-fade")) {
    scheduleEdgeFade(container);
  }
}

function scrollVirtualListItemIntoView(virtualList, key, behavior = "smooth") {
  const index = virtualList.indexByKey.get(key);
  const container = virtualList.container;
  if (index === undefined || !container) {
    return false;
  }
  const inset = virtualListEdgeInset(virtualList);
  const start = virtualList.offsets[index] - inset;
  const end = virtualList.offsets[index + 1] + inset;
  const viewportStart = container.scrollTop;
  const viewportEnd = viewportStart + container.clientHeight;
  let top = viewportStart;
  if (start < viewportStart) {
    top = Math.max(0, start);
  } else if (end > viewportEnd) {
    top = Math.max(0, end - container.clientHeight);
  }
  if (top !== viewportStart) {
    container.scrollTo({ top, behavior });
  }
  scheduleVirtualListRender(virtualList);
  return true;
}

function virtualListNearestScrollTop(virtualList, index) {
  const container = virtualList.container;
  if (!container) {
    return 0;
  }
  const inset = virtualListEdgeInset(virtualList);
  const start = virtualList.offsets[index] - inset;
  const end = virtualList.offsets[index + 1] + inset;
  const viewportStart = container.scrollTop;
  const viewportEnd = viewportStart + container.clientHeight;
  if (start < viewportStart) {
    return Math.max(0, start);
  }
  if (end > viewportEnd) {
    return Math.max(0, end - container.clientHeight);
  }
  return viewportStart;
}

function virtualListRowForKey(container, key) {
  return [...container.querySelectorAll(".virtual-list-row")]
    .find((row) => row.dataset.virtualKey === key) || null;
}

function scrollVirtualListItemIntoViewStable(virtualList, key, options = {}) {
  const index = virtualList.indexByKey.get(key);
  const container = virtualList.container;
  if (index === undefined || !container) {
    return false;
  }
  const top = virtualListNearestScrollTop(virtualList, index);
  if (Math.abs(container.scrollTop - top) > 0.5) {
    container.scrollTop = top;
  }
  clampVirtualListScroll(virtualList);
  renderVirtualListWindow(virtualList);
  stabilizeVirtualListItemScroll(virtualList, key, options);
  return true;
}

function stabilizeVirtualListItemScroll(virtualList, key, options = {}) {
  const maxAttempts = options.maxAttempts ?? 8;
  const attempt = options.attempt ?? 0;
  if (attempt >= maxAttempts || (options.isCurrent && !options.isCurrent())) {
    return;
  }
  requestAnimationFrame(() => {
    if (options.isCurrent && !options.isCurrent()) {
      return;
    }
    const container = virtualList.container;
    const index = virtualList.indexByKey.get(key);
    if (!container || index === undefined) {
      return;
    }
    const row = virtualListRowForKey(container, key);
    if (row) {
      const rowRect = row.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const inset = virtualListEdgeInset(virtualList);
      let delta = 0;
      if (rowRect.top < containerRect.top + inset) {
        delta = rowRect.top - containerRect.top - inset;
      } else if (rowRect.bottom > containerRect.bottom - inset) {
        delta = rowRect.bottom - containerRect.bottom + inset;
      }
      if (Math.abs(delta) > 0.5) {
        container.scrollTop += delta;
        clampVirtualListScroll(virtualList);
      }
    } else {
      const top = virtualListNearestScrollTop(virtualList, index);
      if (Math.abs(container.scrollTop - top) > 0.5) {
        container.scrollTop = top;
        clampVirtualListScroll(virtualList);
      }
    }
    renderVirtualListWindow(virtualList);
    stabilizeVirtualListItemScroll(virtualList, key, {
      ...options,
      attempt: attempt + 1,
    });
  });
}

function setupMasonryLayout(container, itemSelector, itemGap) {
  if (!container) {
    return;
  }
  let layout = masonryLayouts.get(container);
  if (!layout) {
    layout = {
      frame: 0,
      itemGap,
      itemSelector,
      observer: typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => scheduleMasonryLayout(container)),
    };
    masonryLayouts.set(container, layout);
  }
  layout.itemGap = itemGap;
  layout.itemSelector = itemSelector;
  container.classList.add("masonry-layout");
  layout.observer?.disconnect();
  layout.observer?.observe(container);
  masonryLayoutItems(container, itemSelector).forEach((item) => {
    item.classList.add("masonry-item");
    layout.observer?.observe(item);
  });
  scheduleMasonryLayout(container);
}

function masonryLayoutItems(container, itemSelector) {
  return [...container.children].filter((item) => item.matches(itemSelector));
}

function scheduleMasonryLayout(container) {
  const layout = masonryLayouts.get(container);
  if (!layout || layout.frame) {
    return;
  }
  layout.frame = requestAnimationFrame(() => {
    layout.frame = 0;
    updateMasonryLayout(container);
  });
}

function updateMasonryLayout(container) {
  const layout = masonryLayouts.get(container);
  if (!layout || !container.getClientRects().length) {
    return;
  }
  const rowHeight = Number.parseFloat(getComputedStyle(container).gridAutoRows);
  const rowGap = Number.parseFloat(getComputedStyle(container).rowGap) || 0;
  if (!Number.isFinite(rowHeight) || rowHeight <= 0) {
    return;
  }
  masonryLayoutItems(container, layout.itemSelector).forEach((item) => {
    const height = item.getBoundingClientRect().height;
    const span = Math.max(1, Math.ceil((height + layout.itemGap) / (rowHeight + rowGap)));
    item.style.gridRowEnd = `span ${span}`;
  });
}

function disconnectMasonryLayoutsWithin(root) {
  root?.querySelectorAll(".masonry-layout").forEach((container) => {
    const layout = masonryLayouts.get(container);
    if (layout?.frame) {
      cancelAnimationFrame(layout.frame);
    }
    layout?.observer?.disconnect();
    masonryLayouts.delete(container);
  });
}

function setupAnalysisMasonryLayouts() {
  elements.analysisPanel.querySelectorAll(
    ".analysis-grid:not(.analysis-overview-grid), .analysis-detail-grid",
  ).forEach((container) => setupMasonryLayout(container, ".analysis-card", 14));
}

function setupQualityMasonryLayouts() {
  elements.qualityPanel.querySelectorAll(
    ".analysis-grid, .analysis-detail-grid",
  ).forEach((container) => setupMasonryLayout(container, ".analysis-card", 14));
}

function renderEntries(options = {}) {
  renderEntryListContent(options);
  renderEntryListStatus();
}

function renderEntryListContent(options = {}) {
  const allowQueryStart = options.allowQueryStart !== false;
  const dictionary = activeDictionary();
  if (!dictionary) {
    finishStaleContentUpdate("list");
    entryListHasSettledContent = false;
    renderVirtualListEmpty(elements.entryList, entryVirtualList, emptyState(t("noDictionary")));
    return;
  }

  if (!activeFilter && rootMode) {
    renderRootModeEntries({ allowQueryStart });
    return;
  }

  if (allowQueryStart) {
    startEntryQueryApiCheck(dictionary);
  }
  const queryPages = entryQueryWindowForRender(dictionary);
  if (!queryPages) {
    if (entryQueryState.status === "loading") {
      if (staleContentUpdateRetainsContent("list")) {
        return;
      }
      entryListHasSettledContent = false;
      renderVirtualListEmpty(elements.entryList, entryVirtualList, emptyState(aText("加载中", "Loading"), ""));
      return;
    }
    finishStaleContentUpdate("list");
    entryListHasSettledContent = false;
    renderVirtualListEmpty(
      elements.entryList,
      entryVirtualList,
      emptyState(aText("无法加载词条列表", "Could not load entries"), aText("请刷新或稍后重试。", "Refresh or try again later.")),
    );
    return;
  }
  maybeSelectInitialEditorEntry(entryQueryState.items);
  renderEntryRows(entryQueryState.items, {
    pageInfo: entryQueryState.pageInfo,
    windowPages: queryPages,
    onRangeChange: (range) => handleEntryQueryWindowRange(dictionary, range),
  });
  finishStaleContentUpdate("list");
  entryListHasSettledContent = true;
}

// An empty dictionary and a search or filter without results read differently.
function entryListEmptyState() {
  return dictionaryEntryCount(activeDictionary()) === 0
    ? emptyState(t("noEntries"), t("noEntriesBody"))
    : emptyState(t("noMatch"), t("noMatchBody"));
}

function renderEntryRows(entries = [], options = {}) {
  const windowPages = Array.isArray(options.windowPages) ? options.windowPages : null;
  if (!entries.length && !windowPages?.some((page) => page.status !== "success" || page.items.length)) {
    renderVirtualListEmpty(elements.entryList, entryVirtualList, entryListEmptyState());
    return;
  }

  // Result indexes let the list navigator position by result instead of pixels.
  const resultTotal = Number(options.pageInfo?.total) || 0;
  const rows = windowPages
    ? windowPages.flatMap((page) => page.status === "success"
      ? page.items.map((entry, position) => ({
        kind: "entry",
        entry,
        qualityIssues: entry.qualityIssues || [],
        windowPageIndex: page.index,
        windowEstimateScale: page.estimateScale || 1,
        resultIndex: page.offset + position,
      }))
      : [{
        kind: "window-placeholder",
        windowPageIndex: page.index,
        status: page.status,
        estimatedHeight: Math.max(page.estimatedHeight || entryVirtualList.estimatedItemHeight, entryVirtualList.estimatedItemHeight),
        resultIndex: page.offset,
        resultCount: Math.max(0, Math.min(ENTRY_QUERY_WINDOW_PAGE_SIZE, resultTotal - page.offset)),
      }])
    : entries.map((entry, position) => ({
      kind: "entry",
      entry,
      qualityIssues: entry.qualityIssues || [],
      resultIndex: position,
    }));
  if (!windowPages && options.pageInfo?.hasMore) {
    rows.push({
      kind: "truncation",
      loaded: entries.length,
      total: options.pageInfo.total,
      messageKey: "entryResultsTruncated",
    });
  }
  const settingsSizeSignature = entryCardSettingsSizeSignature();
  const sizeCacheKey = (row) => row.kind === "truncation"
    ? `truncation:entries:${currentLanguage}:${row.loaded}:${row.total}`
    : row.kind === "window-placeholder"
      ? `window-placeholder:entries:${row.windowPageIndex}:${Math.round(row.estimatedHeight)}`
    : entryCardSizeCacheKey(row.entry, {
      qualityIssues: row.qualityIssues,
      role: "entry",
      settingsSizeSignature,
    });
  if (windowPages) {
    settleQueryWindowEstimateScales(windowPages, rows, {
      naturalHeight: () => entryVirtualList.estimatedItemHeight,
      sizeCacheKey,
    });
  }
  renderVirtualList(elements.entryList, entryVirtualList, rows, {
    resetToken: entryVirtualResetToken(),
    getKey: (row) => row.kind === "truncation"
      ? `truncation:entries:${row.loaded}:${row.total}`
      : row.kind === "window-placeholder"
        ? `window-placeholder:entries:${row.windowPageIndex}`
      : `entry:${row.entry.id}`,
    getEstimatedHeight: (row) => row.kind === "truncation"
      ? 44
      : row.kind === "window-placeholder"
        ? row.estimatedHeight
      : entryVirtualList.estimatedItemHeight * (row.windowEstimateScale || 1),
    getSizeCacheKey: sizeCacheKey,
    updateItem: (card, row) => {
      if (row.kind !== "entry" || !card?.matches(".entry-card") || card.dataset.entryId !== row.entry.id) return false;
      reconcileVirtualCard(card, createEntryCard(row.entry, { qualityIssues: row.qualityIssues }));
      return true;
    },
    renderItem: (row) => row.kind === "truncation"
      ? renderEntryQueryTruncationNotice(row)
      : row.kind === "window-placeholder"
        ? renderQueryWindowPlaceholder(row)
      : createEntryCard(row.entry, { qualityIssues: row.qualityIssues }),
    onRangeChange: options.onRangeChange,
  });
  setEntryListNavigatorActive(true);
  alignEntryListJump();
}

function renderQueryWindowPlaceholder(row) {
  const placeholder = document.createElement("div");
  placeholder.className = "query-window-placeholder";
  placeholder.style.height = `${Math.max(row.estimatedHeight || 0, entryVirtualList.estimatedItemHeight)}px`;
  placeholder.setAttribute("role", "status");
  placeholder.textContent = row.status === "loading" ? aText("加载中", "Loading") : "";
  return placeholder;
}

function renderRootModeEntries(options = {}) {
  const dictionary = activeDictionary();
  if (options.allowQueryStart !== false) {
    startRootGroupsQueryApiCheck(dictionary);
  }
  const groupPages = rootGroupsQueryForRender(dictionary);
  if (!groupPages) {
    if (rootGroupsQueryState.status === "loading") {
      if (staleContentUpdateRetainsContent("list")) {
        return;
      }
      entryListHasSettledContent = false;
      renderVirtualListEmpty(elements.entryList, entryVirtualList, emptyState(aText("加载中", "Loading"), ""));
      return;
    }
    finishStaleContentUpdate("list");
    entryListHasSettledContent = false;
    renderVirtualListEmpty(
      elements.entryList,
      entryVirtualList,
      emptyState(aText("无法加载词根模式", "Could not load root mode"), aText("请刷新或稍后重试。", "Refresh or try again later.")),
    );
    return;
  }
  renderRootModeGroups(rootGroupsQueryState.groups, {
    pageInfo: rootGroupsQueryState.pageInfo,
    windowPages: groupPages,
    onRangeChange: (range) => handleRootGroupsWindowRange(dictionary, range),
  });
  finishStaleContentUpdate("list");
  entryListHasSettledContent = true;
}

function renderRootModeGroups(groups = [], options = {}) {
  const windowPages = Array.isArray(options.windowPages) ? options.windowPages : null;
  if (!groups.length && !windowPages?.some((page) => page.status !== "success" || page.items.length)) {
    renderVirtualListEmpty(elements.entryList, entryVirtualList, entryListEmptyState());
    return;
  }

  const rows = [];
  const dictionary = activeDictionary();
  const cardHeight = entryVirtualList.estimatedItemHeight;
  const toggledByWindow = rootToggledGroupsByWindow();
  // `weight` is a row's estimate before its window's scale; the navigator
  // positions by it (entryListNavigatorRows).
  // `groupIndex` is the group's place in the whole result, which the
  // navigator's bubble and tick presses go by.
  const appendGroupRows = (group, groupIndex, windowPageIndex = null, windowEstimateScale = 1) => {
    const expanded = rootGroupIsExpanded(group);
    rows.push({
      kind: "root",
      group,
      groupIndex,
      expanded,
      windowPageIndex,
      windowEstimateScale,
      weight: rootGroupLayout.rootCardHeight(cardHeight, expanded),
    });
    if (expanded) {
      const derivedState = rootGroupDerivedState(dictionary, group.root.id);
      if (derivedState?.status === "success") {
        derivedState.items.forEach((entry, index) => rows.push({
          kind: "derived",
          entry,
          rootId: group.root.id,
          groupIndex,
          windowPageIndex,
          windowEstimateScale,
          first: index === 0,
          last: index === derivedState.items.length - 1,
          weight: rootGroupLayout.derivedRowHeight(index === derivedState.items.length - 1),
        }));
      } else {
        const weight = rootGroupLayout.derivedPanelHeight(group.derivedCount);
        rows.push({
          kind: "derived-placeholder",
          rootId: group.root.id,
          groupIndex,
          windowPageIndex,
          status: derivedState?.status || "idle",
          estimatedHeight: weight * windowEstimateScale,
          weight,
        });
      }
    }
  };
  if (windowPages) {
    windowPages.forEach((page) => {
      if (page.status === "success") {
        page.items.forEach((group, position) => appendGroupRows(group, page.offset + position, page.index, page.estimateScale || 1));
      } else {
        const estimatedHeight = Math.max(page.estimatedHeight || cardHeight, cardHeight);
        rows.push({
          kind: "window-placeholder",
          windowPageIndex: page.index,
          groupStart: page.offset,
          groupCount: page.windowMetric?.groupCount,
          status: page.status,
          estimatedHeight,
          // The first window has no totals until it loads.
          weight: page.windowMetric ? rootGroupWindowEstimate(page, toggledByWindow) : estimatedHeight,
        });
      }
    });
  } else {
    groups.forEach((group, index) => appendGroupRows(group, index));
  }
  if (!windowPages && options.pageInfo?.hasMore) {
    rows.push({
      kind: "truncation",
      loaded: groups.length,
      total: options.pageInfo.total,
      messageKey: "rootGroupsTruncated",
    });
  }
  const settingsSizeSignature = entryCardSettingsSizeSignature();
  const sizeCacheKey = (row) => row.kind === "truncation"
    ? `truncation:root-groups:${currentLanguage}:${row.loaded}:${row.total}`
    : row.kind === "window-placeholder"
      ? `window-placeholder:root-groups:${row.windowPageIndex}:${Math.round(row.estimatedHeight)}`
    : row.kind === "derived-placeholder"
      ? `derived-status:${currentLanguage}:${row.rootId}:${row.status}:${Math.round(row.estimatedHeight)}`
    : row.kind === "root"
    ? entryCardSizeCacheKey(row.group.root, {
      role: "root",
      expanded: row.expanded,
      derivedCount: row.group.derivedCount,
      settingsSizeSignature,
    })
    : entryCardSizeCacheKey(row.entry, {
      role: row.last ? "derived-last" : "derived",
      rootId: row.rootId,
      settingsSizeSignature,
    });
  if (windowPages) {
    settleQueryWindowEstimateScales(windowPages, rows, {
      naturalHeight: (row) => row.weight,
      // A placeholder for derived entries is as tall as it is told to be.
      sizeCacheKey: (row) => (row.kind === "derived-placeholder" ? "" : sizeCacheKey(row)),
    });
  }
  setEntryListNavigatorActive(true);
  renderVirtualList(elements.entryList, entryVirtualList, rows, {
    resetToken: entryVirtualResetToken(),
    getKey: (row) => row.kind === "truncation"
      ? `truncation:${row.truncationScope || "root-groups"}:${row.loaded}:${row.total}`
      : row.kind === "window-placeholder"
        ? `window-placeholder:root-groups:${row.windowPageIndex}`
      : row.kind === "derived-placeholder"
        ? `derived-status:${row.rootId}:${row.status}`
      : row.kind === "root"
        ? `root:${row.group.root.id}`
        : `derived:${row.rootId}:${row.entry.id}`,
    getEstimatedHeight: (row) => row.kind === "window-placeholder"
      ? row.estimatedHeight
      : row.kind === "derived-placeholder"
        ? row.estimatedHeight
      : row.kind === "truncation"
        ? 44
        : row.weight * (row.windowEstimateScale || 1),
    getSizeCacheKey: sizeCacheKey,
    updateItem: updateRootModeRow,
    renderItem: (row) => row.kind === "window-placeholder"
      ? renderQueryWindowPlaceholder(row)
      : renderRootModeRow(row),
    onRangeChange: options.onRangeChange,
  });
  alignEntryListJump();
}

function entryVirtualResetToken() {
  return [
    state.activeDictionaryId,
    rootMode ? "root" : "entries",
    normalizeEntrySearchText(searchQuery),
    stableJson(activeFilterUsesEntryQuery() ? activeFilter.filter : null),
    entrySort,
    entryQueryState.status === "success" ? "api" : "local",
    rootGroupsQueryState.status === "success" ? "root-api" : "root-local",
    stableJson(activeFilter?.titleDescriptor || null),
    activeFilter?.variantIndex ?? "",
  ].join("|");
}

function virtualListSignaturePart(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function entryCardSettingsSizeSignature() {
  const settings = dictionarySettings();
  return [
    currentLanguage,
    settings.entryListTagDisplayLimit,
    settings.entryListTagsIncludeParts ? "chip-parts" : "no-chip-parts",
    settings.entryListRawTagDisplay ? "raw-tags" : "display-tags",
    settings.entryListRawPartDisplay ? "raw-parts" : "display-parts",
    settings.entryListTagFiltering ? "tag-filtering" : "no-tag-filtering",
    entrySearchQuerySignature(),
    tagRegistrySignature(),
  ].map(virtualListSignaturePart).join(";");
}

function entryCardContentSizeSignature(entry) {
  return [
    entry.id,
    entry.updatedAt,
    entry.lemma,
    entry.pronunciation,
    entryOwnPartText(entry),
    entryEffectiveTags(entry).join(","),
    entryDefinitionItems(entry).map((definition) => [
      definition.id,
      definition.meaning,
      (definition.examples || []).map((example) => example.content).join("~"),
      definition.note,
      definitionOwnParts(definition).join(","),
    ].map(virtualListSignaturePart).join("~")).join("^"),
  ].map(virtualListSignaturePart).join(";");
}

function entryCardSizeCacheKey(entry, options = {}) {
  const issueSignature = (options.qualityIssues || [])
    .map((issue) => [
      issue.code,
      issue.severity,
      qualityIssueText(issue).title,
    ].map(virtualListSignaturePart).join("~"))
    .join("^");
  return [
    "entry-card",
    state.activeDictionaryId,
    rootMode ? "root-mode" : "entry-mode",
    normalizeEntrySearchText(searchQuery),
    stableJson(activeFilterUsesEntryQuery() ? activeFilter.filter : null),
    stableJson(activeFilter?.titleDescriptor || null),
    activeFilter?.variantIndex ?? "",
    options.role || "entry",
    options.rootId || "",
    options.expanded ? "expanded" : "collapsed",
    options.derivedCount ?? "",
    options.settingsSizeSignature || entryCardSettingsSizeSignature(),
    entryCardContentSizeSignature(entry),
    issueSignature,
  ].map(virtualListSignaturePart).join("|");
}

function rootGroupsQueryCanUseApi(dictionary = activeDictionary()) {
  return Boolean(
    backendAvailable
    && dictionary
    && rootMode
    && !activeFilter
  );
}

function rootGroupsQueryApiKey(dictionary = activeDictionary()) {
  if (!dictionary) {
    return "";
  }
  return [
    dictionary.id,
    dictionary.updatedAt || "",
    normalizeEntrySearchText(searchQuery, dictionary),
    entrySort,
    entrySearchQuerySignature(dictionary),
  ].join("|");
}

function queryPageCacheKey(kind, key) {
  return `${kind}\u0000${key}`;
}

// Sends one first-window request at a time and, of those that arrive meanwhile,
// only the latest. The server answers queries one after another and cannot drop
// one it has received, so every prefix typed during a slow search would
// otherwise queue a full scan whose result nobody reads. A task returns its
// request's promise, or nothing when its query has been replaced.
function createLatestRequestGate() {
  let inFlight = false;
  let waiting = null;
  const run = (task) => {
    if (inFlight) {
      waiting = task;
      return;
    }
    const request = task();
    if (!request) {
      return;
    }
    inFlight = true;
    request.finally(() => {
      inFlight = false;
      const next = waiting;
      waiting = null;
      if (next) {
        run(next);
      }
    });
  };
  return run;
}

const sendEntryQueryFirstWindow = createLatestRequestGate();
const sendRootGroupsFirstWindow = createLatestRequestGate();

function createQueryWindowPage(cursor = "", index = 0, status = "loading") {
  return {
    index,
    offset: 0,
    cursor: String(cursor || ""),
    status,
    items: [],
    pageInfo: null,
    error: null,
    estimatedHeight: 0,
    estimateScale: 1,
    reservedHeight: 0,
    windowMetric: null,
    lastAccessAt: performance.now(),
  };
}

function rootSearchExpandsGroups() {
  return Boolean(normalizeEntrySearchText(searchQuery));
}

function rootGroupMatchedDerivedCount(group) {
  return group.matchedDerivedCount;
}

function rootExpansionState() {
  return { expandAll: rootExpansionMode === "all", search: rootSearchExpandsGroups() };
}

function rootGroupIsExpanded(group) {
  return rootGroupLayout.groupIsExpanded(group, rootExpansionState(), rootToggledGroups.has(group.root.id));
}

// Navigating to a derived entry needs its group open.
function expandRootGroup(rootId) {
  if (rootExpansionMode === "all") {
    rootToggledGroups.delete(rootId);
  } else if (!rootToggledGroups.has(rootId)) {
    rootToggledGroups.set(rootId, null);
  }
}

function rootGroupEstimatedHeight(group) {
  return rootGroupLayout.groupHeight(entryVirtualList.estimatedItemHeight, group, rootGroupIsExpanded(group));
}

// A group index holds only for the query it was read in: after the search or the
// sort changes, a toggled group counts again once its window has loaded.
function recordRootToggledGroups() {
  if (!rootToggledGroups.size) {
    return;
  }
  rootGroupsQueryState.pages.forEach((page) => {
    if (page.status !== "success") {
      return;
    }
    page.items.forEach((group, position) => {
      if (rootToggledGroups.has(group.root.id)) {
        rootToggledGroups.set(group.root.id, {
          queryKey: rootGroupsQueryState.key,
          groupIndex: page.offset + position,
          derivedCount: group.derivedCount,
          matchedDerivedCount: group.matchedDerivedCount,
        });
      }
    });
  });
}

// The toggled groups whose place in the current query is known.
function rootToggledGroupRecords() {
  return [...rootToggledGroups.values()].filter((record) => record?.queryKey === rootGroupsQueryState.key);
}

function rootToggledGroupsByWindow() {
  const byWindow = new Map();
  rootToggledGroupRecords().forEach((record) => {
    const index = Math.floor(record.groupIndex / ROOT_GROUP_QUERY_WINDOW_PAGE_SIZE);
    byWindow.set(index, [...(byWindow.get(index) || []), record]);
  });
  return byWindow;
}

// What a window that is not loaded comes to, from its totals and the groups in
// it the user toggled; the rows that replace it add up to the same.
function rootGroupWindowEstimate(page, toggledByWindow) {
  return rootGroupLayout.windowHeight(
    entryVirtualList.estimatedItemHeight,
    page.windowMetric,
    rootExpansionState(),
    toggledByWindow.get(page.index),
  );
}

function applyRootGroupWindowMetrics(state, pageInfo = null) {
  const metrics = pageInfo?.windowMetrics || [];
  const toggledByWindow = rootToggledGroupsByWindow();
  metrics.forEach((metric, index) => {
    const page = state.pages[index];
    if (!page) {
      return;
    }
    page.windowMetric = metric;
    if (page.status !== "success") {
      page.estimatedHeight = rootGroupWindowEstimate(page, toggledByWindow);
      page.estimateScale = 1;
    }
  });
}

function refreshRootGroupWindowHeightEstimates() {
  const toggledByWindow = rootToggledGroupsByWindow();
  rootGroupsQueryState.pages.forEach((page) => {
    page.estimateScale = 1;
    page.reservedHeight = 0;
    if (page.status !== "success" && page.windowMetric) {
      page.estimatedHeight = rootGroupWindowEstimate(page, toggledByWindow);
    }
  });
}

function resetRootExpansionState() {
  rootExpansionMode = "manual";
  rootToggledGroups.clear();
  rootGroupDerivedStates.clear();
  refreshRootGroupWindowHeightEstimates();
}

/* A window that replaces its placeholder keeps the placeholder's height, so the
   rows below it do not move. The scale that does this is settled at the next
   render (settleQueryWindowEstimateScales), which knows which of the window's
   rows come back at a height measured before the window was evicted. */
function preserveQueryWindowPageHeight(page, naturalHeight, hasWindowCursor) {
  const safeNaturalHeight = Math.max(0, Number(naturalHeight) || 0);
  const reservedHeight = Math.max(0, Number(page.estimatedHeight) || 0);
  page.estimateScale = 1;
  if (hasWindowCursor && reservedHeight > 0 && safeNaturalHeight > 0) {
    page.reservedHeight = reservedHeight;
    return;
  }
  page.reservedHeight = 0;
  page.estimatedHeight = safeNaturalHeight;
}

/* Rows with a cached height render at that height whatever their estimate, so
   only the others can make up the difference to the placeholder. Scaling every
   row by placeholder / natural counted the measured rows' deviation twice and
   left a reloaded window taller or shorter than the placeholder it replaced. */
function settleQueryWindowEstimateScales(pages, rows, { naturalHeight, sizeCacheKey }) {
  pages.forEach((page) => {
    if (page.status !== "success" || !page.reservedHeight) {
      return;
    }
    const pageRows = rows.filter((row) => row.windowPageIndex === page.index);
    let cached = 0;
    let uncached = 0;
    pageRows.forEach((row) => {
      const rawKey = sizeCacheKey(row);
      const height = rawKey
        ? cachedVirtualListHeight(entryVirtualList, virtualListSizeCacheKey(entryVirtualList, String(rawKey)))
        : 0;
      if (height) {
        cached += height;
      } else {
        uncached += naturalHeight(row);
      }
    });
    const scale = (page.reservedHeight - cached) / uncached;
    page.estimateScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    page.reservedHeight = 0;
    pageRows.forEach((row) => {
      row.windowEstimateScale = page.estimateScale;
      if (row.kind === "derived-placeholder") {
        row.estimatedHeight = row.weight * page.estimateScale;
      }
    });
  });
}

function queryWindowLoadedItems(pages = []) {
  return pages.flatMap((page) => page.status === "success" ? page.items : []);
}

function queryWindowAggregatePageInfo(pages = []) {
  const successfulPage = [...pages].reverse().find((page) => page.pageInfo);
  return successfulPage ? {
    ...successfulPage.pageInfo,
    hasMore: pages.some((page) => page.status !== "success"),
  } : null;
}

function populateQueryWindowPages(state, firstPage, pageSize, estimatedItemHeight) {
  if (firstPage.index !== 0 || state.pages.length !== 1 || !firstPage.pageInfo) {
    return;
  }
  const total = Math.max(0, Number(firstPage.pageInfo.total) || 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  state.windowCursor = firstPage.pageInfo.windowCursor || "";
  for (let index = 1; index < pageCount; index += 1) {
    const page = createQueryWindowPage(state.windowCursor, index, "unloaded");
    page.offset = index * pageSize;
    page.estimatedHeight = Math.min(pageSize, total - page.offset) * estimatedItemHeight;
    state.pages.push(page);
  }
}

function queryWindowPageHeight(virtualList, pageIndex, fallback = 0) {
  const matching = virtualList.items.filter((item) => item.value?.windowPageIndex === pageIndex);
  if (!matching.length) {
    return fallback;
  }
  return matching.reduce((total, item) => (
    total + (virtualList.sizes.get(item.key) || item.estimatedHeight || virtualList.estimatedItemHeight)
  ), 0);
}

function evictDistantQueryWindowPages(
  pages,
  virtualList,
  activePageIndexes = new Set(),
  protectedEntryId = "",
  options = {},
) {
  const loaded = pages.filter((page) => page.status === "success");
  if (loaded.length <= QUERY_WINDOW_MAX_LOADED_PAGES) {
    return false;
  }
  const activeIndexes = activePageIndexes.size ? [...activePageIndexes] : [loaded[loaded.length - 1].index];
  const activeCenter = activeIndexes.reduce((sum, index) => sum + index, 0) / activeIndexes.length;
  const protectedIds = protectedEntryId instanceof Set
    ? protectedEntryId
    : new Set([protectedEntryId].filter(Boolean));
  const candidates = loaded
    .filter((page) => !activePageIndexes.has(page.index))
    .filter((page) => !page.items.some((item) => protectedIds.has(item.id || item.root?.id)))
    .sort((left, right) => Math.abs(right.index - activeCenter) - Math.abs(left.index - activeCenter));
  let remaining = loaded.length;
  let changed = false;
  for (const page of candidates) {
    if (remaining <= QUERY_WINDOW_MAX_LOADED_PAGES) {
      break;
    }
    page.estimatedHeight = queryWindowPageHeight(virtualList, page.index, page.estimatedHeight);
    options.onEvict?.(page);
    page.items = [];
    page.status = "evicted";
    page.error = null;
    remaining -= 1;
    changed = true;
  }
  return changed;
}

function compactRootGroupsQueryResult(result) {
  return {
    groups: result.items.map(({ root, derivedCount, matchedDerivedCount, rootMatches }) => ({
      root,
      derivedCount,
      matchedDerivedCount,
      rootMatches,
    })),
    searchSummary: result.searchSummary,
    pageInfo: result.pageInfo,
  };
}

function resetRootGroupsQueryState() {
  rootGroupsQueryState = {
    key: "",
    status: "idle",
    groups: [],
    pageInfo: null,
    searchSummary: null,
    error: null,
    requestId: rootGroupsQueryState.requestId + 1,
    pages: [],
    visiblePageIndexes: new Set(),
    windowCursor: "",
    updateToken: 0,
  };
  rootGroupDerivedStates.clear();
}

function rootGroupsQueryParams(dictionary) {
  const params = new URLSearchParams();
  if (searchQuery.trim()) {
    params.set("q", searchQuery.trim());
  }
  if (entrySort) {
    params.set("sort", entrySort);
  }
  const { fields, fuzzyFields } = entrySearchQueryOptions(dictionary);
  params.set("fields", [...fields].join(","));
  if (fuzzyFields.size) {
    params.set("fuzzyFields", [...fuzzyFields].join(","));
  }
  return params;
}

function rootGroupsQueryUrl(dictionary, options = {}) {
  const params = rootGroupsQueryParams(dictionary);
  params.set("limit", String(ROOT_GROUP_QUERY_WINDOW_PAGE_SIZE));
  Object.entries(options).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  });
  return `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups?${params}`;
}

function rootGroupsLocationUrl(dictionary, entryId, options = {}) {
  const params = rootGroupsQueryParams(dictionary);
  params.set("entryId", entryId);
  params.set("limit", String(ROOT_GROUP_QUERY_WINDOW_PAGE_SIZE));
  Object.entries(options).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  });
  return `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups/location?${params}`;
}

function rootGroupsQueryForRender(dictionary) {
  const key = rootGroupsQueryApiKey(dictionary);
  if (rootGroupsQueryState.status !== "success" || rootGroupsQueryState.key !== key) {
    return null;
  }
  return rootGroupsQueryState.pages;
}

function rootGroupDerivedStateKey(dictionary, rootId) {
  return `${rootGroupsQueryApiKey(dictionary)}\u0000${rootId}`;
}

function rootGroupDerivedUrl(dictionary, rootId) {
  const params = rootGroupsQueryParams(dictionary);
  return `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups/${encodeURIComponent(rootId)}/entries?${params}`;
}

function rootGroupDerivedState(dictionary, rootId) {
  return rootGroupDerivedStates.get(rootGroupDerivedStateKey(dictionary, rootId)) || null;
}

function startRootGroupDerivedLoad(dictionary, rootId) {
  // A navigator drag passes many expanded groups; only those in view once the
  // pointer pauses are worth a request (handleRootGroupsWindowRange).
  if (entryListNavigatorHoldsLoads) {
    return;
  }
  const key = rootGroupDerivedStateKey(dictionary, rootId);
  const current = rootGroupDerivedStates.get(key);
  if (current && ["loading", "success", "error"].includes(current.status)) {
    return;
  }
  const requestId = (current?.requestId || 0) + 1;
  rootGroupDerivedStates.set(key, {
    status: "loading",
    items: [],
    error: null,
    requestId,
  });
  queryPageCache.load({
    key: queryPageCacheKey("root-group-entries", key),
    dictionaryId: dictionary.id,
    load: () => api(rootGroupDerivedUrl(dictionary, rootId)),
    transform: (result) => ({ items: result.items }),
  })
    .then((result) => {
      const active = rootGroupDerivedStates.get(key);
      if (
        active?.requestId !== requestId
        || rootGroupsQueryApiKey(activeDictionary()) !== rootGroupsQueryApiKey(dictionary)
      ) {
        return;
      }
      rootGroupDerivedStates.set(key, {
        status: "success",
        items: result.items,
        error: null,
        requestId,
      });
      renderEntries();
      flushPendingEntryCardScroll();
    })
    .catch((error) => {
      const active = rootGroupDerivedStates.get(key);
      if (active?.requestId !== requestId) {
        return;
      }
      rootGroupDerivedStates.set(key, {
        status: "error",
        items: [],
        error,
        requestId,
      });
      console.error(error);
      renderEntries();
    });
}

function syncRootGroupsQueryWindowState() {
  rootGroupsQueryState.groups = queryWindowLoadedItems(rootGroupsQueryState.pages);
  rootGroupsQueryState.pageInfo = queryWindowAggregatePageInfo(rootGroupsQueryState.pages);
  recordRootToggledGroups();
}

function rootGroupsPageCacheKey(key, cursor = "") {
  return queryPageCacheKey("root-groups", `${key}\u0000${cursor}`);
}

function invalidateQueryPageCacheAfterCursorStale(dictionary) {
  if (dictionary?.id) {
    queryPageCache.invalidateDictionary(dictionary.id);
  }
}

function restartRootGroupsWindowAfterStale() {
  const selectedEntryId = state.selectedEntryId;
  const rootId = rootNavigationContextId;
  resetRootGroupsQueryState();
  renderEntries();
  if (selectedEntryId) {
    scheduleEntryCardScroll(selectedEntryId, rootId ? { rootId } : {});
  }
}

function loadRootGroupsWindowPage(dictionary, page) {
  const key = rootGroupsQueryState.key;
  const requestId = rootGroupsQueryState.requestId;
  const updateToken = rootGroupsQueryState.updateToken;
  page.status = "loading";
  page.error = null;
  page.lastAccessAt = performance.now();
  return queryPageCache.load({
    key: rootGroupsPageCacheKey(key, `${rootGroupsQueryState.windowCursor || page.cursor}\u0000${page.offset}`),
    dictionaryId: dictionary.id,
    load: () => api(rootGroupsQueryUrl(dictionary, {
      cursor: rootGroupsQueryState.windowCursor || page.cursor,
      windowOffset: rootGroupsQueryState.windowCursor ? page.offset : "",
      limit: ROOT_GROUP_QUERY_WINDOW_PAGE_SIZE,
    })),
    transform: compactRootGroupsQueryResult,
  })
    .then((result) => {
      if (
        rootGroupsQueryState.requestId !== requestId
        || rootGroupsQueryState.key !== key
        || rootGroupsQueryApiKey(activeDictionary()) !== key
        || !rootGroupsQueryState.pages.includes(page)
      ) {
        return;
      }
      page.estimatedHeight = queryWindowPageHeight(entryVirtualList, page.index, page.estimatedHeight);
      page.status = "success";
      page.items = result.groups;
      page.pageInfo = result.pageInfo;
      rootGroupsQueryState.searchSummary = result.searchSummary;
      page.error = null;
      page.lastAccessAt = performance.now();
      // A query's first window replaces no placeholder: the height read above
      // then belongs to whatever the list showed before, not to this window.
      const replacesPlaceholder = Boolean(rootGroupsQueryState.windowCursor);
      populateQueryWindowPages(
        rootGroupsQueryState,
        page,
        ROOT_GROUP_QUERY_WINDOW_PAGE_SIZE,
        entryVirtualList.estimatedItemHeight,
      );
      applyRootGroupWindowMetrics(rootGroupsQueryState, result.pageInfo);
      const naturalHeight = result.groups.reduce((total, group) => total + rootGroupEstimatedHeight(group), 0);
      preserveQueryWindowPageHeight(page, naturalHeight, replacesPlaceholder);
      rootGroupsQueryState.status = "success";
      rootGroupsQueryState.error = null;
      if (page.index === 0) {
        rootGroupsQueryState.updateToken = 0;
        finishStaleContentUpdate("list", updateToken);
      }
      syncRootGroupsQueryWindowState();
      const protectedRootIds = new Set([rootNavigationContextId, state.selectedEntryId].filter(Boolean));
      evictDistantQueryWindowPages(
        rootGroupsQueryState.pages,
        entryVirtualList,
        rootGroupsQueryState.visiblePageIndexes,
        protectedRootIds,
        {
          onEvict: (evictedPage) => {
            evictedPage.items.forEach((group) => {
              rootGroupDerivedStates.delete(rootGroupDerivedStateKey(dictionary, group.root.id));
            });
          },
        },
      );
      syncRootGroupsQueryWindowState();
      renderPartFilter();
      renderEntrySearchConfig();
      renderEntries();
      flushPendingEntryCardScroll();
    })
    .catch((error) => {
      if (rootGroupsQueryState.requestId !== requestId || rootGroupsQueryState.key !== key) {
        return;
      }
      if (error?.code === "query_cursor_stale") {
        invalidateQueryPageCacheAfterCursorStale(dictionary);
        restartRootGroupsWindowAfterStale();
        return;
      }
      rootGroupsQueryState = {
        key,
        status: "error",
        groups: [],
        pageInfo: null,
        searchSummary: null,
        error,
        requestId,
        pages: [],
        visiblePageIndexes: new Set(),
        windowCursor: "",
        updateToken: 0,
      };
      if (page.index === 0) {
        finishStaleContentUpdate("list", updateToken);
      }
      console.error(error);
      renderPartFilter();
      renderEntries();
    });
}

function handleRootGroupsWindowRange(dictionary, range) {
  if (rootGroupsQueryState.key !== rootGroupsQueryApiKey(dictionary) || rootGroupsQueryState.status !== "success") {
    return;
  }
  const visiblePageIndexes = new Set(
    range.items.map((row) => row?.windowPageIndex).filter((index) => Number.isInteger(index)),
  );
  rootGroupsQueryState.visiblePageIndexes = visiblePageIndexes;
  // A navigator drag loads windows only once the pointer pauses.
  if (entryListNavigatorHoldsLoads) {
    return;
  }
  // Groups rendered during the drag did not ask for their derived entries.
  range.items.forEach((row) => {
    if (row?.kind === "derived-placeholder" && row.status === "idle") {
      startRootGroupDerivedLoad(dictionary, row.rootId);
    }
  });
  visiblePageIndexes.forEach((index) => {
    const page = rootGroupsQueryState.pages.find((candidate) => candidate.index === index);
    if (!page) {
      return;
    }
    page.lastAccessAt = performance.now();
    if (["unloaded", "evicted"].includes(page.status)) {
      loadRootGroupsWindowPage(dictionary, page);
    }
  });
  const adjacentPageIndexes = new Set(
    [...visiblePageIndexes].flatMap((index) => [index - 1, index + 1]).filter((index) => index >= 0),
  );
  adjacentPageIndexes.forEach((index) => {
    const page = rootGroupsQueryState.pages.find((candidate) => candidate.index === index);
    if (page?.status === "unloaded") {
      loadRootGroupsWindowPage(dictionary, page);
    }
  });
}

function startRootGroupsQueryApiCheck(dictionary) {
  if (!rootGroupsQueryCanUseApi(dictionary)) {
    if (rootGroupsQueryState.status !== "idle") {
      resetRootGroupsQueryState();
    }
    return;
  }

  const key = rootGroupsQueryApiKey(dictionary);
  if (rootGroupsQueryState.key === key && ["loading", "success", "error"].includes(rootGroupsQueryState.status)) {
    return;
  }
  if (rootGroupsQueryState.key && rootGroupsQueryState.key !== key) {
    rootGroupDerivedStates.clear();
  }

  const requestId = rootGroupsQueryState.requestId + 1;
  const updateToken = beginStaleContentUpdate("list", entryListHasSettledContent);
  const firstPage = createQueryWindowPage("", 0);
  firstPage.estimatedHeight = ROOT_GROUP_QUERY_WINDOW_PAGE_SIZE * entryVirtualList.estimatedItemHeight;
  rootGroupsQueryState = {
    key,
    status: "loading",
    groups: [],
    pageInfo: null,
    searchSummary: null,
    error: null,
    requestId,
    pages: [firstPage],
    visiblePageIndexes: new Set([0]),
    windowCursor: "",
    updateToken,
  };
  sendRootGroupsFirstWindow(() => (
    rootGroupsQueryState.requestId === requestId ? loadRootGroupsWindowPage(dictionary, firstPage) : null
  ));
}

function entryQueryCanUseApi(dictionary = activeDictionary()) {
  return Boolean(
    backendAvailable
    && dictionary
    && !rootMode
  );
}

function entryQueryApiKey(dictionary = activeDictionary()) {
  if (!dictionary) {
    return "";
  }
  const settings = dictionarySettings(dictionary);
  return [
    dictionary.id,
    dictionary.updatedAt || "",
    normalizeEntrySearchText(searchQuery, dictionary),
    stableJson(activeFilterUsesEntryQuery() ? activeFilter.filter : null),
    stableJson(activeFilterUsesEntryQuery() ? activeFilter.searchScope : null),
    stableJson(activeFilterUsesFeatureQuery() ? activeFilter.resultSource : null),
    activeFilterUsesFeatureQuery() ? activeFilter.category : "",
    activeFilterUsesFeatureQuery() ? activeFilter.value : "",
    activeFilterUsesFeatureQuery() ? activeFilter.scope : "",
    entrySort,
    entrySearchQuerySignature(dictionary),
  ].join("|");
}

function compactEntryQueryResult(result) {
  return {
    items: result.items.map((item) => (item.entry
      ? { ...item.entry, feature: item.feature, ...(item.issues ? { qualityIssues: item.issues } : {}) }
      : item)),
    pageInfo: result.pageInfo,
    searchSummary: result.searchSummary,
    // Only feature and quality responses carry a summary and source.
    summary: result.summary || null,
    source: result.source || null,
  };
}

function recordFeatureResultSummary(result) {
  if (!activeFilterUsesFeatureQuery() || !result?.summary) {
    return;
  }
  const resultCountForVariant = (variant) => {
    if (variant.resultSource?.type === QUALITY_SOURCE.type) {
      return qualitySelectorEntryCount(result.summary, variant.category, variant.value);
    }
    if (variant.resultSource?.type === "ipaAutoCompare") {
      return result.summary.views.find((item) => item.key === variant.category).entryCount;
    }
    if (variant.resultSource?.type === "ipaDistribution") {
      const facets = {
        unit: "units",
        initial: "initials",
        final: "finals",
        syllableCount: "syllableCounts",
      };
      // A bucket that no longer exists has no entries.
      const row = result.summary.distributions[facets[variant.category]]
        .find((item) => String(item.value) === String(variant.value));
      return row?.entryCount ?? 0;
    }
    if (variant.resultSource?.type === "morphologyAnalysis") {
      const summary = result.summary;
      if (variant.category === "assignment") {
        return summary.assignment[
          variant.value === "assigned" ? "assignedEntryCount" : "unassignedEntryCount"
        ];
      }
      if (variant.category === "mode") {
        return summary.modes.find((item) => item.mode === variant.value).entryCount;
      }
      if (variant.category === "table") {
        return summary.tables.find((item) => item.tableId === variant.value)?.assignedEntryCount ?? 0;
      }
      if (variant.category === "override") {
        const fields = {
          any: "entryCount",
          active: "activeEntryCount",
          inactive: "inactiveEntryCount",
        };
        return Math.max(0, Number(summary.overrides?.[fields[variant.value]]) || 0);
      }
      const row = summary.overrideTables.find((item) => item.tableId === variant.value);
      const fields = {
        any: "entryCount",
        active: "activeEntryCount",
        inactive: "inactiveEntryCount",
      };
      return Math.max(0, Number(row?.[fields[variant.scope || "any"]]) || 0);
    }
    return 0;
  };
  activeFilter.variants = activeFilter.variants.map((variant) => (
    activeFilterVariantUsesFeatureQuery(variant)
      ? { ...variant, resultCount: resultCountForVariant(variant) }
      : variant
  ));
  activeFilter.resultCount = resultCountForVariant(activeFilter);
}

function resetEntryQueryState() {
  entryQueryState = {
    key: "",
    status: "idle",
    items: [],
    pageInfo: null,
    searchSummary: null,
    error: null,
    requestId: entryQueryState.requestId + 1,
    pages: [],
    visiblePageIndexes: new Set(),
    windowCursor: "",
    updateToken: 0,
  };
}

function entryQuerySearchDescriptor(dictionary, descriptor = activeFilterUsesEntryQuery() ? activeFilter : null) {
  const usesStructuredFilter = activeFilterVariantUsesEntryQuery(descriptor);
  const configuredSearch = entrySearchQueryOptions(dictionary);
  const fields = usesStructuredFilter && descriptor.searchScope?.fields?.length
    ? new Set(descriptor.searchScope.fields)
    : configuredSearch.fields;
  const fuzzyFields = usesStructuredFilter && Array.isArray(descriptor.searchScope?.fuzzyFields)
    ? new Set(descriptor.searchScope.fuzzyFields)
    : configuredSearch.fuzzyFields;
  return {
    text: searchQuery.trim(),
    fields: [...fields],
    fuzzyFields: [...fuzzyFields],
  };
}

function entryQueryParams(dictionary, descriptor = activeFilterUsesEntryQuery() ? activeFilter : null) {
  const params = new URLSearchParams();
  const search = entryQuerySearchDescriptor(dictionary, descriptor);
  if (search.text) {
    params.set("q", search.text);
  }
  const usesStructuredFilter = activeFilterVariantUsesEntryQuery(descriptor);
  if (usesStructuredFilter) {
    params.set("filter", entryQueryModel.serializeEntryFilter(descriptor.filter));
  }
  if (entrySort) {
    params.set("sort", entrySort);
  }
  params.set("fields", search.fields.join(","));
  if (search.fuzzyFields.length) {
    params.set("fuzzyFields", search.fuzzyFields.join(","));
  }
  return params;
}

function entryQueryUrl(dictionary, options = {}) {
  const params = entryQueryParams(dictionary);
  params.set("limit", String(ENTRY_QUERY_WINDOW_PAGE_SIZE));
  Object.entries(options).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  });
  return `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries?${params}`;
}

function entryQueryLocationUrl(dictionary, entryId) {
  const params = entryQueryParams(dictionary);
  params.set("limit", String(ENTRY_QUERY_WINDOW_PAGE_SIZE));
  return `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/${encodeURIComponent(entryId)}/location?${params}`;
}

function featureResultQueryBody(dictionary, options = {}) {
  const search = entryQuerySearchDescriptor(dictionary);
  const page = {
    limit: ENTRY_QUERY_WINDOW_PAGE_SIZE,
    cursor: options.cursor || "",
    windowOffset: options.windowOffset === "" ? null : options.windowOffset ?? null,
  };
  if (activeFilter.resultSource.type === QUALITY_SOURCE.type) {
    return {
      source: activeFilter.resultSource,
      view: {
        itemKind: "entry",
        selector: activeFilter.category === "all"
          ? { group: "all" }
          : { group: activeFilter.category, value: activeFilter.value },
        search,
        sort: entrySort,
      },
      page,
    };
  }
  return {
    source: activeFilter.resultSource,
    view: {
      category: activeFilter.category,
      ...(activeFilter.value ? { value: activeFilter.value } : {}),
      ...(activeFilter.scope ? { scope: activeFilter.scope } : {}),
      search,
      sort: entrySort,
    },
    page,
  };
}

function featureResultQueryPath(dictionary, action) {
  const base = `/api/dictionaries/${encodeURIComponent(dictionary.id)}`;
  return activeFilter.resultSource.type === QUALITY_SOURCE.type
    ? `${base}/quality/${action}`
    : `${base}/analysis/features/${action}`;
}

function loadEntryQueryApiPage(dictionary, options = {}) {
  if (!activeFilterUsesFeatureQuery()) {
    return api(entryQueryUrl(dictionary, options));
  }
  return api(featureResultQueryPath(dictionary, "query"), {
    method: "POST",
    body: JSON.stringify(featureResultQueryBody(dictionary, options)),
  });
}

function loadEntryQueryApiLocation(dictionary, entryId) {
  if (!activeFilterUsesFeatureQuery()) {
    return api(entryQueryLocationUrl(dictionary, entryId));
  }
  return api(featureResultQueryPath(dictionary, "location"), {
    method: "POST",
    body: JSON.stringify({
      ...featureResultQueryBody(dictionary),
      entryId,
    }),
  });
}

function entryQueryWindowForRender(dictionary) {
  const key = entryQueryApiKey(dictionary);
  if (entryQueryState.status !== "success" || entryQueryState.key !== key) {
    return null;
  }
  return entryQueryState.pages;
}

function syncEntryQueryWindowState() {
  entryQueryState.items = queryWindowLoadedItems(entryQueryState.pages);
  entryQueryState.pageInfo = queryWindowAggregatePageInfo(entryQueryState.pages);
}

function maybeSelectInitialEditorEntry(entries = []) {
  const firstEntry = entries[0];
  const draftingNewEntry = editorMode === "edit" && !state.selectedEntryId;
  if (
    !firstEntry
    || state.activeView !== "editor"
    || state.selectedEntryId
    || draftingNewEntry
    || rootMode
    || activeFilter
  ) {
    return false;
  }
  state.selectedEntryId = firstEntry.id;
  editorMode = "display";
  entryDraft = null;
  void ensureSelectedEntryDetailLoaded();
  renderEditorEntrySelection();
  return true;
}

function entryQueryPageCacheKey(key, cursor = "") {
  return queryPageCacheKey("entries", `${key}\u0000${cursor}`);
}

function invalidateCurrentEntryQueryCache(dictionary) {
  if (!dictionary) {
    return;
  }
  const key = entryQueryApiKey(dictionary);
  queryPageCache.invalidatePrefix(queryPageCacheKey("entries", `${key}\u0000`), {
    dictionaryId: dictionary.id,
  });
  queryPageCache.invalidatePrefix(queryPageCacheKey("entry-location", `${key}\u0000`), {
    dictionaryId: dictionary.id,
  });
}

function restartEntryQueryWindowAfterStale(dictionary) {
  const selectedEntryId = state.selectedEntryId;
  resetEntryQueryState();
  renderEntries();
  if (selectedEntryId) {
    scheduleEntryCardScroll(selectedEntryId);
  }
}

function loadEntryQueryWindowPage(dictionary, page) {
  const key = entryQueryState.key;
  const requestId = entryQueryState.requestId;
  const updateToken = entryQueryState.updateToken;
  const filterFactContext = page.index === 0 && activeFilterUsesEntryQuery()
    ? {
        dictionaryId: dictionary.id,
        dictionaryUpdatedAt: dictionary.updatedAt,
        filter: entryQueryModel.normalizeEntryFilter(activeFilter.filter),
        hasSearch: Boolean(entryQuerySearchDescriptor(dictionary).text),
      }
    : null;
  page.status = "loading";
  page.error = null;
  page.lastAccessAt = performance.now();
  return queryPageCache.load({
    key: entryQueryPageCacheKey(key, `${entryQueryState.windowCursor || page.cursor}\u0000${page.offset}`),
    dictionaryId: dictionary.id,
    load: () => loadEntryQueryApiPage(dictionary, {
      cursor: entryQueryState.windowCursor || page.cursor,
      windowOffset: entryQueryState.windowCursor ? page.offset : "",
      limit: ENTRY_QUERY_WINDOW_PAGE_SIZE,
    }),
    transform: compactEntryQueryResult,
  })
    .then((result) => {
      recordEntryQueryFilterFact(filterFactContext, result);
      if (
        entryQueryState.requestId !== requestId
        || entryQueryState.key !== key
        || entryQueryApiKey(activeDictionary()) !== key
        || !entryQueryState.pages.includes(page)
      ) {
        return;
      }
      recordFeatureResultSummary(result);
      page.estimatedHeight = queryWindowPageHeight(entryVirtualList, page.index, page.estimatedHeight);
      page.status = "success";
      page.items = result.items;
      page.pageInfo = result.pageInfo;
      entryQueryState.searchSummary = result.searchSummary;
      page.error = null;
      page.lastAccessAt = performance.now();
      preserveQueryWindowPageHeight(
        page,
        result.items.length * entryVirtualList.estimatedItemHeight,
        Boolean(entryQueryState.windowCursor),
      );
      populateQueryWindowPages(
        entryQueryState,
        page,
        ENTRY_QUERY_WINDOW_PAGE_SIZE,
        entryVirtualList.estimatedItemHeight,
      );
      entryQueryState.status = "success";
      entryQueryState.error = null;
      // The toolbar render below reads the aggregate page info (the result count).
      syncEntryQueryWindowState();
      if (page.index === 0) {
        if (activeFilterUsesRemoteQuery()) {
          if (activeFilter.selectFirstOnLoad) {
            const firstEntry = result.items[0];
            if (firstEntry) {
              activeFilter.selectFirstOnLoad = false;
              state.selectedEntryId = firstEntry.id;
              editorMode = "display";
              entryDraft = null;
              ensureSelectedEntryDetailLoaded();
              renderEditorEntrySelection();
              scheduleEntryCardScroll(firstEntry.id);
            }
          }
          renderPartFilter();
        }
        entryQueryState.updateToken = 0;
        finishStaleContentUpdate("list", updateToken);
      }
      renderEntrySearchConfig();
      evictDistantQueryWindowPages(
        entryQueryState.pages,
        entryVirtualList,
        entryQueryState.visiblePageIndexes,
        state.selectedEntryId,
      );
      syncEntryQueryWindowState();
      renderEntries();
      flushPendingEntryCardScroll();
    })
    .catch((error) => {
      if (entryQueryState.requestId !== requestId || entryQueryState.key !== key) {
        return;
      }
      if (error?.code === "query_cursor_stale") {
        invalidateQueryPageCacheAfterCursorStale(dictionary);
        restartEntryQueryWindowAfterStale(dictionary);
        return;
      }
      entryQueryState = {
        key,
        status: "error",
        items: [],
        pageInfo: null,
        searchSummary: null,
        error,
        requestId,
        pages: [],
        visiblePageIndexes: new Set(),
        windowCursor: "",
        updateToken: 0,
      };
      if (page.index === 0) {
        finishStaleContentUpdate("list", updateToken);
      }
      console.error(error);
      renderActiveFilterRefreshAvailability();
      renderEntries();
    });
}

function handleEntryQueryWindowRange(dictionary, range) {
  if (entryQueryState.key !== entryQueryApiKey(dictionary) || entryQueryState.status !== "success") {
    return;
  }
  const visiblePageIndexes = new Set(
    range.items.map((row) => row?.windowPageIndex).filter((index) => Number.isInteger(index)),
  );
  entryQueryState.visiblePageIndexes = visiblePageIndexes;
  // A navigator drag loads windows only once the pointer pauses.
  if (entryListNavigatorHoldsLoads) {
    return;
  }
  visiblePageIndexes.forEach((index) => {
    const page = entryQueryState.pages.find((candidate) => candidate.index === index);
    if (!page) {
      return;
    }
    page.lastAccessAt = performance.now();
    if (["unloaded", "evicted"].includes(page.status)) {
      loadEntryQueryWindowPage(dictionary, page);
    }
  });
  const adjacentPageIndexes = new Set(
    [...visiblePageIndexes].flatMap((index) => [index - 1, index + 1]).filter((index) => index >= 0),
  );
  adjacentPageIndexes.forEach((index) => {
    const page = entryQueryState.pages.find((candidate) => candidate.index === index);
    if (page?.status === "unloaded") {
      loadEntryQueryWindowPage(dictionary, page);
    }
  });
}

function startEntryQueryApiCheck(dictionary) {
  if (!entryQueryCanUseApi(dictionary)) {
    if (entryQueryState.status !== "idle") {
      resetEntryQueryState();
    }
    return;
  }

  const key = entryQueryApiKey(dictionary);
  if (entryQueryState.key === key && ["loading", "success", "error"].includes(entryQueryState.status)) {
    return;
  }

  const requestId = entryQueryState.requestId + 1;
  const updateToken = beginStaleContentUpdate("list", entryListHasSettledContent);
  const firstPage = createQueryWindowPage("", 0);
  firstPage.estimatedHeight = ENTRY_QUERY_WINDOW_PAGE_SIZE * entryVirtualList.estimatedItemHeight;
  entryQueryState = {
    key,
    status: "loading",
    items: [],
    pageInfo: null,
    searchSummary: null,
    error: null,
    requestId,
    pages: [firstPage],
    visiblePageIndexes: new Set([0]),
    windowCursor: "",
    updateToken,
  };
  sendEntryQueryFirstWindow(() => (
    entryQueryState.requestId === requestId ? loadEntryQueryWindowPage(dictionary, firstPage) : null
  ));
}

function tagUsageApiKey(dictionary = activeDictionary()) {
  return dictionary ? [dictionary.id, dictionary.updatedAt || ""].join("|") : "";
}

function compactTagUsageResult(result) {
  return { rows: result.tags };
}

function resetTagUsageState() {
  tagUsageState = { key: "", status: "idle", rows: [], requestId: tagUsageState.requestId + 1 };
}

function setTagUsageRows(dictionary, rows) {
  tagUsageState = {
    key: tagUsageApiKey(dictionary),
    status: "success",
    rows,
    requestId: tagUsageState.requestId + 1,
  };
}

function tagUsagePartsForRender(dictionary) {
  const key = tagUsageApiKey(dictionary);
  if (tagUsageState.status !== "success" || tagUsageState.key !== key) {
    return null;
  }
  return tagUsageState.rows.filter((row) => row.partOfSpeech && row.entryCount > 0).map((row) => row.tag);
}

function renderAfterTagUsageLoad() {
  renderPartFilter();
  appPages.get(state.activeView).onTagUsageLoaded?.();
}

function startTagUsageCheck(dictionary) {
  if (!backendAvailable || !dictionary) {
    if (tagUsageState.status !== "idle") {
      resetTagUsageState();
    }
    return;
  }

  const key = tagUsageApiKey(dictionary);
  if (tagUsageState.key === key && ["loading", "success", "error"].includes(tagUsageState.status)) {
    return;
  }

  const requestId = tagUsageState.requestId + 1;
  const cacheKey = queryPageCacheKey("tag-usage", key);
  const cached = queryPageCache.get(cacheKey);
  if (cached) {
    tagUsageState = { key, status: "success", rows: cached.rows, requestId };
    return;
  }
  tagUsageState = { key, status: "loading", rows: [], requestId };

  queryPageCache.load({
    key: cacheKey,
    dictionaryId: dictionary.id,
    load: () => api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/tag-registry`),
    transform: compactTagUsageResult,
  })
    .then((result) => {
      if (tagUsageState.requestId !== requestId || tagUsageApiKey(activeDictionary()) !== key) {
        return;
      }
      tagUsageState = { key, status: "success", rows: result.rows, requestId };
      renderAfterTagUsageLoad();
    })
    .catch((error) => {
      if (tagUsageState.requestId !== requestId) {
        return;
      }
      tagUsageState = { key, status: "error", rows: [], requestId };
      console.error(error);
      renderAfterTagUsageLoad();
    });
}

function updateRootModeRow(wrapper, row) {
  if (row.kind === "derived") {
    if (!wrapper?.classList.contains("virtual-root-derived-row") || wrapper.dataset.rootId !== row.rootId
      || wrapper.firstElementChild?.dataset.entryId !== row.entry.id) return false;
    wrapper.classList.toggle("is-first", row.first);
    wrapper.classList.toggle("is-last", row.last);
    reconcileVirtualCard(wrapper.firstElementChild, createDerivedEntryRow(row.entry, row.rootId));
    return true;
  }
  if (row.kind !== "root" || !wrapper?.classList.contains("root-entry-group")
    || wrapper.dataset.rootId !== row.group.root.id) return false;
  const toggle = wrapper.querySelector(".root-toggle-button");
  if (Boolean(toggle) !== Boolean(row.group.derivedCount)) return false;
  const { group, expanded } = row;
  if (expanded && !rootGroupDerivedState(activeDictionary(), group.root.id)) {
    startRootGroupDerivedLoad(activeDictionary(), group.root.id);
  }
  // Keep the disclosure node and its Q3 resource; the card is replaced only when it changed.
  reconcileVirtualCard(wrapper.firstElementChild, createEntryCard(group.root, { root: true, rootId: group.root.id }));
  wrapper.classList.toggle("expanded", expanded);
  if (toggle) {
    toggle.disabled = rootSearchExpandsGroups() && rootGroupMatchedDerivedCount(group) > 0;
    toggle.classList.toggle("expanded", expanded);
    toggle.setAttribute("aria-label", rootToggleLabel(group, expanded));
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.querySelector(".root-toggle-count").textContent = group.derivedCount.toLocaleString();
  }
  return true;
}

function rootToggleLabel(group, expanded) {
  const count = group.derivedCount.toLocaleString();
  const noun = group.derivedCount === 1 ? "entry" : "entries";
  return expanded
    ? aText(`收起 ${count} 个衍生词`, `Collapse ${count} derived ${noun}`)
    : aText(`展开 ${count} 个衍生词`, `Expand ${count} derived ${noun}`);
}

function renderRootModeRow(row) {
  if (row.kind === "truncation") {
    return renderEntryQueryTruncationNotice(row);
  }
  if (row.kind === "derived-placeholder") {
    if (row.status === "idle") {
      startRootGroupDerivedLoad(activeDictionary(), row.rootId);
    }
    const placeholder = document.createElement("div");
    placeholder.className = "entry-list-truncation-notice root-derived-placeholder";
    placeholder.style.height = `${Math.max(32, row.estimatedHeight - 12)}px`;
    placeholder.setAttribute("role", "status");
    placeholder.textContent = row.status === "error"
      ? aText("无法加载衍生词条", "Could not load derived entries")
      : aText("加载中", "Loading");
    return placeholder;
  }
  if (row.kind === "derived") {
    const wrapper = document.createElement("div");
    wrapper.className = `root-derived-list virtual-root-derived-row${row.first ? " is-first" : ""}${row.last ? " is-last" : ""}`;
    wrapper.dataset.rootId = row.rootId;
    wrapper.append(createDerivedEntryRow(row.entry, row.rootId));
    return wrapper;
  }
  const { group, expanded } = row;
  if (expanded && !rootGroupDerivedState(activeDictionary(), group.root.id)) {
    startRootGroupDerivedLoad(activeDictionary(), group.root.id);
  }
  const wrapper = document.createElement("article");
  wrapper.className = `root-entry-group${expanded ? " expanded" : ""}`;
  wrapper.dataset.rootId = group.root.id;
  wrapper.append(createEntryCard(group.root, { root: true, rootId: group.root.id }));
  if (group.derivedCount) {
    const toggle = document.createElement("button");
    const searchAutoExpanded = rootSearchExpandsGroups() && rootGroupMatchedDerivedCount(group) > 0;
    toggle.type = "button";
    toggle.className = `content-disclosure-button root-toggle-button${expanded ? " expanded" : ""}`;
    toggle.disabled = searchAutoExpanded;
    toggle.dataset.controlTone = "neutral";
    toggle.dataset.controlDisclosure = "";
    toggle.dataset.appTooltip = "always";
    toggle.setAttribute("aria-label", rootToggleLabel(group, expanded));
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.innerHTML = '<svg class="content-disclosure-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg><span class="root-toggle-count"></span>';
    toggle.querySelector(".root-toggle-count").textContent = group.derivedCount.toLocaleString();
    toggle.addEventListener("click", (event) => {
      event.stopPropagation();
      rootNavigationContextId = group.root.id;
      const derivedKey = rootGroupDerivedStateKey(activeDictionary(), group.root.id);
      // Collapsing drops the derived entries; expanding retries a failed load.
      if (rootGroupIsExpanded(group) || rootGroupDerivedStates.get(derivedKey)?.status === "error") {
        rootGroupDerivedStates.delete(derivedKey);
      }
      if (rootToggledGroups.has(group.root.id)) {
        rootToggledGroups.delete(group.root.id);
      } else {
        rootToggledGroups.set(group.root.id, null);
      }
      recordRootToggledGroups();
      renderPartFilter();
      renderEntries();
    });
    wrapper.append(toggle);
  }
  return wrapper;
}

function renderEntryQueryTruncationNotice(row) {
  const notice = document.createElement("div");
  notice.className = "entry-list-truncation-notice";
  notice.setAttribute("role", "status");
  notice.textContent = formatText(row.messageKey, {
    loaded: row.loaded,
    total: row.total,
  });
  return notice;
}

function createEntryCard(entry, options = {}) {
  const settings = dictionarySettings();
  const rawParts = settings.entryListRawPartDisplay;
  const partText = entryOwnPartText(entry, undefined, { raw: rawParts });
  const { fields: searchFields, fuzzyFields } = entrySearchQueryOptions();
  const lemmaSearchEnabled = searchFields.has("lemma");
  const pronunciationSearchEnabled = searchFields.has("pronunciation");
  const tagSearchEnabled = searchFields.has("tags");
  const definitionSearchEnabled = searchFields.has("definitions");
  const subtitle = [
    entry.pronunciation ? highlightSearchText(entry.pronunciation, fuzzyFields.has("pronunciation"), pronunciationSearchEnabled) : "",
    partText ? highlightSearchText(partText, fuzzyFields.has("tags"), tagSearchEnabled) : "",
  ].filter(Boolean).join(" · ");
  const meaningSummary = entryDefinitionSummary(entry, { rawParts });
  const searchSnippets = renderEntrySearchSnippets(entry);
  const chipHtml = renderChips(entry, settings.entryListTagDisplayLimit, tagSearchEnabled, fuzzyFields.has("tags"), settings.entryListTagFiltering, {
    includePartTags: settings.entryListTagsIncludeParts,
  });
  const qualityIssueHtml = renderEntryQualityIssueBadges(options.qualityIssues || []);
  const compactEntryCard = shouldUseCompactEntryCard(entry, { meaningSummary, searchSnippets });
  const footerHtml = [
    chipHtml ? `<div class="chip-row">${chipHtml}</div>` : "",
    qualityIssueHtml,
  ].filter(Boolean).join("");
  const bodyOnlyEntryCard = !compactEntryCard && !footerHtml;
  const button = document.createElement("button");
  button.type = "button";
  button.className = [
    "entry-card",
    entry.id === state.selectedEntryId ? "active" : "",
    options.root ? "root-card" : "",
    compactEntryCard ? "compact-entry-card" : "",
    bodyOnlyEntryCard ? "body-only-entry-card" : "",
  ].filter(Boolean).join(" ");
  button.dataset.entryId = entry.id;
  if (entry.id === state.selectedEntryId) {
    button.setAttribute("aria-current", "true");
  }
  if (options.rootId) {
    button.dataset.rootId = options.rootId;
  }
  button.innerHTML = `
    <div class="entry-card-header">
      <strong>${highlightSearchText(entry.lemma, fuzzyFields.has("lemma"), lemmaSearchEnabled)}</strong>
      ${subtitle ? `<small>${subtitle}</small>` : ""}
    </div>
    <div class="entry-card-body">
      ${meaningSummary ? `<p>${entryDefinitionSummaryItems(entry)
        .map((item) => definitionSummaryItemHtml(item, {
          meaningHtml: (meaning) => highlightSearchText(meaning, fuzzyFields.has("definitions"), definitionSearchEnabled),
          rawParts,
        }))
        .join("  ")}</p>` : ""}
      ${searchSnippets}
    </div>
    ${footerHtml ? `<div class="entry-card-footer">${footerHtml}</div>` : ""}
  `;
  bindEntryCardActions(button, entry, options.rootId);
  return signVirtualCard(button);
}

// A derived entry in root mode is one compact line in the panel under its
// root's card: lemma, parts of speech and the same meaning summary as an entry
// card, cut off at the row's end. A search adds the pronunciation and the
// matching snippets, so the reason for a hit stays visible.
function createDerivedEntryRow(entry, rootId) {
  const rawParts = dictionarySettings().entryListRawPartDisplay;
  const { fields: searchFields, fuzzyFields } = entrySearchQueryOptions();
  const searching = Boolean(normalizeEntrySearchText(searchQuery));
  const partText = entryOwnPartText(entry, undefined, { raw: rawParts });
  const subtitle = [
    searching && searchFields.has("pronunciation") && entry.pronunciation
      ? highlightSearchText(entry.pronunciation, fuzzyFields.has("pronunciation"), true)
      : "",
    partText ? highlightSearchText(partText, fuzzyFields.has("tags"), searchFields.has("tags")) : "",
  ].filter(Boolean).join(" · ");
  const meaningsHtml = entryDefinitionSummaryItems(entry)
    .map((item) => definitionSummaryItemHtml(item, {
      meaningHtml: (meaning) => highlightSearchText(meaning, fuzzyFields.has("definitions"), searchFields.has("definitions")),
      rawParts,
    }))
    .join("  ");
  const button = document.createElement("button");
  button.type = "button";
  button.className = `derived-entry-row${entry.id === state.selectedEntryId ? " active" : ""}`;
  button.dataset.entryId = entry.id;
  button.dataset.rootId = rootId;
  if (entry.id === state.selectedEntryId) {
    button.setAttribute("aria-current", "true");
  }
  button.innerHTML = `
    <span class="derived-entry-line">
      <strong>${highlightSearchText(entry.lemma, fuzzyFields.has("lemma"), searchFields.has("lemma"))}</strong>
      ${subtitle ? `<small>${subtitle}</small>` : ""}
      ${meaningsHtml ? `<span class="derived-entry-meaning">${meaningsHtml}</span>` : ""}
    </span>
    ${renderEntrySearchSnippets(entry)}
  `;
  bindEntryCardActions(button, entry, rootId);
  return signVirtualCard(button);
}

function bindEntryCardActions(button, entry, rootId = "") {
  // A reused card keeps its listeners, so they read the latest entry data.
  entryCardContexts.set(button, { entry, rootId });
  button.addEventListener("click", (event) => {
    const context = entryCardContexts.get(button);
    const tagTarget = event.target.closest("[data-entry-tag-index]");
    if (tagTarget && button.contains(tagTarget)) {
      event.preventDefault();
      event.stopPropagation();
      applyTagFilter(context.entry, tagTarget.dataset.entryTagValue || "");
      return;
    }
    switchToEntry(context.entry.id, { rootId: context.rootId });
  });
  button.addEventListener("contextmenu", (event) => {
    const context = entryCardContexts.get(button);
    event.preventDefault();
    event.stopPropagation();
    showEntryContextMenu(event, context.entry, { rootId: context.rootId });
  });
}

function renderEntryListSelection() {
  elements.entryList.querySelectorAll(":is(.entry-card, .derived-entry-row)[data-entry-id]").forEach((card) => {
    const selected = card.dataset.entryId === state.selectedEntryId;
    card.classList.toggle("active", selected);
    if (selected) {
      card.setAttribute("aria-current", "true");
    } else {
      card.removeAttribute("aria-current");
    }
  });
}

function renderEditorEntrySelection() {
  closeEntryContextMenu();
  renderEntryListSelection();
  renderDetail();
  renderLexicalNetwork();
  scheduleListSidebarHeightUpdate();
}

function shouldUseCompactEntryCard(entry, options = {}) {
  const meaningSummary = options.meaningSummary ?? entryDefinitionSummary(entry, { rawParts: dictionarySettings().entryListRawPartDisplay });
  const searchSnippets = options.searchSnippets ?? renderEntrySearchSnippets(entry);
  return !meaningSummary && !searchSnippets;
}

function closeEntryContextMenu() {
  if (!activeEntryContextMenu) {
    return;
  }
  activeEntryContextMenu.cleanup?.forEach((cleanup) => cleanup());
  activeEntryContextMenu.element.remove();
  activeEntryContextMenu = null;
}

function positionEntryContextMenu(menu, x, y) {
  const gap = 8;
  const rect = menu.getBoundingClientRect();
  const left = Math.max(gap, Math.min(window.innerWidth - rect.width - gap, x));
  const top = Math.max(gap, Math.min(window.innerHeight - rect.height - gap, y));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

function showEntryContextMenu(event, entry, options = {}) {
  showContextMenu(event, t("entryContextMenu"), [
    {
      key: "edit",
      label: t("editEntry"),
      handler: () => editEntryFromContextMenu(entry.id, options),
    },
    {
      key: "derived",
      label: t("createDerivedEntry"),
      handler: () => beginDerivedEntry(entry),
    },
    {
      key: "delete",
      label: t("delete"),
      danger: true,
      handler: () => deleteEntryById(entry),
    },
  ]);
}

// An action with `disabledReason` stays in the menu and says why it cannot run.
// `returnFocus` takes the focus back when Esc closes the menu.
function showContextMenu(event, label, actions, { returnFocus = null } = {}) {
  closeEntryContextMenu();
  const menu = document.createElement("div");
  menu.className = "entry-context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", label);
  actions.forEach((action, index) => {
    if ((action.danger || action.separatorBefore) && index > 0) {
      const separator = document.createElement("div");
      separator.className = "entry-context-menu-separator";
      separator.setAttribute("role", "separator");
      menu.append(separator);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.entryContextAction = action.key;
    button.className = action.danger ? "danger" : "";
    button.setAttribute("role", "menuitem");
    button.textContent = action.label;
    if (action.disabledReason) {
      button.setAttribute("aria-disabled", "true");
      button.dataset.appTooltip = "always";
      button.dataset.appTooltipLabel = action.disabledReason;
    }
    button.addEventListener("click", async () => {
      if (action.disabledReason) {
        return;
      }
      closeEntryContextMenu();
      await action.handler();
    });
    menu.append(button);
  });
  document.body.append(menu);
  positionEntryContextMenu(menu, event.clientX, event.clientY);

  const closeOnPointerDown = (pointerEvent) => {
    if (!menu.contains(pointerEvent.target)) {
      closeEntryContextMenu();
    }
  };
  const closeOnKeydown = (keyEvent) => {
    if (keyEvent.key === "Escape") {
      closeEntryContextMenu();
      returnFocus?.focus();
      return;
    }
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    const current = items.indexOf(document.activeElement);
    const next = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: items.length - 1 }[keyEvent.key];
    if (next !== undefined && menu.contains(document.activeElement)) {
      keyEvent.preventDefault();
      items[(next + items.length) % items.length].focus();
    }
  };
  const closeOnScroll = () => closeEntryContextMenu();
  document.addEventListener("pointerdown", closeOnPointerDown, true);
  document.addEventListener("keydown", closeOnKeydown);
  window.addEventListener("scroll", closeOnScroll, { passive: true });
  elements.entryList.addEventListener("scroll", closeOnScroll, { passive: true });
  elements.corpusItemList.addEventListener("scroll", closeOnScroll, { passive: true });
  activeEntryContextMenu = {
    element: menu,
    cleanup: [
      () => document.removeEventListener("pointerdown", closeOnPointerDown, true),
      () => document.removeEventListener("keydown", closeOnKeydown),
      () => window.removeEventListener("scroll", closeOnScroll),
      () => elements.entryList.removeEventListener("scroll", closeOnScroll),
      () => elements.corpusItemList.removeEventListener("scroll", closeOnScroll),
    ],
  };
  menu.querySelector("button")?.focus();
}

async function editEntryFromContextMenu(entryId, options = {}) {
  await switchToEntry(entryId, options);
  if (state.selectedEntryId === entryId) {
    await beginEditEntry();
  }
}

function renderEntryQualityIssueBadges(issues = []) {
  if (!issues.length) {
    return "";
  }
  return `<div class="entry-quality-issues" aria-label="${escapeHtml(aText("质量问题", "Quality issues"))}">
    ${issues.map((issue) => {
    const severity = issue.severity;
    const { title, detail } = qualityIssueText(issue);
    const moduleLabel = qualityIssueModuleLabel(issue.module);
    return `
      <span class="entry-quality-issue ${escapeHtml(severity)}">
        <span class="entry-quality-issue-label">${escapeHtml(title)}</span>
        <span class="entry-quality-issue-tooltip" role="tooltip">
          <strong>${escapeHtml(title)}</strong>
          <small>${escapeHtml(qualityIssueSeverityLabel(severity))} · ${escapeHtml(moduleLabel)}</small>
          <span>${escapeHtml(detail || title)}</span>
        </span>
      </span>
    `;
  }).join("")}
  </div>`;
}

function updateEntryQualityIssueTooltipPlacement(issueElement) {
  const tooltip = issueElement?.querySelector(".entry-quality-issue-tooltip");
  const scrollContainer = issueElement?.closest(".entry-list") || elements.entryList;
  if (!tooltip || !scrollContainer) {
    return;
  }
  issueElement.classList.remove("show-tooltip-above");
  const issueRect = issueElement.getBoundingClientRect();
  const containerRect = scrollContainer.getBoundingClientRect();
  const gap = 8;
  const visibleTop = Math.max(containerRect.top, gap);
  const visibleBottom = Math.min(containerRect.bottom, window.innerHeight - gap);
  const tooltipWidth = Math.min(
    280,
    Math.max(120, containerRect.width - 16),
    Math.max(120, window.innerWidth - gap * 2),
  );
  tooltip.style.setProperty("--entry-quality-tooltip-width", `${tooltipWidth}px`);
  tooltip.style.setProperty("--entry-quality-tooltip-left", `${Math.max(gap, Math.min(window.innerWidth - tooltipWidth - gap, issueRect.left))}px`);
  tooltip.style.setProperty("--entry-quality-tooltip-top", `${issueRect.bottom + gap}px`);
  const tooltipRect = tooltip.getBoundingClientRect();
  const belowSpace = visibleBottom - issueRect.bottom - gap;
  const aboveSpace = issueRect.top - visibleTop - gap;
  const shouldShowAbove = tooltipRect.height > belowSpace && aboveSpace > belowSpace;
  const preferredTop = shouldShowAbove
    ? issueRect.top - tooltipRect.height - gap
    : issueRect.bottom + gap;
  const maxTop = Math.max(gap, window.innerHeight - tooltipRect.height - gap);
  const top = Math.max(gap, Math.min(maxTop, preferredTop));
  tooltip.style.setProperty("--entry-quality-tooltip-top", `${top}px`);
  issueElement.classList.toggle("show-tooltip-above", shouldShowAbove);
}

function updateHoveredEntryQualityIssueTooltipPlacement() {
  const issue = elements.entryList.querySelector(".entry-quality-issue:hover");
  if (issue) {
    updateEntryQualityIssueTooltipPlacement(issue);
  }
}

function entryDefinitionMeanings(entry) {
  return entryDefinitionItems(entry)
    .map((definition) => String(definition.meaning || "").trim())
    .filter(Boolean);
}

function entryDefinitionItems(entry = {}) {
  if (Array.isArray(entry.definitions)) {
    return entry.definitions;
  }
  return Array.isArray(entry.definitionPreviews) ? entry.definitionPreviews : [];
}

// A definition's own parts of speech in tag sort order. Previews carry them
// from the server; full definitions derive them from their tags.
function definitionOwnParts(definition, dictionary = activeDictionary()) {
  return Array.isArray(definition.parts)
    ? arrangedTags(definition.parts, dictionary)
    : entryParts({ tags: definition.tags || [] }, dictionary);
}

// Every meaning a summary shows, numbered when there are several, each led by
// its definition's own parts of speech. Definitions without meaning text are left out.
function entryDefinitionSummaryItems(entry, dictionary = activeDictionary()) {
  const items = entryDefinitionItems(entry)
    .map((definition) => ({ meaning: String(definition.meaning || "").trim(), definition }))
    .filter((item) => item.meaning);
  return items.map((item, index) => ({
    meaning: item.meaning,
    number: items.length > 1 ? index + 1 : 0,
    parts: definitionOwnParts(item.definition, dictionary),
  }));
}

function definitionSummaryPartsText(parts, rawParts = false) {
  return parts.map((part) => partLabelText(part, rawParts)).join("/");
}

function entryDefinitionSummary(entry, { rawParts = false } = {}) {
  return entryDefinitionSummaryItems(entry)
    .map(({ meaning, number, parts }) => [
      number ? `${number}.` : "",
      parts.length ? definitionSummaryPartsText(parts, rawParts) : "",
      meaning,
    ].filter(Boolean).join(" "))
    .join("  ");
}

// `meaningHtml` renders one meaning, e.g. with search highlighting.
function definitionSummaryItemHtml({ meaning, number, parts }, { meaningHtml = escapeHtml, rawParts = false } = {}) {
  return [
    number ? `${number}.` : "",
    parts.length ? `<span class="definition-summary-parts">${escapeHtml(definitionSummaryPartsText(parts, rawParts))}</span>` : "",
    meaningHtml(meaning),
  ].filter(Boolean).join(" ");
}

async function switchToEntry(entryId, options = {}) {
  if (!entryId) {
    return;
  }

  const dictionary = activeDictionary();
  if (!dictionary) {
    return;
  }

  const ready = await closePendingEditsForPageSwitch();
  if (!ready) {
    return;
  }

  const previousEntryId = state.selectedEntryId;
  const previousEntry = selectedEntry();
  const previousRootNavigationContextId = rootNavigationContextId;
  entryDraft = null;
  state.selectedEntryId = entryId;
  editorMode = "display";
  const navigationOptions = prepareRootModeEntryNavigation(entryId, options);
  const detailLoadPromise = ensureSelectedEntryDetailLoaded();
  renderEditorEntrySelection();
  const entry = await detailLoadPromise;
  if (state.selectedEntryId !== entryId) {
    return;
  }
  if (!entry && selectedEntryDetailState.error?.code === "entry_not_found") {
    const restoreEntryId = previousEntryId !== entryId ? previousEntryId : "";
    state.selectedEntryId = restoreEntryId;
    rootNavigationContextId = previousRootNavigationContextId;
    resetSelectedEntryDetailState();
    if (restoreEntryId && previousEntry?.id === restoreEntryId) {
      cacheSavedEntryDetail(dictionary.id, previousEntry);
    } else if (restoreEntryId) {
      void ensureSelectedEntryDetailLoaded();
    }
    renderEditorEntrySelection();
    showToast(t("apiErrorEntryNotFound"));
    return;
  }
  scheduleEntryCardScroll(entryId, navigationOptions);
  closeMobileEntryBrowserDrawer();
}

async function navigateToEntryFromReport(entryId) {
  if (!entryId) {
    return;
  }
  activeFilter = null;
  await showView("editor");
  if (state.activeView !== "editor") {
    return;
  }
  await switchToEntry(entryId);
}

function prepareRootModeEntryNavigation(entryId, options = {}) {
  if (!rootMode || activeFilter) {
    return options;
  }

  let rootId = String(options.rootId || "");
  if (!rootId) {
    const loadedRoot = rootGroupsQueryState.pages
      .filter((page) => page.status === "success")
      .flatMap((page) => page.items)
      .find((group) => group.root.id === entryId);
    rootId = loadedRoot?.root?.id || "";
  }
  // A derived entry may belong to several groups, and only the backend knows
  // them all: the scroll asks it for the group nearest the viewport.
  if (!rootId) {
    return options;
  }

  const isDerivedEntry = rootId !== entryId;
  rootNavigationContextId = rootId;
  if (isDerivedEntry) {
    expandRootGroup(rootId);
  }
  return { ...options, rootId };
}

function scheduleEntryCardScroll(entryId, options = {}) {
  if (!entryId) {
    return;
  }
  pendingEntryCardScroll = {
    entryId,
    options: { ...options },
    locationRequestKey: "",
  };
  flushPendingEntryCardScroll();
}

function markPendingEntryLocationRequest(entryId, requestKey) {
  if (!pendingEntryCardScroll || pendingEntryCardScroll.entryId !== entryId) {
    return false;
  }
  if (pendingEntryCardScroll.locationRequestKey === requestKey) {
    return false;
  }
  pendingEntryCardScroll.locationRequestKey = requestKey;
  return true;
}

function clearPendingEntryLocationRequest(entryId, requestKey) {
  if (
    pendingEntryCardScroll?.entryId === entryId
    && pendingEntryCardScroll.locationRequestKey === requestKey
  ) {
    pendingEntryCardScroll.locationRequestKey = "";
  }
}

function startEntryQueryLocation(dictionary, entryId) {
  const key = entryQueryState.key;
  const requestId = entryQueryState.requestId;
  const requestKey = `entry-location\u0000${key}\u0000${entryId}`;
  if (!markPendingEntryLocationRequest(entryId, requestKey)) {
    return;
  }
  queryPageCache.load({
    key: queryPageCacheKey("entry-location", `${key}\u0000${entryId}`),
    dictionaryId: dictionary.id,
    load: () => loadEntryQueryApiLocation(dictionary, entryId),
    transform: (result) => ({
      ...compactEntryQueryResult(result),
      location: result?.location || null,
    }),
  })
    .then((result) => {
      if (
        entryQueryState.requestId !== requestId
        || entryQueryState.key !== key
        || entryQueryApiKey(activeDictionary()) !== key
        || pendingEntryCardScroll?.entryId !== entryId
      ) {
        return;
      }
      recordFeatureResultSummary(result);
      entryQueryState.searchSummary = result.searchSummary;
      renderEntrySearchConfig();
      if (!result.location?.found) {
        if (pendingEntryCardScroll?.options?.reportMissing) {
          showToast(t("currentEntryNotInList"));
        }
        pendingEntryCardScroll = null;
        return;
      }
      const page = entryQueryState.pages.find((candidate) => candidate.index === result.location.windowIndex);
      if (!page) {
        return;
      }
      page.estimatedHeight = queryWindowPageHeight(entryVirtualList, page.index, page.estimatedHeight);
      page.offset = result.location.windowOffset;
      page.cursor = result.pageInfo?.windowCursor || entryQueryState.windowCursor;
      page.status = "success";
      page.items = result.items;
      page.pageInfo = result.pageInfo;
      page.error = null;
      page.lastAccessAt = performance.now();
      entryQueryState.windowCursor = result.pageInfo?.windowCursor || entryQueryState.windowCursor;
      preserveQueryWindowPageHeight(
        page,
        result.items.length * entryVirtualList.estimatedItemHeight,
        Boolean(entryQueryState.windowCursor),
      );
      syncEntryQueryWindowState();
      evictDistantQueryWindowPages(
        entryQueryState.pages,
        entryVirtualList,
        new Set([page.index]),
        entryId,
      );
      syncEntryQueryWindowState();
      renderEntries();
      flushPendingEntryCardScroll();
    })
    .catch((error) => {
      if (error?.code === "query_cursor_stale") {
        invalidateQueryPageCacheAfterCursorStale(dictionary);
        restartEntryQueryWindowAfterStale(dictionary);
        return;
      }
      console.error(error);
      if (pendingEntryCardScroll?.entryId === entryId) {
        pendingEntryCardScroll = null;
      }
    })
    .finally(() => clearPendingEntryLocationRequest(entryId, requestKey));
}

function startRootGroupQueryLocation(dictionary, entryId, options = {}) {
  const key = rootGroupsQueryState.key;
  const requestId = rootGroupsQueryState.requestId;
  const preferredRootId = String(options.rootId || "");
  const nearGroupIndex = preferredRootId ? "" : String(options.nearGroupIndex ?? "");
  const target = `${key}\u0000${entryId}\u0000${preferredRootId}\u0000${nearGroupIndex}`;
  const requestKey = `root-location\u0000${target}`;
  if (!markPendingEntryLocationRequest(entryId, requestKey)) {
    return;
  }
  queryPageCache.load({
    key: queryPageCacheKey("root-group-location", target),
    dictionaryId: dictionary.id,
    load: () => api(rootGroupsLocationUrl(dictionary, entryId, { preferredRootId, nearGroupIndex })),
    transform: (result) => ({
      ...compactRootGroupsQueryResult(result),
      location: result?.location || null,
    }),
  })
    .then((result) => {
      if (
        rootGroupsQueryState.requestId !== requestId
        || rootGroupsQueryState.key !== key
        || rootGroupsQueryApiKey(activeDictionary()) !== key
        || pendingEntryCardScroll?.entryId !== entryId
      ) {
        return;
      }
      rootGroupsQueryState.searchSummary = result.searchSummary;
      renderEntrySearchConfig();
      if (!result.location?.found) {
        if (pendingEntryCardScroll?.options?.reportMissing) {
          showToast(t("currentEntryNotInList"));
        }
        pendingEntryCardScroll = null;
        return;
      }
      const rootId = result.location.rootId;
      const page = rootGroupsQueryState.pages.find((candidate) => candidate.index === result.location.windowIndex);
      if (!page || !rootId) {
        return;
      }
      rootNavigationContextId = rootId;
      if (rootId !== entryId) {
        expandRootGroup(rootId);
      }
      pendingEntryCardScroll.options = {
        ...pendingEntryCardScroll.options,
        rootId,
      };
      // The nearest group is often in a window already on screen; that window
      // is kept as it is, measured heights and all.
      if (page.status !== "success") {
        page.estimatedHeight = queryWindowPageHeight(entryVirtualList, page.index, page.estimatedHeight);
        page.offset = result.location.windowOffset;
        page.cursor = result.pageInfo?.windowCursor || rootGroupsQueryState.windowCursor;
        page.status = "success";
        page.items = result.groups;
        page.pageInfo = result.pageInfo;
        page.error = null;
        page.lastAccessAt = performance.now();
        rootGroupsQueryState.windowCursor = result.pageInfo?.windowCursor || rootGroupsQueryState.windowCursor;
        applyRootGroupWindowMetrics(rootGroupsQueryState, result.pageInfo);
        preserveQueryWindowPageHeight(
          page,
          result.groups.reduce((total, group) => total + rootGroupEstimatedHeight(group), 0),
          Boolean(rootGroupsQueryState.windowCursor),
        );
        syncRootGroupsQueryWindowState();
        evictDistantQueryWindowPages(
          rootGroupsQueryState.pages,
          entryVirtualList,
          new Set([page.index]),
          new Set([rootId, entryId]),
          {
            onEvict: (evictedPage) => {
              evictedPage.items.forEach((group) => {
                rootGroupDerivedStates.delete(rootGroupDerivedStateKey(dictionary, group.root.id));
              });
            },
          },
        );
        syncRootGroupsQueryWindowState();
      }
      renderEntries();
      if (rootId !== entryId && !rootGroupDerivedState(dictionary, rootId)) {
        startRootGroupDerivedLoad(dictionary, rootId);
      }
      flushPendingEntryCardScroll();
    })
    .catch((error) => {
      if (error?.code === "query_cursor_stale") {
        invalidateQueryPageCacheAfterCursorStale(dictionary);
        restartRootGroupsWindowAfterStale();
        return;
      }
      console.error(error);
      if (pendingEntryCardScroll?.entryId === entryId) {
        pendingEntryCardScroll = null;
      }
    })
    .finally(() => clearPendingEntryLocationRequest(entryId, requestKey));
}

function ensureQueryWindowForEntryScroll(entryId, options = {}) {
  const dictionary = activeDictionary();
  if (!dictionary) {
    return;
  }
  if (!rootMode && entryQueryState.status === "success") {
    if (entryQueryState.pages.some((page) => page.items.some((entry) => entry.id === entryId))) {
      return;
    }
    startEntryQueryLocation(dictionary, entryId);
    return;
  }
  if (!rootMode || rootGroupsQueryState.status !== "success") {
    return;
  }
  let rootId = String(options.rootId || "");
  const loadedGroups = rootGroupsQueryState.pages
    .filter((page) => page.status === "success")
    .flatMap((page) => page.items);
  if (!rootId && loadedGroups.some((group) => group.root.id === entryId)) {
    rootId = entryId;
  }
  const loadedGroup = rootId ? loadedGroups.find((group) => group.root.id === rootId) : null;
  if (!loadedGroup) {
    // A derived entry may belong to several groups, loaded or not; the backend
    // picks the one nearest the viewport, measured once per scroll request.
    if (!rootId) {
      options.nearGroupIndex ??= rootViewportGroupIndex();
    }
    startRootGroupQueryLocation(dictionary, entryId, options);
    return;
  }
  rootNavigationContextId = rootId;
  if (rootId !== entryId) {
    expandRootGroup(rootId);
    if (!rootGroupDerivedState(dictionary, rootId)) {
      startRootGroupDerivedLoad(dictionary, rootId);
    }
  }
}

async function closePendingEditsForPageSwitch() {
  const dictionary = activeDictionary();
  if (!dictionary) {
    return true;
  }

  const settings = dictionarySettings(dictionary);
  const inlineForm = partialEditForm();
  try {
    if (inlineForm) {
      if (partialEntryFormIsDirty()) {
        const action = settings.partialEditPageSwitchAction === "prompt"
          ? await appEditSwitchPrompt(t("partialEditSwitchPrompt"))
          : settings.partialEditPageSwitchAction;
        if (action === "cancel" || action === false) {
          return false;
        }
        if (action === "save") {
          const saved = await savePartialEdit({ preventDefault() {} });
          if (!saved) {
            return false;
          }
        } else if (action === "discard") {
          cancelPartialEdit();
        }
      } else {
        cancelPartialEdit();
      }
    }

    if (state.activeView === "editor" && editorMode === "edit" && !elements.entryForm.hidden) {
      if (fullEntryFormIsDirty()) {
        const action = settings.fullEditPageSwitchAction === "prompt"
          ? await appEditSwitchPrompt(t("fullEditSwitchPrompt"))
          : settings.fullEditPageSwitchAction;
        if (action === "cancel" || action === false) {
          return false;
        }
        if (action === "save") {
          const saved = await saveEntry({ preventDefault() {} });
          if (!saved) {
            return false;
          }
        } else if (action === "discard") {
          entryDraft = null;
          editorMode = "display";
        }
      } else {
        entryDraft = null;
        editorMode = "display";
      }
    }
  } catch (error) {
    console.error(error);
    return false;
  }

  return true;
}


function activeFilterVariantUsesEntryQuery(variant) {
  return Boolean(variant?.filter && typeof variant.filter === "object" && !Array.isArray(variant.filter));
}

function activeFilterUsesEntryQuery() {
  return activeFilterVariantUsesEntryQuery(activeFilter);
}

function activeFilterVariantUsesFeatureQuery(variant) {
  if (Number(variant?.resultSource?.version) !== 1) {
    return false;
  }
  if (variant.resultSource.type === "ipaAutoCompare") {
    return ["match", "looseMismatch", "strictMismatch"].includes(variant.category);
  }
  if (variant.resultSource.type === "ipaDistribution") {
    return ["unit", "initial", "final", "syllableCount"].includes(variant.category)
      && String(variant.value ?? "").trim() !== "";
  }
  if (variant.resultSource.type === QUALITY_SOURCE.type) {
    const value = String(variant.value ?? "").trim();
    if (variant.category === "all") {
      return !value;
    }
    const values = variant.category === "severity" ? QUALITY_SEVERITY_SUBPAGES : QUALITY_MODULE_SUBPAGES;
    return ["severity", "module"].includes(variant.category) && values.includes(value);
  }
  if (variant.resultSource.type === "morphologyAnalysis") {
    const category = String(variant.category || "");
    const value = String(variant.value ?? "").trim();
    const scope = String(variant.scope ?? "").trim();
    if (category === "assignment") {
      return ["assigned", "unassigned"].includes(value) && !scope;
    }
    if (category === "mode") {
      return ["auto", "manual"].includes(value) && !scope;
    }
    if (category === "table") {
      return Boolean(value) && !scope;
    }
    if (category === "override") {
      return ["any", "active", "inactive"].includes(value) && !scope;
    }
    if (category === "overrideTable") {
      return Boolean(value) && ["", "any", "active", "inactive"].includes(scope);
    }
  }
  return false;
}

function activeFilterUsesFeatureQuery() {
  return activeFilterVariantUsesFeatureQuery(activeFilter);
}

function activeFilterUsesRemoteQuery() {
  return activeFilterUsesEntryQuery() || activeFilterUsesFeatureQuery();
}

function entryFilterIdentity(filter) {
  return stableJson(entryQueryModel.normalizeEntryFilter(filter));
}

function entryFilterFactsVersionKey(dictionary) {
  return `${dictionary?.id || ""}\u0000${dictionary?.updatedAt || ""}`;
}

function entryFilterFactsForDictionary(dictionary, create = false) {
  const versionKey = entryFilterFactsVersionKey(dictionary);
  if (!versionKey || versionKey === "\u0000") {
    return null;
  }
  if (!entryFilterFactsByDictionaryVersion.has(versionKey) && create) {
    entryFilterFactsByDictionaryVersion.set(versionKey, new Map());
  }
  return entryFilterFactsByDictionaryVersion.get(versionKey) || null;
}

function entryFilterFact(dictionary, filter) {
  return entryFilterFactsForDictionary(dictionary)?.get(entryFilterIdentity(filter)) || null;
}

function setEntryFilterFact(dictionary, filter, fact = {}) {
  const facts = entryFilterFactsForDictionary(dictionary, true);
  if (!facts) {
    return null;
  }
  const identity = entryFilterIdentity(filter);
  const existing = facts.get(identity);
  const total = Number.isSafeInteger(fact.total) && fact.total >= 0
    ? fact.total
    : existing?.total ?? null;
  const available = fact.available === true || total > 0;
  const empty = fact.available === false || total === 0;
  const normalized = {
    status: available ? "available" : empty ? "empty" : "unknown",
    total,
    generation: Number.isSafeInteger(fact.generation) ? fact.generation : existing?.generation ?? null,
  };
  facts.set(identity, normalized);
  return normalized;
}

function invalidateEntryFilterFacts(dictionaryId) {
  const prefix = `${String(dictionaryId || "")}\u0000`;
  [...entryFilterFactsByDictionaryVersion.keys()].forEach((key) => {
    if (key.startsWith(prefix)) {
      entryFilterFactsByDictionaryVersion.delete(key);
    }
  });
  [...entryFilterFactsInFlight.keys()].forEach((key) => {
    if (key.startsWith(prefix)) {
      entryFilterFactsInFlight.delete(key);
    }
  });
}

function seedActiveFilterFacts(dictionary, variants = []) {
  variants.forEach((variant) => {
    if (activeFilterVariantUsesEntryQuery(variant) && variant.initialFilterFact) {
      setEntryFilterFact(dictionary, variant.filter, variant.initialFilterFact);
    }
  });
}

function activeFilterVariantFactStatus(variant, dictionary = activeDictionary()) {
  if (activeFilterVariantUsesFeatureQuery(variant)) {
    return Number(variant.resultCount) > 0 ? "available" : "empty";
  }
  return entryFilterFact(dictionary, variant.filter)?.status || "unknown";
}

function storeEntryFilterFactsResponse(dictionary, targets, result) {
  const currentDictionary = state.dictionaries.find((item) => item.id === dictionary.id);
  if (!currentDictionary || currentDictionary.updatedAt !== dictionary.updatedAt) {
    return false;
  }
  targets.forEach((target) => {
    const fact = result?.facts?.[target.id];
    if (fact?.available === true || fact?.available === false) {
      setEntryFilterFact(currentDictionary, target.filter, {
        available: fact.available,
        generation: result.generation,
      });
    }
  });
  if (activeDictionary()?.id === dictionary.id && activeFilterUsesEntryQuery()) {
    renderPartFilter();
  }
  return true;
}

async function loadEntryFilterFacts(dictionary, targets) {
  const requestKey = [
    entryFilterFactsVersionKey(dictionary),
    ...targets.map((target) => entryFilterIdentity(target.filter)).sort(),
  ].join("|");
  if (entryFilterFactsInFlight.has(requestKey)) {
    return entryFilterFactsInFlight.get(requestKey);
  }
  const request = api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/filter-facts`, {
    method: "POST",
    body: JSON.stringify({
      filters: targets.map((target) => ({ id: target.id, filter: target.filter })),
    }),
  })
    .then((result) => {
      storeEntryFilterFactsResponse(dictionary, targets, result);
      return result;
    })
    .finally(() => {
      entryFilterFactsInFlight.delete(requestKey);
    });
  entryFilterFactsInFlight.set(requestKey, request);
  return request;
}

async function refreshActiveFilterFacts(dictionary = activeDictionary()) {
  if (!backendAvailable || !dictionary || !activeFilterUsesEntryQuery()) {
    return;
  }
  const byIdentity = new Map();
  activeFilter.variants.forEach((variant) => {
    if (!activeFilterVariantUsesEntryQuery(variant)) {
      return;
    }
    const identity = entryFilterIdentity(variant.filter);
    if (entryFilterFact(dictionary, variant.filter)?.status !== undefined) {
      return;
    }
    if (!byIdentity.has(identity)) {
      byIdentity.set(identity, variant.filter);
    }
  });
  const filters = [...byIdentity.values()];
  const batches = [];
  for (let offset = 0; offset < filters.length; offset += 16) {
    batches.push(filters.slice(offset, offset + 16).map((filter, index) => ({
      id: `filter-${offset + index}`,
      filter,
    })));
  }
  try {
    await Promise.all(batches.map((targets) => loadEntryFilterFacts(dictionary, targets)));
  } catch (error) {
    console.error(error);
  }
}

function recordEntryQueryFilterFact(context, result) {
  if (!context || !Number.isSafeInteger(result?.pageInfo?.total)) {
    return;
  }
  const dictionary = state.dictionaries.find((item) => item.id === context.dictionaryId);
  if (!dictionary || dictionary.updatedAt !== context.dictionaryUpdatedAt) {
    return;
  }
  const total = result.pageInfo.total;
  if (total > 0) {
    setEntryFilterFact(dictionary, context.filter, {
      available: true,
      ...(context.hasSearch ? {} : { total }),
    });
  } else if (!context.hasSearch) {
    setEntryFilterFact(dictionary, context.filter, { available: false, total: 0 });
  }
}

function activeFilterStateForVariant(base, variant, variantIndex) {
  return {
    ...base,
    titleDescriptor: variant.titleDescriptor,
    filter: variant.filter,
    searchScope: variant.searchScope,
    resultSource: variant.resultSource,
    category: variant.category,
    value: variant.value,
    scope: variant.scope,
    resultCount: variant.resultCount,
    variantIndex,
  };
}

async function activateFilter(action) {
  const dictionary = activeDictionary();
  if (!dictionary || !action?.variants?.length) {
    return false;
  }

  const ready = await closePendingEditsForPageSwitch();
  if (!ready) {
    return false;
  }

  const variants = normalizeActiveFilterVariants(action);
  seedActiveFilterFacts(dictionary, variants);
  const activeVariant = variants.find((variant) => (
    activeFilterVariantFactStatus(variant, dictionary) !== "empty"
  )) || variants[0];
  if (!activeVariant) {
    return false;
  }
  activeFilter = activeFilterStateForVariant({
    meta: activeVariant.key && action.meta ? { ...action.meta, activeKey: activeVariant.key } : action.meta,
    variants,
    selectFirstOnLoad: false,
  }, activeVariant, variants.indexOf(activeVariant));
  rootMode = false;
  if (activeVariant.initialSearchText) {
    searchQuery = activeVariant.initialSearchText;
  }
  elements.searchInput.value = searchQuery;
  state.activeView = "editor";
  revealEntryBrowserForResults();
  activeFilter.selectFirstOnLoad = !action.preferredEntryId;
  if (action.preferredEntryId) {
    state.selectedEntryId = action.preferredEntryId;
  }
  resetEntryQueryState();
  render();
  if (activeFilterUsesEntryQuery()) {
    refreshActiveFilterFacts(dictionary);
  }
  if (state.selectedEntryId) {
    scheduleEntryCardScroll(state.selectedEntryId);
  }
  return true;
}

async function applyTagFilter(entry, tag) {
  const dictionary = activeDictionary();
  if (!dictionary || !tag) {
    return;
  }

  if (tagIsPart(tag, dictionary)) {
    await activateFilter({
      ...entryPartFilterAction(tag),
      preferredEntryId: entry.id,
    });
    return;
  }

  await activateFilter({
    ...tagActiveFilterAction(tag),
    preferredEntryId: entry.id,
  });
}

function clearActiveFilter() {
  if (!activeFilter) {
    return;
  }
  activeFilter = null;
  setEntryFilterMenuOpen(false);
  resetEntryQueryState();
  render();
}

function normalizeActiveFilterVariants(action) {
  const variants = action?.variants?.length
    ? action.variants
    : [action];
  return variants
    .map((variant) => {
      const usesEntryQuery = activeFilterVariantUsesEntryQuery(variant);
      const usesFeatureQuery = activeFilterVariantUsesFeatureQuery(variant);
      const filter = usesEntryQuery ? entryQueryModel.normalizeEntryFilter(variant.filter) : null;
      const search = usesEntryQuery && (variant.searchScope || variant.search)
        ? entryQueryModel.normalizeEntrySearch(variant.searchScope || variant.search)
        : null;
      return {
        key: variant.key || "",
        titleDescriptor: normalizeActiveFilterTitleDescriptor(variant.titleDescriptor),
        filter,
        searchScope: search ? { fields: search.fields, fuzzyFields: search.fuzzyFields } : null,
        initialSearchText: usesEntryQuery
          ? String(variant.initialSearchText ?? variant.search?.text ?? "").trim()
          : "",
        initialFilterFact: usesEntryQuery && variant.initialFilterFact
          ? { ...variant.initialFilterFact }
          : null,
        resultSource: usesFeatureQuery ? {
          type: variant.resultSource.type,
          version: 1,
          options: {},
        } : null,
        category: usesFeatureQuery ? variant.category : "",
        value: usesFeatureQuery ? String(variant.value ?? "").trim() : "",
        scope: usesFeatureQuery
          ? String(variant.scope ?? (
            variant.category === "overrideTable" ? "any" : ""
          )).trim()
          : "",
        resultCount: usesFeatureQuery ? Math.max(0, Number(variant.resultCount) || 0) : 0,
      };
    })
    .filter((variant, index) => (
      activeFilterVariantUsesEntryQuery(variant)
      || activeFilterVariantUsesFeatureQuery(variant)
    ));
}



function activeFilterDisplayTitle(dictionary = activeDictionary()) {
  if (!activeFilter) {
    return "";
  }
  return activeFilterTitleText(activeFilter.titleDescriptor, dictionary);
}

function activeFilterTitleDescriptor(key, options = {}) {
  return {
    key,
    ...(options.labelKey ? { labelKey: options.labelKey } : {}),
    ...(Object.hasOwn(options, "value") ? { value: String(options.value ?? "") } : {}),
    ...(options.valueKey ? { valueKey: options.valueKey } : {}),
    ...(options.valueType ? { valueType: options.valueType } : {}),
    ...(Array.isArray(options.values) ? { values: options.values.map((value) => String(value ?? "")) } : {}),
  };
}

function activeFilterValueTitleDescriptor(labelKey, value, options = {}) {
  return activeFilterTitleDescriptor("activeFilterFieldValue", {
    labelKey,
    value,
    valueKey: options.valueKey,
    valueType: options.valueType,
  });
}

function normalizeActiveFilterTitleDescriptor(descriptor) {
  if (!descriptor || typeof descriptor !== "object" || typeof descriptor.key !== "string") {
    return activeFilterTitleDescriptor("activeFilterMode");
  }
  return activeFilterTitleDescriptor(descriptor.key, descriptor);
}

function activeFilterTitleText(descriptor, dictionary = activeDictionary()) {
  const normalized = normalizeActiveFilterTitleDescriptor(descriptor);
  if (normalized.key !== "activeFilterFieldValue") {
    return t(normalized.key);
  }
  const value = normalized.valueKey
    ? t(normalized.valueKey)
    : normalized.valueType === "tagList"
      ? normalized.values.map((tag) => tagIdentityText(activeTagDisplayIdentity(tag, dictionary))).join(" + ")
      : normalized.valueType === "tag"
      ? tagIdentityText(activeTagDisplayIdentity(normalized.value, dictionary))
      : normalized.value;
  return formatText(normalized.key, {
    label: t(normalized.labelKey || "activeFilterMode"),
    value,
  });
}

function tagActiveFilterAction(tag, options = {}) {
  const dictionary = activeDictionary();
  if (!dictionary || !tag) {
    return null;
  }
  return entryFilterAction(activeFilterValueTitleDescriptor("tags", tag, { valueType: "tag" }), {
    tags: { values: [tag], mode: "any" },
  }, {
    allowEmptyActive: Boolean(options.allowEmptyActive),
    available: options.allowEmptyActive ? true : undefined,
    key: "tag",
    meta: { type: "tag", tag },
  });
}

function currentEntryPartFilter() {
  return activeFilterUsesEntryQuery() ? activeFilter.filter.part || "" : "";
}

function entryPartFilterAction(part) {
  const normalizedPart = part || NO_PART_FILTER_VALUE;
  const titleDescriptor = normalizedPart === NO_PART_FILTER_VALUE
    ? activeFilterValueTitleDescriptor("activeFilterPartOfSpeech", "", { valueKey: "noPart" })
    : activeFilterValueTitleDescriptor("activeFilterPartOfSpeech", normalizedPart, { valueType: "tag" });
  return entryFilterAction(titleDescriptor, { part: normalizedPart }, {
    key: "part",
    meta: { type: "part", part: normalizedPart },
  });
}



function refreshActiveFilterState() {
  const dictionary = activeDictionary();
  if (!activeFilter || !dictionary) {
    return false;
  }
  invalidateCurrentEntryQueryCache(dictionary);
  resetEntryQueryState();
  return true;
}

function refreshActiveFilter() {
  if (!refreshActiveFilterState()) {
    return;
  }
  revealEntryBrowserForResults();
  render();
  scheduleEntryCardScroll(state.selectedEntryId);
}

function nextActiveFilterVariantIndex() {
  const variants = activeFilter?.variants || [];
  if (variants.length < 2) {
    return -1;
  }
  const currentIndex = Math.max(0, activeFilter.variantIndex || 0);
  for (let step = 1; step < variants.length; step += 1) {
    const index = (currentIndex + step) % variants.length;
    const variant = variants[index];
    if (activeFilterVariantFactStatus(variant) !== "empty") {
      return index;
    }
  }
  return -1;
}

function canCycleActiveFilter() {
  return nextActiveFilterVariantIndex() >= 0;
}

function cycleActiveFilterVariant() {
  const nextIndex = nextActiveFilterVariantIndex();
  if (nextIndex < 0) {
    return;
  }
  const dictionary = activeDictionary();
  if (!dictionary) {
    return;
  }
  const next = activeFilter.variants[nextIndex];
  activeFilter = activeFilterStateForVariant({
    ...activeFilter,
    meta: next.key && activeFilter.meta ? { ...activeFilter.meta, activeKey: next.key } : activeFilter.meta,
    selectFirstOnLoad: activeFilterVariantUsesEntryQuery(next) || activeFilterVariantUsesFeatureQuery(next),
  }, next, nextIndex);
  resetEntryQueryState();
  revealEntryBrowserForResults();
  render();
}


function dictionaryStatsText(dictionary) {
  if (!dictionary) {
    return "";
  }
  const entryCount = dictionaryEntryCount(dictionary);
  const rootCount = dictionaryRootCountSummary(dictionary);
  return `${entryCount ?? "—"} ${t("entries")} · ${rootCount ?? "—"} ${t("roots")}`;
}

function dictionaryManagerStatsText(dictionary) {
  return dictionaryStatsText(dictionary);
}

function dictionaryEntryCount(dictionary) {
  const summaryCount = dictionary?.summary?.entryCount;
  return Number.isFinite(summaryCount) ? summaryCount : null;
}

function dictionaryRootCountSummary(dictionary) {
  const summaryCount = dictionary?.summary?.rootCount;
  return Number.isFinite(summaryCount) ? summaryCount : null;
}

function textMatches(text, query, fuzzyEnabled = false) {
  const searchOptions = entrySearchQueryOptions();
  return entrySearchModel.textMatches(text, query, {
    fuzzy: Boolean(fuzzyEnabled),
    normalizeText: searchOptions.normalizeText,
  });
}

function highlightSearchText(value, fuzzyEnabled = false, searchEnabled = true) {
  const text = String(value || "");
  const searchOptions = entrySearchQueryOptions();
  const query = searchOptions.normalizeText(searchQuery);
  if (!dictionarySettings().searchHighlight) {
    return escapeHtml(text);
  }
  if (!text || !query || !searchEnabled) {
    return escapeHtml(text);
  }

  const normalized = searchOptions.normalizeTextWithMap(text);
  const normalizedText = normalized.text;
  let normalizedCursor = 0;
  let index = normalizedText.indexOf(query, normalizedCursor);
  if (index >= 0) {
    const ranges = [];
    while (index >= 0) {
      const covered = normalized.map.slice(index, index + query.length);
      if (covered.length) {
        ranges.push({
          start: Math.min(...covered.map((item) => item.start)),
          end: Math.max(...covered.map((item) => item.end)),
        });
      }
      normalizedCursor = index + query.length;
      index = normalizedText.indexOf(query, normalizedCursor);
    }
    const merged = ranges.reduce((result, range) => {
      const previous = result[result.length - 1];
      if (previous && range.start <= previous.end) {
        previous.end = Math.max(previous.end, range.end);
      } else {
        result.push({ ...range });
      }
      return result;
    }, []);
    const html = [];
    let cursor = 0;
    merged.forEach((range) => {
      html.push(escapeHtml(text.slice(cursor, range.start)));
      html.push(`<mark>${escapeHtml(text.slice(range.start, range.end))}</mark>`);
      cursor = range.end;
    });
    html.push(escapeHtml(text.slice(cursor)));
    return html.join("");
  }

  if (!fuzzyEnabled || fuzzyScore(text, query) <= 0) {
    return escapeHtml(text);
  }
  return highlightFuzzyText(text, query);
}

function highlightFuzzyText(value, query) {
  const text = String(value || "");
  const normalizeSearch = entrySearchQueryOptions().normalizeText;
  let queryIndex = 0;
  let html = "";
  for (const char of text) {
    if (queryIndex < query.length && normalizeSearch(char) === query[queryIndex]) {
      html += `<mark>${escapeHtml(char)}</mark>`;
      queryIndex += 1;
    } else {
      html += escapeHtml(char);
    }
  }
  return html;
}

function renderEntrySearchSnippets(entry) {
  const dictionary = activeDictionary();
  const searchOptions = entrySearchQueryOptions(dictionary);
  const query = searchQuery;
  if (!searchOptions.normalizeText(query)) {
    return "";
  }
  const { fields: searchFields, fuzzyFields } = searchOptions;
  const labels = {
    definitions: t("meaning"),
    examples: t("example"),
    notes: t("entryNotes"),
    etymology: t("etymology"),
    morphology: t("morphologyDisplay"),
  };
  const firstDisplayedDefinitionIndex = entryDefinitionItems(entry).findIndex((definition) => (
    Boolean(String(definition?.meaning || "").trim())
  ));
  const labelOrder = Object.keys(labels);
  const apiHits = Array.isArray(entry.searchHits) ? entry.searchHits : null;
  const hitLabel = (hit) => {
    if (hit.field !== "notes") {
      return labels[hit.field];
    }
    if (hit.sourceType === "definition") {
      return t("definitionNote");
    }
    if (hit.sourceType === "morphologyTable") {
      return t("morphologyTableNote");
    }
    return t("entryNotes");
  };
  const candidates = apiHits
    ? apiHits
        .filter((hit) => Object.hasOwn(labels, hit.field))
        .sort((left, right) => labelOrder.indexOf(left.field) - labelOrder.indexOf(right.field))
        .map((hit) => ({
          field: hit.field,
          label: hitLabel(hit),
          value: hit.value,
          index: hit.sourcePosition,
        }))
        .filter(({ field, index }) => field !== "definitions" || index !== firstDisplayedDefinitionIndex)
    : (() => {
        const records = entrySearchModel.entrySearchValueRecords(entry, dictionary, {
          fields: searchFields,
          normalizeText: searchOptions.normalizeText,
        });
        return records
          .filter((record) => Object.hasOwn(labels, record.field))
          .sort((left, right) => labelOrder.indexOf(left.field) - labelOrder.indexOf(right.field))
          .map((record) => ({
            field: record.field,
            label: hitLabel(record),
            value: record.value,
            index: record.sourcePosition,
          }))
          .filter(({ field, value, index }) => (
            entrySearchModel.textMatches(value, query, {
              fuzzy: fuzzyFields.has(field),
              normalizeText: searchOptions.normalizeText,
            })
            && (field !== "definitions" || index !== firstDisplayedDefinitionIndex)
          ));
      })();
  const snippets = candidates
    .slice(0, 2)
    .map(({ field, label, value, index }) => `
      <span class="search-snippet">
        <b>${escapeHtml(field === "definitions"
          ? (currentLanguage === "zh" ? `${label}${index + 1}` : `${label} ${index + 1}`)
          : label)}</b>
        ${highlightSearchText(compactSearchSnippet(value), fuzzyFields.has(field), true)}
      </span>
    `)
    .join("");
  return snippets ? `<div class="search-snippets">${snippets}</div>` : "";
}

function compactSearchSnippet(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > 72 ? `${text.slice(0, 69)}...` : text;
}

function fuzzyScore(value, query) {
  return entrySearchModel.fuzzyScore(value, query, { normalizeText: entrySearchQueryOptions().normalizeText });
}

function renderDetail(options = {}) {
  const dictionary = activeDictionary();
  const isEditing = editorMode === "edit";

  if (!dictionary) {
    finishStaleContentUpdate("detail");
    entryDetailHasSettledContent = false;
    elements.entryDisplay.hidden = true;
    elements.entryForm.hidden = true;
    stopSourceCompletionRequest(sourceCompletionController(elements.sourceEntryInput));
    return;
  }

  if (isEditing) {
    finishStaleContentUpdate("detail");
    elements.entryDisplay.hidden = true;
    elements.entryForm.hidden = false;
    if (!options.preserveEditorForm) {
      fillEntryForm(selectedEntry() || entryDraft);
    }
    return;
  }

  const detailStateMatchesSelection = selectedEntryDetailState.dictionaryId === dictionary.id
    && selectedEntryDetailState.entryId === state.selectedEntryId;
  if (
    state.selectedEntryId
    && !selectedEntry()
    && !(detailStateMatchesSelection && selectedEntryDetailState.status === "error")
  ) {
    ensureSelectedEntryDetailLoaded();
  }
  const entry = selectedEntry();
  const retainingStaleDetail = Boolean(
    !entry
    && selectedEntryDetailState.dictionaryId === dictionary.id
    && selectedEntryDetailState.entryId === state.selectedEntryId
    && selectedEntryDetailState.status === "loading"
    && selectedEntryDetailState.staleEntry
    && staleContentUpdateRetainsContent("detail")
  );

  elements.entryForm.hidden = true;
  // Re-entering the editor refills the form, which resets the controller.
  stopSourceCompletionRequest(sourceCompletionController(elements.sourceEntryInput));
  if (retainingStaleDetail) {
    elements.entryDisplay.hidden = false;
    return;
  }

  // With nothing selected the panel stays empty; the list explains why.
  elements.entryDisplay.hidden = !entry && !state.selectedEntryId;

  if (!entry) {
    entryDetailHasSettledContent = false;
    if (state.selectedEntryId) {
      renderDetailStatus(selectedEntryDetailState.status === "error"
        ? aText("无法加载词条详情", "Could not load entry details")
        : aText("加载中", "Loading"));
    }
    return;
  }

  renderEntryDisplay(entry);
  entryDetailHasSettledContent = true;
}

// A selected entry that is loading or failed to load shows its status alone.
function renderDetailStatus(title) {
  elements.displayLemma.textContent = title;
  elements.displayPronunciation.textContent = "";
  elements.displayPronunciation.hidden = true;
  elements.displayPart.textContent = "";
  elements.displayPart.hidden = true;
  elements.displayPart.classList.remove("highlight-tag");
  delete elements.displayPart.dataset.entryTagIndex;
  delete elements.displayPart.dataset.entryTagValue;
  elements.displayTags.innerHTML = "";
  elements.displayDefinitionsSection.hidden = true;
  elements.displayDefinitions.innerHTML = "";
  elements.displayEtymologySection.hidden = true;
  elements.displayDerivedSection.hidden = true;
  elements.displayMorphologySection.hidden = true;
  elements.displayEntryNotesSection.hidden = true;
  elements.editEntryButton.hidden = true;
  elements.focusEntryListButton.hidden = true;
  elements.openLexicalNetworkButton.hidden = true;
}

const DETAIL_TAG_STATE_TEXT_KEYS = {
  definition: "tagStateDefinition",
  repeatsDefinition: "tagStateRepeatsDefinition",
  repeatsEntry: "tagStateRepeatsEntry",
  mixedPart: "tagStateMixedPart",
};

// Attributes of a detail tag element; a tag with a layer state names it in its
// tooltip and accessible name.
function detailTagAttributes(tag, index, state = "") {
  const text = tagIdentityText(activeTagDisplayIdentity(tag));
  const stateKey = DETAIL_TAG_STATE_TEXT_KEYS[state];
  const label = stateKey ? formatText("tagWithSource", { tag: text, source: t(stateKey) }) : text;
  return `data-entry-tag-index="${index}" data-entry-tag-value="${escapeHtml(tag)}" aria-label="${escapeHtml(label)}"${stateKey
    ? ` data-app-tooltip="always" data-app-tooltip-label="${escapeHtml(t(stateKey))}"`
    : ""}`;
}

// Only "from definitions" is a plain source; every other state is a problem
// the quality check reports as well.
function detailTagHtml(tag, index, { state = "", highlight = false, fuzzy = false } = {}) {
  const identity = activeTagDisplayIdentity(tag);
  const classes = [
    tagIsPart(tag) ? "part-badge-item" : "outline-chip",
    state ? `tag-state ${state === "definition" ? "tag-state-source" : "tag-state-problem"}` : "",
    tagIsRedHighlighted(tag) ? "highlight-tag" : "",
  ].filter(Boolean).join(" ");
  const label = highlight ? highlightSearchText(identity.label, fuzzy) : escapeHtml(identity.label);
  const rawHtml = identity.rawLabel ? `<small class="tag-identity-raw">${escapeHtml(identity.rawLabel)}</small>` : "";
  return `<span class="${classes}" ${detailTagAttributes(tag, index, state)}><span>${label}</span>${rawHtml}</span>`;
}

function definitionTagLayerStates(entry, dictionary = activeDictionary()) {
  return tagModel.definitionTagLayerStates({
    ...entry,
    definitions: (entry.definitions || []).map((definition) => ({
      ...definition,
      tags: arrangedTags(definition.tags || [], dictionary),
    })),
  }, tagRegistry(dictionary));
}

// The header shows the effective tags. A tag not only on the entry comes from
// the definitions, repeats a definition tag, or mixes part-of-speech levels.
function entryHeaderTagStates(entry, layerStates) {
  const entryTags = new Set(entry.tags || []);
  // A definition-only tag has the same layer state on every definition.
  const definitionTagStates = new Map(layerStates.flatMap((definition) => (
    definition.tags.map(({ tag, state }) => [tag, state])
  )));
  return entryEffectiveTags(entry).map((tag) => ({
    tag,
    state: !definitionTagStates.has(tag)
      ? ""
      : (entryTags.has(tag) ? "repeatsDefinition" : (definitionTagStates.get(tag) || "definition")),
  }));
}

function definitionTagsHtml(definitionState) {
  const { fields, fuzzyFields } = entrySearchQueryOptions();
  return definitionState.tags
    .map(({ tag, state }, index) => detailTagHtml(tag, index, {
      state: state === "duplicate" ? "repeatsEntry" : state,
      highlight: fields.has("tags"),
      fuzzy: fuzzyFields.has("tags"),
    }))
    .join("");
}

function renderEntryDisplay(entry) {
  const showEmptySections = dictionarySettings().showEmptyEntrySections;
  const layerStates = definitionTagLayerStates(entry);
  const definitionStates = new Map((entry.definitions || []).map((definition, index) => [definition, layerStates[index]]));
  const headerTags = entryHeaderTagStates(entry, layerStates);
  const partTags = headerTags.filter(({ tag }) => tagIsPart(tag));
  const otherTags = headerTags.filter(({ tag }) => !tagIsPart(tag));
  elements.editEntryButton.hidden = false;
  elements.focusEntryListButton.hidden = false;
  elements.openLexicalNetworkButton.hidden = false;
  elements.displayLemma.textContent = entry.lemma;
  elements.displayPronunciation.textContent = entry.pronunciation;
  elements.displayPronunciation.hidden = !entry.pronunciation;
  elements.displayPart.innerHTML = partTags
    .map(({ tag, state }, index) => detailTagHtml(tag, index, { state }))
    .join("");
  elements.displayPart.hidden = !partTags.length;
  elements.displayPart.classList.remove("highlight-tag");
  delete elements.displayPart.dataset.entryTagIndex;
  delete elements.displayPart.dataset.entryTagValue;
  elements.displayTags.innerHTML = otherTags
    .map(({ tag, state }, index) => detailTagHtml(tag, index, { state }))
    .join("");

  elements.displayDefinitions.innerHTML = "";
  const visibleDefinitions = (entry.definitions || []).filter((definition) => (
    definition.meaning || (definition.examples || []).length || definition.note || (definition.tags || []).length
  ));
  elements.displayDefinitionsSection.hidden = !visibleDefinitions.length && !showEmptySections;
  if (!visibleDefinitions.length) {
    elements.displayDefinitions.append(emptyState(t("missingDefinition"), ""));
  }
  visibleDefinitions.forEach((definition, index) => {
    const item = document.createElement("article");
    item.className = "definition-display-card";
    item.innerHTML = `
      <div class="definition-number">${index + 1}</div>
      <div class="definition-content">
        <p class="definition-meaning">${(definition.tags || []).length
          ? `<span class="definition-tags">${definitionTagsHtml(definitionStates.get(definition))}</span>`
          : ""}${escapeHtml(definition.meaning)}</p>
        ${(definition.examples || []).length ? `<div class="example-box">${definition.examples.map((example) => `<div class="example-item"><div class="example-item-content">${renderExampleHtml(example.content)}</div><button class="example-open-button" type="button" data-open-example-item="${escapeHtml(example.itemId)}" data-app-tooltip="always" data-i18n-aria-label="openCorpusItem" aria-label="${escapeHtml(t("openCorpusItem"))}"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"></path></svg></button></div>`).join("")}</div>` : ""}
        ${definition.note ? `<p class="definition-note">${escapeHtml(definition.note)}</p>` : ""}
      </div>
    `;
    elements.displayDefinitions.append(item);
  });

  renderEntryRelationSections(entry, showEmptySections);
  renderMorphologyDisplay(entry, showEmptySections);
  elements.displayEntryNotesSection.hidden = !entry.notes && !showEmptySections;
  elements.displayEntryNotes.textContent = entry.notes || "";
  applyEntryDisplaySectionOrder();
}

function applyEntryDisplaySectionOrder() {
  const sections = {
    definitions: elements.displayDefinitionsSection,
    etymology: elements.displayEtymologySection,
    derived: elements.displayDerivedSection,
    morphology: elements.displayMorphologySection,
    notes: elements.displayEntryNotesSection,
  };
  dictionarySettings().entrySectionOrder
    .forEach((section) => elements.entryDisplay.append(sections[section]));
}

function renderEntryRelationSections(entry, showEmptySections = false) {
  const relationState = entryRelationStateForEntry(activeDictionary(), entry);
  renderEtymology(entry, showEmptySections, relationState);
  renderDerivedEntries(entry, relationState);
}

function renderEtymology(entry, showEmptySections = false, relationState = { status: "loading", relation: null }) {
  const sources = entry.etymology?.sources || [];
  const description = entry.etymology?.description || "";
  elements.displayEtymologySection.hidden = !sources.length && !description && !showEmptySections;
  elements.displayEtymology.innerHTML = "";

  if (sources.length) {
    const sourceRow = document.createElement("div");
    sourceRow.className = "source-row";
    const resolvedSources = relationState.status === "success"
      ? relationState.relation.sources || []
      : sources.map((source) => ({ sourceText: source.text, matchedEntryId: "", matchedLemma: "" }));
    const boundSources = resolvedSources.filter((sourceRelation) => sourceRelation.matchedEntry);
    resolvedSources.forEach((sourceRelation, sourcePosition) => {
      const sourceName = sourceRelation.sourceText || "";
      if (relationState.status === "success" && sourceRelation.matchedEntryId) {
        const summary = sourceRelation.matchedEntry;
        const lemma = sourceRelation.matchedLemma || sourceName;
        const detail = summaryHomographDetail(summary, boundSources
          .filter((peer) => peer !== sourceRelation && peer.matchedLemma === sourceRelation.matchedLemma)
          .map((peer) => peer.matchedEntry));
        const accessibleName = [lemma, detail?.spoken].filter(Boolean).join(" ");
        const button = document.createElement("button");
        button.className = "source-link";
        button.dataset.controlTone = "accent";
        button.dataset.controlEmphasis = "tinted";
        button.type = "button";
        button.textContent = lemma;
        if (detail) {
          const detailText = document.createElement("span");
          detailText.className = "source-reference-detail";
          detailText.textContent = detail.visible;
          button.append(" ", detailText);
          button.setAttribute("aria-label", accessibleName);
        }
        if (summary) {
          applyEntrySummaryTooltip(button, summary, accessibleName);
        }
        button.addEventListener("click", () => switchToEntry(sourceRelation.matchedEntryId));
        sourceRow.append(button);
      } else if (relationState.status === "success") {
        const pending = document.createElement("button");
        pending.type = "button";
        pending.className = "source-link pending-source";
        pending.dataset.controlTone = "accent";
        pending.dataset.controlEmphasis = "outline";
        pending.textContent = sourceName;
        pending.setAttribute("aria-label", formatText("createSourceEntry", { source: sourceName }));
        pending.addEventListener("click", () => beginSourceEntry(entry, sourcePosition));
        sourceRow.append(pending);
      } else {
        const loading = document.createElement("span");
        loading.className = "source-link pending-source";
        loading.textContent = sourceName;
        sourceRow.append(loading);
      }
    });
    elements.displayEtymology.append(sourceRow);
  }

  if (description) {
    const paragraph = document.createElement("p");
    paragraph.textContent = description;
    elements.displayEtymology.append(paragraph);
  }
}

async function beginSourceEntry(owner, sourcePosition) {
  const source = owner.etymology?.sources?.[sourcePosition];
  const lemma = source?.text?.trim();
  if (!lemma || source.entryId) {
    return false;
  }
  const context = {
    dictionaryId: activeDictionary().id,
    ownerEntryId: owner.id,
    sourcePosition,
    expectedUpdatedAt: owner.updatedAt,
    expectedSources: owner.etymology.sources.map((item) => ({ ...item })),
  };
  const started = await beginNewEntry({ lemma });
  if (started) sourceCreationContexts.set(entryDraft, context);
  return started;
}

function renderDerivedEntries(entry, relationState = entryRelationStateForEntry(activeDictionary(), entry)) {
  const derived = relationState.status === "success" ? relationState.relation.derivedEntries || [] : [];
  elements.displayDerivedSection.hidden = !derived.length;
  renderDerivedEntryList(elements.displayDerived, derived, activeDictionary(), { interactive: true });
  // Relations can arrive after the main view render; reconcile replaced cards too.
  liquidGlassOpticalEngine?.syncMappedSurfaces();
}

function renderFullEditDerivedEntries(entry) {
  const relationState = entry?.id
    ? entryRelationStateForEntry(activeDictionary(), entry)
    : { status: "idle", relation: null };
  const derived = relationState.status === "success" ? relationState.relation.derivedEntries || [] : [];
  elements.fullEditDerivedSection.hidden = !derived.length;
  renderDerivedEntryList(elements.fullEditDerived, derived, activeDictionary(), { interactive: false });
  liquidGlassOpticalEngine?.syncMappedSurfaces();
}

function renderDerivedEntryList(container, derived = [], dictionary = activeDictionary(), { interactive = true } = {}) {
  container.innerHTML = "";
  derived.forEach((derivedEntry) => {
    const card = document.createElement(interactive ? "button" : "div");
    if (interactive) {
      card.type = "button";
    }
    card.className = interactive ? "derived-link" : "derived-link derived-readonly";
    const partText = entryPartText(derivedEntry, dictionary);
    card.innerHTML = `
      <strong>${escapeHtml(derivedEntry.lemma)}</strong>
      ${partText ? `<span>${escapeHtml(partText)}</span>` : ""}
    `;
    applyEntrySummaryTooltip(card, derivedEntry, [derivedEntry.lemma, partText].filter(Boolean).join(" "));
    if (interactive) {
      card.addEventListener("click", () => switchToEntry(derivedEntry.id));
    } else {
      card.tabIndex = 0;
    }
    container.append(card);
  });
}

async function openLexicalNetwork() {
  const ready = await closePendingEditsForPageSwitch();
  if (!ready) {
    return;
  }

  const entry = selectedEntry();
  if (!entry) {
    return;
  }
  resetLexicalNetworkScene();
  networkEntryId = entry.id;
  networkPreviousFocusId = "";
  // Two quick clicks both get past the await above; the second must not stack another layer.
  networkLayer ||= appOverlays.open({
    element: elements.lexicalNetworkPanel,
    trapFocus: true,
    shortcuts: { newEntry: "swallow", app: "pass", pageSave: "pass" },
    onEscape: closeLexicalNetwork,
  });
  editorMode = "display";
  renderLexicalNetwork();
  window.requestAnimationFrame(() => elements.lexicalNetworkPanel.focus());
}

function closeLexicalNetwork() {
  let targetEntryId = "";
  let navigationOptions = {};
  if (networkEntryId) {
    targetEntryId = networkEntryId;
    navigationOptions = prepareRootModeEntryNavigation(targetEntryId);
    state.selectedEntryId = targetEntryId;
    editorMode = "display";
  }
  closeLexicalNetworkLayer();
  resetLexicalNetworkScene();
  if (targetEntryId) {
    ensureSelectedEntryDetailLoaded();
  }
  renderEditorEntrySelection();
  if (targetEntryId) {
    scheduleEntryCardScroll(targetEntryId, navigationOptions);
  }
  elements.openLexicalNetworkButton.focus();
}

function closeLexicalNetworkLayer() {
  networkLayer.close();
  networkLayer = null;
}

function navigateLexicalNetwork(entryId) {
  if (!entryId || entryId === networkEntryId) {
    return;
  }
  networkPreviousFocusId = networkEntryId;
  networkEntryId = entryId;
  renderLexicalNetwork();
}

function renderLexicalNetwork() {
  elements.lexicalNetworkOverlay.hidden = !networkLayer;
  if (!networkLayer) {
    return;
  }

  const dictionary = activeDictionary();
  const entry = networkScene.nodes.get(networkEntryId)?.entry
    || selectedEntry();
  if (!dictionary || !entry) {
    elements.lexicalNetworkOverlay.hidden = true;
    closeLexicalNetworkLayer();
    resetLexicalNetworkScene();
    return;
  }

  networkEntryId = entry.id;
  elements.networkTitle.textContent = entry.lemma;
  const relation = lexicalNetworkRelationForEntry(dictionary, entry);
  renderLexicalNetworkScene(entry, relation);
}

const NETWORK_SVG_NS = "http://www.w3.org/2000/svg";
const NETWORK_TRANSITION_MS = 300;

function resetLexicalNetworkScene() {
  if (networkLayoutFrame) {
    window.cancelAnimationFrame(networkLayoutFrame);
    networkLayoutFrame = 0;
  }
  hideAppTooltip();
  networkNodeElements.clear();
  networkEdgeElements.clear();
  if (elements.networkNodes) {
    elements.networkNodes.replaceChildren();
  }
  if (elements.networkSections) {
    elements.networkSections.replaceChildren();
  }
  if (elements.networkEdges) {
    elements.networkEdges.replaceChildren();
  }
  networkScene = {
    focusEntryId: "",
    nodes: new Map(),
    edges: new Map(),
    positions: new Map(),
  };
}

function createNetworkSvgElement(name, attributes = {}) {
  const element = document.createElementNS(NETWORK_SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}

function renderLexicalNetworkScene(focusEntry, relation) {
  const nextScene = buildLexicalNetworkScene(focusEntry, relation);
  const layout = layoutLexicalNetworkScene(nextScene);
  nextScene.positions = layout.positions;
  nextScene.layout = layout;

  elements.networkViewport.dataset.layout = layout.orientation;
  elements.networkSvg.setAttribute("viewBox", `0 0 ${layout.width} ${layout.height}`);
  elements.networkSvg.style.height = `${layout.height}px`;
  const sourceCount = [...nextScene.nodes.values()].filter((node) => node.role === "source").length;
  const derivedCount = [...nextScene.nodes.values()].filter((node) => node.role === "derived").length;
  elements.networkSourceCount.textContent = String(sourceCount);
  elements.networkDerivedCount.textContent = String(derivedCount);
  renderLexicalNetworkStatus(relation.status);
  updateLexicalNetworkSectionLabels(layout);
  updateLexicalNetworkEdges(nextScene);
  updateLexicalNetworkNodes(nextScene);
  networkScene = nextScene;
}

function buildLexicalNetworkScene(focusEntry, relation) {
  const nodes = new Map();
  const edges = new Map();
  const addNode = (entry, role) => {
    if (!entry?.id) {
      return;
    }
    const previous = nodes.get(entry.id);
    nodes.set(entry.id, {
      id: entry.id,
      entry,
      role: entry.id === focusEntry.id ? "focus" : previous?.role || role,
    });
  };
  const addEdge = (fromEntry, toEntry) => {
    if (!fromEntry?.id || !toEntry?.id || fromEntry.id === toEntry.id) {
      return;
    }
    const key = `${fromEntry.id}\u0000${toEntry.id}`;
    edges.set(key, { key, fromId: fromEntry.id, toId: toEntry.id });
  };

  addNode(focusEntry, "focus");
  if (relation.status === "success") {
    relation.sources.forEach((source) => {
      addNode(source, "source");
      addEdge(source, focusEntry);
    });
    relation.derivedEntries.forEach((derived) => {
      addNode(derived, "derived");
      addEdge(focusEntry, derived);
    });
  } else {
    const previousFocus = networkScene.nodes.get(networkPreviousFocusId);
    const oldToNewKey = `${networkPreviousFocusId}\u0000${focusEntry.id}`;
    const newToOldKey = `${focusEntry.id}\u0000${networkPreviousFocusId}`;
    if (previousFocus && networkScene.edges.has(oldToNewKey)) {
      addNode(previousFocus.entry, "source");
      addEdge(previousFocus.entry, focusEntry);
    } else if (previousFocus && networkScene.edges.has(newToOldKey)) {
      addNode(previousFocus.entry, "derived");
      addEdge(focusEntry, previousFocus.entry);
    }
  }

  return {
    focusEntryId: focusEntry.id,
    nodes,
    edges,
    positions: new Map(),
  };
}

function layoutLexicalNetworkScene(scene) {
  const viewportWidth = Math.max(300, Math.floor(elements.networkViewport.clientWidth || 960));
  const sources = [...scene.nodes.values()].filter((node) => node.role === "source");
  const derived = [...scene.nodes.values()].filter((node) => node.role === "derived");
  const positions = new Map();
  if (viewportWidth < 720) {
    const width = viewportWidth;
    const nodeWidth = Math.min(280, width - 40);
    const nodeHeight = 84;
    const focusHeight = 124;
    const gap = 18;
    const sectionLabels = [];
    let cursorY = 16;
    const addSectionLabel = (role, labelKey) => {
      sectionLabels.push({ role, labelKey, x: 20, y: cursorY + 15 });
      cursorY += 34;
    };
    const addNodeList = (nodes) => {
      nodes.forEach((node, index) => {
        positions.set(node.id, { x: width / 2, y: cursorY + nodeHeight / 2, width: nodeWidth, height: nodeHeight });
        cursorY += nodeHeight + (index < nodes.length - 1 ? gap : 0);
      });
    };
    if (sources.length) {
      addSectionLabel("source", "source");
      addNodeList(sources);
      cursorY += 18;
    }
    addSectionLabel("focus", "networkCurrentEntry");
    positions.set(scene.focusEntryId, { x: width / 2, y: cursorY + focusHeight / 2, width: nodeWidth, height: focusHeight });
    cursorY += focusHeight;
    if (derived.length) {
      cursorY += 18;
      addSectionLabel("derived", "derivedEntries");
      addNodeList(derived);
    }
    return {
      orientation: "vertical",
      width,
      height: Math.max(420, cursorY + 28),
      sectionLabels,
      positions,
    };
  }

  const width = viewportWidth;
  const nodeWidth = Math.min(230, Math.max(168, (width - 210) / 3));
  const nodeHeight = 84;
  const focusWidth = Math.min(250, nodeWidth + 22);
  const focusHeight = 124;
  const maxSideCount = Math.max(1, sources.length, derived.length);
  const height = Math.max(520, maxSideCount * 104 + 120);
  const sideTop = 58;
  const sideBottom = height - 58;
  const sideY = (items, index) => {
    if (items.length <= 1) {
      return height / 2;
    }
    return sideTop + ((sideBottom - sideTop) * index) / (items.length - 1);
  };
  const leftX = 34 + nodeWidth / 2;
  const rightX = width - 34 - nodeWidth / 2;
  sources.forEach((node, index) => {
    positions.set(node.id, { x: leftX, y: sideY(sources, index), width: nodeWidth, height: nodeHeight });
  });
  derived.forEach((node, index) => {
    positions.set(node.id, { x: rightX, y: sideY(derived, index), width: nodeWidth, height: nodeHeight });
  });
  positions.set(scene.focusEntryId, { x: width / 2, y: height / 2, width: focusWidth, height: focusHeight });
  return { orientation: "horizontal", width, height, sectionLabels: [], positions };
}

function updateLexicalNetworkSectionLabels(layout) {
  const labels = (layout.sectionLabels || []).map((section) => {
    const text = createNetworkSvgElement("text", {
      class: `network-section-label ${section.role}`,
      x: section.x,
      y: section.y,
    });
    text.textContent = t(section.labelKey);
    return text;
  });
  elements.networkSections.replaceChildren(...labels);
}

function renderLexicalNetworkStatus(status) {
  elements.networkStatus.classList.toggle("error", status === "error");
  if (status === "loading") {
    elements.networkStatus.textContent = t("lexicalNetworkLoading");
    elements.networkStatus.hidden = false;
    return;
  }
  if (status === "error") {
    elements.networkStatus.textContent = t("lexicalNetworkLoadFailed");
    elements.networkStatus.hidden = false;
    return;
  }
  elements.networkStatus.textContent = "";
  elements.networkStatus.hidden = true;
}

function networkNodeTransform(position) {
  return `translate(${position.x} ${position.y})`;
}

function networkTruncatedLabel(value, width, fontSize = 16) {
  const text = String(value || "");
  const limit = Math.max(8, Math.floor(width / (fontSize * 0.62)));
  return text.length > limit ? `${text.slice(0, Math.max(1, limit - 1))}…` : text;
}

// The single entry hover card shared by the lexical network, source links,
// source cards and derived-entry cards.
function entrySummaryTooltipHtml(entry) {
  const rawParts = dictionarySettings().entryHoverCardRawTagDisplay;
  const partText = entryOwnPartText(entry, undefined, { raw: rawParts });
  return `
    <div class="network-tooltip-content">
      <b>${escapeHtml(entry.lemma || "")}</b>
      ${entry.pronunciation ? `<span>${escapeHtml(entry.pronunciation)}</span>` : ""}
      ${partText ? `<span>${escapeHtml(partText)}</span>` : ""}
      ${renderNetworkMeaningHtml(entry, { rawParts })}
    </div>
  `;
}

function createLexicalNetworkNodeElement(node, initialPosition) {
  const group = createNetworkSvgElement("g", {
    class: `network-svg-node ${node.role}`,
    transform: networkNodeTransform(initialPosition),
    tabindex: "0",
    role: "button",
  });
  const rect = createNetworkSvgElement("rect", { rx: "10", ry: "10" });
  const lemma = createNetworkSvgElement("text", { class: "network-node-lemma", "text-anchor": "middle" });
  const pronunciation = createNetworkSvgElement("text", { class: "network-node-pronunciation", "text-anchor": "middle" });
  const part = createNetworkSvgElement("text", { class: "network-node-part", "text-anchor": "middle" });
  group.append(rect, lemma, pronunciation, part);
  group.addEventListener("click", () => navigateLexicalNetwork(node.id));
  group.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      navigateLexicalNetwork(node.id);
    }
  });
  elements.networkNodes.append(group);
  return group;
}

function updateLexicalNetworkNodeElement(group, node, position) {
  group.dataset.networkActive = "true";
  group.dataset.entryId = node.id;
  group.dataset.appTooltip = "always";
  group.dataset.appTooltipWrap = "true";
  group.dataset.appTooltipVariant = "rich";
  group.dataset.appTooltipHtml = entrySummaryTooltipHtml(node.entry);
  const pronunciationText = String(node.entry.pronunciation || "");
  const partText = entryPartText(node.entry);
  group.setAttribute("aria-label", [node.entry.lemma, pronunciationText, partText].filter(Boolean).join(", "));
  group.classList.toggle("focus", node.role === "focus");
  group.classList.toggle("source", node.role === "source");
  group.classList.toggle("derived", node.role === "derived");
  const rect = group.querySelector("rect");
  rect.setAttribute("x", String(-position.width / 2));
  rect.setAttribute("y", String(-position.height / 2));
  rect.setAttribute("width", String(position.width));
  rect.setAttribute("height", String(position.height));
  const lemma = group.querySelector(".network-node-lemma");
  lemma.textContent = networkTruncatedLabel(node.entry.lemma, position.width - 28, node.role === "focus" ? 24 : 16);
  const pronunciation = group.querySelector(".network-node-pronunciation");
  const part = group.querySelector(".network-node-part");
  pronunciation.textContent = networkTruncatedLabel(pronunciationText, position.width - 28, 12);
  part.textContent = networkTruncatedLabel(partText, position.width - 28, 12);
  const metadataCount = Number(Boolean(pronunciationText)) + Number(Boolean(partText));
  if (metadataCount === 2) {
    lemma.setAttribute("y", node.role === "focus" ? "-20" : "-17");
    pronunciation.setAttribute("y", node.role === "focus" ? "10" : "8");
    part.setAttribute("y", node.role === "focus" ? "32" : "28");
  } else if (metadataCount === 1) {
    lemma.setAttribute("y", node.role === "focus" ? "-10" : "-8");
    const metadataY = node.role === "focus" ? "24" : "21";
    pronunciation.setAttribute("y", metadataY);
    part.setAttribute("y", metadataY);
  } else {
    lemma.setAttribute("y", "5");
    pronunciation.setAttribute("y", "0");
    part.setAttribute("y", "0");
  }
}

function updateLexicalNetworkNodes(scene) {
  const oldPositions = networkScene.positions;
  scene.nodes.forEach((node, id) => {
    const position = scene.positions.get(id);
    let group = networkNodeElements.get(id);
    if (!group) {
      const origin = oldPositions.get(id)
        || oldPositions.get(networkScene.focusEntryId)
        || scene.positions.get(scene.focusEntryId)
        || position;
      group = createLexicalNetworkNodeElement(node, origin);
      group.style.opacity = "0";
      networkNodeElements.set(id, group);
    }
    updateLexicalNetworkNodeElement(group, node, position);
    window.requestAnimationFrame(() => {
      if (group.dataset.networkActive !== "true") {
        return;
      }
      group.style.opacity = "1";
      group.setAttribute("transform", networkNodeTransform(position));
    });
  });

  [...networkNodeElements.entries()].forEach(([id, group]) => {
    if (scene.nodes.has(id)) {
      return;
    }
    if (activeAppTooltipTarget === group) {
      hideAppTooltip();
    }
    group.dataset.networkActive = "false";
    group.style.opacity = "0";
    const focusPosition = scene.positions.get(scene.focusEntryId);
    if (focusPosition) {
      group.setAttribute("transform", networkNodeTransform(focusPosition));
    }
    window.setTimeout(() => {
      if (group.dataset.networkActive === "false") {
        group.remove();
        networkNodeElements.delete(id);
      }
    }, NETWORK_TRANSITION_MS);
  });
}

function networkEdgePath(from, to, orientation) {
  if (orientation === "vertical") {
    const startX = from.x;
    const startY = from.y + from.height / 2;
    const endX = to.x;
    const endY = to.y - to.height / 2;
    const middleY = startY + (endY - startY) / 2;
    return `M ${startX} ${startY} C ${startX} ${middleY}, ${endX} ${middleY}, ${endX} ${endY}`;
  }
  const direction = to.x >= from.x ? 1 : -1;
  const startX = from.x + direction * from.width / 2;
  const startY = from.y;
  const endX = to.x - direction * to.width / 2;
  const endY = to.y;
  const middleX = startX + (endX - startX) / 2;
  return `M ${startX} ${startY} C ${middleX} ${startY}, ${middleX} ${endY}, ${endX} ${endY}`;
}

function updateLexicalNetworkEdges(scene) {
  scene.edges.forEach((edge, key) => {
    const from = scene.positions.get(edge.fromId);
    const to = scene.positions.get(edge.toId);
    if (!from || !to) {
      return;
    }
    let path = networkEdgeElements.get(key);
    if (!path) {
      path = createNetworkSvgElement("path", {
        class: "network-edge",
        "marker-end": "url(#networkArrow)",
      });
      path.style.opacity = "0";
      const origin = networkScene.positions.get(edge.fromId)
        || networkScene.positions.get(networkScene.focusEntryId)
        || from;
      path.setAttribute("d", networkEdgePath(origin, origin, scene.layout.orientation));
      elements.networkEdges.append(path);
      networkEdgeElements.set(key, path);
    }
    path.dataset.networkActive = "true";
    const nextPath = networkEdgePath(from, to, scene.layout.orientation);
    window.requestAnimationFrame(() => {
      if (path.dataset.networkActive !== "true") {
        return;
      }
      path.style.opacity = "1";
      path.setAttribute("d", nextPath);
    });
  });

  [...networkEdgeElements.entries()].forEach(([key, path]) => {
    if (scene.edges.has(key)) {
      return;
    }
    path.dataset.networkActive = "false";
    path.style.opacity = "0";
    window.setTimeout(() => {
      if (path.dataset.networkActive === "false") {
        path.remove();
        networkEdgeElements.delete(key);
      }
    }, NETWORK_TRANSITION_MS);
  });
}

function scheduleLexicalNetworkLayout() {
  if (!networkLayer || networkLayoutFrame) {
    return;
  }
  networkLayoutFrame = window.requestAnimationFrame(() => {
    networkLayoutFrame = 0;
    renderLexicalNetwork();
  });
}

function entryRelationKey(dictionary, entryId) {
  return [
    dictionary?.id || "",
    entryId || "",
    dictionary?.updatedAt || "",
  ].join("|");
}

function entryRelationStateForEntry(dictionary, entry) {
  if (!backendAvailable || !dictionary?.id || !entry?.id) {
    return { status: "error", relation: null };
  }

  const key = entryRelationKey(dictionary, entry.id);
  const cached = entryRelationsCache.get(key);
  if (cached) {
    entryRelationsCache.delete(key);
    entryRelationsCache.set(key, cached);
  }
  if (cached?.status === "success") {
    return { status: "success", relation: cached.relation };
  }
  if (!cached) {
    fetchEntryRelation(dictionary, entry, key);
  }
  return {
    status: cached?.status || "loading",
    relation: null,
  };
}

function lexicalNetworkRelationForEntry(dictionary, entry) {
  const relationState = entryRelationStateForEntry(dictionary, entry);
  if (relationState.status !== "success") {
    return { status: relationState.status, sources: [], derivedEntries: [] };
  }
  return { status: "success", ...apiLexicalNetworkRelation(relationState.relation) };
}

function apiLexicalNetworkRelation(relation) {
  return {
    sources: relation.sources.map((source) => source.matchedEntry).filter(Boolean),
    derivedEntries: relation.derivedEntries,
  };
}

function refreshEntryRelationConsumers(entryId, key) {
  if (entryRelationKey(activeDictionary(), entryId) !== key) {
    return;
  }
  const entry = selectedEntry();
  if (entry?.id === entryId) {
    if (editorMode === "edit") {
      renderFullEditDerivedEntries(entry);
    } else {
      const showEmptySections = dictionarySettings().showEmptyEntrySections;
      renderEntryRelationSections(entry, showEmptySections);
    }
  }
  if (networkLayer && networkEntryId === entryId) {
    renderLexicalNetwork();
  }
  [elements.sourceEntryInput, document.querySelector("#partialSourceEntryInput")].forEach((input) => {
    if (input && sourceInputReferences.has(input) && sourceEditorEntryId(input) === entryId) {
      hydrateSourceSummaries(input);
    }
  });
}

function fetchEntryRelation(dictionary, entry, key) {
  entryRelationsCache.set(key, { status: "loading", relation: null, error: null });
  trimEntryRelationsCache(key);
  api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/entry-relations/${encodeURIComponent(entry.id)}`)
    .then((relation) => {
      entryRelationsCache.set(key, { status: "success", relation, error: null });
      refreshEntryRelationConsumers(entry.id, key);
    })
    .catch((error) => {
      entryRelationsCache.set(key, { status: "error", relation: null, error });
      console.error("Entry relations API unavailable.", error);
      refreshEntryRelationConsumers(entry.id, key);
    });
}

function trimEntryRelationsCache(protectedKey = "") {
  while (entryRelationsCache.size > ENTRY_RELATIONS_CACHE_MAX) {
    const oldestKey = entryRelationsCache.keys().next().value;
    if (!oldestKey) {
      return;
    }
    if (oldestKey === protectedKey) {
      const protectedValue = entryRelationsCache.get(oldestKey);
      entryRelationsCache.delete(oldestKey);
      entryRelationsCache.set(oldestKey, protectedValue);
      continue;
    }
    entryRelationsCache.delete(oldestKey);
  }
}

function renderNetworkMeaningHtml(entry, { rawParts = false } = {}) {
  const meanings = entryDefinitionMeanings(entry);
  const preview = entryDefinitionItems(entry).map((definition) => definition.meaning).find(Boolean) || "";
  if (!meanings.length && preview) {
    return `<div class="network-definition-list"><p>${escapeHtml(preview)}</p></div>`;
  }
  if (!meanings.length) {
    return "";
  }
  return `<div class="network-definition-list">${entryDefinitionSummaryItems(entry).map((item) => `
    <p>${definitionSummaryItemHtml(item, { rawParts })}</p>
  `).join("")}</div>`;
}

function glossStyleClassNames(key, settings) {
  const style = settings.glossStyles[key];
  return [
    `gloss-${key}`,
    `gloss-font-${style.fontFamily}`,
    `gloss-size-${style.fontSize}`,
    style.bold ? "gloss-is-bold" : "gloss-not-bold",
    style.italic ? "gloss-is-italic" : "gloss-not-italic",
  ].join(" ");
}

const GLOSS_INLINE_STYLE_CLASSES = Object.freeze({
  bold: "gloss-inline-bold",
  italic: "gloss-inline-italic",
  smallCaps: "smallcaps",
  normal: "gloss-inline-normal",
});

function renderGlossInlineHtml(value) {
  const render = (nodes) => nodes.map((node) => (
    node.type === "text"
      ? escapeHtml(node.value)
      : `<span class="${GLOSS_INLINE_STYLE_CLASSES[node.style]}">${render(node.children)}</span>`
  )).join("");
  return render(glossModel.parseGlossInline(value));
}

function glossSourceLines(content) {
  return String(content || "").split(/\r?\n/);
}

function glossIssueText(issue) {
  if (issue.code === "duplicate_level") {
    const level = issue.level === "preamble" ? "glpreamble" : issue.level;
    return formatText("glossIssueDuplicateLevel", { line: issue.line, level: `\\${level}` });
  }
  return formatText("glossIssueStrayLine", { line: issue.line });
}

// Content the parser cannot fully read is shown as written, with the first
// reason, so no part of it disappears from the rendering.
function glossParseHintHtml(issues) {
  return `<small class="gloss-parse-hint">${escapeHtml(formatText("glossShownAsSource", { reason: glossIssueText(issues[0]) }))}</small>`;
}

function renderExampleHtml(example, settings = dictionarySettings()) {
  const parsed = glossModel.parseGloss(example);
  if (parsed.issues.length) {
    return `<p>${glossSourceLines(example).map(escapeHtml).join("<br>")}</p>${glossParseHintHtml(parsed.issues)}`;
  }
  if (parsed.kind !== "gloss") {
    return `<p class="${glossStyleClassNames("preamble", settings)}">${parsed.plainLines.map(renderGlossInlineHtml).join("<br>")}</p>`;
  }
  return `<div class="gloss-block">${renderGlossBodyHtml(parsed.gloss, settings)}</div>`;
}

function entryListTagItems(entry, { includePartTags = true, dictionary = activeDictionary() } = {}) {
  return entryEffectiveTags(entry, dictionary)
    .map((tag, index) => ({ tag, index }))
    .filter(({ tag }) => includePartTags || !tagIsPart(tag, dictionary));
}

function renderChips(entry, limit = 4, highlight = false, fuzzyEnabled = false, clickable = false, { includePartTags = true } = {}) {
  const tags = entryListTagItems(entry, { includePartTags });
  const hasHiddenTags = tags.length > limit;
  const visibleLimit = hasHiddenTags ? Math.max(1, limit - 1) : limit;
  const chips = tags
    .slice(0, visibleLimit)
    .map(({ tag, index }) => {
      const identity = entryListTagDisplayIdentity(tag);
      const text = tagIdentityText(identity);
      const classes = ["chip", tagIsPart(tag) ? "part-chip" : "", tagIsRedHighlighted(tag) ? "highlight-tag" : ""].filter(Boolean).join(" ");
      const tagAttributes = clickable
        ? ` data-entry-tag-index="${index}" data-entry-tag-value="${escapeHtml(tag)}"`
        : "";
      const tooltipHtml = renderEntryListTagTooltipHtml(tag, classes);
      const tooltipAttributes = ` data-app-tooltip="always" data-app-tooltip-wrap="true" data-app-tooltip-variant="tag-info" data-app-tooltip-html="${escapeHtml(tooltipHtml)}" aria-label="${escapeHtml(text)}"`;
      const contentHtml = `${highlight ? highlightSearchText(identity.label, fuzzyEnabled) : escapeHtml(identity.label)}${identity.rawLabel
        ? `<small class="tag-identity-raw">${escapeHtml(identity.rawLabel)}</small>`
        : ""}`;
      return `<span class="${classes}"${tagAttributes}${tooltipAttributes}><span class="chip-label">${contentHtml}</span></span>`;
    })
    .join("");
  const hiddenTagTitle = hasHiddenTags
    ? tags.slice(visibleLimit).map(({ tag }) => tagIdentityText(entryListTagDisplayIdentity(tag))).join(", ")
    : "";
  const hiddenTagTooltipHtml = hasHiddenTags
    ? `<span class="app-tooltip-chip-list">${tags.slice(visibleLimit).map(({ tag }) => {
      const classes = ["chip", tagIsPart(tag) ? "part-chip" : "", tagIsRedHighlighted(tag) ? "highlight-tag" : ""].filter(Boolean).join(" ");
      return `<span class="${classes}">${tagIdentityHtml(entryListTagDisplayIdentity(tag))}</span>`;
    }).join("")}</span>`
    : "";
  const ellipsisChip = hasHiddenTags
    ? `<span class="chip ellipsis-chip" data-app-tooltip="always" data-app-tooltip-wrap="true" data-app-tooltip-variant="chip-list" data-app-tooltip-html="${escapeHtml(hiddenTagTooltipHtml)}" tabindex="0" aria-label="${escapeHtml(hiddenTagTitle)}">...</span>`
    : "";
  return `${chips}${ellipsisChip}`;
}

function renderEntryListTagTooltipHtml(tag, chipClasses) {
  const raw = String(tag || "");
  const replacement = displayTag(raw);
  const rows = [
    renderTagTooltipRow(t("tagTooltipRawTag"), raw, chipClasses),
  ];
  if (replacement !== raw) {
    rows.push(renderTagTooltipRow(t("tagTooltipDisplayReplacement"), replacement, chipClasses));
  }
  return `<span class="app-tooltip-tag-info">${rows.join("")}</span>`;
}

function renderTagTooltipRow(label, value, chipClasses) {
  return `
    <span class="tag-tooltip-row">
      <span class="tag-tooltip-label">${escapeHtml(label)}</span>
      <span class="${chipClasses}">${escapeHtml(value)}</span>
    </span>
  `;
}

function morphologyFunctionConfig(dictionary = activeDictionary()) {
  return morphologyModel.normalizeMorphologyFunctions(dictionary?.morphology?.functions);
}

function renderAnalysis(dictionary = activeDictionary()) {
  const focusedTab = elements.analysisPanel.contains(document.activeElement) ? document.activeElement.id : "";
  const headerFocus = captureFocusKey(elements.analysisHeaderTools);
  const switchScroll = elements.analysisHeaderTools.querySelector(".view-header-scroll")?.scrollLeft || 0;
  try {
    renderAnalysisContent(dictionary);
  } finally {
    const switchScroller = elements.analysisHeaderTools.querySelector(".view-header-scroll");
    if (switchScroller) {
      switchScroller.scrollLeft = switchScroll;
      revealCheckedSegment(switchScroller);
      updateEdgeFade(switchScroller);
    }
    syncEdgeFades();
    // Async query completion and tab switches both replace the navigation DOM.
    synchronizePageTabs(elements.analysisPanel, focusedTab);
    restoreFocusKey(elements.analysisHeaderTools, headerFocus);
    liquidGlassOpticalEngine?.syncMappedSurfaces();
  }
}

// Views that replace their controls on render keep focus on the control with the same key.
function captureFocusKey(root) {
  return root.contains(document.activeElement) ? document.activeElement.dataset.focusKey || "" : "";
}

function restoreFocusKey(root, key) {
  if (key) root.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

function renderAnalysisContent(dictionary) {
  disconnectMasonryLayoutsWithin(elements.analysisPanel);
  if (!dictionary) {
    elements.analysisPanel.innerHTML = "";
    elements.analysisHeaderTools.innerHTML = "";
    return;
  }

  analysisFilterRegistry.clear();
  analysisFilterCounter = 0;
  const page = activeAnalysisPage();
  elements.analysisHeaderTools.innerHTML = analysisHeaderToolsHtml(page);
  const subpage = activeAnalysisSubpage(page);
  const view = analysisQueryView(page, subpage);
  const queryState = analysisQueryStateFor(view.query, dictionary);
  elements.analysisPanel.innerHTML = view.render(queryState, subpage);
  setupAnalysisMasonryLayouts();
  if (queryState.status === "idle") {
    void loadAnalysisQuery(view.query, dictionary);
  }
}

// The analysis pages differ only in the request they send, the cache key and
// the page that shows the result; everything else is shared.
function analysisDictionaryQueryKey(dictionary) {
  return stableJson({ dictionaryId: dictionary.id, updatedAt: dictionary.updatedAt });
}

function analysisFeatureSummaryBody(type) {
  return { source: { type, version: 1, options: {} }, responseMode: "summary" };
}

const ANALYSIS_QUERIES = {
  overview: {
    endpoint: "query",
    body: () => ({ widgets: ANALYSIS_OVERVIEW_QUERY_WIDGETS }),
    key: analysisDictionaryQueryKey,
  },
  tags: {
    endpoint: "query",
    body: () => ({ widgets: ANALYSIS_TAG_QUERY_WIDGETS }),
    key: analysisDictionaryQueryKey,
  },
  orthography: {
    endpoint: "query",
    body: () => ({ widgets: ANALYSIS_ORTHOGRAPHY_QUERY_WIDGETS }),
    key: analysisDictionaryQueryKey,
  },
  rootFamilies: {
    endpoint: "query",
    body: () => ({ widgets: [{ id: "families", type: "rootFamilyRanking" }] }),
    key: analysisDictionaryQueryKey,
  },
  activity: {
    endpoint: "query",
    body: () => ({ widgets: [{ id: "activity", type: "activityDistribution" }] }),
    key: analysisDictionaryQueryKey,
  },
  morphology: {
    endpoint: "features/query",
    body: () => analysisFeatureSummaryBody("morphologyAnalysis"),
    key: analysisDictionaryQueryKey,
  },
  ipaDistribution: {
    endpoint: "features/query",
    body: () => analysisFeatureSummaryBody("ipaDistribution"),
    // Only these settings change the distribution.
    key: (dictionary) => {
      const { syllable } = dictionarySettings(dictionary).ipa;
      return stableJson({
        dictionaryId: dictionary.id,
        updatedAt: dictionary.updatedAt,
        phonemeUnits: ipaModel.phonemeUnits(syllable),
        separator: syllable.separator,
      });
    },
  },
  ipaCompare: {
    endpoint: "features/query",
    body: () => analysisFeatureSummaryBody("ipaAutoCompare"),
    key: (dictionary) => stableJson({
      dictionaryId: dictionary.id,
      updatedAt: dictionary.updatedAt,
      ipaSettings: dictionarySettings(dictionary).ipa,
    }),
  },
};

const analysisQueryStates = new Map(Object.keys(ANALYSIS_QUERIES).map((name) => [name, {
  key: "",
  status: "idle",
  response: null,
  error: null,
  requestId: 0,
}]));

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

function analysisQueryStateFor(name, dictionary) {
  const stored = analysisQueryStates.get(name);
  const key = ANALYSIS_QUERIES[name].key(dictionary);
  if (stored.key !== key) {
    return { key, status: "idle", response: null, error: null, requestId: stored.requestId };
  }
  return stored;
}

async function loadAnalysisQuery(name, dictionary, { force = false } = {}) {
  if (!dictionary?.id) {
    return;
  }
  const query = ANALYSIS_QUERIES[name];
  const key = query.key(dictionary);
  const current = analysisQueryStates.get(name);
  if (!force && current.key === key && ["loading", "ready"].includes(current.status)) {
    return;
  }
  const requestId = current.requestId + 1;
  analysisQueryStates.set(name, { key, status: "loading", response: null, error: null, requestId });
  // A newer request or a changed key makes this response stale.
  const isCurrent = () => {
    const latest = analysisQueryStates.get(name);
    return latest.requestId === requestId && latest.key === key;
  };
  try {
    const response = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/analysis/${query.endpoint}`, {
      method: "POST",
      body: JSON.stringify(query.body()),
    });
    if (!isCurrent()) {
      return;
    }
    analysisQueryStates.set(name, { key, status: "ready", response, error: null, requestId });
  } catch (error) {
    if (!isCurrent()) {
      return;
    }
    analysisQueryStates.set(name, { key, status: "error", response: null, error, requestId });
    console.error(error);
  }
  if (name === "morphology" && state.activeView === "morphology-tables" && activeDictionary()?.id === dictionary.id) {
    renderMorphologyTemplateDerived(activeDictionary());
  }
  const page = activeAnalysisPage();
  if (
    state.activeView === "analysis"
    && analysisQueryView(page, activeAnalysisSubpage(page)).query === name
    && activeDictionary()?.id === dictionary.id
  ) {
    renderAnalysis(activeDictionary());
  }
}

function renderAnalysisIpaCompareQueryPage(queryState) {
  let body = "";
  if (queryState.status === "ready") {
    body = `<section class="analysis-detail-grid">${analysisCard(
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
      row.action || directEntryAction(row.rootId),
    ]);
    body = `<section class="analysis-detail-grid">${analysisCard(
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

function renderQuality(dictionary = activeDictionary()) {
  const focusKey = captureFocusKey(elements.qualityView);
  disconnectMasonryLayoutsWithin(elements.qualityPanel);
  if (!dictionary) {
    elements.qualityPanel.innerHTML = "";
    elements.qualityHeaderTools.innerHTML = "";
    syncEdgeFades();
    liquidGlassOpticalEngine?.syncMappedSurfaces();
    return;
  }

  analysisFilterRegistry.clear();
  analysisFilterCounter = 0;
  const subpage = activeQualitySubpage();
  void loadQualitySummary(dictionary);
  void loadCorpusQualitySummary(dictionary);
  if (isCorpusQualitySubpage(subpage)) {
    void loadCorpusQualityWindow(dictionary, subpage);
  } else {
    void loadQualityIssueWindow(dictionary, subpage);
  }
  const summary = qualitySummaryState.status === "ready" ? qualitySummaryState.response.summary : null;
  elements.qualityHeaderTools.innerHTML = qualityHeaderToolsHtml(subpage, summary);
  elements.qualityPanel.innerHTML = renderQualityPage(subpage, summary);
  syncEdgeFades();
  restoreFocusKey(elements.qualityView, focusKey);
  setupQualityMasonryLayouts();
  liquidGlassOpticalEngine?.syncMappedSurfaces();
}

// Quality results are server sessions keyed by dictionary generation; the UI
// language only changes how codes and params are rendered.
function qualityResultKey(dictionary) {
  return stableJson({
    dictionaryId: dictionary.id,
    updatedAt: dictionary.updatedAt || "",
  });
}

function qualityQueryPath(dictionary, action = "query") {
  return `/api/dictionaries/${encodeURIComponent(dictionary.id)}/quality/${action}`;
}

function rerenderQualityIfVisible(dictionary) {
  if (state.activeView === "quality" && activeDictionary()?.id === dictionary.id) {
    renderQuality(activeDictionary());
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
      body: JSON.stringify({ source: QUALITY_SOURCE, responseMode: "summary" }),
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
  return stableJson({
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
        source: QUALITY_SOURCE,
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

function handleSelectionKeydown(event) {
  const item = event.target.closest('[role="tab"], [role="radio"]');
  const group = item?.closest('[role="tablist"], [role="radiogroup"]');
  const radio = item?.getAttribute("role") === "radio";
  const key = radio && event.key === "ArrowDown" ? "ArrowRight"
    : radio && event.key === "ArrowUp" ? "ArrowLeft" : event.key;
  if (!group || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
  const items = [...group.querySelectorAll('[role="tab"], [role="radio"]')]
    .filter((node) => !node.disabled && node.getAttribute("aria-disabled") !== "true");
  const index = items.indexOf(item);
  if (index < 0) return;
  event.preventDefault();
  const next = key === "Home" ? 0 : key === "End" ? items.length - 1
    : (index + (key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
  items.forEach((node, i) => { node.tabIndex = i === next ? 0 : -1; });
  items[next].focus();
  if (item.getAttribute("role") === "radio") items[next].click();
}
document.addEventListener("keydown", handleSelectionKeydown);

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
  rememberProcessScroll();
  const qualityViewState = activeQualityViewState();
  qualityViewState.subpage = subpage;
  qualityViewState.subpageBySource[qualitySource(subpage)] = subpage;
  renderQuality(activeDictionary());
  restoreProcessScroll();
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

function analysisQueryFilterAction(action, titleDescriptor, options = {}) {
  if (action?.type !== "entryFilter") {
    return null;
  }
  return entryFilterAction(titleDescriptor, action.filter, {
    resultCount: action.resultCount,
    variants: options.variants || [],
  });
}

function analysisCoverageFieldMeta(field) {
  const fields = {
    definition: {
      label: aText("释义", "Definitions"),
      presentTitleDescriptor: activeFilterTitleDescriptor("activeFilterHasDefinitions"),
      missingTitleDescriptor: activeFilterTitleDescriptor("activeFilterNoDefinitions"),
    },
    example: {
      label: aText("例句", "Examples"),
      presentTitleDescriptor: activeFilterTitleDescriptor("activeFilterHasExamples"),
      missingTitleDescriptor: activeFilterTitleDescriptor("activeFilterNoExamples"),
    },
    entryNote: {
      label: aText("备注", "Notes"),
      presentTitleDescriptor: activeFilterTitleDescriptor("activeFilterHasNotes"),
      missingTitleDescriptor: activeFilterTitleDescriptor("activeFilterNoNotes"),
    },
    source: {
      label: aText("来源", "Sources"),
      presentTitleDescriptor: activeFilterTitleDescriptor("activeFilterHasSources"),
      missingTitleDescriptor: activeFilterTitleDescriptor("activeFilterNoSources"),
    },
    ipa: {
      label: "IPA",
      presentTitleDescriptor: activeFilterTitleDescriptor("activeFilterHasIpa"),
      missingTitleDescriptor: activeFilterTitleDescriptor("activeFilterNoIpa"),
    },
  };
  return fields[field] || {
    label: field,
    presentTitleDescriptor: activeFilterTitleDescriptor("activeFilterMode"),
    missingTitleDescriptor: activeFilterTitleDescriptor("activeFilterMode"),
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
    activeFilterValueTitleDescriptor("activeFilterPartOfSpeech", "", { valueKey: "noPart" }),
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
    analysisQueryFilterAction(partWidget.multiPartAction, activeFilterTitleDescriptor("activeFilterMultiPartEntries")),
  ];
}

function renderAnalysisOverviewQuery(response) {
  const { widgets } = response;
  const { lexicon } = widgets;
  const { entryCount, rootEntryCount, derivedEntryCount, multiSourceEntryCount, isolatedRootEntryCount } = lexicon;
  const rootAction = analysisQueryFilterAction(
    lexicon.rootAction,
    activeFilterTitleDescriptor("activeFilterRoots"),
    {
      variants: lexicon.derivedAction ? [{
        titleDescriptor: activeFilterTitleDescriptor("activeFilterDerivedEntries"),
        filter: lexicon.derivedAction.filter,
        resultCount: lexicon.derivedAction.resultCount,
      }] : [],
    },
  );
  const derivedAction = analysisQueryFilterAction(
    lexicon.derivedAction,
    activeFilterTitleDescriptor("activeFilterDerivedEntries"),
    {
      variants: lexicon.rootAction ? [{
        titleDescriptor: activeFilterTitleDescriptor("activeFilterRoots"),
        filter: lexicon.rootAction.filter,
        resultCount: lexicon.rootAction.resultCount,
      }] : [],
    },
  );
  const isolatedRootAction = analysisQueryFilterAction(
    lexicon.isolatedRootAction,
    activeFilterTitleDescriptor("activeFilterIsolatedRoots"),
  );
  const multiSourceAction = analysisQueryFilterAction(
    lexicon.multiSourceAction,
    activeFilterTitleDescriptor("activeFilterMultiSourceEntries"),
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
    .filter((row) => row.part !== NO_PART_FILTER_VALUE)
    .map((row) => {
      const identity = activeTagDisplayIdentity(row.part);
      return {
        label: identity.label,
        secondaryLabel: identity.rawLabel,
        value: row.entryCount,
        action: analysisQueryFilterAction(
          row.action,
          activeFilterValueTitleDescriptor("activeFilterPartOfSpeech", row.part, { valueType: "tag" }),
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
        activeFilterValueTitleDescriptor("activeFilterCreatedDate", row.day),
      ),
    ]),
    updated: activityWidget.updated.map((row) => [
      row.day,
      row.entryCount,
      analysisQueryFilterAction(
        row.action,
        activeFilterValueTitleDescriptor("activeFilterUpdatedDate", row.day),
      ),
    ]),
  };
  const rootRatio = entryCount ? rootEntryCount / entryCount : 0;
  const derivedRatio = entryCount ? derivedEntryCount / entryCount : 0;
  const isolatedRootRatio = rootEntryCount ? isolatedRootEntryCount / rootEntryCount : 0;
  const multiSourceRatio = derivedEntryCount ? multiSourceEntryCount / derivedEntryCount : 0;
  return `
    <section class="analysis-grid analysis-overview-grid">
      ${analysisCard(aText("词汇构成", "Lexicon Composition"), `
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
      ${analysisCard(aText("资料覆盖", "Data Coverage"), analysisCoverageList(coverage))}
      ${analysisCard(aText("词性分布", "Part-of-Speech Distribution"), `
        ${analysisFactList(analysisPartTypeFactRows(partWidget))}
        ${analysisBarList(parts, { empty: aText("暂无词性标签", "No part-of-speech tags yet") })}
        ${analysisFactList(analysisNoPartFactRows(partWidget))}
      `, { destinationPage: "entries", destinationSubpage: "tags" })}
      ${analysisCard(aText("编辑活动", "Editing Activity"), `
        ${analysisActivityList(activity)}
      `, { destinationPage: "activity", destinationSubpage: "updated" })}
    </section>
  `;
}

function analysisTagPageRows(response) {
  const { widgets } = response;
  const parts = widgets.parts.rows
    .filter((row) => row.part !== NO_PART_FILTER_VALUE)
    .map((row) => {
      const identity = activeTagDisplayIdentity(row.part);
      return {
        label: identity.label,
        secondaryLabel: identity.rawLabel,
        value: row.entryCount,
        tag: row.part,
        action: analysisQueryFilterAction(
          row.action,
          activeFilterValueTitleDescriptor(
            "activeFilterPartOfSpeech",
            row.part,
            { valueType: "tag" },
          ),
        ),
      };
    });
  const tags = widgets.tags.rows.map((row) => {
    const identity = activeTagDisplayIdentity(row.tag);
    return {
      label: identity.label,
      secondaryLabel: identity.rawLabel,
      value: row.entryCount,
      tag: row.tag,
      action: analysisQueryFilterAction(
        row.action,
        activeFilterValueTitleDescriptor("tags", row.tag, { valueType: "tag" }),
      ),
    };
  });
  return { parts, tags };
}

function analysisTagSetTitleDescriptor(tags) {
  return activeFilterTitleDescriptor("activeFilterFieldValue", {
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
      const identity = activeTagDisplayIdentity(tag);
      return `<span class="analysis-tag-set-chip${tagIsPart(tag) ? " is-part" : ""}">
        <span>${escapeHtml(identity.label)}</span>
        ${identity.rawLabel ? `<small>${escapeHtml(identity.rawLabel)}</small>` : ""}
      </span>`;
    }).join("");
    const { entryCount } = row;
    const action = analysisQueryFilterAction(row.action, analysisTagSetTitleDescriptor(tags));
    return `
      <button type="button" class="analysis-tag-set-row"${analysisActionAttributes(action)}>
        <span class="analysis-tag-set-label">${chips}</span>
        <span class="analysis-bar-track" aria-hidden="true"><span style="width: ${Math.max(4, (entryCount / max) * 100).toFixed(2)}%"></span></span>
        <strong>${escapeHtml(entryCount)}</strong>
      </button>
    `;
  }).join("");
  const remaining = rows.length - visibleRows.length;
  const taggedAction = analysisQueryFilterAction(
    widget.taggedAction,
    activeFilterTitleDescriptor("activeFilterHasTags"),
  );
  const untaggedAction = analysisQueryFilterAction(
    widget.untaggedAction,
    activeFilterTitleDescriptor("activeFilterNoTags"),
  );
  const multiTagAction = analysisQueryFilterAction(
    widget.multiTagAction,
    activeFilterTitleDescriptor("activeFilterMultiTagEntries"),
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
      const identity = activeTagDisplayIdentity(part);
      return `<span class="analysis-tag-set-chip is-part">
        <span>${escapeHtml(identity.label)}</span>
        ${identity.rawLabel ? `<small>${escapeHtml(identity.rawLabel)}</small>` : ""}
      </span>`;
    }).join("");
    const action = analysisQueryFilterAction(row.action, activeFilterTitleDescriptor("activeFilterFieldValue", {
      labelKey: "activeFilterPartCombination",
      valueType: "tagList",
      values: row.parts,
    }));
    return `
      <button type="button" class="analysis-tag-set-row"${analysisActionAttributes(action)}>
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
      ${analysisCard(aText("词性分布", "Part-of-Speech Distribution"), `
        ${analysisFactList(analysisPartTypeFactRows(partWidget))}
        ${analysisBarList(rows.parts, { empty: aText("暂无词性标签", "No part-of-speech tags yet") })}
        ${analysisFactList([...analysisNoPartFactRows(partWidget), analysisMultiPartFactRow(partWidget)])}
      `)}
      ${analysisCard(
        aText("词性组合", "Part-of-Speech Combinations"),
        analysisPartSetList(partSetWidget, queryState.key),
        { className: "analysis-tag-set-card" },
      )}
      ${analysisCard(aText("其他标签分布", "Other Tag Distribution"), analysisBarList(rows.tags, { empty: aText("暂无其他标签", "No other tags yet") }))}
      ${analysisCard(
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
      activeFilterValueTitleDescriptor(labelKey, label),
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
    ${analysisCard(aText("词长分布", "Word Length Distribution"), analysisBarList(
      analysisOrthographyRows(widget.wordLengths, "activeFilterWordLength"),
      { empty: aText("暂无词形", "No lemmas yet") },
    ))}
    ${analysisCard(aText("首字母分布", "Initial Letter Distribution"), analysisBarList(
      analysisOrthographyRows(widget.initials, "activeFilterInitialLetter"),
      { empty: aText("暂无词形", "No lemmas yet") },
    ))}
    ${analysisCard(aText("正写法字符频率（次数 / 词条）", "Orthographic Character Frequency (Occurrences / Entries)"), analysisBarList(
      analysisOrthographyRows(widget.characters, "activeFilterOrthographicCharacter", { frequency: true }),
      { empty: aText("暂无词形", "No lemmas yet") },
    ))}
    ${analysisCard(aText("正写法双字符频率（次数 / 词条）", "Orthographic Bigram Frequency (Occurrences / Entries)"), analysisBarList(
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
    const titleDescriptor = activeFilterValueTitleDescriptor(labelKey, value);
    const action = featureResultActiveFilterAction(response?.source, [{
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
      ${analysisCard(aText("IPA 音位频率（次数 / 词条）", "IPA Unit Frequency (Occurrences / Entries)"), analysisBarList(ipaDistributionRows(response, "units", "unit", "activeFilterIpaUnit"), { empty: aText("暂无 IPA", "No IPA yet") }))}
      ${analysisCard(aText("IPA 首音分布", "IPA Initial Distribution"), analysisBarList(ipaDistributionRows(response, "initials", "initial", "activeFilterIpaInitial"), { empty: aText("暂无 IPA", "No IPA yet") }))}
      ${analysisCard(aText("IPA 尾音分布", "IPA Final Distribution"), analysisBarList(ipaDistributionRows(response, "finals", "final", "activeFilterIpaFinal"), { empty: aText("暂无 IPA", "No IPA yet") }))}
    </section>`;
  }
  const { dictionaryEntryCount, ipaEntryCount } = response.summary;
  const noIpaEntryCount = dictionaryEntryCount - ipaEntryCount;
  const ipaCoverage = dictionaryEntryCount ? ipaEntryCount / dictionaryEntryCount : 0;
  return `<section class="analysis-detail-grid">
    ${analysisCard(aText("音节数分布", "Syllable Count Distribution"), analysisBarList(ipaDistributionRows(response, "syllableCounts", "syllableCount", "activeFilterSyllableCount"), { empty: aText("暂无 IPA", "No IPA yet") }))}
    ${analysisCard(aText("IPA 覆盖", "IPA Coverage"), analysisCoverageList([[
      "IPA",
      ipaCoverage,
      binaryPresenceFilterAction(
        activeFilterTitleDescriptor("activeFilterHasIpa"),
        "ipa",
        ipaEntryCount,
        activeFilterTitleDescriptor("activeFilterNoIpa"),
        noIpaEntryCount,
      ),
      `${ipaEntryCount}/${dictionaryEntryCount}`,
    ]]))}
  </section>`;
}

function morphologyFeatureVariant(category, value, titleDescriptor, resultCount, scope = "") {
  return {
    key: `${category}:${value}:${scope}`,
    category,
    value,
    scope,
    titleDescriptor,
    resultCount,
  };
}

function morphologyScopeTitleDescriptor(scope, value) {
  const labelKeys = {
    any: "activeFilterMorphologyOverrideTable",
    active: "activeFilterMorphologyActiveOverrideTable",
    inactive: "activeFilterMorphologyInactiveOverrideTable",
  };
  return activeFilterValueTitleDescriptor(labelKeys[scope], value);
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
      const variant = morphologyFeatureVariant(
        "overrideTable",
        tableId,
        morphologyScopeTitleDescriptor(scope, baseLabel),
        resultCount,
        scope,
      );
      return [
        `${baseLabel} · ${scopeLabel}`,
        resultCount,
        featureResultActiveFilterAction(response.source, [variant], "overrideTable", tableId, scope),
      ];
    });
  });
}

function renderAnalysisMorphologyQuery(response, subpage) {
  const { summary } = response;
  if (subpage === "overrides") {
    const { overrides } = summary;
    const overrideVariants = [
      morphologyFeatureVariant("override", "any", activeFilterTitleDescriptor("activeFilterMorphologyOverrides"), overrides.entryCount),
      morphologyFeatureVariant("override", "active", activeFilterTitleDescriptor("activeFilterMorphologyActiveOverrides"), overrides.activeEntryCount),
      morphologyFeatureVariant("override", "inactive", activeFilterTitleDescriptor("activeFilterMorphologyInactiveOverrides"), overrides.inactiveEntryCount),
    ];
    const overrideAction = (value) => featureResultActiveFilterAction(
      response.source,
      overrideVariants,
      "override",
      value,
    );
    const topEntries = overrides.topEntries.map((row) => [
      row.lemma || aText("无词形", "No lemma"),
      row.storedCellCount,
      directEntryAction(row.entryId),
    ]);
    return `<section class="analysis-detail-grid">
      ${analysisCard(aText("覆写总览", "Override Overview"), analysisFactList([
        [aText("有覆写的词条", "Entries with overrides"), overrides.entryCount, overrideAction("any")],
        [aText("已保存单元格", "Stored cells"), overrides.storedCellCount],
        [aText("有活跃覆写的词条", "Entries with active overrides"), overrides.activeEntryCount, overrideAction("active")],
        [aText("活跃覆写单元格", "Active override cells"), overrides.activeCellCount],
        [aText("有休眠覆写的词条", "Entries with dormant overrides"), overrides.inactiveEntryCount, overrideAction("inactive")],
        [aText("休眠覆写单元格", "Dormant override cells"), overrides.inactiveCellCount],
      ]))}
      ${analysisCard(aText("覆写词条（按单元格数）", "Override Entries by Stored Cells"), analysisBarList(topEntries, { empty: aText("暂无已保存覆写", "No stored overrides") }))}
      ${analysisCard(aText("覆写词条（按表格）", "Override Entries by Table"), analysisBarList(
        morphologyOverrideBreakdownRows(response, summary.overrideTables),
        { empty: aText("暂无表格覆写", "No table overrides") },
      ))}
    </section>`;
  }

  const total = summary.inputEntryCount;
  const assigned = summary.assignment.assignedEntryCount;
  const unassigned = summary.assignment.unassignedEntryCount;
  const assignmentVariants = [
    morphologyFeatureVariant("assignment", "assigned", activeFilterTitleDescriptor("activeFilterMorphologyAssigned"), assigned),
    morphologyFeatureVariant("assignment", "unassigned", activeFilterTitleDescriptor("activeFilterMorphologyUnassigned"), unassigned),
  ];
  const modeDescriptors = {
    auto: activeFilterTitleDescriptor("activeFilterMorphologyAuto"),
    manual: activeFilterTitleDescriptor("activeFilterMorphologyManual"),
  };
  const modeVariants = summary.modes.map((row) => morphologyFeatureVariant(
    "mode",
    row.mode,
    modeDescriptors[row.mode],
    row.entryCount,
  ));
  const tableRows = summary.tables.map((row) => {
    const label = row.title || aText("未命名表格", "Untitled table");
    const variant = morphologyFeatureVariant(
      "table",
      row.tableId,
      activeFilterValueTitleDescriptor("activeFilterMorphologyTable", label),
      row.assignedEntryCount,
    );
    return {
      label,
      value: row.assignedEntryCount,
      action: featureResultActiveFilterAction(response.source, [variant], "table", row.tableId),
      templateTableId: row.tableId,
    };
  });
  return `<section class="analysis-detail-grid">
    ${analysisCard(aText("模板分配", "Template Assignment"), analysisCoverageList([
      [
        aText("已分配形态表", "Assigned to a morphology table"),
        total ? assigned / total : 0,
        featureResultActiveFilterAction(response.source, assignmentVariants, "assignment", "assigned"),
        `${assigned}/${total}`,
      ],
      [
        aText("未分配形态表", "No morphology table assigned"),
        total ? unassigned / total : 0,
        featureResultActiveFilterAction(response.source, assignmentVariants, "assignment", "unassigned"),
        `${unassigned}/${total}`,
      ],
    ]))}
    ${analysisCard(aText("分配模式", "Assignment Mode"), analysisFactList(summary.modes.map((row) => [
      row.mode === "manual" ? aText("手动", "Manual") : aText("自动", "Automatic"),
      row.entryCount,
      featureResultActiveFilterAction(response.source, modeVariants, "mode", row.mode),
    ])))}
    ${analysisCard(aText("形态表使用", "Morphology Table Usage"), analysisBarList(tableRows, { empty: aText("暂无形态表格", "No morphology tables") }))}
  </section>`;
}

function renderAnalysisActivityQuery(response, subpage) {
  const { activity } = response.widgets;
  const rowsForField = (rows, field) => rows.map((row) => [
    row.day,
    row.entryCount,
    analysisQueryFilterAction(
      row.action,
      activeFilterValueTitleDescriptor(
        field === "created" ? "activeFilterCreatedDate" : "activeFilterUpdatedDate",
        row.day,
      ),
    ),
  ]);
  if (subpage === "created") {
    return `<section class="analysis-detail-grid">${analysisCard(aText("新增词条（按日期）", "Entries by Creation Date"), analysisBarList(rowsForField(activity.created, "created"), { empty: aText("暂无创建记录", "No creation records") }))}</section>`;
  }
  return `<section class="analysis-detail-grid">${analysisCard(aText("编辑词条（按日期）", "Entries by Update Date"), analysisBarList(rowsForField(activity.updated, "updated"), { empty: aText("暂无编辑记录", "No edit records") }))}</section>`;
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
  const key = stableJson({ result: qualityResultKey(dictionary), subpage });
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
        <button type="button" data-corpus-quality-item="${escapeHtml(item.id)}">${escapeHtml(corpusItemLabel(item))}</button>
        ${issues.map((issue) => {
          const { title, detail } = qualityIssueText(issue);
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
    return `<section class="analysis-detail-grid">${analysisCard(qualitySubpageLabel(subpage), renderCorpusQualityWindow())}</section>`;
  }
  if (qualitySummaryState.status === "error") {
    return qualityErrorState(aText("无法加载质量检查", "Could not load quality checks"));
  }
  // The entry-list action belongs to the list it filters, so it sits in the card header and the
  // header switch stays put when the corpus part, which has no such action, is shown.
  const attrs = analysisActionAttributes(summary ? qualityFilterAction(summary, subpage) : null);
  const actions = `<span class="quality-entry-actions"><button class="secondary-button" data-control-tone="neutral" type="button" data-focus-key="view-entries"${attrs} ${attrs ? "" : "disabled"}>${escapeHtml(t("viewQualityEntries"))}</button><button class="info-button" type="button" data-control-tone="neutral" data-action="quality-filter-info" data-focus-key="filter-info" data-app-tooltip="always" aria-label="${escapeHtml(t("qualityFilterInfo"))}">i</button></span>`;
  return `<section class="analysis-detail-grid">${analysisCard(qualitySubpageLabel(subpage), renderQualityIssueWindow(), { actions })}</section>`;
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
    const { title, detail } = qualityIssueText(issue);
    const tags = issue.params.forms || (issue.code === "tag_too_long" ? [issue.params.tag] : null);
    return `
    <li class="analysis-issue ${escapeHtml(issue.severity)}"${entry ? ` data-entry-id="${escapeHtml(entry.id)}"` : ""}>
      <span>${escapeHtml(issue.severity)}</span>
      <div>
        ${entry ? `<button type="button" data-entry-id="${escapeHtml(entry.id)}">${escapeHtml(entry.lemma || aText("无词形", "No lemma"))}</button>` : ""}
        <strong>${escapeHtml(title)}</strong>
        ${detail ? `<small>${escapeHtml(detail)}</small>` : ""}
      </div>
      ${tags ? tagManagerLinkHtml(tags, "quality-tag-link") : ""}
    </li>
  `;
  }).join("")}</ul>`;
}

function qualityIssueText(issue) {
  const titles = {
    gloss_unparsed: ["Gloss 无法完整解析", "Gloss not fully readable"],
    gloss_incomplete: ["Gloss 不完整", "Incomplete gloss"],
    gloss_alignment_mismatch: ["Gloss 对齐数量不一致", "Gloss alignment mismatch"],
    gloss_unknown_command: ["Gloss 中有未识别的命令，已跳过", "Unrecognized commands skipped in gloss"],
    duplicate_lemma: ["重复词形", "Duplicate lemma"],
    near_duplicate_tags: ["近似标签可能不一致", "Near-duplicate tags"],
    display_label_conflict: ["标签显示相同", "Tags shown alike"],
    missing_lemma: ["缺少词形", "Missing lemma"],
    missing_tags: ["缺少标签", "Missing tags"],
    missing_definition: ["缺少释义", "Missing definition"],
    missing_ipa: ["缺少 IPA", "Missing IPA"],
    multiple_primary_stress: ["多个主重音", "Multiple primary stresses"],
    tag_too_long: ["标签过长", "Long tag"],
    duplicate_definition_tag: ["释义标签与词条重复", "Definition tag repeats an entry tag"],
    mixed_part_of_speech_levels: ["词性层级混用", "Parts of speech on both levels"],
    missing_definition_part_of_speech: ["释义缺少词性", "Definition without part of speech"],
    source_unresolved: ["未解析来源", "Unresolved source"],
    source_cycle: ["词源循环引用", "Etymology cycle"],
  };
  const params = issue.params;
  const definitionLabel = () => `${aText("释义", "Definition")} ${params.definitionPosition + 1}`;
  const details = {
    gloss_unparsed: () => params.problems.map(glossIssueText).join("; "),
    gloss_incomplete: () => `${aText("缺少", "Missing")}: ${params.missingFields.map((key) => `\\${key}`).join(", ")}`,
    gloss_alignment_mismatch: () => `\\gla ${params.glaCount} / \\glb ${params.glbCount}`,
    gloss_unknown_command: () => params.commands.join(", "),
    duplicate_lemma: () => params.lemmas.join(", "),
    near_duplicate_tags: () => params.forms.join(", "),
    display_label_conflict: () => `${params.displayLabel}: ${params.forms.join(", ")}`,
    multiple_primary_stress: () => `${aText("主重音数量", "Primary stress count")}: ${params.primaryStressCount}`,
    tag_too_long: () => params.tag,
    duplicate_definition_tag: () => `${definitionLabel()}: ${params.tag}`,
    mixed_part_of_speech_levels: () => `${definitionLabel()}: ${params.part}`,
    missing_definition_part_of_speech: definitionLabel,
    source_unresolved: () => params.sourceText,
    source_cycle: () => params.cycleLemmas.join(" → "),
  };
  return {
    title: aText(...titles[issue.code]),
    detail: details[issue.code]?.() || "",
  };
}

function qualitySubpageSelector(subpage) {
  if (QUALITY_SEVERITY_SUBPAGES.includes(subpage)) {
    return { group: "severity", value: subpage };
  }
  if (QUALITY_MODULE_SUBPAGES.includes(subpage)) {
    return { group: "module", value: subpage };
  }
  return { group: "all" };
}

function qualitySubpageLabel(subpage) {
  const labels = Object.fromEntries(qualitySubpageGroups().flatMap((group) => group.subpages));
  return labels[subpage];
}

// Unique affected entries, including members of global issues.
function qualitySelectorEntryCount(summary, group, value) {
  if (group === "all") {
    return summary.affectedEntryCount;
  }
  const rows = group === "severity" ? summary.severities : summary.modules;
  return rows.find((row) => row.key === value).entryCount;
}

function qualitySubpageEntryCount(summary, subpage) {
  const selector = qualitySubpageSelector(subpage);
  return qualitySelectorEntryCount(summary, selector.group, selector.value);
}

// The entry list consumes the same server session through the feature-result
// filter family; variants cycle within the subpage's priority or module group.
function qualityFilterAction(summary, subpage) {
  const keys = QUALITY_MODULE_SUBPAGES.includes(subpage)
    ? QUALITY_MODULE_SUBPAGES
    : ["issues", ...QUALITY_SEVERITY_SUBPAGES];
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
  return featureResultActiveFilterAction(QUALITY_SOURCE, variants, active.group, active.value || "");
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
  return activeFilterTitleDescriptor(keys[subpage]);
}

function qualityIssueModuleLabel(module) {
  const labels = {
    lemma: aText("词形问题", "Word-form issues"),
    tags: aText("标签问题", "Tag issues"),
    ipa: aText("IPA 问题", "IPA issues"),
    network: aText("词源网络问题", "Etymology network issues"),
    other: aText("其他问题", "Other issues"),
  };
  return labels[module];
}

function qualityIssueSeverityLabel(severity) {
  const labels = {
    high: aText("高优先度", "High priority"),
    medium: aText("中优先度", "Medium priority"),
    low: aText("低优先度", "Low priority"),
  };
  return labels[severity];
}

function analysisIpaCompareRows(response) {
  const matchTitleDescriptor = activeFilterTitleDescriptor("activeFilterAutoIpaMatches");
  const looseTitleDescriptor = activeFilterTitleDescriptor("activeFilterAutoIpaLooseMismatches");
  const strictTitleDescriptor = activeFilterTitleDescriptor("activeFilterAutoIpaStrictMismatches");
  const matchTitle = activeFilterTitleText(matchTitleDescriptor);
  const looseTitle = activeFilterTitleText(looseTitleDescriptor);
  const strictTitle = activeFilterTitleText(strictTitleDescriptor);
  const viewCounts = new Map(response.summary.views.map((row) => [row.key, row.entryCount]));
  const outcomeCounts = new Map(response.summary.outcomes.map((row) => [row.key, row.entryCount]));
  const variants = [
    { key: "match", titleDescriptor: matchTitleDescriptor, resultCount: viewCounts.get("match") },
    { key: "looseMismatch", titleDescriptor: looseTitleDescriptor, resultCount: viewCounts.get("looseMismatch") },
    { key: "strictMismatch", titleDescriptor: strictTitleDescriptor, resultCount: viewCounts.get("strictMismatch") },
  ];
  const ipaFilterAction = (category) => featureResultActiveFilterAction(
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


function analysisCard(title, body, options = {}) {
  const destination = options.destinationPage
    ? `<button type="button" class="analysis-card-navigation" data-control-tone="neutral" data-analysis-destination-page="${escapeHtml(options.destinationPage)}"${options.destinationSubpage ? ` data-analysis-destination-subpage="${escapeHtml(options.destinationSubpage)}"` : ""}><span>${escapeHtml(aText("详情", "Details"))}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg></button>`
    : "";
  const className = ["analysis-card", options.className].filter(Boolean).join(" ");
  return `<article class="${escapeHtml(className)}" data-surface="content-shell"><header class="analysis-card-header"><h3>${escapeHtml(title)}</h3>${destination}${options.actions || ""}</header>${body}</article>`;
}

function analysisOverviewPrimaryStat(value, unit) {
  return `<div class="analysis-overview-primary"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(unit)}</span></div>`;
}

function analysisCompositionStat(label, value, ratio, action, tone) {
  const attrs = analysisActionAttributes(action);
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
  const attrs = analysisActionAttributes(action);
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
    const attrs = analysisActionAttributes(action);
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
      ${tag ? tagManagerLinkHtml([tag], "analysis-tag-link") : ""}
      ${templateTableId ? `<button type="button" class="text-link-button analysis-template-link" data-morphology-template-table="${escapeHtml(templateTableId)}">${escapeHtml(aText("编辑模板", "Edit template"))}</button>` : ""}
    </div>
  `;
  }).join("")}</div>`;
}

function tagManagerLinkHtml(tags, className) {
  return `<button type="button" class="${className}" data-tag-manager-tags="${escapeHtml(JSON.stringify(tags))}" data-app-tooltip="always" aria-label="${escapeHtml(t("tagManagerViewInManager"))}"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4Z"></path><circle cx="7.5" cy="7.5" r="1"></circle></svg></button>`;
}

function analysisCoverageList(rows) {
  return `<div class="analysis-bars analysis-coverage-list">${rows.map(([label, ratio, action, note = ""]) => {
    const attrs = analysisActionAttributes(action);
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
    <div${analysisActionAttributes(action)}>
      <dt>${escapeHtml(label)}</dt>
      <dd>${escapeHtml(value)}</dd>
    </div>
  `).join("")}</dl>`;
}


function cleanIpaText(value) {
  return ipaModel.cleanIpaText(value);
}

function normalizeIpaCompare(value) {
  return ipaModel.normalizeIpaCompare(value);
}

function percentText(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`;
}

function aText(zh, en) {
  return currentLanguage === "zh" ? zh : en;
}


function entryFilterAction(titleDescriptor, filter, options = {}) {
  const available = options.available
    ?? (options.resultCount === undefined ? true : Number(options.resultCount) > 0);
  if (!available && !options.allowEmptyActive) {
    return null;
  }
  const createVariant = (variantTitleDescriptor, variantFilter, variant = {}) => {
    const search = variant.search ? entryQueryModel.normalizeEntrySearch(variant.search) : null;
    const hasResultCount = variant.resultCount !== undefined
      && Number.isFinite(Number(variant.resultCount));
    const resultCount = hasResultCount ? Math.max(0, Number(variant.resultCount)) : null;
    return {
      key: variant.key || "",
      titleDescriptor: normalizeActiveFilterTitleDescriptor(variantTitleDescriptor),
      filter: entryQueryModel.normalizeEntryFilter(variantFilter),
      searchScope: search ? { fields: search.fields, fuzzyFields: search.fuzzyFields } : null,
      initialSearchText: search?.text || "",
      initialFilterFact: hasResultCount
        ? { available: resultCount > 0, total: resultCount }
        : null,
    };
  };
  const variants = [
    createVariant(titleDescriptor, filter, {
      key: options.key,
      search: options.search,
      available,
    }),
    ...(options.variants || []).map((variant) => createVariant(
      variant.titleDescriptor,
      variant.filter,
      variant,
    )),
  ];
  return {
    type: "active-filter",
    variants,
    meta: options.meta || null,
  };
}

function binaryPresenceFilterAction(activeTitleDescriptor, field, activeCount, alternateTitleDescriptor, alternateCount) {
  return entryFilterAction(activeTitleDescriptor, {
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


function featureResultActiveFilterAction(source, variants, activeCategory, activeValue = "", activeScope = "") {
  const normalizedVariants = (variants || []).map((variant) => ({
    key: variant.key,
    titleDescriptor: normalizeActiveFilterTitleDescriptor(variant.titleDescriptor),
    resultSource: source,
    category: variant.category || variant.key,
    value: String(variant.value ?? ""),
    scope: String(variant.scope ?? ""),
    resultCount: Math.max(0, Number(variant.resultCount) || 0),
  }));
  const active = normalizedVariants.find((variant) => (
    variant.category === activeCategory
    && variant.value === String(activeValue ?? "")
    && variant.scope === String(activeScope ?? "")
  ));
  if (!active || active.resultCount <= 0) {
    return null;
  }
  return {
    type: "active-filter",
    variants: [
      active,
      ...normalizedVariants.filter((variant) => (
        variant.category !== active.category
        || variant.value !== active.value
        || variant.scope !== active.scope
      )),
    ],
    meta: {
      type: "feature-result",
      sourceType: source?.type || "",
    },
  };
}

function directEntryAction(entryId) {
  return entryId ? { type: "entry", entryId } : null;
}

function normalizeAnalysisAction(action) {
  if (!action) {
    return null;
  }
  if (typeof action === "string") {
    return directEntryAction(action);
  }
  return action;
}

function analysisActionAttributes(action) {
  const normalized = normalizeAnalysisAction(action);
  if (!normalized) {
    return "";
  }
  if (normalized.type === "entry" && normalized.entryId) {
    return ` data-entry-id="${escapeHtml(normalized.entryId)}"`;
  }
  if (normalized.type === "active-filter" && normalized.variants?.length) {
    const id = `filter-${analysisFilterCounter += 1}`;
    analysisFilterRegistry.set(id, normalized);
    return ` data-active-filter-id="${escapeHtml(id)}"`;
  }
  return "";
}

function renderDictionaryManager() {
  elements.dictionaryManagerList.innerHTML = "";

  if (!state.dictionaries.length) {
    elements.dictionaryManagerList.append(emptyState(t("noDictionary")));
    return;
  }

  state.dictionaries.forEach((dictionary) => {
    const card = document.createElement("article");
    const isActive = dictionary.id === state.activeDictionaryId;
    const isSelected = dictionary.id === state.selectedDictionaryConfigId;
    card.className = `dictionary-manager-card${isSelected ? " selected" : ""}`;
    card.innerHTML = `
      <div>
        <strong>${escapeHtml(dictionary.name)}</strong>
        <small>${escapeHtml(dictionaryManagerStatsText(dictionary))}</small>
      </div>
      <p>${escapeHtml(dictionary.description || t("noDescription"))}</p>
      <div class="card-actions">
        <button class="secondary-button" type="button" data-control-tone="neutral" data-action="config">${escapeHtml(t("config"))}</button>
        <button class="secondary-button" type="button" data-control-tone="neutral" data-action="export">${escapeHtml(t("exportJson"))}</button>
        ${isActive
          ? `<button class="primary-button current-dictionary-button" data-control-tone="accent" data-control-emphasis="solid" type="button" aria-current="true" disabled>${escapeHtml(t("current"))}</button>`
          : `<button class="secondary-button" type="button" data-control-tone="neutral" data-action="activate">${escapeHtml(t("setCurrent"))}</button>`}
      </div>
    `;
    card.querySelector('[data-action="config"]').addEventListener("click", async () => {
      if (dictionary.id === state.selectedDictionaryConfigId) {
        // Its edited form stays as it is.
        if (dictionaryFormIsDirty()) {
          return;
        }
      } else if (!(await confirmLeaveUnsavedDictionaryForm())) {
        return;
      }
      state.selectedDictionaryConfigId = dictionary.id;
      fillDictionaryForm(dictionary);
      renderDictionaryManager();
    });
    card.querySelector('[data-action="activate"]')?.addEventListener("click", async () => {
      if (!(await confirmLeaveUnsavedDictionaryForm())) {
        return;
      }
      await activateDictionary(dictionary.id);
    });
    card.querySelector('[data-action="export"]').addEventListener("click", () => exportDictionary(dictionary.id));
    elements.dictionaryManagerList.append(card);
  });
}

function fillEntryForm(entry) {
  const isEditing = Boolean(entry?.id);
  const blankEntry = {
    id: "",
    lemma: "",
    pronunciation: "",
    tags: [],
    definitions: [],
    etymology: { sources: [], description: "" },
    morphologyMode: "auto",
    morphologyTables: [],
    notes: "",
  };
  const formEntry = entry || blankEntry;

  elements.entryMode.textContent = isEditing ? t("edit") : t("new");
  elements.entryFormTitle.textContent = isEditing ? formEntry.lemma : t("entry");
  elements.deleteEntryButton.hidden = !isEditing;
  elements.entryId.value = formEntry.id || "";
  elements.lemmaInput.value = formEntry.lemma || "";
  elements.pronunciationInput.value = formEntry.pronunciation || "";
  elements.tagsInput.value = serializeTagList(arrangedTags(formEntry.tags));
  elements.notesInput.value = formEntry.notes || "";
  setSourceInputReferences(elements.sourceEntryInput, formEntry.etymology?.sources || []);
  elements.etymologyDescriptionInput.value = formEntry.etymology?.description || "";
  renderDefinitionFormList(formEntry.definitions);
  createEntryMorphologyEditor(elements.entryMorphologyControls, formEntry, fullEntryFormMorphologyPreview);
  renderFullEditDerivedEntries(formEntry);
  applyFullEntrySectionOrder();
  renderIpaKeyboard(activeDictionary());
}

function applyFullEntrySectionOrder() {
  const sections = Object.fromEntries(
    [...elements.entryForm.querySelectorAll("[data-entry-form-section]")]
      .map((section) => [section.dataset.entryFormSection, section]),
  );
  const actions = elements.entryForm.querySelector(".form-actions");
  if (!actions) {
    return;
  }
  dictionarySettings().entrySectionOrder
    .forEach((section) => actions.before(sections[section]));
}

function definitionFormStateFromCard(card) {
  return {
    id: card.dataset.definitionId || uid("def"),
    meaning: card.querySelector('[data-field="meaning"]')?.value.trim() || "",
    note: card.querySelector('[data-field="note"]')?.value.trim() || "",
    tags: parseTagListText(card.querySelector('[data-field="tags"]').value),
    examples: definitionExamplesFromCard(card),
    showExample: Boolean(card.querySelector("[data-definition-examples]")),
    showNote: Boolean(card.querySelector('[data-field="note"]')),
  };
}

function definitionFormStates(list) {
  return [...(list?.querySelectorAll(".definition-form-card") || [])].map(definitionFormStateFromCard);
}

function definitionFormValue(definition, field) {
  return String(definition?.[field] || "");
}

function definitionOptionalFieldHtml(field, labelKey, value) {
  return `
    <label>
      <span data-i18n="${escapeHtml(labelKey)}">${escapeHtml(t(labelKey))}</span>
      <textarea data-field="${field}" rows="2">${escapeHtml(value)}</textarea>
    </label>
  `;
}

function definitionOptionalActionHtml(field, labelKey) {
  return `<button class="secondary-button additive-button" data-control-tone="accent" data-control-emphasis="outline" type="button" data-action="add-definition-optional" data-optional-definition-field="${field}" data-i18n="${escapeHtml(labelKey)}">${escapeHtml(t(labelKey))}</button>`;
}

// The tags lead the meaning on one row, the way they do in the detail view.
// The number column and the placeholder stand in for visible field labels.
function definitionMeaningRowHtml(definition = {}) {
  return `
    <div class="definition-meaning-row">
      <input data-field="tags" maxlength="180" value="${escapeHtml(serializeTagList(arrangedTags(definition.tags || [])))}" data-i18n-placeholder="tagsLabel" placeholder="${escapeHtml(t("tagsLabel"))}" data-i18n-aria-label="definitionTags" aria-label="${escapeHtml(t("definitionTags"))}">
      <textarea data-field="meaning" rows="3" data-i18n-aria-label="meaning" aria-label="${escapeHtml(t("meaning"))}">${escapeHtml(definitionFormValue(definition, "meaning"))}</textarea>
    </div>
  `;
}

function definitionOptionalFieldsHtml(definition = {}) {
  const note = definitionFormValue(definition, "note");
  const showExample = Boolean((definition.examples || []).length || definition.showExample);
  const showNote = Boolean(note || definition.showNote);
  const fields = [
    showExample ? definitionExamplesHtml(definition) : "",
    showNote ? definitionOptionalFieldHtml("note", "definitionNote", note) : "",
  ].filter(Boolean);
  const actions = [
    showExample ? "" : definitionOptionalActionHtml("example", "addExample"),
    showNote ? "" : definitionOptionalActionHtml("note", "addDefinitionNote"),
  ].filter(Boolean);
  return `
    <div class="definition-optional-fields">
      ${fields.join("")}
      ${actions.length ? `<div class="definition-optional-actions">${actions.join("")}</div>` : ""}
    </div>
  `;
}

// Mirrors the detail view: a plain number column, the fields, and an icon
// remove action. Screen readers still hear "Definitions N".
function definitionFormCardHtml(definition, index, removeAction) {
  return `
    <span class="definition-number"><span class="visually-hidden" data-i18n="definitions">${escapeHtml(t("definitions"))}</span> ${index + 1}</span>
    <div class="definition-form-fields">
      ${definitionMeaningRowHtml(definition)}
      ${definitionOptionalFieldsHtml(definition)}
    </div>
    <button class="danger-ghost definition-remove-button" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-action="${removeAction}" data-app-tooltip="always" data-i18n-aria-label="removeDefinition" aria-label="${escapeHtml(t("removeDefinition"))}">
      <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"></path></svg>
    </button>
  `;
}

function definitionEditorItems(definitions) {
  return Array.isArray(definitions) && definitions.length ? definitions : [normalizeDefinition()];
}

function renderDefinitionFormList(definitions = []) {
  elements.definitionFormList.innerHTML = "";
  definitionEditorItems(definitions).forEach((definition, index) => {
    const block = document.createElement("article");
    block.className = "definition-form-card";
    block.dataset.definitionId = definition.id || uid("def");
    block.innerHTML = definitionFormCardHtml(definition, index, "remove-definition");
    elements.definitionFormList.append(block);
  });
  observeAutoHeightTextareas(elements.definitionFormList);
  updateRemoveDefinitionButtons();
}

function updateRemoveDefinitionButtons() {
  const cards = elements.definitionFormList.querySelectorAll(".definition-form-card");
  cards.forEach((card) => {
    card.querySelector('[data-action="remove-definition"]').hidden = cards.length <= 1;
  });
}

function renderDefinitionFormCardInPlace(card, fieldToShow) {
  const list = card?.parentElement;
  if (!card || !list) {
    return;
  }
  const isPartial = list.dataset.partialDefinitions === "true";
  const definition = definitionFormStateFromCard(card);
  if (fieldToShow === "example") {
    definition.showExample = true;
  } else if (fieldToShow === "note") {
    definition.showNote = true;
  }
  const index = [...list.querySelectorAll(".definition-form-card")].indexOf(card);
  card.innerHTML = definitionFormCardHtml(
    definition,
    Math.max(0, index),
    isPartial ? "remove-partial-definition" : "remove-definition",
  );
  observeAutoHeightTextareas(card);
  if (isPartial) {
    updatePartialRemoveDefinitionButtons(list);
  } else {
    updateRemoveDefinitionButtons();
  }
  card.querySelector(fieldToShow === "example" ? "[data-example-search]" : `[data-field="${fieldToShow}"]`)?.focus();
}

const { definitionHasContent } = dictionaryDataModel;

function definitionExamplesFromCard(card) {
  return [...card.querySelectorAll("[data-definition-example]")].map((row) => (
    row.dataset.itemId
      ? { itemId: row.dataset.itemId, content: row.dataset.exampleContent || "" }
      : { content: row.querySelector('[data-field="example-new"]')?.value.trim() || "" }
  )).filter((example) => example.itemId || example.content);
}

// Examples are ordered like other lists: drag the handle, or Alt+Up/Down on it.
function definitionExampleHandleHtml() {
  return `<button class="definition-example-handle" type="button" draggable="true" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" data-app-tooltip="always" data-i18n-aria-label="reorderExample" aria-label="${escapeHtml(t("reorderExample"))}">⋮⋮</button>`;
}

// The broken form of the chain that marks linked corpus items.
const UNLINK_ICON_HTML = '<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71M8 2v3M2 8h3M16 19v3M19 16h3"></path></svg>';

function linkedExampleRowHtml(example) {
  return `
    <li class="definition-example" data-definition-example data-item-id="${escapeHtml(example.itemId)}" data-example-content="${escapeHtml(example.content || "")}">
      ${definitionExampleHandleHtml()}
      <div class="definition-example-render">${renderExampleHtml(example.content || "")}</div>
      <div class="definition-example-actions">
        <button class="secondary-button" data-control-tone="neutral" type="button" data-action="open-example-item" data-i18n="openCorpusItem">${escapeHtml(t("openCorpusItem"))}</button>
        <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-action="unlink-example" data-app-tooltip="always" data-i18n-aria-label="unlinkExample" aria-label="${escapeHtml(t("unlinkExample"))}">
          ${UNLINK_ICON_HTML}
        </button>
      </div>
    </li>
  `;
}

// Text boxes marked data-auto-height grow with their content between the CSS
// min-height and max-height, then scroll inside. Wrapping depends on the width,
// so a box is fitted again whenever its width changes.
const autoHeightWidths = new WeakMap();
const autoHeightObserver = new ResizeObserver((records) => {
  records.forEach(({ target, contentRect }) => {
    if (!target.isConnected) {
      autoHeightObserver.unobserve(target);
      return;
    }
    if (autoHeightWidths.get(target) === contentRect.width) {
      return;
    }
    autoHeightWidths.set(target, contentRect.width);
    fitAutoHeight(target);
  });
});

// Fitted at once, so a box opened with long content has its height before the
// first paint; a box still hidden is fitted by the observer when it shows.
function observeAutoHeightTextareas(root) {
  root.querySelectorAll("textarea[data-auto-height]").forEach((textarea) => {
    fitAutoHeight(textarea);
    autoHeightObserver.observe(textarea);
  });
}

// Measuring needs the box at its natural height for a moment; the scroll
// positions around it are put back so the page does not jump.
function fitAutoHeight(textarea) {
  if (!textarea.clientWidth) {
    return;
  }
  const scrolled = [];
  for (let node = textarea.parentElement; node; node = node.parentElement) {
    if (node.scrollTop) {
      scrolled.push([node, node.scrollTop]);
    }
  }
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight}px`;
  scrolled.forEach(([node, top]) => {
    node.scrollTop = top;
  });
}

function newExampleRowHtml(content = "") {
  return `
    <li class="definition-example definition-example-new" data-definition-example>
      ${definitionExampleHandleHtml()}
      <textarea data-field="example-new" data-gloss-format data-auto-height rows="2" spellcheck="false" data-i18n-placeholder="newExamplePlaceholder" placeholder="${escapeHtml(t("newExamplePlaceholder"))}" aria-label="${escapeHtml(t("writeNewExample"))}">${escapeHtml(content)}</textarea>
      <div class="definition-example-actions">
        <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-action="remove-new-example" data-app-tooltip="always" data-i18n-aria-label="removeNewExample" aria-label="${escapeHtml(t("removeNewExample"))}">
          <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"></path></svg>
        </button>
      </div>
    </li>
  `;
}

// Saved examples are links to corpus items; the search finds items to link,
// and a new example becomes an ungrouped item when the entry is saved.
function definitionExamplesHtml(definition) {
  return `
    <div class="definition-examples" data-definition-examples>
      <span class="definition-examples-label" data-i18n="example">${escapeHtml(t("example"))}</span>
      <ol class="definition-example-list">
        ${(definition.examples || []).map((example) => (example.itemId ? linkedExampleRowHtml(example) : newExampleRowHtml(example.content))).join("")}
      </ol>
      <div class="definition-example-search">
        <input type="search" data-example-search data-i18n-placeholder="exampleSearchPlaceholder" placeholder="${escapeHtml(t("exampleSearchPlaceholder"))}" data-i18n-aria-label="exampleSearchLabel" aria-label="${escapeHtml(t("exampleSearchLabel"))}">
        <div class="definition-example-results" data-example-results></div>
      </div>
      <button class="secondary-button additive-button" data-control-tone="accent" data-control-emphasis="outline" type="button" data-action="write-new-example" data-i18n="writeNewExample">${escapeHtml(t("writeNewExample"))}</button>
    </div>
  `;
}

function notifyDefinitionChanged(card) {
  card.dispatchEvent(new Event("input", { bubbles: true }));
}

function exampleSearchLemma(card) {
  const form = card.closest("form");
  const lemmaField = form?.querySelector("#lemmaInput, [data-field=\"lemma\"]");
  return String(lemmaField ? lemmaField.value : selectedEntry()?.lemma || "").trim();
}

const exampleSearchTimers = new WeakMap();

function scheduleExampleSearch(input) {
  clearTimeout(exampleSearchTimers.get(input));
  exampleSearchTimers.set(input, setTimeout(() => {
    runExampleSearch(input).catch((error) => console.error(error));
  }, 250));
}

async function runExampleSearch(input) {
  const container = input.closest("[data-definition-examples]");
  const results = container?.querySelector("[data-example-results]");
  const dictionary = activeDictionary();
  if (!results || !dictionary) {
    return;
  }
  const query = input.value.trim();
  if (!query) {
    results.innerHTML = "";
    return;
  }
  const params = new URLSearchParams({ q: query, limit: "8" });
  let response;
  try {
    response = await api(`${corpusApiPath(dictionary, "/items")}?${params}`);
  } catch (error) {
    results.innerHTML = `<p class="muted-text">${escapeHtml(t("corpusLoadFailed"))}</p>`;
    console.error(error);
    return;
  }
  if (input.value.trim() !== query || !input.isConnected) {
    return;
  }
  const linkedIds = new Set([...container.querySelectorAll("[data-definition-example][data-item-id]")].map((row) => row.dataset.itemId));
  results.innerHTML = response.items.length
    ? response.items.map((item) => {
      const linked = linkedIds.has(item.id);
      return `
        <button type="button" class="definition-example-result" data-control-tone="neutral" data-action="link-example" data-item-id="${escapeHtml(item.id)}" data-example-content="${escapeHtml(item.content)}" ${linked ? 'aria-disabled="true"' : ""}>
          <span class="definition-example-result-label">${escapeHtml(corpusItemLabel(item))}</span>
          <small>${escapeHtml(linked ? t("exampleAlreadyLinked") : corpusGroupLabel(item.group))}</small>
        </button>
      `;
    }).join("")
    : `<p class="muted-text">${escapeHtml(t("noExampleMatches"))}</p>`;
}

function handleDefinitionExampleClick(event) {
  const container = event.target.closest("[data-definition-examples]");
  if (!container) {
    return false;
  }
  const card = container.closest(".definition-form-card");
  const list = container.querySelector(".definition-example-list");
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "write-new-example") {
    list.insertAdjacentHTML("beforeend", newExampleRowHtml());
    observeAutoHeightTextareas(list.lastElementChild);
    list.lastElementChild.querySelector("textarea").focus();
    notifyDefinitionChanged(card);
    return true;
  }
  if (action === "remove-new-example" || action === "unlink-example") {
    event.target.closest("[data-definition-example]").remove();
    notifyDefinitionChanged(card);
    return true;
  }
  if (action === "open-example-item") {
    const itemId = event.target.closest("[data-definition-example]").dataset.itemId;
    openCorpusItem(itemId).catch((error) => console.error(error));
    return true;
  }
  if (action === "link-example") {
    const result = event.target.closest("[data-action]");
    if (result.getAttribute("aria-disabled") === "true") {
      return true;
    }
    list.insertAdjacentHTML("beforeend", linkedExampleRowHtml({
      itemId: result.dataset.itemId,
      content: result.dataset.exampleContent,
    }));
    const search = container.querySelector("[data-example-search]");
    search.value = "";
    container.querySelector("[data-example-results]").innerHTML = "";
    search.focus();
    notifyDefinitionChanged(card);
    return true;
  }
  return false;
}

// A definition with only tags or examples is not empty.
function definitionsFromFormStates(formStates) {
  return formStates
    .map(({ id, meaning, note, tags, examples }) => ({ id, meaning, note, tags, examples }))
    .filter(definitionHasContent);
}

function collectDefinitions() {
  return definitionsFromFormStates(definitionFormStates(elements.definitionFormList));
}

// Tags are a set: reordering them in an input is not an edit.
function tagSetSnapshot(tags) {
  return normalizeTagList(tags).sort();
}

function entrySemanticSnapshot(entry = {}) {
  const morphologyState = morphologyModel.normalizeEntryMorphologyState(entry);
  return {
    lemma: String(entry.lemma || "").trim(),
    pronunciation: String(entry.pronunciation || "").trim(),
    tags: tagSetSnapshot(entry.tags),
    definitions: (entry.definitions || [])
      .map((definition) => ({
        id: String(definition?.id || ""),
        meaning: String(definition?.meaning || "").trim(),
        note: String(definition?.note || "").trim(),
        tags: tagSetSnapshot(definition?.tags),
        examples: (definition?.examples || []).map((example) => (
          example.itemId ? { itemId: example.itemId } : { content: String(example.content || "").trim() }
        )),
      }))
      .filter(definitionHasContent),
    etymology: {
      sources: sourceReferenceModel.orderSourceReferences(entry.etymology?.sources || []).map((source) => source.entryId
        ? { entryId: source.entryId } : { entryId: "", text: source.text.trim() }),
      description: String(entry.etymology?.description || "").trim(),
    },
    morphologyMode: morphologyState.morphologyMode,
    morphologyTables: morphologyState.morphologyTables.map((table) => ({
      tableId: table.tableId,
      notes: table.notes.trim(),
      // Overrides are keyed by cell, so their order is not an edit.
      overrides: [...table.overrides].sort((left, right) => (
        left.rowId.localeCompare(right.rowId) || left.columnId.localeCompare(right.columnId)
      )),
    })),
    notes: String(entry.notes || "").trim(),
  };
}

function entriesHaveSameSemantics(left, right) {
  return stableJson(entrySemanticSnapshot(left)) === stableJson(entrySemanticSnapshot(right));
}

function fullEntryFormCandidate(existing = selectedEntry()) {
  const lemma = elements.lemmaInput.value.trim();
  const tags = parseTagListText(elements.tagsInput.value);
  const morphologyState = entryMorphologyEditorFor(elements.entryMorphologyControls).collect();
  return {
    ...(existing || {}),
    id: existing?.id || "",
    lemma,
    pronunciation: elements.pronunciationInput.value.trim(),
    tags,
    definitions: collectDefinitions(),
    etymology: {
      sources: collectSourceInputReferences(elements.sourceEntryInput),
      description: elements.etymologyDescriptionInput.value.trim(),
    },
    ...morphologyState,
    notes: elements.notesInput.value.trim(),
  };
}

// What the morphology editor matches and generates from while the full edit is open.
function fullEntryFormMorphologyPreview() {
  return {
    lemma: elements.lemmaInput.value.trim(),
    tags: parseTagListText(elements.tagsInput.value),
    definitions: collectDefinitions(),
  };
}

let fullEntryMorphologyRefreshTimer = 0;

// Lemma, tags and definitions change which tables apply and what they generate.
function scheduleFullEntryMorphologyRefresh(event) {
  if (elements.entryMorphologyControls.contains(event.target)) {
    return;
  }
  clearTimeout(fullEntryMorphologyRefreshTimer);
  fullEntryMorphologyRefreshTimer = setTimeout(() => {
    entryMorphologyEditorFor(elements.entryMorphologyControls)?.refresh();
  }, 200);
}

function fullEntryEditIsOpen() {
  return state.activeView === "editor" && editorMode === "edit" && !elements.entryForm.hidden;
}

function fullEntryFormIsDirty() {
  if (elements.entryForm.hidden) {
    return false;
  }
  const existing = selectedEntry();
  const candidate = fullEntryFormCandidate(existing);
  return existing
    ? !entriesHaveSameSemantics(candidate, existing)
    : !entriesHaveSameSemantics(candidate, createEntryDraft());
}

function sourceEditorEntryId(input) {
  return input === elements.sourceEntryInput ? elements.entryId.value : selectedEntry()?.id || "";
}

function sourceAutocompleteBoxForInput(input = elements.sourceEntryInput) {
  if (input === elements.sourceEntryInput) {
    return elements.sourceSuggestionBox;
  }
  return input.closest(".source-reference-field")?.querySelector(".source-suggestions") || null;
}

function sourceSummaryMeanings(summary) {
  return (summary.definitionPreviews || []).map((definition) => definition.meaning.trim()).filter(Boolean);
}

// Homographs whose first meanings collide show the first meaning no peer
// shares, then the pronunciation; IDs are never shown to disambiguate.
function sourceSummaryGloss(summary, peers = []) {
  const meanings = sourceSummaryMeanings(summary);
  const rivals = peers.filter((peer) => peer !== summary && peer.lemma === summary.lemma
    && sourceSummaryMeanings(peer)[0] === meanings[0]);
  if (!rivals.length) {
    return meanings[0] || "";
  }
  const rivalMeanings = new Set(rivals.flatMap(sourceSummaryMeanings));
  return meanings.find((meaning) => !rivalMeanings.has(meaning)) || summary.pronunciation || meanings[0] || "";
}

function sourceSummaryParts(summary) {
  return serializeTagList(arrangedTags(summary.parts || []).map((part) => tagIdentityText(activeTagDisplayIdentity(part))));
}

function sourceCompletionController(input) {
  let controller = sourceCompletionControllers.get(input);
  if (!controller) {
    controller = {
      requestKey: "",
      dismissedKey: null,
      sequence: 0,
      abort: null,
      debounceTimer: 0,
      loadingTimer: 0,
      candidates: [],
      total: 0,
      stale: true,
      loading: false,
      error: null,
      activeIndex: -1,
      composing: false,
    };
    sourceCompletionControllers.set(input, controller);
  }
  return controller;
}

// Inputs that pick one entry by lemma instead of editing a list of sources.
const sourceCompletionPickers = new WeakMap();

function sourceCompletionRequest(input) {
  const dictionaryId = activeDictionary()?.id || "";
  if (sourceCompletionPickers.has(input)) {
    const body = { q: input.value.trim(), ownerEntryId: "", excludeEntryIds: [] };
    return { dictionaryId, body, key: JSON.stringify([dictionaryId, "picker", body.q]) };
  }
  const segment = sourceSegmentAtCursor(input.value, input.selectionStart ?? input.value.length);
  const excludeEntryIds = (sourceInputReferences.get(input)?.sources || [])
    .map((source) => source.entryId)
    .filter(Boolean);
  const body = { q: segment.prefix, ownerEntryId: sourceEditorEntryId(input), excludeEntryIds };
  // Reordering cards does not change the exclusion set, so it must not requery.
  const key = JSON.stringify([dictionaryId, segment.start, body.q, body.ownerEntryId, [...excludeEntryIds].sort()]);
  return { dictionaryId, body, key };
}

function stopSourceCompletionRequest(controller) {
  clearTimeout(controller.debounceTimer);
  clearTimeout(controller.loadingTimer);
  controller.abort?.abort();
  controller.abort = null;
  controller.loading = false;
  controller.sequence += 1;
}

// Drops pending work. A list that never arrived is forgotten, so the next
// refresh fetches it again; a dismissed list stays dismissed.
function interruptSourceCompletion(controller) {
  stopSourceCompletionRequest(controller);
  if (controller.stale && controller.requestKey !== controller.dismissedKey) {
    controller.requestKey = "";
  }
}

function resetSourceCompletion(input) {
  const controller = sourceCompletionController(input);
  stopSourceCompletionRequest(controller);
  Object.assign(controller, {
    requestKey: "",
    dismissedKey: null,
    composing: false,
    candidates: [],
    total: 0,
    stale: true,
    error: null,
    activeIndex: -1,
  });
  renderSourceCompletion(input);
}

function refreshSourceCompletion(input) {
  const controller = sourceCompletionController(input);
  if (controller.composing) {
    return;
  }
  const request = sourceCompletionRequest(input);
  if (request.key !== controller.requestKey) {
    // The previous list stays visible only as a placeholder: it can no
    // longer be confirmed from the moment the query or exclusions change.
    stopSourceCompletionRequest(controller);
    controller.requestKey = request.key;
    controller.stale = true;
    controller.error = null;
    controller.activeIndex = -1;
    if (request.body.q && request.dictionaryId) {
      controller.debounceTimer = window.setTimeout(
        () => fetchSourceCompletion(input, request),
        SOURCE_COMPLETION_DEBOUNCE_MS,
      );
    } else {
      controller.candidates = [];
      controller.total = 0;
    }
  }
  renderSourceCompletion(input);
}

async function fetchSourceCompletion(input, request) {
  const controller = sourceCompletionController(input);
  if (!input.isConnected || controller.requestKey !== request.key) {
    return;
  }
  const sequence = ++controller.sequence;
  const abort = new AbortController();
  controller.abort = abort;
  controller.error = null;
  controller.loadingTimer = window.setTimeout(() => {
    if (controller.sequence === sequence) {
      controller.loading = true;
      renderSourceCompletion(input);
    }
  }, SOURCE_COMPLETION_LOADING_DELAY_MS);
  let result = null;
  let failure = null;
  try {
    result = await api(`/api/dictionaries/${encodeURIComponent(request.dictionaryId)}/source-candidates/query`, {
      method: "POST",
      body: JSON.stringify(request.body),
      signal: abort.signal,
    });
  } catch (error) {
    failure = error;
  }
  if (controller.sequence !== sequence || controller.requestKey !== request.key || !input.isConnected) {
    return;
  }
  clearTimeout(controller.loadingTimer);
  controller.loading = false;
  controller.abort = null;
  if (failure) {
    controller.candidates = [];
    controller.total = 0;
    controller.error = failure;
    console.error("Source candidates API unavailable.", failure);
  } else {
    controller.candidates = result.items;
    controller.total = result.total;
    controller.stale = false;
  }
  renderSourceCompletion(input);
}

function retrySourceCompletion(input) {
  const controller = sourceCompletionController(input);
  controller.requestKey = "";
  refreshSourceCompletion(input);
  input.focus();
}

function renderSourceCompletion(input) {
  const box = sourceAutocompleteBoxForInput(input);
  if (!box) {
    return;
  }
  const controller = sourceCompletionController(input);
  const field = input.closest(".source-reference-field");
  const focused = Boolean(field?.contains(document.activeElement));
  const hasQuery = sourceCompletionPickers.has(input)
    ? Boolean(input.value.trim())
    : Boolean(sourceSegmentAtCursor(input.value, input.selectionStart ?? input.value.length).prefix);
  const open = focused && hasQuery && controller.requestKey !== controller.dismissedKey
    && Boolean(controller.candidates.length || controller.error || controller.loading);
  const listId = `${input.id}Suggestions`;
  box.hidden = !open;
  box.classList.toggle("is-stale", controller.stale);
  input.setAttribute("aria-expanded", String(open));
  input.setAttribute("aria-controls", listId);

  const list = document.createElement("div");
  list.id = listId;
  list.className = "source-suggestion-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", sourceCompletionPickers.get(input)?.label || t("sourceEntry"));
  controller.candidates.forEach((summary, index) => {
    const option = document.createElement("div");
    option.id = `${listId}-${index}`;
    option.className = "source-suggestion";
    option.dataset.index = String(index);
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", "false");
    const lemma = document.createElement("span");
    lemma.className = "source-suggestion-lemma";
    lemma.textContent = summary.lemma || summary.id;
    const parts = document.createElement("span");
    parts.className = "source-suggestion-part";
    parts.textContent = sourceSummaryParts(summary);
    const gloss = document.createElement("span");
    gloss.className = "source-suggestion-gloss";
    gloss.textContent = sourceSummaryGloss(summary, controller.candidates);
    option.append(lemma, parts, gloss);
    list.append(option);
  });

  const status = document.createElement("div");
  status.className = "source-suggestion-status";
  if (controller.error) {
    status.textContent = t("sourceCandidatesFailed");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "secondary-button";
    retry.dataset.controlTone = "neutral";
    retry.textContent = t("sourceCandidatesRetry");
    retry.addEventListener("click", () => retrySourceCompletion(input));
    status.append(retry);
  } else if (controller.loading) {
    status.textContent = t("sourceCandidatesLoading");
  } else if (!controller.stale && controller.total > controller.candidates.length) {
    status.textContent = formatText("sourceCandidatesMore", { total: controller.total });
  }
  status.hidden = !status.childNodes.length;
  box.replaceChildren(list, status);
  setSourceCompletionActive(input, controller.activeIndex, { scroll: true });
}

// The single current option shared by pointer and keyboard: aria-selected is
// both its only highlight and what Enter confirms.
function setSourceCompletionActive(input, index, { scroll = false } = {}) {
  const controller = sourceCompletionController(input);
  const open = input.getAttribute("aria-expanded") === "true";
  controller.activeIndex = open && !controller.stale ? index : -1;
  let activeOption = null;
  sourceAutocompleteBoxForInput(input).querySelectorAll('[role="option"]').forEach((option, optionIndex) => {
    const active = optionIndex === controller.activeIndex;
    option.setAttribute("aria-selected", String(active));
    if (active) {
      activeOption = option;
    }
  });
  if (activeOption) {
    input.setAttribute("aria-activedescendant", activeOption.id);
    if (scroll) {
      activeOption.scrollIntoView({ block: "nearest" });
    }
  } else {
    input.removeAttribute("aria-activedescendant");
  }
}

function confirmSourceCompletion(input, index) {
  const controller = sourceCompletionController(input);
  const summary = controller.candidates[index];
  if (controller.stale || !summary || sourceCompletionRequest(input).key !== controller.requestKey) {
    return;
  }
  const picker = sourceCompletionPickers.get(input);
  if (picker) {
    controller.dismissedKey = controller.requestKey;
    renderSourceCompletion(input);
    picker.onPick(summary);
    return;
  }
  fillSourceSegment(summary, input);
}

const SOURCE_CARD_GLOSS_LENGTH = 12;

function applyEntrySummaryTooltip(element, summary, label) {
  element.dataset.appTooltip = "always";
  element.dataset.appTooltipWrap = "true";
  element.dataset.appTooltipVariant = "rich";
  element.dataset.appTooltipLabel = label;
  element.dataset.appTooltipHtml = entrySummaryTooltipHtml(summary);
}

// Homographs among the sources shown together get "part gloss" detail; they
// are compared only with each other, never with unselected dictionary entries.
function summaryHomographDetail(summary, peers) {
  if (!summary || !peers.length) {
    return null;
  }
  const parts = sourceSummaryParts(summary);
  const gloss = Array.from(sourceSummaryGloss(summary, [summary, ...peers]));
  const shortGloss = gloss.length > SOURCE_CARD_GLOSS_LENGTH
    ? `${gloss.slice(0, SOURCE_CARD_GLOSS_LENGTH).join("")}…`
    : gloss.join("");
  return {
    visible: [parts, shortGloss].filter(Boolean).join(" "),
    spoken: [parts, gloss.join("")].filter(Boolean).join(" "),
  };
}

function sourceCardDetail(source, state) {
  const peers = state.sources
    .filter((peer) => peer !== source && peer.text === source.text)
    .map((peer) => state.summaries.get(peer.entryId))
    .filter(Boolean);
  return summaryHomographDetail(state.summaries.get(source.entryId), peers);
}

// Saved entries reuse the relation DTO already loaded for the detail view.
function hydrateSourceSummaries(input) {
  const state = sourceInputReferences.get(input);
  const ownerEntryId = sourceEditorEntryId(input);
  if (!state) {
    return;
  }
  if (!ownerEntryId) {
    const seeded = input === elements.sourceEntryInput ? entryDraftSourceSummaries.get(entryDraft) : null;
    if (seeded) {
      seeded.forEach((summary, id) => state.summaries.set(id, summary));
      renderSourceReferenceTokens(input);
    }
    return;
  }
  const relationState = entryRelationStateForEntry(activeDictionary(), { id: ownerEntryId });
  if (relationState.status !== "success") {
    return;
  }
  relationState.relation.sources.forEach((relationSource) => {
    if (relationSource.matchedEntry && !state.summaries.has(relationSource.matchedEntryId)) {
      state.summaries.set(relationSource.matchedEntryId, relationSource.matchedEntry);
    }
  });
  renderSourceReferenceTokens(input);
}

function setSourceInputReferences(input, sources) {
  sourceInputReferences.set(input, {
    sources: sources.filter((source) => source.entryId).map((source) => ({ ...source })),
    summaries: new Map(),
  });
  input.value = sources.filter((source) => !source.entryId).map((source) => source.text).join("，");
  input.removeAttribute("maxlength");
  input.dataset.sourceReferenceInput = "true";
  input.dataset.i18nAriaLabel = "sourceEntry";
  input.dataset.i18nPlaceholder = "addSource";
  input.setAttribute("aria-label", t("sourceEntry"));
  input.setAttribute("aria-description", t("sourceReferenceHint"));
  input.placeholder = t("addSource");
  renderSourceReferenceTokens(input);
  resetSourceCompletion(input);
  hydrateSourceSummaries(input);
}

function collectSourceInputReferences(input) {
  const state = sourceInputReferences.get(input) || { sources: [] };
  const sources = state.sources.map((source) => ({ ...source }));
  sources.push(...splitSourceText(input.value).map((text) => ({ entryId: "", text })));
  return sources;
}

function renderSourceReferenceTokens(input) {
  let tokens = input.parentElement.querySelector("[data-source-reference-tokens]");
  if (!tokens) {
    tokens = document.createElement("span");
    tokens.dataset.sourceReferenceTokens = "true";
    tokens.className = "source-reference-tokens";
    tokens.setAttribute("role", "list");
    input.before(tokens);
    const hint = document.createElement("small");
    hint.className = "source-reference-hint";
    hint.setAttribute("aria-hidden", "true");
    hint.dataset.i18n = "sourceReferenceHintShort";
    hint.textContent = t("sourceReferenceHintShort");
    input.parentElement.append(hint);
  }
  tokens.replaceChildren();
  const state = sourceInputReferences.get(input);
  let draggedIndex = null;
  let insertionIndex = null;
  const marker = document.createElement("span");
  marker.className = "source-reference-insertion";
  marker.hidden = true;
  marker.setAttribute("aria-hidden", "true");
  tokens.append(marker);
  const move = (from, to) => {
    if (from === to || to < 0 || to >= state.sources.length) return;
    state.sources.splice(to, 0, state.sources.splice(from, 1)[0]);
    renderSourceReferenceTokens(input);
    input.parentElement.querySelectorAll(".source-reference-card")[to]?.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const updateInsertion = (event) => {
    const bounds = tokens.getBoundingClientRect();
    let nearest = null;
    [...tokens.querySelectorAll(".source-reference-card")].forEach((card, index) => {
      const rect = card.getBoundingClientRect();
      const dy = Math.max(rect.top - event.clientY, event.clientY - rect.bottom, 0);
      [{ x: rect.left - 4, index }, { x: rect.right + 4, index: index + 1 }].forEach((edge) => {
        const distance = Math.hypot(event.clientX - edge.x, dy);
        if (!nearest || distance < nearest.distance) nearest = { ...edge, rect, distance };
      });
    });
    if (!nearest) return;
    insertionIndex = nearest.index;
    marker.style.left = `${nearest.x - bounds.left}px`;
    marker.style.top = `${nearest.rect.top - bounds.top}px`;
    marker.style.height = `${nearest.rect.height}px`;
    marker.hidden = false;
  };
  tokens.ondragover = (event) => {
    if (draggedIndex === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    updateInsertion(event);
  };
  tokens.ondragenter = tokens.ondragover;
  tokens.ondragleave = (event) => {
    if (event.relatedTarget && tokens.contains(event.relatedTarget)) return;
    marker.hidden = true;
    insertionIndex = null;
  };
  tokens.ondrop = (event) => {
    if (draggedIndex === null) return;
    event.preventDefault();
    updateInsertion(event);
    marker.hidden = true;
    if (insertionIndex !== null) move(draggedIndex, insertionIndex > draggedIndex ? insertionIndex - 1 : insertionIndex);
    draggedIndex = null;
    insertionIndex = null;
    tokens.querySelectorAll(".dragging").forEach((item) => item.classList.remove("dragging"));
  };
  (state?.sources || []).forEach((source, index) => {
    const token = document.createElement("span");
    token.className = "source-reference-card";
    token.dataset.controlTone = "accent";
    token.dataset.controlEmphasis = "tinted";
    token.setAttribute("role", "listitem");
    token.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown");
    token.tabIndex = 0;
    token.draggable = true;
    token.addEventListener("pointerdown", (event) => {
      token.draggable = !event.target.closest("button");
    });
    token.addEventListener("dragstart", (event) => {
      draggedIndex = index;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-conlexicon-source", source.entryId);
      token.classList.add("dragging");
    });
    token.addEventListener("dragend", () => {
      draggedIndex = null;
      insertionIndex = null;
      marker.hidden = true;
      tokens.querySelectorAll(".dragging").forEach((item) => item.classList.remove("dragging"));
    });
    token.addEventListener("keydown", (event) => {
      if (event.target !== token) return;
      if (!event.altKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      move(index, index + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1));
    });
    const summary = state.summaries.get(source.entryId);
    const lemma = summary?.lemma || source.text;
    const detail = sourceCardDetail(source, state);
    const accessibleName = [lemma, detail?.spoken].filter(Boolean).join(" ");
    const label = document.createElement("span");
    label.className = "source-reference-label";
    label.textContent = lemma;
    if (detail) {
      const detailText = document.createElement("span");
      detailText.className = "source-reference-detail";
      detailText.textContent = detail.visible;
      label.append(" ", detailText);
    }
    token.setAttribute("aria-label", accessibleName);
    if (summary) {
      applyEntrySummaryTooltip(token, summary, accessibleName);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "source-reference-remove";
    remove.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 4 8 8M12 4l-8 8" /></svg>';
    remove.dataset.sourceReferenceRemoveLabel = accessibleName;
    remove.setAttribute("aria-label", `${t("removeSource")}: ${accessibleName}`);
    remove.addEventListener("click", () => {
      state.sources.splice(index, 1);
      renderSourceReferenceTokens(input);
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    token.append(label, remove);
    tokens.append(token);
  });
}

function fillSourceSegment(entry, input = elements.sourceEntryInput) {
  const state = sourceInputReferences.get(input);
  if (entry.id === sourceEditorEntryId(input)) {
    showToast(t("selfSourceReference"));
    return;
  }
  if (state.sources.some((source) => source.entryId === entry.id)) {
    showToast(t("duplicateSourceTarget"));
    return;
  }
  const segment = sourceSegmentAtCursor(input.value, input.selectionStart ?? input.value.length);
  const before = input.value.slice(0, segment.start);
  const after = input.value.slice(segment.end);
  const reference = { entryId: entry.id, text: entry.lemma || entry.id };
  state.sources.push(reference);
  state.summaries.set(entry.id, entry);
  input.value = before && after ? before + after.slice(1) : before + after.replace(/^[,，、]/, "");
  renderSourceReferenceTokens(input);
  input.focus();
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function handleSourceAutocompleteKeydown(event) {
  const input = event.currentTarget;
  if (event.isComposing || event.keyCode === 229) {
    return;
  }
  const controller = sourceCompletionController(input);
  const open = input.getAttribute("aria-expanded") === "true";
  const usable = open && !controller.stale ? controller.candidates : [];
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!usable.length) {
      return;
    }
    event.preventDefault();
    const last = usable.length - 1;
    const next = event.key === "ArrowDown"
      ? Math.min(last, controller.activeIndex + 1)
      : controller.activeIndex < 0 ? last : Math.max(0, controller.activeIndex - 1);
    setSourceCompletionActive(input, next, { scroll: true });
    return;
  }
  if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    // Enter never submits the entry form; it only confirms an explicit choice.
    event.preventDefault();
    event.stopPropagation();
    if (usable[controller.activeIndex]) {
      confirmSourceCompletion(input, controller.activeIndex);
    }
    return;
  }
  if (event.key === "Escape" && open) {
    event.preventDefault();
    event.stopPropagation();
    controller.dismissedKey = controller.requestKey;
    controller.activeIndex = -1;
    interruptSourceCompletion(controller);
    renderSourceCompletion(input);
  }
}

// `picker` ({ label, onPick(summary) }) makes the input choose a single entry.
function bindSourceAutocompleteInput(input, picker = null) {
  if (!input) {
    return;
  }
  if (picker) {
    sourceCompletionPickers.set(input, picker);
  }
  const field = input.closest(".source-reference-field");
  // The composite field is not a label: its buttons must never become a
  // label's implicit control. Non-interactive space only focuses the input;
  // a clicked card keeps focus so Alt+arrow reordering can follow.
  field?.addEventListener("click", (event) => {
    if (event.target.closest("button, input, textarea, select, a, label, [role='option'], .source-reference-card")) return;
    input.focus();
  });
  field?.addEventListener("focusout", (event) => {
    if (field.contains(event.relatedTarget)) return;
    const controller = sourceCompletionController(input);
    controller.activeIndex = -1;
    interruptSourceCompletion(controller);
    renderSourceCompletion(input);
  });
  const box = sourceAutocompleteBoxForInput(input);
  // Only real pointer movement changes the current option, so a list that
  // opens or re-renders under a resting pointer never preselects anything.
  box.addEventListener("pointermove", (event) => {
    const option = event.target.closest('[role="option"]');
    const moved = `${event.clientX},${event.clientY}` !== lastPointerPosition;
    if (option && moved && event.pointerType !== "touch") {
      setSourceCompletionActive(input, Number(option.dataset.index));
    }
  });
  // Keep focus in the input; a click (mouse or touch) confirms like Enter.
  box.addEventListener("pointerdown", (event) => {
    if (event.target.closest('[role="option"]')) event.preventDefault();
  });
  box.addEventListener("click", (event) => {
    const option = event.target.closest('[role="option"]');
    if (option) confirmSourceCompletion(input, Number(option.dataset.index));
  });
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.addEventListener("keydown", handleSourceAutocompleteKeydown);
  input.addEventListener("keyup", (event) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) refreshSourceCompletion(input);
  });
  input.addEventListener("input", () => refreshSourceCompletion(input));
  input.addEventListener("click", () => refreshSourceCompletion(input));
  input.addEventListener("focus", () => refreshSourceCompletion(input));
  input.addEventListener("compositionstart", () => {
    const controller = sourceCompletionController(input);
    controller.composing = true;
    interruptSourceCompletion(controller);
    renderSourceCompletion(input);
  });
  input.addEventListener("compositionend", () => {
    sourceCompletionController(input).composing = false;
    refreshSourceCompletion(input);
  });
}

function sourceSegmentAtCursor(value, cursor) {
  const separators = /[,，、]/;
  const text = String(value || "");
  const safeCursor = Math.max(0, Math.min(cursor, text.length));
  let start = 0;
  let end = text.length;

  for (let index = safeCursor - 1; index >= 0; index -= 1) {
    if (separators.test(text[index])) {
      start = index + 1;
      break;
    }
  }

  for (let index = safeCursor; index < text.length; index += 1) {
    if (separators.test(text[index])) {
      end = index;
      break;
    }
  }

  const raw = text.slice(start, end);
  const leading = raw.match(/^\s*/)?.[0] || "";
  const trailing = raw.match(/\s*$/)?.[0] || "";
  const prefix = raw.slice(leading.length, raw.length - trailing.length).trim();
  return { start, end, leading, trailing, prefix };
}

function fillDictionaryForm(dictionary) {
  const isExisting = Boolean(dictionary);

  elements.dictionaryMode.textContent = isExisting ? t("config") : t("new");
  elements.dictionaryFormTitle.textContent = isExisting ? dictionary.name : t("newDictionary");
  elements.dictionaryId.value = dictionary?.id || "";
  elements.dictionaryNameInput.value = dictionary?.name || "";
  elements.dictionaryLanguageInput.value = dictionary?.language || "";
  elements.dictionaryDescriptionInput.value = dictionary?.description || "";
  elements.deleteDictionaryButton.hidden = !isExisting;
}

function fillGlossStyleForm(styles) {
  const normalized = normalizeGlossStyles(styles);
  elements.glossStyleRows.forEach((row) => {
    const key = row.dataset.glossStyle;
    const style = normalized[key];
    row.querySelector("[data-gloss-style-font]").value = style.fontFamily;
    row.querySelector("[data-gloss-style-size]").value = style.fontSize;
    row.querySelector("[data-gloss-style-bold]").checked = style.bold;
    row.querySelector("[data-gloss-style-italic]").checked = style.italic;
  });
}

function collectGlossStyleForm() {
  const styles = {};
  elements.glossStyleRows.forEach((row) => {
    const key = row.dataset.glossStyle;
    styles[key] = {
      fontFamily: normalizeGlossFontFamily(row.querySelector("[data-gloss-style-font]").value),
      fontSize: normalizeGlossFontSize(row.querySelector("[data-gloss-style-size]").value),
      bold: row.querySelector("[data-gloss-style-bold]").checked,
      italic: row.querySelector("[data-gloss-style-italic]").checked,
    };
  });
  return normalizeGlossStyles(styles);
}

function collectEntrySearchSettingsForm() {
  const fields = Object.fromEntries(ENTRY_SEARCH_FIELD_KEYS.map((field) => {
    const enabled = elements.searchFieldEnabledInputs.find((input) => input.dataset.searchEnabled === field);
    const fuzzy = elements.searchFieldFuzzyInputs.find((input) => input.dataset.searchFuzzy === field);
    return [field, {
      enabled: Boolean(enabled?.checked),
      fuzzy: Boolean(fuzzy?.checked),
    }];
  }));
  return entrySearchModel.normalizeEntrySearchSettings({
    fields,
    normalization: {
      unicodeNormalization: elements.searchNfcInput.checked ? "nfc" : "none",
      caseFolding: elements.searchCaseFoldingInput.checked,
      customRules: collectSearchNormalizationRules(),
    },
    etymologyAutocomplete: {
      fuzzy: elements.sourceFuzzyInput.checked,
    },
  });
}

function createSearchNormalizationRuleCard(rule = {}) {
  const card = document.createElement("div");
  card.className = "search-normalization-rule-card";
  card.innerHTML = `
    <label>
      <span data-i18n="searchCanonical">${escapeHtml(t("searchCanonical"))}</span>
      <input type="text" data-search-rule-canonical value="${escapeHtml(rule.canonical || "")}">
    </label>
    <label>
      <span data-i18n="searchVariants">${escapeHtml(t("searchVariants"))}</span>
      <textarea data-search-rule-variants>${escapeHtml((rule.variants || []).join("\n"))}</textarea>
    </label>
    <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-action="remove-search-normalization-rule" data-i18n="removeSearchNormalizationRule">${escapeHtml(t("removeSearchNormalizationRule"))}</button>
  `;
  return card;
}

function collectSearchNormalizationRules() {
  return [...elements.searchNormalizationRuleList.children].map((card) => ({
    canonical: card.querySelector("[data-search-rule-canonical]")?.value.trim() || "",
    variants: String(card.querySelector("[data-search-rule-variants]")?.value || "")
      .split(/\r?\n/)
      .map((value) => value.trim())
      .filter(Boolean),
  }));
}

function fillSearchNormalizationRules(rules = []) {
  elements.searchNormalizationRuleList.replaceChildren(
    ...rules.map((rule) => createSearchNormalizationRuleCard(rule)),
  );
}

function fillEntrySearchSettingsForm(search) {
  const normalized = entrySearchModel.normalizeEntrySearchSettings(search);
  elements.searchFieldEnabledInputs.forEach((input) => {
    input.checked = normalized.fields[input.dataset.searchEnabled]?.enabled ?? true;
  });
  elements.searchFieldFuzzyInputs.forEach((input) => {
    input.checked = normalized.fields[input.dataset.searchFuzzy]?.fuzzy ?? true;
  });
  elements.searchNfcInput.checked = normalized.normalization.unicodeNormalization === "nfc";
  elements.searchCaseFoldingInput.checked = normalized.normalization.caseFolding;
  fillSearchNormalizationRules(normalized.normalization.customRules);
  elements.sourceFuzzyInput.checked = normalized.etymologyAutocomplete.fuzzy;
  syncEntrySearchSettingsControls();
}

function searchNormalizationValidationMessage(error = {}) {
  if (["empty_canonical", "invalid_canonical"].includes(error.code)) {
    return t("searchNormalizationEmptyCanonical");
  }
  if (["empty_variants", "empty_variant", "invalid_variants", "invalid_variant"].includes(error.code)) {
    return t("searchNormalizationEmptyVariants");
  }
  if (error.code === "conflicting_variant") {
    return t("searchNormalizationConflictingVariant");
  }
  return t("searchNormalizationInvalidRule");
}

function validateSearchNormalizationForm(search) {
  const runtime = searchNormalizationModel.createConfiguredSearchNormalizer(search.normalization);
  const error = runtime.errors[0];
  if (!error) {
    return true;
  }
  showToast(searchNormalizationValidationMessage(error));
  const card = elements.searchNormalizationRuleList.children[error.index];
  card?.querySelector(error.code.includes("canonical")
    ? "[data-search-rule-canonical]"
    : "[data-search-rule-variants]")?.focus();
  return false;
}

function syncEntrySearchSettingsControls() {
  elements.searchFieldEnabledInputs.forEach((enabledInput) => {
    const field = enabledInput.dataset.searchEnabled;
    const fuzzyInput = elements.searchFieldFuzzyInputs.find((input) => input.dataset.searchFuzzy === field);
    const row = enabledInput.closest(".search-field-setting");
    if (fuzzyInput) {
      fuzzyInput.disabled = !enabledInput.checked;
    }
    row?.classList.toggle("is-search-disabled", !enabledInput.checked);
  });
}

function fillSettingsForm(dictionary) {
  const settings = dictionarySettings(dictionary);
  fillGlossStyleForm(settings.glossStyles);
  elements.showEmptyEntrySectionsInput.checked = settings.showEmptyEntrySections;
  fillEntrySearchSettingsForm(settings.search);
  elements.searchHighlightInput.checked = settings.searchHighlight;
  elements.savePartialOnSwitchInput.value = settings.partialEditPageSwitchAction;
  elements.saveFullOnSwitchInput.value = settings.fullEditPageSwitchAction;
  elements.newEntryButtonActionInput.value = settings.newEntryButtonAction;
  elements.corpusAutoSaveInput.checked = settings.corpusAutoSave;
  elements.docsAutoSaveInput.checked = settings.docsAutoSave;
  elements.allowEmptyPronunciationInput.checked = settings.allowEmptyPronunciation;
  elements.allowEmptyTagsInput.checked = settings.allowEmptyTags;
  elements.allowEmptyDefinitionsInput.checked = settings.allowEmptyDefinitions;
  renderEntrySectionOrderEditor(settings.entrySectionOrder);
  renderToolNavOrderEditor(settings.toolNavOrder);
  setupMasonryLayout(elements.settingsForm, ".settings-section, .form-actions", 18);
}

function renderToolNavOrderEditor(order = DEFAULT_TOOL_NAV_ORDER) {
  elements.toolNavOrderList.innerHTML = "";
  normalizeToolNavOrder(order).forEach((view) => {
    const card = document.createElement("article");
    card.className = "tool-order-card";
    card.draggable = true;
    card.tabIndex = 0;
    card.setAttribute("role", "listitem");
    card.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    card.dataset.view = view;
    card.innerHTML = `
      <span class="tool-order-handle" aria-hidden="true">⋮⋮</span>
      <strong>${escapeHtml(toolNavLabel(view))}</strong>
    `;
    elements.toolNavOrderList.append(card);
  });
  syncToolNavOrderReset();
}

function renderEntrySectionOrderEditor(order = DEFAULT_ENTRY_SECTION_ORDER) {
  elements.entrySectionOrderList.innerHTML = "";
  normalizeEntrySectionOrder(order).forEach((section) => {
    const card = document.createElement("article");
    card.className = "tool-order-card";
    card.draggable = true;
    card.tabIndex = 0;
    card.setAttribute("role", "listitem");
    card.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    card.dataset.entrySection = section;
    card.innerHTML = `
      <span class="tool-order-handle" aria-hidden="true">⋮⋮</span>
      <strong>${escapeHtml(entrySectionLabel(section))}</strong>
    `;
    elements.entrySectionOrderList.append(card);
  });
  syncEntrySectionOrderReset();
}

function collectToolNavOrder() {
  return normalizeToolNavOrder([...elements.toolNavOrderList.querySelectorAll(".tool-order-card")]
    .map((card) => card.dataset.view));
}

function collectEntrySectionOrder() {
  return normalizeEntrySectionOrder([...elements.entrySectionOrderList.querySelectorAll(".tool-order-card")]
    .map((card) => card.dataset.entrySection));
}

function syncToolNavOrderReset() {
  elements.toolNavOrderResetButton.disabled = String(collectToolNavOrder()) === String(DEFAULT_TOOL_NAV_ORDER);
}

function syncEntrySectionOrderReset() {
  elements.entrySectionOrderResetButton.disabled = String(collectEntrySectionOrder()) === String(DEFAULT_ENTRY_SECTION_ORDER);
}

function renderIpaKeyboard(dictionary = activeDictionary()) {
  const symbols = dictionarySettings(dictionary).ipaKeyboard;
  elements.ipaKeyboard.innerHTML = "";
  symbols.forEach((symbol) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ipa-key";
    button.dataset.controlTone = "neutral";
    button.textContent = symbol;
    button.setAttribute("aria-label", formatText("insertSymbol", { symbol }));
    button.addEventListener("click", () => insertPronunciationSymbol(symbol));
    elements.ipaKeyboard.append(button);
  });
}

function renderPartialIpaKeyboard(dictionary = activeDictionary()) {
  const keyboard = partialEditBody()?.querySelector(".partial-ipa-keyboard");
  const input = partialEditBody()?.querySelector('[data-field="pronunciation"]');
  if (!keyboard || !input) {
    return;
  }
  keyboard.innerHTML = "";
  dictionarySettings(dictionary).ipaKeyboard.forEach((symbol) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ipa-key";
    button.dataset.controlTone = "neutral";
    button.textContent = symbol;
    button.setAttribute("aria-label", formatText("insertSymbol", { symbol }));
    button.addEventListener("click", () => insertSymbolIntoInput(symbol, input));
    keyboard.append(button);
  });
}

function insertPronunciationSymbol(symbol) {
  insertSymbolIntoInput(symbol, elements.pronunciationInput);
}

function insertSymbolIntoInput(symbol, input) {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  input.value = `${input.value.slice(0, start)}${symbol}${input.value.slice(end)}`;
  const nextCursor = start + symbol.length;
  input.focus();
  input.setSelectionRange(nextCursor, nextCursor);
}

function fillIpaForm(dictionary) {
  const ipa = dictionarySettings(dictionary).ipa;
  renderIpaRuleList(elements.ipaMappingList, ipa.mappings);
  elements.ipaVowelsInput.value = ipa.syllable.vowels.join(" ");
  elements.ipaSyllableSeparatorInput.value = ipa.syllable.separator;
  elements.ipaOnsetClustersInput.value = ipa.syllable.onsetClusters.join(" ");
  elements.ipaCodaClustersInput.value = ipa.syllable.codaClusters.join(" ");
  elements.ipaComplexPhonemesInput.value = ipa.syllable.complexPhonemes.join(" ");
  elements.ipaDefaultStressInput.value = ipa.defaultStress;
  elements.ipaUnstressMonosyllablesInput.checked = ipa.unstressMonosyllables;
  elements.ipaKeyboardInput.value = dictionarySettings(dictionary).ipaKeyboard.join(" ");
}

function renderIpaRuleList(container, rules) {
  container.innerHTML = "";
  rules.forEach((rule) => {
    container.append(createIpaRuleCard(rule));
  });
}

function createIpaRuleCard(rule = normalizeIpaRule()) {
  const card = document.createElement("article");
  card.className = "ipa-rule-card";
  card.innerHTML = `
    <div class="ipa-rule-grid">
      <button class="ipa-rule-drag-handle" type="button" draggable="true" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" data-app-tooltip="always" data-i18n-aria-label="reorderIpaRule" aria-label="${escapeHtml(t("reorderIpaRule"))}">⋮⋮</button>
      <textarea class="ipa-single-line" rows="1" data-field="from" data-i18n-aria-label="ruleFrom" data-i18n-placeholder="ruleFrom" aria-label="${escapeHtml(t("ruleFrom"))}" placeholder="${escapeHtml(t("ruleFrom"))}">${escapeHtml(rule.from)}</textarea>
      <textarea class="ipa-single-line" rows="1" data-field="to" data-i18n-aria-label="ruleTo" data-i18n-placeholder="ruleTo" aria-label="${escapeHtml(t("ruleTo"))}" placeholder="${escapeHtml(t("ruleTo"))}">${escapeHtml(rule.to)}</textarea>
      <textarea class="ipa-single-line" rows="1" data-field="before" data-i18n-aria-label="ruleBefore" data-i18n-placeholder="ruleBefore" aria-label="${escapeHtml(t("ruleBefore"))}" placeholder="${escapeHtml(t("ruleBefore"))}">${escapeHtml(rule.before)}</textarea>
      <textarea class="ipa-single-line" rows="1" data-field="after" data-i18n-aria-label="ruleAfter" data-i18n-placeholder="ruleAfter" aria-label="${escapeHtml(t("ruleAfter"))}" placeholder="${escapeHtml(t("ruleAfter"))}">${escapeHtml(rule.after)}</textarea>
      <button class="icon-danger-button" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-action="remove-ipa-rule" data-app-tooltip="always" data-i18n-aria-label="removeRule" aria-label="${escapeHtml(t("removeRule"))}">🗑</button>
    </div>
  `;
  return card;
}

function collectIpaRuleList(container) {
  return [...container.querySelectorAll(".ipa-rule-card")]
    .map((card) => normalizeIpaRule({
      from: card.querySelector('[data-field="from"]').value.trim(),
      to: card.querySelector('[data-field="to"]').value.trim(),
      before: card.querySelector('[data-field="before"]').value.trim(),
      after: card.querySelector('[data-field="after"]').value.trim(),
    }))
    .filter((rule) => rule.from || rule.to || rule.before || rule.after);
}

function addIpaRule(container) {
  container.append(createIpaRuleCard());
  container.querySelector('.ipa-rule-card:last-child [data-field="from"]')?.focus();
}

function stableJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function dictionaryFormSnapshot() {
  return {
    id: elements.dictionaryId.value,
    name: elements.dictionaryNameInput.value.trim(),
    language: elements.dictionaryLanguageInput.value.trim(),
    description: elements.dictionaryDescriptionInput.value.trim(),
  };
}

function savedDictionarySnapshot(dictionary = selectedDictionaryConfig()) {
  return {
    id: dictionary?.id || "",
    name: dictionary?.name || "",
    language: dictionary?.language || "",
    description: dictionary?.description || "",
  };
}

function settingsFormSnapshot() {
  return {
    glossStyles: collectGlossStyleForm(),
    corpusAutoSave: elements.corpusAutoSaveInput.checked,
    docsAutoSave: elements.docsAutoSaveInput.checked,
    showEmptyEntrySections: elements.showEmptyEntrySectionsInput.checked,
    entrySectionOrder: collectEntrySectionOrder(),
    search: collectEntrySearchSettingsForm(),
    searchHighlight: elements.searchHighlightInput.checked,
    partialEditPageSwitchAction: normalizeEditPageSwitchAction(elements.savePartialOnSwitchInput.value),
    fullEditPageSwitchAction: normalizeEditPageSwitchAction(elements.saveFullOnSwitchInput.value),
    newEntryButtonAction: normalizeNewEntryButtonAction(elements.newEntryButtonActionInput.value),
    allowEmptyPronunciation: elements.allowEmptyPronunciationInput.checked,
    allowEmptyTags: elements.allowEmptyTagsInput.checked,
    allowEmptyDefinitions: elements.allowEmptyDefinitionsInput.checked,
    toolNavOrder: collectToolNavOrder(),
  };
}

function savedSettingsSnapshot(dictionary = activeDictionary()) {
  const settings = dictionarySettings(dictionary);
  return {
    glossStyles: settings.glossStyles,
    corpusAutoSave: settings.corpusAutoSave,
    docsAutoSave: settings.docsAutoSave,
    showEmptyEntrySections: settings.showEmptyEntrySections,
    entrySectionOrder: settings.entrySectionOrder,
    search: settings.search,
    searchHighlight: settings.searchHighlight,
    partialEditPageSwitchAction: settings.partialEditPageSwitchAction,
    fullEditPageSwitchAction: settings.fullEditPageSwitchAction,
    newEntryButtonAction: settings.newEntryButtonAction,
    allowEmptyPronunciation: settings.allowEmptyPronunciation,
    allowEmptyTags: settings.allowEmptyTags,
    allowEmptyDefinitions: settings.allowEmptyDefinitions,
    toolNavOrder: settings.toolNavOrder,
  };
}

function ipaFormSnapshot() {
  const defaultStressRaw = elements.ipaDefaultStressInput.value.trim();
  const ipa = normalizeIpaSettings({
    mappings: collectIpaRuleList(elements.ipaMappingList),
    syllable: {
      vowels: elements.ipaVowelsInput.value,
      separator: elements.ipaSyllableSeparatorInput.value.trim() || ".",
      onsetClusters: normalizeClusterList(elements.ipaOnsetClustersInput.value),
      codaClusters: normalizeClusterList(elements.ipaCodaClustersInput.value),
      complexPhonemes: normalizeClusterList(elements.ipaComplexPhonemesInput.value),
    },
    defaultStress: defaultStressRaw,
    unstressMonosyllables: elements.ipaUnstressMonosyllablesInput.checked,
  });
  return {
    mappings: ipa.mappings,
    syllable: ipa.syllable,
    defaultStress: defaultStressRaw,
    unstressMonosyllables: ipa.unstressMonosyllables,
    ipaKeyboard: normalizeIpaKeyboard(elements.ipaKeyboardInput.value),
  };
}

function morphologyFunctionsFormSnapshot() {
  return morphologyModel.normalizeMorphologyFunctions(collectMorphologyFunctions());
}

function savedMorphologySnapshot(dictionary = activeDictionary()) {
  return normalizeMorphology(dictionary?.morphology);
}

function savedIpaSnapshot(dictionary = activeDictionary()) {
  const { ipa, ipaKeyboard } = dictionarySettings(dictionary);
  return {
    mappings: ipa.mappings,
    syllable: ipa.syllable,
    defaultStress: String(ipa.defaultStress),
    unstressMonosyllables: ipa.unstressMonosyllables,
    ipaKeyboard,
  };
}

function settingsFormIsDirty() {
  return stableJson(settingsFormSnapshot()) !== stableJson(savedSettingsSnapshot());
}

function ipaFormIsDirty() {
  return stableJson(ipaFormSnapshot()) !== stableJson(savedIpaSnapshot());
}

function dictionaryFormIsDirty() {
  return stableJson(dictionaryFormSnapshot()) !== stableJson(savedDictionarySnapshot());
}

function morphologyFunctionsFormIsDirty() {
  return stableJson(morphologyFunctionsFormSnapshot()) !== stableJson(savedMorphologySnapshot().functions);
}

async function confirmLeaveUnsavedDictionaryForm() {
  if (!dictionaryFormIsDirty()) {
    return true;
  }
  return confirmUnsavedChanges(t("unsavedDictionaryConfirm"), {
    save: () => saveDictionary({ preventDefault() {} }),
  });
}

async function confirmUnsavedChanges(message, actions = {}) {
  const action = await appEditSwitchPrompt(message);
  if (action === "cancel" || action === false) {
    return false;
  }
  try {
    if (action === "save") {
      const saved = await actions.save?.();
      return saved !== false;
    }
    if (action === "discard") {
      await actions.discard?.();
      return true;
    }
  } catch (error) {
    console.error(error);
    return false;
  }
  return true;
}

function discardDocsDraft() {
  clearTimeout(docsSaveTimer);
  docsSaveTimer = null;
  docsSaveRequested = false;
  docsDraftState = null;
}

function collectDictionarySettingsFromForm(existing = {}) {
  return {
    ...(existing || {}),
    glossStyles: collectGlossStyleForm(),
    corpusAutoSave: elements.corpusAutoSaveInput.checked,
    docsAutoSave: elements.docsAutoSaveInput.checked,
    showEmptyEntrySections: elements.showEmptyEntrySectionsInput.checked,
    entrySectionOrder: collectEntrySectionOrder(),
    search: collectEntrySearchSettingsForm(),
    searchHighlight: elements.searchHighlightInput.checked,
    partialEditPageSwitchAction: normalizeEditPageSwitchAction(elements.savePartialOnSwitchInput.value),
    fullEditPageSwitchAction: normalizeEditPageSwitchAction(elements.saveFullOnSwitchInput.value),
    newEntryButtonAction: normalizeNewEntryButtonAction(elements.newEntryButtonActionInput.value),
    allowEmptyPronunciation: elements.allowEmptyPronunciationInput.checked,
    allowEmptyTags: elements.allowEmptyTagsInput.checked,
    allowEmptyDefinitions: elements.allowEmptyDefinitionsInput.checked,
    toolNavOrder: collectToolNavOrder(),
  };
}

async function saveSettings(event, options = {}) {
  event.preventDefault();
  const dictionary = activeDictionary();
  if (!dictionary) {
    showToast(t("createDictionaryFirstToast"));
    return false;
  }

  if (!settingsFormIsDirty()) {
    if (options.showToast !== false) {
      showToast(t("noChangesToSave"));
    }
    return true;
  }

  const entrySearchSettings = collectEntrySearchSettingsForm();
  if (!entrySearchModel.searchSettingsHaveEnabledField(entrySearchSettings)) {
    showToast(t("searchFieldRequired"));
    elements.searchFieldEnabledInputs[0]?.focus();
    return false;
  }
  if (!validateSearchNormalizationForm(entrySearchSettings)) {
    return false;
  }

  const settings = collectDictionarySettingsFromForm(dictionary.settings);
  if (!settings.docsAutoSave) {
    clearTimeout(docsSaveTimer);
  }
  if (!settings.corpusAutoSave) {
    clearTimeout(corpusSaveTimer);
  }
  try {
    const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/settings`, {
      method: "PUT",
      body: JSON.stringify(settings),
    });
    applyDictionaryModulePayload(saved);
    resetEntryReadStateAfterSave();
    render();
    if (options.showToast !== false) {
      showToast(t("dictionarySaved"));
    }
  } catch (error) {
    showApiErrorToast(error, "dictionarySaveFailed");
    return false;
  }
  return true;
}

// Tag manager: one row per registry tag, every change saved at once. Row
// rendering and the moves it asks for stay apart: tagModel.tagMoveToIndex and
// tagMoveStep work on tag order alone, whatever the rows look like.
function tagManagerRows() {
  return tagUsageState.rows;
}

function tagManagerVisibleRows(rows = tagManagerRows()) {
  const query = normalize(tagManagerState.query);
  if (!query) {
    return rows;
  }
  return rows.filter((row) => (
    normalize(row.tag).includes(query) || normalize(row.displayLabel).includes(query)
  ));
}

function tagManagerActiveTag(rows, partOfSpeech) {
  const zoneRows = rows.filter((row) => row.partOfSpeech === partOfSpeech);
  const active = tagManagerState.activeTags[partOfSpeech ? "part" : "general"];
  return zoneRows.some((row) => row.tag === active) ? active : zoneRows[0]?.tag;
}

function tagShownText(row) {
  return row.displayLabel || row.tag;
}

function tagChipClasses(row) {
  return ["chip", row.partOfSpeech ? "part-chip" : "", row.color === "red" ? "highlight-tag" : ""]
    .filter(Boolean)
    .join(" ");
}

function tagRowHtml(row, rows, activeTag) {
  const active = row.tag === activeTag;
  const controlTabIndex = active ? "" : ' tabindex="-1"';
  const tag = escapeHtml(row.tag);
  const conflicts = row.displayAmbiguous
    ? rows.filter((other) => other !== row && tagShownText(other) === tagShownText(row))
    : [];
  const rowClasses = [
    "tag-row",
    row.entryCount ? "" : "is-unused",
    tagManagerState.highlighted.has(row.tag) ? "is-highlighted" : "",
  ].filter(Boolean).join(" ");
  const dragDisabled = Boolean(tagManagerState.query);
  return `
    <li class="${rowClasses}" data-tag="${tag}" tabindex="${active ? 0 : -1}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">
      <button class="ipa-rule-drag-handle tag-drag-handle" type="button" data-tag-control="handle"${dragDisabled ? ' aria-disabled="true"' : ' draggable="true"'}${controlTabIndex} data-app-tooltip="always" aria-label="${escapeHtml(t(dragDisabled ? "tagManagerDragDisabled" : "tagManagerDrag"))}">⋮⋮</button>
      <span class="tag-row-chip"><span class="${tagChipClasses(row)}" data-app-tooltip="overflow" aria-label="${tag}"><span>${escapeHtml(tagShownText(row))}</span>${row.displayLabel ? `<small class="tag-identity-raw">${tag}</small>` : ""}</span></span>
      <input class="tag-label-input" type="text" data-tag-control="label" value="${escapeHtml(row.displayLabel)}" placeholder="${tag}"${controlTabIndex} aria-label="${escapeHtml(formatText("tagManagerLabelFor", { tag: row.tag }))}">
      <button class="secondary-button tag-count-button" type="button" data-control-tone="neutral" data-tag-control="count"${row.entryCount ? "" : " disabled"}${controlTabIndex} aria-label="${escapeHtml(formatText("tagManagerCountFor", { tag: row.tag, count: row.entryCount }))}">${row.entryCount}</button>
      <label class="switch-label tag-color-switch"><input class="switch" type="checkbox" role="switch" data-tag-control="color"${row.color === "red" ? " checked" : ""}${controlTabIndex}><span>${escapeHtml(t("tagManagerRed"))}</span></label>
      <button class="secondary-button icon-button tag-more-button" type="button" data-control-tone="neutral" data-tag-control="more" aria-haspopup="menu"${controlTabIndex} data-app-tooltip="always" aria-label="${escapeHtml(formatText("tagManagerMoreFor", { tag: row.tag }))}">⋯</button>
      ${conflicts.length ? `<p class="tag-row-note">${conflicts.map((other) => `<button type="button" data-tag-control="conflict" data-tag-target="${escapeHtml(other.tag)}"${controlTabIndex}>${escapeHtml(formatText("tagManagerSameDisplay", { tag: other.tag }))}</button>`).join("")}</p>` : ""}
    </li>
  `;
}

// The compact view is for ordering. The tile is the row: it takes the row's
// focus, drag and menu, so those paths need not know which view is showing.
function tagTileHtml(row, activeTag) {
  const tag = escapeHtml(row.tag);
  const classes = [
    tagChipClasses(row),
    "tag-tile",
    row.entryCount ? "" : "is-unused",
    tagManagerState.highlighted.has(row.tag) ? "is-highlighted" : "",
  ].filter(Boolean).join(" ");
  return `
    <li class="tag-tile-item">
      <button class="${classes}" type="button" data-tag="${tag}" data-tag-control="more" tabindex="${row.tag === activeTag ? 0 : -1}"${tagManagerState.query ? "" : ' draggable="true"'} aria-haspopup="menu" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" aria-label="${escapeHtml(formatText("tagManagerMoreFor", { tag: row.tag }))}" data-app-tooltip="overflow" data-app-tooltip-label="${tag}"><span class="chip-label" data-tooltip-overflow>${tag}</span></button>
    </li>
  `;
}

function tagZoneHtml(partOfSpeech, rows, visibleRows) {
  const compact = tagManagerState.view === "compact";
  const zoneRows = visibleRows.filter((row) => row.partOfSpeech === partOfSpeech);
  const activeTag = tagManagerActiveTag(zoneRows, partOfSpeech);
  const addRow = !partOfSpeech && tagManagerState.adding
    ? `
      <li class="tag-row tag-add-row">
        <input id="tagManagerAddInput" type="text" data-tag-add placeholder="${escapeHtml(t("tagManagerAddPlaceholder"))}" aria-label="${escapeHtml(t("tagManagerAdd"))}" aria-describedby="tagManagerAddError">
        <p class="tag-row-note" id="tagManagerAddError" role="status">${escapeHtml(tagManagerState.addError)}</p>
      </li>
    `
    : "";
  const empty = !zoneRows.length && !addRow
    ? `<p class="tag-zone-empty">${escapeHtml(t(tagManagerState.query ? "tagManagerNoMatch" : (partOfSpeech ? "tagManagerPartZoneEmpty" : "tagManagerGeneralZoneEmpty")))}</p>`
    : "";
  return `
    <section class="settings-section tag-zone" data-surface="content-shell" data-tag-zone="${partOfSpeech ? "part" : "general"}">
      <div class="tag-zone-heading">
        <h3>${escapeHtml(t(partOfSpeech ? "tagManagerPartZone" : "tagManagerGeneralZone"))}</h3>
        <p class="field-help">${escapeHtml(t(partOfSpeech ? "tagManagerPartZoneHelp" : "tagManagerGeneralZoneHelp"))}</p>
      </div>
      ${empty}
      <ul class="tag-zone-list${compact ? " is-compact" : ""}">${zoneRows.map((row) => (compact ? tagTileHtml(row, activeTag) : tagRowHtml(row, rows, activeTag))).join("")}${addRow}</ul>
    </section>
  `;
}

function renderTagManagerSummary(rows) {
  const unused = rows.filter((row) => !row.entryCount).length;
  elements.tagManagerSummary.textContent = formatText("tagManagerSummary", { count: rows.length, unused });
}

function tagManagerZonesSignature() {
  const { status, rows } = tagUsageState;
  const { view, query, adding, addError, highlighted, activeTags } = tagManagerState;
  return stableJson({
    currentLanguage,
    status,
    rows,
    view,
    query,
    adding,
    addError,
    highlighted: [...highlighted],
    activeTags,
  });
}

// A rebuild keeps the focused control, and what was typed in it. Rows change
// from elsewhere too: focus leaving a display name saves it after Tab has
// already moved on.
function focusedTagControl() {
  const active = document.activeElement;
  const row = elements.tagManagerZones.contains(active) ? active.closest("[data-tag]") : null;
  return row
    ? { tag: row.dataset.tag, control: active.dataset.tagControl || "", value: active.value }
    : null;
}

function restoreTagControlFocus(focused) {
  const row = focused ? tagRowElement(focused.tag) : null;
  if (!row) {
    return;
  }
  const control = focused.control ? row.querySelector(`[data-tag-control="${focused.control}"]`) : row;
  (control || row).focus({ preventScroll: true });
  if (focused.control === "label") {
    control.value = focused.value;
  }
}

function tagRowElement(tag) {
  return [...elements.tagManagerZones.querySelectorAll("[data-tag]")].find((row) => row.dataset.tag === tag) || null;
}

function renderTagManagerZones() {
  const signature = tagManagerZonesSignature();
  if (signature !== tagManagerRenderedSignature) {
    tagManagerRenderedSignature = signature;
    const focused = focusedTagControl();
    const rows = tagManagerRows();
    const visibleRows = tagManagerVisibleRows(rows);
    if (tagUsageState.status === "error") {
      elements.tagManagerZones.innerHTML = `<div class="tag-zone-error"><p class="muted-text">${escapeHtml(t("tagManagerLoadFailed"))}</p><button class="secondary-button" type="button" data-control-tone="neutral" data-tag-retry>${escapeHtml(t("sourceCandidatesRetry"))}</button></div>`;
    } else if (tagUsageState.status === "success") {
      renderTagManagerSummary(rows);
      elements.tagManagerZones.innerHTML = `${tagZoneHtml(true, rows, visibleRows)}${tagZoneHtml(false, rows, visibleRows)}`;
      restoreTagControlFocus(focused);
    }
  }
  if (tagManagerState.pendingReveal) {
    const row = tagRowElement(tagManagerState.pendingReveal);
    if (row) {
      tagManagerState.pendingReveal = "";
      row.scrollIntoView({ block: "center" });
    }
  }
  if (tagManagerState.adding && tagManagerState.focusAdd) {
    tagManagerState.focusAdd = false;
    document.querySelector("#tagManagerAddInput")?.focus();
  }
}

function fillTagDisplayPanel(dictionary) {
  const settings = dictionarySettings(dictionary);
  elements.tagManagerDisplayPanel.querySelectorAll("[data-tag-pref]").forEach((input) => {
    if (input.type === "checkbox") {
      input.checked = settings[input.dataset.tagPref];
    } else if (document.activeElement !== input) {
      input.value = settings[input.dataset.tagPref];
    }
  });
  elements.entryListTagDisplayLimitHint.hidden = true;
}

// On narrow layouts the display panel opens in a drawer; the panel itself moves, so its
// controls stay the same in both places.
function openTagDisplayDrawer() {
  const drawer = elements.tagDisplayDrawer;
  elements.tagManagerDisplayPanel.removeAttribute("data-surface");
  drawer.append(elements.tagManagerDisplayPanel);
  elements.tagManagerDisplayToggle.setAttribute("aria-expanded", "true");
  showSideDrawer(drawer);
  // The scrolling panel itself would take the focus otherwise.
  elements.tagDisplayCloseButton.focus();
}

function closeTagDisplayDrawer() {
  const drawer = elements.tagDisplayDrawer;
  const panel = elements.tagManagerDisplayPanel;
  // A field being edited saves when it loses focus.
  if (panel.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  hideSideDrawer(drawer);
  panel.dataset.surface = "content-shell";
  drawer.before(panel);
  elements.tagManagerDisplayToggle.setAttribute("aria-expanded", "false");
  elements.tagManagerDisplayToggle.focus({ preventScroll: true });
}

function renderTagManagerViewControl() {
  elements.tagManagerViewControl.querySelectorAll("[data-tag-view]").forEach((button) => {
    const selected = button.dataset.tagView === tagManagerState.view;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-checked", String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
}

function renderTagManager(dictionary) {
  startTagUsageCheck(dictionary);
  fillTagDisplayPanel(dictionary);
  renderTagManagerViewControl();
  renderTagManagerZones();
}

function tagRegistryWithoutCounts(rows) {
  return rows.map(({ entryCount: _entryCount, ...row }) => row);
}

// Changes run one at a time, so a quick second drag moves from the first one's
// result, not from the order it started with.
function changeTagRegistry(change) {
  const dictionary = activeDictionary();
  tagManagerChangeQueue = tagManagerChangeQueue.then(async () => {
    try {
      const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/tag-registry/changes`, {
        method: "POST",
        body: JSON.stringify(change),
      });
      const updated = updateLoadedDictionary(dictionary.id, {
        updatedAt: saved.updatedAt,
        tagRegistry: tagRegistryWithoutCounts(saved.tagRegistry),
      });
      resetEntryReadStateAfterSave();
      setTagUsageRows(updated, saved.tagRegistry);
      render();
      return true;
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
      renderTagManagerZones();
      return false;
    }
  });
  return tagManagerChangeQueue;
}

async function moveTagRow(change) {
  const row = tagManagerRows().find((item) => item.tag === change.tag);
  const zone = tagManagerRows().filter((item) => item.partOfSpeech === change.partOfSpeech);
  const next = zone[zone.indexOf(row) + 1]?.tag ?? null;
  if (row.partOfSpeech === change.partOfSpeech && next === change.before) {
    return;
  }
  const moved = await changeTagRegistry({ op: "move", ...change });
  if (moved) {
    tagManagerState.activeTags[change.partOfSpeech ? "part" : "general"] = change.tag;
    tagManagerRenderedSignature = "";
    renderTagManagerZones();
  }
}

function setActiveTagRow(row) {
  const zoneKey = row.closest("[data-tag-zone]").dataset.tagZone;
  if (tagManagerState.activeTags[zoneKey] === row.dataset.tag) {
    return;
  }
  tagManagerState.activeTags[zoneKey] = row.dataset.tag;
  row.closest("[data-tag-zone]").querySelectorAll("[data-tag]").forEach((item) => {
    const active = item === row;
    item.tabIndex = active ? 0 : -1;
    item.querySelectorAll("[data-tag-control]").forEach((control) => {
      if (active) {
        control.removeAttribute("tabindex");
      } else {
        control.tabIndex = -1;
      }
    });
  });
  tagManagerRenderedSignature = tagManagerZonesSignature();
}

function focusTagRow(tag) {
  const row = tagRowElement(tag);
  if (row) {
    setActiveTagRow(row);
    row.focus({ preventScroll: true });
  }
}

function revealTagRow(tag) {
  tagRowElement(tag)?.scrollIntoView({ block: "nearest" });
  focusTagRow(tag);
}

// Opened by the ⋯ button, a click on a tile, or a right click at `position`.
function openTagRowMenu(trigger, position) {
  const { tag } = trigger.closest("[data-tag]").dataset;
  const row = tagManagerRows().find((item) => item.tag === tag);
  const moves = [
    ["tagManagerMoveTop", tagModel.tagMoveToIndex(tagManagerRows(), tag, row.partOfSpeech, 0)],
    ["tagManagerMoveBottom", tagModel.tagMoveToIndex(tagManagerRows(), tag, row.partOfSpeech, Number.POSITIVE_INFINITY)],
    [
      row.partOfSpeech ? "tagManagerMoveOutOfParts" : "tagManagerMoveToParts",
      tagModel.tagMoveToIndex(tagManagerRows(), tag, !row.partOfSpeech, Number.POSITIVE_INFINITY),
    ],
  ];
  // The compact view has no count button, so the way to the entries moves here.
  const entries = tagManagerState.view === "compact" && row.entryCount
    ? [{
      key: "entries",
      label: formatText("tagManagerViewEntries", { count: row.entryCount }),
      handler: () => openTagEntries(tag),
    }]
    : [];
  showContextMenu(position, formatText("tagManagerMoreFor", { tag }), [
    ...entries,
    ...moves.map(([key, change]) => ({
      key,
      label: t(key),
      handler: async () => {
        await moveTagRow(change);
        focusTagRow(tag);
      },
    })),
    {
      key: "delete",
      label: t("delete"),
      danger: true,
      disabledReason: row.entryCount ? t("tagManagerDeleteInUse") : "",
      handler: () => deleteTagRow(tag),
    },
  ], { returnFocus: trigger });
}

async function deleteTagRow(tag) {
  const confirmed = await appConfirm(formatText("tagManagerDeleteConfirm", { tag }), {
    title: t("tagManagerDeleteTitle"),
    danger: true,
    confirmText: t("delete"),
  });
  if (confirmed) {
    await changeTagRegistry({ op: "delete", tag });
  }
}

function commitTagLabel(input) {
  const { tag } = input.closest("[data-tag]").dataset;
  const row = tagManagerRows().find((item) => item.tag === tag);
  const displayLabel = input.value.trim();
  if (row && displayLabel !== row.displayLabel) {
    changeTagRegistry({ op: "update", tag, displayLabel });
  }
}

function openTagAddRow() {
  tagManagerState.adding = true;
  tagManagerState.addError = "";
  tagManagerState.focusAdd = true;
  tagManagerState.query = "";
  elements.tagManagerSearchInput.value = "";
  renderTagManagerZones();
}

function closeTagAddRow() {
  tagManagerState.adding = false;
  tagManagerState.addError = "";
  renderTagManagerZones();
}

async function commitTagAdd(input) {
  const tag = input.value.trim();
  if (!tag) {
    closeTagAddRow();
    return;
  }
  if (tagModel.tagHasSeparator(tag)) {
    tagManagerState.addError = t("tagManagerAddSeparator");
    const value = input.value;
    tagManagerState.focusAdd = true;
    renderTagManagerZones();
    document.querySelector("#tagManagerAddInput").value = value;
    return;
  }
  if (tagManagerRows().some((row) => row.tag === tag)) {
    closeTagAddRow();
    revealTagRow(tag);
    return;
  }
  tagManagerState.addError = "";
  if (await changeTagRegistry({ op: "add", tag, partOfSpeech: false })) {
    tagManagerState.focusAdd = true;
    tagManagerRenderedSignature = "";
    renderTagManagerZones();
  }
}

// Called with a saved preference: other settings are not sent, and the server
// keeps them.
async function saveTagPreference(field, value) {
  const dictionary = activeDictionary();
  try {
    const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/settings`, {
      method: "PUT",
      body: JSON.stringify({ [field]: value }),
    });
    const rows = tagManagerRows();
    applyDictionaryModulePayload(saved);
    resetEntryReadStateAfterSave();
    setTagUsageRows(activeDictionary(), rows);
    render();
  } catch (error) {
    showApiErrorToast(error, "saveFailed");
    fillTagDisplayPanel(activeDictionary());
  }
}

function commitTagDisplayLimit(input) {
  const raw = input.value.trim();
  const value = Number.parseInt(raw, 10);
  const valid = /^\d+$/.test(raw)
    && value >= MIN_ENTRY_LIST_TAG_DISPLAY_LIMIT
    && value <= MAX_ENTRY_LIST_TAG_DISPLAY_LIMIT;
  const saved = dictionarySettings().entryListTagDisplayLimit;
  input.value = valid ? value : saved;
  elements.entryListTagDisplayLimitHint.hidden = valid;
  if (valid && value !== saved) {
    saveTagPreference("entryListTagDisplayLimit", value);
  }
}

async function openTagManager(tags) {
  tagManagerState.highlighted = new Set(tags);
  tagManagerState.pendingReveal = tags[0] || "";
  tagManagerState.query = "";
  elements.tagManagerSearchInput.value = "";
  await showView("tags");
}

async function openTagEntries(tag) {
  await showView("editor");
  if (state.activeView === "editor") {
    await applyTagFilter({}, tag);
  }
}

// Slots run in list order, so the first one past the pointer can be searched for.
function firstSlotPast(slots, isPastPointer) {
  let low = 0;
  let high = slots.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (isPastPointer(slots[middle])) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

// Sorts a card within its parent list, previewing the drop with an insertion line.
// The list stays put until the drop, so a cancelled drag keeps the order. Card
// positions are read once when a drag starts, so each dragover only compares numbers
// and touches the page when the target changes. Offsets are from the list's corner,
// which stays right if the page scrolls. Alt+Up/Down on a focused handle moves one place.
function setupListDragSort(root, { item, handle = item, onMove }) {
  const marker = document.createElement("div");
  marker.className = "list-drop-marker";
  let drag = null;

  function setDropIndex(index) {
    drag.index = index;
    if (index === null) {
      marker.remove();
      return;
    }
    marker.style.top = `${drag.lines[index]}px`;
    if (marker.parentElement !== drag.list) {
      drag.list.append(marker);
    }
  }

  function finishDrag() {
    drag?.card.classList.remove("dragging");
    marker.remove();
    drag = null;
  }

  root.addEventListener("dragstart", (event) => {
    // A text selection drag can start on a text node, which has no closest().
    const card = event.target.closest?.(handle)?.closest(item);
    if (!card) {
      return;
    }
    const list = card.parentElement;
    const origin = list.getBoundingClientRect();
    const halfGap = (Number.parseFloat(getComputedStyle(list).rowGap) || 0) / 2;
    const rows = [...list.children].filter((row) => row !== card && row.matches(item));
    const slots = rows.map((row) => {
      const rect = row.getBoundingClientRect();
      return {
        top: rect.top - origin.top,
        middle: rect.top + rect.height / 2 - origin.top,
      };
    });
    drag = {
      card,
      list,
      rows,
      slots,
      lines: [...slots.map((slot) => slot.top - halfGap), origin.height + halfGap],
      index: null,
    };
    card.classList.add("dragging");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-conlexicon-list-item", "move");
  });
  root.addEventListener("dragover", (event) => {
    if (!drag) {
      return;
    }
    if (!drag.list.contains(event.target)) {
      setDropIndex(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const y = event.clientY - drag.list.getBoundingClientRect().top;
    const index = firstSlotPast(drag.slots, (slot) => y < slot.middle);
    if (index !== drag.index) {
      setDropIndex(index);
    }
  });
  root.addEventListener("dragleave", (event) => {
    if (drag && !drag.list.contains(event.relatedTarget)) {
      setDropIndex(null);
    }
  });
  root.addEventListener("drop", (event) => {
    if (!drag) {
      return;
    }
    event.preventDefault();
    const { card, list, rows, index } = drag;
    finishDrag();
    const before = rows[index] || null;
    if (index !== null && card.nextElementSibling !== before) {
      list.insertBefore(card, before);
      onMove?.(card);
    }
  });
  root.addEventListener("dragend", finishDrag);
  root.addEventListener("keydown", (event) => {
    if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key) || !event.target.matches(handle)) {
      return;
    }
    event.preventDefault();
    const card = event.target.closest(item);
    const list = card.parentElement;
    const rows = [...list.children].filter((row) => row.matches(item));
    const up = event.key === "ArrowUp";
    const neighbor = rows[rows.indexOf(card) + (up ? -1 : 1)];
    if (!neighbor) {
      return;
    }
    // The neighbor moves instead of the card, so the card never loses focus.
    list.insertBefore(neighbor, up ? card.nextSibling : card);
    hideAppTooltip();
    event.target.scrollIntoView({ block: "nearest" });
    onMove?.(card);
  });
}

// Row positions are read once when a drag starts. Nothing moves during the drag,
// so each dragover only compares numbers and touches the page when the target
// changes. Offsets are from the zone's corner, which stays right if the page scrolls.
function tagDragZones(tag) {
  return new Map([...elements.tagManagerZones.querySelectorAll("[data-tag-zone]")].map((zone) => {
    const origin = zone.getBoundingClientRect();
    const rows = [...zone.querySelectorAll("[data-tag]")].filter((row) => row.dataset.tag !== tag);
    const slots = rows.map((row) => {
      const rect = row.getBoundingClientRect();
      return {
        top: rect.top - origin.top,
        bottom: rect.bottom - origin.top,
        middleX: rect.left + rect.width / 2 - origin.left,
        middleY: rect.top + rect.height / 2 - origin.top,
      };
    });
    return [zone, { rows, slots }];
  }));
}

// Tiles wrap: one is past the pointer if its line is lower, or if it is further
// along the pointer's line. Past a line's end is the start of the next line.
function tagDropIndex(slots, x, y) {
  return firstSlotPast(slots, tagManagerState.view === "compact"
    ? (slot) => y < slot.top || (y < slot.bottom && x < slot.middleX)
    : (slot) => y < slot.middleY);
}

function tagDropTarget(event) {
  const zone = event.target.closest("[data-tag-zone]");
  if (!zone) {
    return null;
  }
  const { rows, slots } = tagDragState.zones.get(zone);
  const origin = zone.getBoundingClientRect();
  const index = tagDropIndex(slots, event.clientX - origin.left, event.clientY - origin.top);
  return {
    zone,
    partOfSpeech: zone.dataset.tagZone === "part",
    index,
    beforeRow: rows[index] || null,
  };
}

function setTagDropMarker(target) {
  const { marked, markedClass } = tagDragState;
  marked?.classList.remove(markedClass);
  const next = target?.beforeRow || target?.zone || null;
  const nextClass = target?.beforeRow ? "drop-before" : "drop-end";
  next?.classList.add(nextClass);
  tagDragState.marked = next;
  tagDragState.markedClass = nextClass;
  tagDragState.target = target;
}

function finishTagDrag() {
  if (!tagDragState) {
    return;
  }
  setTagDropMarker(null);
  elements.tagManagerZones.querySelector("[data-tag].dragging")?.classList.remove("dragging");
  tagDragState = null;
}

function handleTagZoneKeydown(event) {
  const row = event.target.closest("[data-tag]");
  if (event.target.matches("[data-tag-add]")) {
    if (event.isComposing) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      commitTagAdd(event.target);
    } else if (event.key === "Escape") {
      closeTagAddRow();
    }
    return;
  }
  if (!row) {
    return;
  }
  if (event.target.matches('[data-tag-control="label"]')) {
    if (event.isComposing) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      commitTagLabel(event.target);
    } else if (event.key === "Escape") {
      const saved = tagManagerRows().find((item) => item.tag === row.dataset.tag);
      event.target.value = saved.displayLabel;
    }
    return;
  }
  // Tiles wrap in tag order, so both axes step through that order.
  const key = (tagManagerState.view === "compact"
    && { ArrowLeft: "ArrowUp", ArrowRight: "ArrowDown" }[event.key]) || event.key;
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(key)) {
    return;
  }
  if (event.altKey && ["ArrowUp", "ArrowDown"].includes(key)) {
    event.preventDefault();
    const change = tagModel.tagMoveStep(tagManagerRows(), row.dataset.tag, key === "ArrowUp" ? -1 : 1);
    if (change) {
      moveTagRow(change);
    }
    return;
  }
  if (event.target !== row) {
    return;
  }
  event.preventDefault();
  const rows = [...row.closest("[data-tag-zone]").querySelectorAll("[data-tag]")];
  const index = rows.indexOf(row);
  const target = {
    ArrowUp: rows[index - 1],
    ArrowDown: rows[index + 1],
    Home: rows[0],
    End: rows.at(-1),
  }[key];
  if (target) {
    revealTagRow(target.dataset.tag);
  }
}

function renderLanguageDocs(dictionary) {
  const markdown = ensureDocsDraft(dictionary)?.markdown || "";
  elements.docsPanel.dataset.mode = docsViewMode;
  elements.docsModeControl.querySelectorAll("[data-doc-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.docMode === docsViewMode);
    button.setAttribute("aria-checked", String(button.dataset.docMode === docsViewMode));
    button.tabIndex = button.dataset.docMode === docsViewMode ? 0 : -1;
  });

  if (document.activeElement !== elements.docsMarkdownInput && elements.docsMarkdownInput.value !== markdown) {
    elements.docsMarkdownInput.value = markdown;
  }
  elements.docsPreview.innerHTML = renderMarkdown(markdown);
  if (dictionary && dictionarySettings(dictionary).docsAutoSave && docsFormIsDirty(dictionary)) {
    scheduleDocsSave();
  }
}

function ensureDocsDraft(dictionary = activeDictionary()) {
  if (!dictionary) {
    return null;
  }
  if (!docsDraftState || docsDraftState.dictionaryId !== dictionary.id) {
    docsDraftState = {
      dictionaryId: dictionary.id,
      markdown: String(dictionary.docs?.markdown || ""),
    };
  }
  return docsDraftState;
}

function docsFormIsDirty(dictionary = activeDictionary()) {
  if (!dictionary || docsDraftState?.dictionaryId !== dictionary.id) {
    return false;
  }
  return docsDraftState.markdown !== String(dictionary.docs?.markdown || "");
}

// Without auto-save, closing the page would drop the draft, so the browser asks first.
function docsHasUnsavedChangesOnExit(dictionary) {
  return !dictionarySettings(dictionary).docsAutoSave && docsFormIsDirty(dictionary);
}

// With auto-save, the draft goes into the shell's exit /autosave request.
function docsExitAutosave(dictionary) {
  if (!dictionarySettings(dictionary).docsAutoSave || !docsFormIsDirty(dictionary)) {
    return null;
  }
  return { docs: { ...(dictionary.docs || {}), markdown: docsDraftState.markdown } };
}

async function runDocsSaveQueue() {
  let savedAny = false;
  while (docsSaveRequested) {
    docsSaveRequested = false;
    const dictionary = activeDictionary();
    if (!dictionary) {
      return savedAny;
    }
    const draft = ensureDocsDraft(dictionary);
    const docs = {
      ...(dictionary.docs || {}),
      markdown: draft.markdown,
    };
    const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/docs`, {
      method: "PUT",
      body: JSON.stringify(docs),
    });
    applyDictionaryModulePayload(saved);
    savedAny = true;

    // Preserve the live editor and save input made while the request was pending.
    if (docsDraftState === draft && activeDictionary()?.id === dictionary.id) {
      clearTimeout(docsSaveTimer);
      docsSaveTimer = null;
      if (docsFormIsDirty()) {
        docsSaveRequested = true;
      }
    }
  }
  return savedAny;
}

async function saveLanguageDocs(showSavedToast = true) {
  const dictionary = activeDictionary();
  if (!dictionary) {
    showToast(t("createDictionaryFirstToast"));
    return false;
  }
  clearTimeout(docsSaveTimer);
  docsSaveTimer = null;
  if (!docsSavePromise && !docsFormIsDirty(dictionary)) {
    if (showSavedToast) {
      showToast(t("noChangesToSave"));
    }
    return true;
  }
  ensureDocsDraft(dictionary);
  docsSaveRequested = true;
  if (!docsSavePromise) {
    docsSavePromise = runDocsSaveQueue().finally(() => {
      docsSavePromise = null;
    });
  }
  try {
    await docsSavePromise;
    if (showSavedToast) {
      showToast(t("docsSaved"));
    }
    return true;
  } catch (error) {
    if (showSavedToast) {
      showApiErrorToast(error, "saveFailed");
    } else {
      console.error(error);
    }
    return false;
  }
}

function scheduleDocsSave() {
  clearTimeout(docsSaveTimer);
  const dictionary = activeDictionary();
  if (!dictionary || !dictionarySettings(dictionary).docsAutoSave || !docsFormIsDirty(dictionary)) {
    return;
  }
  docsSaveTimer = setTimeout(() => {
    saveLanguageDocs(false).catch((error) => console.error(error));
  }, 700);
}

function createCorpusViewState() {
  return {
    query: "",
    selectedItemId: "",
    collapsedGroups: new Set(),
  };
}

function activeCorpusViewState() {
  const dictionaryId = state.activeDictionaryId || "__none__";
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

function corpusApiPath(dictionary, suffix = "") {
  return `/api/dictionaries/${encodeURIComponent(dictionary.id)}/corpus${suffix}`;
}

function corpusItemApiPath(dictionary, itemId, suffix = "") {
  return corpusApiPath(dictionary, `/items/${encodeURIComponent(itemId)}${suffix}`);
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
    const { groups } = await api(corpusApiPath(dictionary, "/groups"));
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
  page.promise = api(`${corpusApiPath(dictionary, "/items")}?${params}`)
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

function corpusItemLabel(item) {
  if (item.name) {
    return item.name;
  }
  const parsed = glossModel.parseGloss(item.content);
  // Items joined by @ read as one word, as they are typeset.
  const glaText = parsed.gloss.gla
    .map((value, index) => `${index > 0 && !parsed.gloss.glaLayout.joins.includes(index) ? " " : ""}${glossModel.glossInlinePlainText(value)}`)
    .join("");
  const glossText = glossModel.glossInlinePlainText(parsed.gloss.preamble)
    || glaText
    || glossModel.glossInlinePlainText(parsed.gloss.ft);
  const text = glossText
    || (parsed.plainLines[0] ? glossModel.glossInlinePlainText(parsed.plainLines[0]) : "")
    || glossSourceLines(item.content).map((line) => line.trim()).find(Boolean)
    || "";
  return text || t("corpusItemFallback");
}

function corpusGroupLabel(name) {
  return name || t("corpusUngrouped");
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
        <span class="corpus-group-name">${escapeHtml(corpusGroupLabel(row.name))}</span>
        <span class="corpus-group-count">${escapeHtml(String(row.count))}</span>
      </button>
      <button class="corpus-group-menu-button" type="button" data-corpus-group-menu="${name}" aria-haspopup="menu" aria-label="${escapeHtml(formatText("corpusGroupActions", { group: corpusGroupLabel(row.name) }))}">⋯</button>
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
    <span class="corpus-item-label">${escapeHtml(corpusItemLabel(item))}</span>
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
  const card = [...elements.corpusItemList.querySelectorAll("[data-corpus-item-id]")]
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
  const dictionary = activeDictionary();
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
  elements.corpusPanel.classList.toggle("is-empty", !loading && !rows.length && !searchKey);
  if (!rows.length) {
    // Keep the current window while a save refreshes the same list.
    if (loading && corpusVirtualList.resetToken === listKey && corpusVirtualList.items.length) {
      return;
    }
    const empty = document.createElement("p");
    empty.className = "corpus-empty-list";
    empty.textContent = loading ? t("loading") : t(searchKey ? "noCorpusMatches" : "noCorpusItems");
    renderVirtualListEmpty(elements.corpusItemList, corpusVirtualList, empty);
    return;
  }
  renderVirtualList(elements.corpusItemList, corpusVirtualList, rows, {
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
    if (activeDictionary()?.id !== dictionary.id || activeCorpusViewState().selectedItemId !== itemId) {
      return false;
    }
    setCorpusDraft(dictionary, item);
    return true;
  } catch (error) {
    if (activeDictionary()?.id !== dictionary.id || activeCorpusViewState().selectedItemId !== itemId) {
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
    if (dictionarySettings().corpusAutoSave) {
      return await saveCorpus(false);
    }
  } catch (error) {
    showApiErrorToast(error, "saveFailed");
    return false;
  }
  return confirmUnsavedChanges(t("unsavedCorpusConfirm"), {
    save: () => saveCorpus(false),
    discard: discardCorpusDraft,
  });
}

async function selectCorpusItem(itemId) {
  const dictionary = activeDictionary();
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
  elements.corpusSearchInput.value = "";
  viewState.collapsedGroups.delete(location.group);
  if (!corpusListState.groups) {
    await loadCorpusGroups(dictionary);
  }
  await loadCorpusPage(dictionary, `group:${location.group}`, Math.floor(location.index / CORPUS_PAGE_SIZE));
  renderCorpusList();
  requestAnimationFrame(() => {
    scrollVirtualListItemIntoView(corpusVirtualList, `item:${itemId}`, "auto");
  });
}

async function openCorpusItem(itemId) {
  await showView("corpus");
  const dictionary = activeDictionary();
  if (state.activeView !== "corpus" || !dictionary) {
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
  const dictionary = activeDictionary();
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
      scrollVirtualListItemIntoView(corpusVirtualList, `item:${itemId}`, "auto");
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
    updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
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
  const list = elements.corpusItemList;
  const { offsets, indexByKey } = corpusVirtualList;
  const name = corpusDrag.sourceKey.slice("group:".length);
  const headerIndex = indexByKey.get(`group:${name}`);
  const itemCount = corpusListState.groups?.find((group) => group.name === name)?.count;
  if (headerIndex === undefined || !itemCount) {
    return null;
  }
  const y = clientY - list.getBoundingClientRect().top + list.scrollTop;
  const rowIndex = virtualListIndexAt(offsets, y);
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
  const list = elements.corpusItemList;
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
    const list = elements.corpusItemList;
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
  elements.corpusItemList.querySelectorAll(".corpus-item-card.dragging").forEach((card) => card.classList.remove("dragging"));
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
  showContextMenu(position, formatText("corpusGroupActions", { group: corpusGroupLabel(name) }), [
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
  ], { returnFocus });
}

function openCorpusItemMenu(itemId, event, returnFocus) {
  const item = cachedCorpusItem(itemId);
  if (!item) {
    return;
  }
  showContextMenu(event, formatText("corpusItemActions", { name: corpusItemLabel(corpusShownItem(item)) }), [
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
  ], { returnFocus });
}

function focusCorpusGroupMenuButton(name) {
  const button = [...elements.corpusItemList.querySelectorAll("[data-corpus-group-menu]")]
    .find((element) => element.dataset.corpusGroupMenu === name);
  button?.focus({ preventScroll: true });
}

// The clipboard write is started within the click, with a promise for the
// text, because Safari only allows writes during a user action; an empty
// group rejects that promise, so the clipboard keeps what it had.
async function copyCorpusGroupExpex(group) {
  const dictionary = activeDictionary();
  if (!dictionary) {
    return;
  }
  syncCorpusEditorToDraft();
  const draftState = corpusDraftState;
  const unsaved = corpusFormIsDirty(dictionary)
    && [draftState.saved.group, draftState.draft.group.trim()].includes(group);
  const request = api(`${corpusApiPath(dictionary, "/expex")}?${new URLSearchParams({ group })}`);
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
    if (dictionarySettings(dictionary).corpusAutoSave && corpusFormIsDirty(dictionary)) {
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
      result = await api(corpusApiPath(dictionary, "/groups/rename"), {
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
    scrollVirtualListItemIntoView(corpusVirtualList, `group:${to}`, "auto");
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
    const groupInput = elements.corpusEditor.querySelector('.corpus-form [data-field="group"]');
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
  return updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
}

async function renameCorpusGroup(from) {
  const dictionary = activeDictionary();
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

const GLOSS_FORMAT_COMMANDS = Object.freeze([
  { command: "textbf", key: "b", label: "glossFormatBold", glyph: '<b aria-hidden="true">B</b>' },
  { command: "textit", key: "i", label: "glossFormatItalic", glyph: '<i aria-hidden="true">I</i>' },
  { command: "textsc", key: "k", label: "glossFormatSmallCaps", glyph: '<span class="gloss-format-small-caps" aria-hidden="true">Sc</span>' },
]);

function glossFormatToolsHtml() {
  return `
    <div class="gloss-format-tools" role="toolbar" data-i18n-aria-label="glossFormatTools" aria-label="${escapeHtml(t("glossFormatTools"))}">
      ${GLOSS_FORMAT_COMMANDS.map(({ command, key, label, glyph }) => `
        <button class="secondary-button gloss-format-button" data-control-tone="neutral" type="button" data-gloss-command="${command}" aria-keyshortcuts="Control+${key.toUpperCase()} Meta+${key.toUpperCase()}" data-app-tooltip="always" data-app-tooltip-label="${escapeHtml(`${t(label)}  Ctrl ${key.toUpperCase()}`)}" data-i18n-aria-label="${label}" aria-label="${escapeHtml(t(label))}">${glyph}</button>
      `).join("")}
    </div>
  `;
}

// The edit goes through execCommand so that it joins the box's undo history
// and fires input like typing does; assigning the value would do neither.
// An edit that replaces nothing with nothing only moves the caret.
function applyGlossEdit(textarea, edit) {
  textarea.focus();
  if (edit.text || edit.start !== edit.end) {
    textarea.setSelectionRange(edit.start, edit.end);
    const applied = edit.text
      ? document.execCommand("insertText", false, edit.text)
      : document.execCommand("delete");
    if (!applied) {
      // execCommand is deprecated; if a browser drops it, the edit still
      // happens, only without undo.
      textarea.setRangeText(edit.text, edit.start, edit.end);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
}

function applyGlossInlineMark(textarea, command) {
  applyGlossEdit(textarea, glossModel.toggleGlossInlineMark(
    textarea.value, textarea.selectionStart, textarea.selectionEnd, command,
  ));
}

// Braces pair up while typing in the same boxes. beforeinput gives the typed
// character on every keyboard layout, and leaves pasting and IME input alone.
function handleGlossBraceInput(event) {
  const textarea = event.target;
  if (!textarea.matches?.("textarea[data-gloss-format]") || event.isComposing
    || textarea.selectionStart !== textarea.selectionEnd) {
    return;
  }
  const input = event.inputType === "insertText" ? event.data
    : event.inputType === "deleteContentBackward" ? "Backspace" : "";
  const edit = glossModel.glossBraceEdit(textarea.value, textarea.selectionStart, input);
  if (edit) {
    event.preventDefault();
    applyGlossEdit(textarea, edit);
  }
}

// Ctrl/Cmd+click on an item or word of the preview puts the caret at its
// start in the content box. A plain click or drag still selects text to copy.
function jumpToGlossSource(event) {
  const mark = (event.ctrlKey || event.metaKey) && event.target.closest("[data-corpus-preview] [data-gloss-source]");
  if (!mark) {
    return false;
  }
  const textarea = elements.corpusEditor.querySelector('[data-field="content"]');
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

// Ctrl/Cmd+B, I and K format the corpus content box and the new example
// boxes. K is small caps there instead of the entry search.
function handleGlossFormatShortcut(event) {
  const textarea = event.target;
  if (!textarea.matches?.("textarea[data-gloss-format]") || event.isComposing || event.keyCode === 229
    || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
    return false;
  }
  const format = GLOSS_FORMAT_COMMANDS.find(({ key }) => key === event.key.toLocaleLowerCase());
  if (!format) {
    return false;
  }
  event.preventDefault();
  if (!event.repeat) {
    applyGlossInlineMark(textarea, format.command);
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
    return `${renderLines(glossSourceLines(content), (line, index) => glossMarkedWordsHtml(line, "raw", index, escapeHtml))}${glossParseHintHtml(parsed.issues)}`;
  }
  const settings = dictionarySettings();
  if (parsed.kind !== "gloss") {
    return renderLines(parsed.plainLines, (line, index) => glossMarkedWordsHtml(line, "plain", index), glossStyleClassNames("preamble", settings));
  }
  return `<span class="corpus-content">${renderGlossBodyHtml(parsed.gloss, settings, { marked: true })}</span>`;
}

// The open form is kept while it shows the same item, so renders never replace
// the fields being typed in or their undo history. Language changes and
// explicit discards rebuild the form.
function renderCorpusEditor({ force = false } = {}) {
  const draftState = corpusDraftState;
  if (!draftState) {
    const hasItems = Boolean(corpusListState?.groups?.length);
    const selecting = Boolean(activeCorpusViewState().selectedItemId);
    elements.corpusEditor.innerHTML = `<p class="corpus-empty-editor">${escapeHtml(t(selecting ? "loading" : hasItems ? "noCorpusSelection" : "noCorpusItems"))}</p>`;
    return;
  }
  const groupNames = (corpusListState?.groups || []).map((group) => group.name).filter(Boolean);
  const autoSave = dictionarySettings().corpusAutoSave;
  const currentForm = elements.corpusEditor.querySelector(".corpus-form");
  if (!force && currentForm?.dataset.corpusItemId === draftState.itemId) {
    currentForm.querySelector("[data-corpus-meta]").textContent = corpusGroupLabel(draftState.saved.group);
    currentForm.querySelector("#corpusGroupOptions").innerHTML = groupNames.map((name) => `<option value="${escapeHtml(name)}"></option>`).join("");
    currentForm.querySelector("[data-corpus-preview]").innerHTML = renderCorpusContentHtml(draftState.draft.content);
    currentForm.querySelector("[data-corpus-save-actions]").hidden = autoSave;
    renderCorpusLinks();
    return;
  }
  elements.corpusEditor.innerHTML = `
    <form class="corpus-form" data-corpus-item-id="${escapeHtml(draftState.itemId)}" autocomplete="off">
      <div class="form-heading compact-heading">
        <div>
          <p class="eyebrow" data-i18n="corpusItem">${escapeHtml(t("corpusItem"))}</p>
          <p class="corpus-item-meta" data-corpus-meta>${escapeHtml(corpusGroupLabel(draftState.saved.group))}</p>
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
          ${glossFormatToolsHtml()}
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
  const form = elements.corpusEditor.querySelector(".corpus-form");
  form.querySelector('[data-field="name"]').value = draftState.draft.name;
  form.querySelector('[data-field="group"]').value = draftState.draft.group;
  form.querySelector('[data-field="content"]').value = draftState.draft.content;
  observeAutoHeightTextareas(form);
  renderCorpusLinks();
}

function renderCorpusLinks() {
  const host = elements.corpusEditor.querySelector("[data-corpus-links]");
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
      <span class="corpus-link-text"><strong>${escapeHtml(link.lemma)}</strong> ${definitionSummaryItemHtml(corpusLinkSummaryItem(link))}</span>
      <span class="corpus-link-actions">
        <button class="secondary-button" data-control-tone="neutral" type="button" data-corpus-open-entry="${escapeHtml(link.entryId)}" data-i18n="openEntry">${escapeHtml(t("openEntry"))}</button>
        <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-corpus-unlink="${escapeHtml(link.definitionId)}" data-app-tooltip="always" data-i18n-aria-label="unlinkExample" aria-label="${escapeHtml(t("unlinkExample"))}">
          ${UNLINK_ICON_HTML}
        </button>
      </span>
    </li>
  `).join("")}</ul>`;
}

// The linked definition as a summary item, numbered by its place in the entry.
function corpusLinkSummaryItem(link) {
  return { meaning: link.meaning, number: link.definitionPosition + 1, parts: definitionOwnParts(link) };
}

function corpusLinkText(link) {
  const { meaning, number, parts } = corpusLinkSummaryItem(link);
  return [link.lemma, `${number}.`, definitionSummaryPartsText(parts), meaning].filter(Boolean).join(" ");
}

// Removes one definition's link to the open item; both stay. The item's own
// text is not saved or changed.
async function unlinkCorpusDefinition(definitionId) {
  const dictionary = activeDictionary();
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
  updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
  resetEntryReadStateAfterSave();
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
  const form = elements.corpusEditor.querySelector(".corpus-form");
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
    const preview = elements.corpusEditor.querySelector("[data-corpus-preview]");
    if (preview && corpusDraftState) {
      preview.innerHTML = renderCorpusContentHtml(corpusDraftState.draft.content);
    }
    refreshCorpusDraftRow();
  });
}

function corpusFormIsDirty(dictionary = activeDictionary()) {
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
  if (corpusDraftState === draftState && activeDictionary()?.id === dictionary.id) {
    const form = elements.corpusEditor.querySelector(".corpus-form");
    if (created) {
      // Adopt the server ID without replacing the fields or their undo history.
      activeCorpusViewState().selectedItemId = result.item.id;
      form.dataset.corpusItemId = result.item.id;
      form.querySelector("[data-corpus-saved-actions]").hidden = false;
    }
    form.querySelector("[data-corpus-meta]").textContent = corpusGroupLabel(draftState.saved.group);
  }
  const savedDictionary = updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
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
    resetEntryReadStateAfterSave();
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
    const keepalive = creating && dictionarySettings(dictionary).corpusAutoSave
      && new Blob([body]).size <= 64 * 1024;
    if (creating) {
      draftState.creating = { snapshot, keepalive };
    }
    const path = creating ? corpusApiPath(dictionary, "/items") : corpusItemApiPath(dictionary, draftState.itemId);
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
  const dictionary = activeDictionary();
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
  const dictionary = activeDictionary();
  if (!dictionary || corpusGroupRenameInFlight || !dictionarySettings(dictionary).corpusAutoSave || !corpusFormIsDirty(dictionary)) {
    return;
  }
  corpusSaveTimer = setTimeout(() => {
    saveCorpus(false).catch((error) => showApiErrorToast(error, "saveFailed"));
  }, 700);
}

function corpusHasUnsavedChangesOnExit(dictionary) {
  const creation = corpusDraftState?.dictionaryId === dictionary.id ? corpusDraftState.creating : null;
  return (!dictionarySettings(dictionary).corpusAutoSave && corpusFormIsDirty(dictionary))
    // A first save needs its response before any newer edits can be sent by ID.
    || Boolean(creation && (!creation.keepalive || !corpusTextsEqual(creation.snapshot, corpusDraftState.draft)));
}

// A saved item goes into the shell's exit /autosave request. An item without an ID is
// created through the save queue instead, so repeated exit events share one request.
function corpusExitAutosave(dictionary) {
  syncCorpusEditorToDraft();
  // A rename in flight saved the draft before it started.
  if (!dictionarySettings(dictionary).corpusAutoSave || !corpusFormIsDirty(dictionary) || corpusGroupRenameInFlight) {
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
  const dictionary = activeDictionary();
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
  elements.corpusSearchInput.value = "";
  setCorpusDraft(dictionary, { id: "", name: "", group, content: "" }, { anchorItemId });
  renderCorpusList();
  elements.corpusEditor.querySelector('[data-field="content"]').focus();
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
  const dictionary = activeDictionary();
  if (!dictionary || !item?.id) {
    return;
  }
  const path = corpusItemApiPath(dictionary, item.id);
  const name = corpusItemLabel(corpusShownItem(item));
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
    updateLoadedDictionary(dictionary.id, { updatedAt: result.updatedAt });
    if (result.entryIds.length) {
      resetEntryReadStateAfterSave();
    }
    await resetCorpusListData(dictionary);
    corpusListState.syncedUpdatedAt = result.updatedAt;
    renderCorpusEditor();
    showToast(t("corpusItemDeleted"));
  } catch (error) {
    showApiErrorToast(error, "saveFailed");
  }
}

function renderCorpus(dictionary = activeDictionary()) {
  if (!dictionary) {
    elements.corpusItemList.innerHTML = "";
    elements.corpusEditor.innerHTML = "";
    return;
  }
  if (corpusDraftState && corpusDraftState.dictionaryId !== dictionary.id) {
    corpusDraftState = null;
  }
  const stale = !corpusListState
    || corpusListState.dictionaryId !== dictionary.id
    || corpusListState.syncedUpdatedAt !== (dictionary.updatedAt || "");
  const viewState = activeCorpusViewState();
  elements.corpusSearchInput.value = viewState.query;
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

function renderCorpusLocale(dictionary = activeDictionary()) {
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

// Whatever the content has is shown: the preamble, then \gla, \glb and \glc
// aligned item by item, then the free translation.
// With `marked`, as in the corpus preview, every item and word carries where it
// comes from, so Ctrl/Cmd+click can find it in the content box.
function renderGlossBodyHtml(gloss, settings, { marked = false } = {}) {
  const rows = ["gla", "glb", "glc"]
    .filter((key) => gloss[key].length)
    .map((key) => ({ key, tokens: gloss[key] }));
  const output = [];
  if (gloss.preamble) {
    output.push(renderCorpusGlossPreamble(gloss.preamble, settings, marked));
  }
  if (rows.length) {
    output.push(renderCorpusGlossRowGroup(rows, settings, gloss.glaLayout, marked));
  }
  if (gloss.ft) {
    output.push(`<span class="corpus-gloss-group"><span class="corpus-gloss-row gloss-ft">${marked
      ? `<span class="${glossStyleClassNames("ft", settings)}">${glossMarkedWordsHtml(gloss.ft, "ft")}</span>`
      : renderCorpusGlossToken("ft", gloss.ft, settings)}</span></span>`);
  }
  return output.join("") || escapeHtml(t("corpusItemFallback"));
}

function renderCorpusGlossPreamble(preamble, settings, marked) {
  return `<span class="corpus-gloss-group corpus-gloss-preamble ${glossStyleClassNames("preamble", settings)}">${marked ? glossMarkedWordsHtml(preamble, "preamble") : renderGlossInlineHtml(preamble)}</span>`;
}

function glossSourceAttributes(area, index, line = 0) {
  return ` data-gloss-source="${area}" data-gloss-index="${index}" data-gloss-line="${line}"`;
}

// Running text word by word; the spaces between words stay as written, so it
// looks the same as the text rendered in one piece.
function glossMarkedWordsHtml(text, area, line = 0, renderWord = renderGlossInlineHtml) {
  let end = 0;
  const words = glossModel.glossLevelTokens(text).map(({ text: word, start }, index) => {
    const gap = escapeHtml(text.slice(end, start));
    end = start + word.length;
    return `${gap}<span${glossSourceAttributes(area, index, line)}>${renderWord(word)}</span>`;
  });
  return words.join("") + escapeHtml(text.slice(end));
}

// A lone \gla row keeps its layout as text: + breaks the line and @ joins
// two items.
function renderUnalignedGlossRow(row, settings, layout, marked) {
  const glaLayout = row.key === "gla" ? layout : null;
  return row.tokens.map((value, index) => {
    const separator = index === 0
      ? ""
      : glaLayout?.breaks.includes(index) ? "<br>" : glaLayout?.joins.includes(index) ? "" : " ";
    return separator + renderCorpusGlossToken(row.key, value, settings, marked ? glossSourceAttributes(row.key, index) : "");
  }).join("");
}

// Lower levels align with the \gla items that are not \nogloss, and items
// beyond the \gla items get columns of their own.
function corpusGlossColumns(rows, layout) {
  const glaRow = rows.findIndex((row) => row.key === "gla");
  if (glaRow === -1) {
    const count = Math.max(...rows.map(({ tokens }) => tokens.length));
    return Array.from({ length: count }, (_, column) => ({
      cells: rows.map(({ tokens }) => (column < tokens.length ? { value: tokens[column], index: column } : null)),
      breakBefore: false,
      joinBefore: false,
    }));
  }
  const glaCount = rows[glaRow].tokens.length;
  const glossedColumns = Array.from({ length: glaCount }, (_, column) => column)
    .filter((column) => !layout.nogloss.includes(column));
  const extra = Math.max(0, ...rows.map(({ tokens }, index) => (index === glaRow ? 0 : tokens.length - glossedColumns.length)));
  const columns = Array.from({ length: glaCount + extra }, (_, column) => ({
    cells: rows.map(() => null),
    breakBefore: layout.breaks.includes(column),
    joinBefore: layout.joins.includes(column),
  }));
  rows.forEach(({ tokens }, rowIndex) => {
    tokens.forEach((token, index) => {
      const column = rowIndex === glaRow
        ? index
        : index < glossedColumns.length ? glossedColumns[index] : glaCount + index - glossedColumns.length;
      columns[column].cells[rowIndex] = { value: token, index };
    });
  });
  return columns;
}

function renderCorpusGlossRowGroup(rows, settings, layout, marked) {
  if (rows.length === 1) {
    return `
      <span class="corpus-gloss-group">
        <span class="corpus-gloss-row gloss-${rows[0].key}">${renderUnalignedGlossRow(rows[0], settings, layout, marked)}</span>
      </span>
    `;
  }
  // Each aligned item is a column holding its levels, and the columns wrap
  // like words: + starts a new line, and columns joined by @ stay together
  // without a gap. Read column by column the levels would interleave, so
  // assistive technology gets the levels line by line instead.
  const rowText = rows.map(({ tokens }) => tokens
    .map((value) => glossModel.glossInlinePlainText(value))
    .filter(Boolean)
    .join(" "));
  const renderColumn = ({ cells }) => `<span class="gloss-column">${cells.map((cell, rowIndex) => (
    cell === null
      ? `<span class="${glossStyleClassNames(rows[rowIndex].key, settings)}"></span>`
      : renderCorpusGlossToken(rows[rowIndex].key, cell.value, settings, marked ? glossSourceAttributes(rows[rowIndex].key, cell.index) : "")
  )).join("")}</span>`;
  // Lines split at each +, and each line holds clusters of columns joined by @.
  const lines = [[]];
  corpusGlossColumns(rows, layout).forEach((column) => {
    if (column.breakBefore) {
      lines.push([]);
    }
    const line = lines[lines.length - 1];
    if (column.joinBefore && line.length) {
      line[line.length - 1].push(column);
    } else {
      line.push([column]);
    }
  });
  return `
    <span class="corpus-gloss-group aligned">
      <span class="visually-hidden">${rowText.map(escapeHtml).join("<br>")}</span>
      ${lines.map((clusters) => `<span class="gloss-columns" aria-hidden="true">${clusters.map((columns) => (
        columns.length > 1
          ? `<span class="gloss-column-cluster">${columns.map(renderColumn).join("")}</span>`
          : renderColumn(columns[0])
      )).join("")}</span>`).join("")}
    </span>
  `;
}

function renderCorpusGlossToken(key, value, settings, attributes = "") {
  return `<span class="${glossStyleClassNames(key, settings)}"${attributes}>${renderGlossInlineHtml(value)}</span>`;
}

function fillMorphologyFunctionsForm(dictionary) {
  const functions = morphologyFunctionConfig(dictionary);
  elements.morphologyLeftVObjectsInput.value = functions.leftV.join("，");
  elements.morphologyRightVObjectsInput.value = functions.rightV.join("，");
}

function collectMorphologyFunctions() {
  return morphologyModel.normalizeMorphologyFunctions({
    leftV: elements.morphologyLeftVObjectsInput.value,
    rightV: elements.morphologyRightVObjectsInput.value,
  });
}

async function saveMorphologyFunctions(event) {
  event.preventDefault();
  const dictionary = activeDictionary();
  if (!dictionary) {
    showToast(t("createDictionaryFirstToast"));
    return false;
  }
  if (!morphologyFunctionsFormIsDirty()) {
    showToast(t("noChangesToSave"));
    return true;
  }
  const morphology = normalizeMorphology({
    ...dictionary.morphology,
    functions: collectMorphologyFunctions(),
  });
  const functionErrors = morphologyModel.validateMorphologyFunctionUsage(morphology);
  if (functionErrors.length) {
    await appConfirm(functionErrors.join("\n"), {
      title: t("invalidMorphologyFunctionObjects"),
      alert: true,
    });
    return false;
  }
  try {
    const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/morphology`, {
      method: "PUT",
      body: JSON.stringify(morphology),
    });
    applyDictionaryModulePayload(saved);
    resetEntryReadStateAfterSave();
    render();
    showToast(t("dictionarySaved"));
    return true;
  } catch (error) {
    showApiErrorToast(error, "dictionarySaveFailed");
    return false;
  }
}

function renderMarkdown(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const html = [];
  let paragraph = [];
  let list = [];
  let inCode = false;
  let codeLines = [];

  const flushParagraph = () => {
    if (!paragraph.length) {
      return;
    }
    html.push(`<p>${renderInlineMarkdown(paragraph.join(" "))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list.length) {
      return;
    }
    html.push(`<ul>${list.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join("")}</ul>`);
    list = [];
  };

  lines.forEach((line) => {
    if (line.trim().startsWith("```")) {
      if (inCode) {
        html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        flushParagraph();
        flushList();
        inCode = true;
      }
      return;
    }

    if (inCode) {
      codeLines.push(line);
      return;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      return;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      html.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
      return;
    }

    const listItem = line.match(/^\s*[-*]\s+(.+)$/);
    if (listItem) {
      flushParagraph();
      list.push(listItem[1]);
      return;
    }

    const quote = line.match(/^\s*>\s+(.+)$/);
    if (quote) {
      flushParagraph();
      flushList();
      html.push(`<blockquote>${renderInlineMarkdown(quote[1])}</blockquote>`);
      return;
    }

    flushList();
    paragraph.push(line.trim());
  });

  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }
  flushParagraph();
  flushList();
  return html.join("") || `<p class="muted-text">${escapeHtml(t("docsPreviewEmpty"))}</p>`;
}

function renderInlineMarkdown(value) {
  let text = escapeHtml(value);
  text = text.replace(/`([^`]+)`/g, "<code>$1</code>");
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  return text;
}

function parseIpaDefaultStressInput() {
  const value = elements.ipaDefaultStressInput.value.trim();
  if (!/^[+-]?\d+$/.test(value)) {
    return null;
  }
  return Number.parseInt(value, 10);
}

async function saveIpaSettings(event, options = {}) {
  event.preventDefault();
  const dictionary = activeDictionary();
  if (!dictionary) {
    showToast(t("createDictionaryFirstToast"));
    return false;
  }

  const defaultStress = parseIpaDefaultStressInput();
  if (!Number.isInteger(defaultStress)) {
    showToast(t("ipaDefaultStressInvalid"));
    elements.ipaDefaultStressInput.focus();
    return false;
  }

  if (!ipaFormIsDirty()) {
    if (options.showToast !== false) {
      showToast(t("noChangesToSave"));
    }
    return true;
  }

  const ipa = ipaSettingsFromForm();
  try {
    const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/settings/ipa`, {
      method: "PUT",
      body: JSON.stringify({ ...ipa, ipaKeyboard: normalizeIpaKeyboard(elements.ipaKeyboardInput.value) }),
    });
    applyDictionaryModulePayload(saved);
    resetEntryReadStateAfterSave();
    render();
    if (options.showToast !== false) {
      showToast(t("ipaSaved"));
    }
    return true;
  } catch (error) {
    showApiErrorToast(error, "dictionarySaveFailed");
    return false;
  }
}

function generateIpaFromLemma(lemma, ipaSettings = activeDictionary()?.settings?.ipa) {
  return ipaModel.generateIpaFromLemma(lemma, ipaSettings);
}

function ipaSettingsFromForm() {
  const defaultStress = parseIpaDefaultStressInput();
  return normalizeIpaSettings({
    mappings: collectIpaRuleList(elements.ipaMappingList),
    syllable: {
      vowels: elements.ipaVowelsInput.value,
      separator: elements.ipaSyllableSeparatorInput.value.trim() || ".",
      onsetClusters: normalizeClusterList(elements.ipaOnsetClustersInput.value),
      codaClusters: normalizeClusterList(elements.ipaCodaClustersInput.value),
      complexPhonemes: normalizeClusterList(elements.ipaComplexPhonemesInput.value),
    },
    defaultStress: Number.isInteger(defaultStress) ? defaultStress : -2,
    unstressMonosyllables: elements.ipaUnstressMonosyllablesInput.checked,
  });
}

function ipaPipelinePreview(source, ipa = ipaSettingsFromForm()) {
  return ipaModel.ipaPipelinePreview(source, ipa);
}

function displayIpaStage(value) {
  return ipaModel.displayIpaStage(value);
}

function renderIpaSandbox() {
  const preview = ipaPipelinePreview(elements.ipaSandboxInput.value);
  elements.ipaSandboxMapped.textContent = preview.mapped || "—";
  elements.ipaSandboxSyllables.textContent = preview.syllables || "—";
  elements.ipaSandboxFinal.textContent = preview.final || "—";
}

function applyIpaMappings(source, ipa) {
  return ipaModel.applyIpaMappings(source, ipa);
}

function ruleMatchesAt(source, index, rule) {
  return ipaModel.ruleMatchesAt(source, index, rule);
}

function conditionMatches(value, condition, matchEnd) {
  return ipaModel.conditionMatches(value, condition, matchEnd);
}

function splitIntoSyllables(value, syllableSettings = {}) {
  return ipaModel.splitIntoSyllables(value, syllableSettings);
}

function tokenizePhonemeUnits(value, complexPhonemes = []) {
  return ipaModel.tokenizePhonemeUnits(value, complexPhonemes);
}

function matchingCodaCluster(between, syllableSettings = {}) {
  return ipaModel.matchingCodaCluster(between, syllableSettings);
}

function matchingOnsetCluster(between, syllableSettings = {}) {
  return ipaModel.matchingOnsetCluster(between, syllableSettings);
}

function middleTokenBreak(start, between, complexPhonemes = []) {
  return ipaModel.middleTokenBreak(start, between, complexPhonemes);
}

function syllabifyIpaOutput(value, syllableSettings = {}) {
  return ipaModel.syllabifyIpaOutput(value, syllableSettings);
}

function defaultStressIndex(length, defaultStress) {
  return ipaModel.defaultStressIndex(length, defaultStress);
}

function resolveIpaStressIndex(syllables, explicitStressIndex, ipa = normalizeIpaSettings()) {
  return ipaModel.resolveIpaStressIndex(syllables, explicitStressIndex, ipa);
}

function applyAutoIpa(targetInput = elements.pronunciationInput, lemmaInput = elements.lemmaInput) {
  const lemma = lemmaInput.value.trim();
  if (!lemma) {
    showToast(t("ipaNeedsLemma"));
    return;
  }
  targetInput.value = generateIpaFromLemma(lemma);
  showToast(t("ipaGenerated"));
}

async function batchGenerateIpa(mode) {
  let dictionary = activeDictionary();
  if (!dictionary) {
    showToast(t("createDictionaryFirstToast"));
    return;
  }
  const defaultStress = parseIpaDefaultStressInput();
  if (!Number.isInteger(defaultStress)) {
    showToast(t("ipaDefaultStressInvalid"));
    elements.ipaDefaultStressInput.focus();
    return;
  }
  if (ipaFormIsDirty()) {
    const shouldSave = await appConfirm(t("batchIpaUnsavedSettingsConfirm"), {
      title: t("autoIpa"),
      confirmText: t("saveAndGenerate"),
      cancelText: t("cancel"),
    });
    if (!shouldSave) {
      return;
    }
    const saved = await saveIpaSettings({ preventDefault() {} }, { showToast: false });
    if (!saved) {
      return;
    }
    dictionary = activeDictionary();
  }
  const overwrite = mode === "all";
  try {
    // A dry run counts the targets so an empty run needs no confirmation.
    const { targetCount } = await runEntryBatch(dictionary, { operation: "generateIpa", mode, dryRun: true });
    if (!targetCount) {
      showToast(overwrite ? `${t("batchIpaUpdated")} 0` : t("batchIpaNoMissing"));
      return;
    }
    const confirmed = await appConfirm(overwrite ? t("batchIpaAllConfirm") : t("batchIpaMissingConfirm"), {
      danger: overwrite,
    });
    if (!confirmed) {
      return;
    }
    const saved = await runEntryBatch(dictionary, { operation: "generateIpa", mode });
    showToast(`${t("batchIpaUpdated")} ${saved.targetCount}`);
  } catch (error) {
    showApiErrorToast(error, "saveFailed");
  }
}

// Runs a whole-dictionary edit on the server from its saved settings.
async function runEntryBatch(dictionary, body) {
  const result = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/batch`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!body.dryRun && result.targetCount) {
    applyEntryWriteToDictionary(dictionary.id, result);
    resetEntryReadStateAfterSave();
    render();
  }
  return result;
}

function emptyState(title, body) {
  const empty = document.createElement("div");
  empty.className = "empty-state";
  empty.innerHTML = `<strong>${escapeHtml(title)}</strong>${body ? `<span>${escapeHtml(body)}</span>` : ""}`;
  return empty;
}

async function openPartialEdit(section) {
  if (partialEditForm() && !(await closePendingEditsForPageSwitch())) {
    return false;
  }
  const entry = selectedEntry();
  if (!entry || editorMode === "edit") {
    return false;
  }

  cancelPartialEdit();
  const host = elements.entryDisplay.querySelector(`[data-edit-section="${section}"]`);
  if (!host) {
    return;
  }

  partialEditSection = section;
  partialEditHost = host;
  host.classList.add("partial-editing");

  const form = document.createElement("form");
  form.className = "inline-partial-edit-form";
  form.autocomplete = "off";
  form.noValidate = true;
  // Every section shows "<name> · editing" in the same heading row. Display
  // sections already have that row; the header region gets one in the form.
  const statusHtml = `<span class="partial-edit-status" id="partialEditStatus" data-i18n="partialEditing">${escapeHtml(t("partialEditing"))}</span>`;
  const headingLabel = host.querySelector(":scope > .section-heading > span");
  let heading = "";
  if (headingLabel) {
    headingLabel.id ||= `partialEditHeading-${section}`;
    headingLabel.insertAdjacentHTML("afterend", statusHtml);
    form.setAttribute("aria-labelledby", `${headingLabel.id} partialEditStatus`);
  } else {
    form.setAttribute("aria-labelledby", "partialEditTitle partialEditStatus");
    heading = `
    <div class="section-heading">
      <span id="partialEditTitle" data-i18n="basicInfo">${escapeHtml(t("basicInfo"))}</span>${statusHtml}
    </div>`;
  }
  form.innerHTML = `${heading}
    <div class="partial-edit-body"></div>
    <div class="form-actions">
      <button class="secondary-button" type="button" data-control-tone="neutral" data-action="cancel-partial-edit" data-i18n="cancel">${escapeHtml(t("cancel"))}</button>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit" data-i18n="save">${escapeHtml(t("save"))}</button>
    </div>
  `;
  host.append(form);
  const body = partialEditBody();

  if (section === "basic") {
    body.innerHTML = `
      <label class="entry-editor-lemma">
        <span data-i18n="lemma">${escapeHtml(t("lemma"))}</span>
        <textarea class="ipa-single-line" rows="1" data-field="lemma" aria-required="true" maxlength="80">${escapeHtml(entry.lemma)}</textarea>
      </label>
      <label>
        <span data-i18n="pronunciation">${escapeHtml(t("pronunciation"))}</span>
        <div class="inline-field-action">
          <textarea class="ipa-single-line" rows="1" data-field="pronunciation" maxlength="120">${escapeHtml(entry.pronunciation)}</textarea>
          <button class="secondary-button" type="button" data-control-tone="neutral" data-action="partial-auto-ipa" data-i18n="autoIpa">${escapeHtml(t("autoIpa"))}</button>
        </div>
      </label>
      <div class="ipa-keyboard partial-ipa-keyboard"></div>
      <label>
        <span data-i18n="tagsLabel">${escapeHtml(t("tagsLabel"))}</span>
        <input data-field="tags" maxlength="180" value="${escapeHtml(serializeTagList(arrangedTags(entry.tags)))}">
        <small class="field-help" data-i18n="tagsHelp">${escapeHtml(t("tagsHelp"))}</small>
      </label>
    `;
    renderPartialIpaKeyboard();
  } else if (section === "definitions") {
    const list = document.createElement("div");
    list.className = "definition-form-list";
    list.dataset.partialDefinitions = "true";
    body.append(list);
    renderPartialDefinitionList(entry.definitions);
    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "secondary-button additive-button";
    addButton.dataset.controlTone = "accent";
    addButton.dataset.controlEmphasis = "outline";
    addButton.dataset.action = "add-partial-definition";
    addButton.dataset.i18n = "addDefinition";
    addButton.textContent = t("addDefinition");
    body.append(addButton);
  } else if (section === "etymology") {
    body.innerHTML = `
      <div class="source-reference-field">
        <label for="partialSourceEntryInput" data-i18n="sourceEntry">${escapeHtml(t("sourceEntry"))}</label>
        <input id="partialSourceEntryInput" data-field="sources">
        <div class="source-suggestions" data-source-suggestions hidden></div>
      </div>
      <label>
        <span data-i18n="etymologyDescription">${escapeHtml(t("etymologyDescription"))}</span>
        <textarea data-field="description" rows="4">${escapeHtml(entry.etymology?.description || "")}</textarea>
      </label>
    `;
    setSourceInputReferences(body.querySelector('[data-field="sources"]'), entry.etymology?.sources || []);
    bindSourceAutocompleteInput(body.querySelector('[data-field="sources"]'));
  } else if (section === "morphology") {
    body.innerHTML = `<div class="entry-morphology-controls partial-morphology-controls"></div>`;
    createEntryMorphologyEditor(body.firstElementChild, entry, () => entry);
  } else if (section === "notes") {
    body.innerHTML = `
      <textarea data-field="notes" rows="6" aria-labelledby="${escapeHtml(headingLabel?.id || "")}">${escapeHtml(entry.notes || "")}</textarea>
    `;
  } else {
    cancelPartialEdit();
    return;
  }

  // Definitions open on the meaning; the tags field before it is secondary.
  (body.querySelector('[data-field="meaning"]') || body.querySelector("input, textarea"))?.focus();
  return true;
}

function renderPartialDefinitionList(definitions = []) {
  const list = partialEditBody()?.querySelector('[data-partial-definitions="true"]');
  if (!list) {
    return;
  }
  list.innerHTML = "";
  definitionEditorItems(definitions).forEach((definition, index) => {
    const card = document.createElement("article");
    card.className = "definition-form-card";
    card.dataset.definitionId = definition.id || uid("def");
    card.innerHTML = definitionFormCardHtml(definition, index, "remove-partial-definition");
    list.append(card);
  });
  observeAutoHeightTextareas(list);

  updatePartialRemoveDefinitionButtons(list);
}

function updatePartialRemoveDefinitionButtons(list = partialEditBody()?.querySelector('[data-partial-definitions="true"]')) {
  const cards = list?.querySelectorAll(".definition-form-card") || [];
  cards.forEach((card) => {
    card.querySelector('[data-action="remove-partial-definition"]').hidden = cards.length <= 1;
  });
}

function joinEntryRequirementMessages(messages) {
  return messages.join(currentLanguage === "en" ? " · " : "；");
}

function entrySaveRequirementMessage(entry, dictionary = activeDictionary()) {
  return joinEntryRequirementMessages([
    ...entryBasicRequirementMessages(entry, dictionary),
    ...entryDefinitionsRequirementMessages(entry, dictionary),
  ]);
}

function entryBasicRequirementMessages(entry, dictionary = activeDictionary()) {
  const settings = dictionarySettings(dictionary);
  const messages = [];
  if (!entry.lemma?.trim()) {
    messages.push(t("requiredEntry"));
  }
  if (!settings.allowEmptyPronunciation && !entry.pronunciation?.trim()) {
    messages.push(t("requiredPronunciation"));
  }
  if (!settings.allowEmptyTags && !tagModel.effectiveEntryTags(entry).length) {
    messages.push(t("requiredTags"));
  }
  return messages;
}

function entryDefinitionsRequirementMessages(entry, dictionary = activeDictionary()) {
  const settings = dictionarySettings(dictionary);
  const messages = [];
  if (!settings.allowEmptyDefinitions && !(entry.definitions || []).some((definition) => definition.meaning)) {
    messages.push(t("requiredDefinition"));
  }
  return messages;
}

function entryBasicRequirementMessage(entry, dictionary = activeDictionary()) {
  return joinEntryRequirementMessages(entryBasicRequirementMessages(entry, dictionary));
}

function entryDefinitionsRequirementMessage(entry, dictionary = activeDictionary()) {
  return joinEntryRequirementMessages(entryDefinitionsRequirementMessages(entry, dictionary));
}

function entryApiPayload(entry = {}, options = {}) {
  if (!options.omitId) {
    return entry;
  }
  const { id: _serverGeneratedId, ...createPayload } = entry;
  return createPayload;
}

function collectPartialDefinitions() {
  const list = partialEditBody()?.querySelector('[data-partial-definitions="true"]');
  return definitionsFromFormStates(definitionFormStates(list));
}

function partialEntryFormCandidate(entry = selectedEntry(), body = partialEditBody()) {
  if (!entry || !body) {
    return null;
  }
  if (partialEditSection === "basic") {
    return {
      ...entry,
      lemma: body.querySelector('[data-field="lemma"]').value.trim(),
      pronunciation: body.querySelector('[data-field="pronunciation"]').value.trim(),
      tags: parseTagListText(body.querySelector('[data-field="tags"]').value),
    };
  }
  if (partialEditSection === "definitions") {
    return { ...entry, definitions: collectPartialDefinitions() };
  }
  if (partialEditSection === "etymology") {
    return {
      ...entry,
      etymology: {
        sources: collectSourceInputReferences(body.querySelector('[data-field="sources"]')),
        description: body.querySelector('[data-field="description"]').value.trim(),
      },
    };
  }
  if (partialEditSection === "notes") {
    return { ...entry, notes: body.querySelector('[data-field="notes"]').value.trim() };
  }
  if (partialEditSection === "morphology") {
    return { ...entry, ...entryMorphologyEditorFor(body.querySelector(".partial-morphology-controls")).collect() };
  }
  return { ...entry };
}

function partialEntryFormIsDirty() {
  const entry = selectedEntry();
  const candidate = partialEntryFormCandidate(entry);
  return Boolean(entry && candidate && !entriesHaveSameSemantics(candidate, entry));
}

async function savePartialEdit(event) {
  event.preventDefault();
  const dictionary = activeDictionary();
  const entry = selectedEntry();
  const body = partialEditBody();
  if (!dictionary || !entry || !body) {
    return false;
  }

  const previousLemma = entry.lemma || "";
  const nextEntry = partialEntryFormCandidate(entry, body);
  if (!nextEntry) {
    return false;
  }

  if (partialEditSection === "basic") {
    const message = entryBasicRequirementMessage(nextEntry, dictionary);
    if (message) {
      showToast(message);
      return false;
    }
  } else if (partialEditSection === "definitions") {
    const message = entryDefinitionsRequirementMessage(nextEntry, dictionary);
    if (message) {
      showToast(message);
      return false;
    }
  }

  if (entriesHaveSameSemantics(nextEntry, entry)) {
    cancelPartialEdit();
    render();
    showToast(t("noChangesToSave"));
    return true;
  }

  const shouldScrollAfterSave = partialEditSection === "basic" && previousLemma !== nextEntry.lemma;
  try {
    const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/${encodeURIComponent(entry.id)}`, {
      method: "PUT",
      body: JSON.stringify(entryApiPayload(nextEntry)),
    });
    const savedEntry = saved.entry;
    applyEntryWriteToDictionary(dictionary.id, {
      updatedAt: savedEntry.updatedAt,
      summary: saved.summary,
      tagRegistry: saved.tagRegistry,
    });
    state.selectedEntryId = savedEntry.id;
    cacheSavedEntryDetail(dictionary.id, savedEntry);
    cancelPartialEdit();
    resetEntryReadStateAfterSave();
    render();
    if (shouldScrollAfterSave) {
      scheduleEntryCardScroll(savedEntry.id, prepareRootModeEntryNavigation(savedEntry.id));
    }
    showToast(t("savedEntry"));
    return true;
  } catch (error) {
    showApiErrorToast(error, "saveFailed");
    return false;
  }
}

function partialEditBody() {
  return partialEditHost?.querySelector(".partial-edit-body") || null;
}

function partialEditForm() {
  return partialEditHost?.querySelector(".inline-partial-edit-form") || null;
}

// Escape is an explicit cancel, so unsaved changes always ask instead of
// following the dictionary's page-switch action.
async function requestPartialEditCancel() {
  if (!partialEntryFormIsDirty()) {
    cancelPartialEdit();
    return;
  }
  const host = partialEditHost;
  const returnFocus = document.activeElement;
  const action = await appEditSwitchPrompt(t("partialEditSwitchPrompt"));
  if (action === "save" || action === "discard") {
    const closed = action === "discard" || await savePartialEdit({ preventDefault() {} });
    if (action === "discard") {
      cancelPartialEdit();
    }
    // The dialog held focus while the form closed, so return it explicitly.
    if (closed && partialEditHost !== host) {
      focusClosedPartialEditHost(host);
    } else if (returnFocus?.isConnected) {
      returnFocus.focus();
    }
  } else if (returnFocus?.isConnected) {
    returnFocus.focus();
  }
}

function cancelPartialEdit() {
  const partialSourceInput = partialEditHost?.querySelector("#partialSourceEntryInput");
  if (partialSourceInput) resetSourceCompletion(partialSourceInput);
  const host = partialEditHost;
  const hadFocus = Boolean(host?.contains(document.activeElement));
  host?.querySelector(".inline-partial-edit-form")?.remove();
  host?.querySelector(".partial-edit-status")?.remove();
  host?.classList.remove("partial-editing");
  partialEditHost = null;
  partialEditSection = "";
  if (hadFocus) {
    focusClosedPartialEditHost(host);
  }
}

// Keep keyboard users at the section they just edited instead of the body.
function focusClosedPartialEditHost(host) {
  if (!host?.isConnected || host.hidden) {
    return;
  }
  host.tabIndex = -1;
  host.addEventListener("blur", () => host.removeAttribute("tabindex"), { once: true });
  host.focus({ preventScroll: true });
}

function createEntryDraft(overrides = {}) {
  return {
    id: "",
    lemma: "",
    pronunciation: "",
    tags: [],
    definitions: [],
    etymology: { sources: [], description: "" },
    morphologyMode: "auto",
    morphologyTables: [],
    notes: "",
    ...overrides,
  };
}

async function beginNewEntry(draft = null, { sourceSummaries = [] } = {}) {
  if (!activeDictionary()) {
    await showView("manager");
    showToast(t("createDictionaryFirstToast"));
    return false;
  }
  if (!(await closePendingEditsForPageSwitch())) {
    return false;
  }

  cancelPartialEdit();
  state.selectedEntryId = "";
  entryDraft = createEntryDraft(draft || {});
  if (sourceSummaries.length) {
    entryDraftSourceSummaries.set(entryDraft, new Map(sourceSummaries.map((summary) => [summary.id, summary])));
  }
  editorMode = "edit";
  render();
  elements.lemmaInput.focus();
  return true;
}

async function beginDerivedEntry(sourceEntry) {
  if (!sourceEntry) {
    return;
  }
  const started = await beginNewEntry({
    etymology: {
      sources: [{ entryId: sourceEntry.id, text: sourceEntry.lemma || sourceEntry.id }],
      description: "",
    },
  }, { sourceSummaries: [sourceEntry] });
  if (!started) {
    return;
  }
  showToast(t("derivedEntryDraft"));
}

// Matches the styles.css breakpoint that puts recent entries beside the fields.
const QUICK_ENTRY_SIDE_COLUMN_QUERY = window.matchMedia("(min-width: 900px)");
const QUICK_ENTRY_RECENT_PAGE_SIZE = 50;
// Distance from the list's end, in pixels, at which the next page loads.
const QUICK_ENTRY_RECENT_LOAD_MARGIN = 160;
let quickEntryState = null;
// Set while quick entry is open.
let quickEntryLayer = null;
let quickEntryRecentRequestSerial = 0;
// Tags of the last entry created through the overlay, scoped to its dictionary.
let quickEntryLastTags = { dictionaryId: "", tags: [] };

// Whether definition tag rows are shown; kept for the page session only.
let quickEntryDefinitionTagsShown = false;

function createQuickEntryDefinition() {
  return { meaning: "", tags: "" };
}

function createQuickEntryDraft() {
  return { lemma: "", pronunciation: "", tags: "", definitions: [createQuickEntryDefinition()] };
}

function quickEntryIsOpen() {
  return Boolean(quickEntryLayer);
}

function quickEntryDefinitionHasContent(definition) {
  return Boolean(definition.meaning.trim() || definition.tags.trim());
}

function quickEntryHasDefinitionTags() {
  return quickEntryState.draft.definitions.some((definition) => definition.tags.trim());
}

function quickEntryHasDraft() {
  const draft = quickEntryState?.draft;
  return Boolean(draft && (
    draft.lemma.trim()
    || draft.pronunciation.trim()
    || draft.tags.trim()
    || draft.definitions.some(quickEntryDefinitionHasContent)
  ));
}

// With definition tags shown, each definition's tag row precedes its meaning.
function quickEntryFields() {
  const draft = quickEntryState.draft;
  return [
    { key: "lemma", label: t("lemma"), maxLength: 80 },
    { key: "pronunciation", label: t("pronunciation"), maxLength: 120 },
    { key: "tags", label: t("tagsLabel"), maxLength: 180 },
    ...draft.definitions.flatMap((_, definitionIndex) => [
      ...(quickEntryDefinitionTagsShown ? [{
        key: "definitionTags",
        definitionIndex,
        label: formatText("quickEntryDefinitionTagsLabel", { n: definitionIndex + 1 }),
        maxLength: 180,
      }] : []),
      {
        key: "definition",
        definitionIndex,
        label: formatText("quickEntryDefinitionLabel", { n: definitionIndex + 1 }),
      },
    ]),
  ];
}

function quickEntryFieldValue(field) {
  const draft = quickEntryState.draft;
  if (field.key === "definition") {
    return draft.definitions[field.definitionIndex].meaning;
  }
  if (field.key === "definitionTags") {
    return draft.definitions[field.definitionIndex].tags;
  }
  return draft[field.key];
}

function setQuickEntryFieldValue(field, value) {
  const draft = quickEntryState.draft;
  if (field.key === "definition") {
    draft.definitions[field.definitionIndex].meaning = value;
  } else if (field.key === "definitionTags") {
    draft.definitions[field.definitionIndex].tags = value;
  } else {
    draft[field.key] = value;
  }
}

// The nearest non-empty tag row above; the first definition has no suggestion.
function quickEntryDefinitionTagsSuggestion(definitionIndex) {
  return quickEntryState.draft.definitions
    .slice(0, definitionIndex)
    .reverse()
    .find((definition) => parseTagListText(definition.tags).length)?.tags || "";
}

function quickEntryFieldInputs() {
  return [...elements.quickEntryFields.querySelectorAll("[data-quick-entry-index]")];
}

function quickEntryFieldIndex(input) {
  return Number(input.dataset.quickEntryIndex);
}

function quickEntryLastTagsForActiveDictionary() {
  return quickEntryLastTags.dictionaryId === state.activeDictionaryId ? quickEntryLastTags.tags : [];
}

function quickEntryHint(field) {
  if (field.key === "pronunciation" && !quickEntryState.draft.pronunciation) {
    return t("quickEntryHintIpa");
  }
  const lastTags = quickEntryLastTagsForActiveDictionary();
  if (field.key === "tags" && !quickEntryState.draft.tags && lastTags.length) {
    return formatText("quickEntryHintTags", { tags: serializeTagList(lastTags) });
  }
  if (field.key === "definitionTags" && !quickEntryFieldValue(field)) {
    const suggestion = quickEntryDefinitionTagsSuggestion(field.definitionIndex);
    return suggestion ? formatText("quickEntryHintTags", { tags: serializeTagList(parseTagListText(suggestion)) }) : "";
  }
  if (field.key === "definition" && !quickEntryFieldValue(field)) {
    const tagsEmpty = !quickEntryState.draft.definitions[field.definitionIndex].tags.trim();
    return field.definitionIndex > 0 && tagsEmpty ? t("quickEntryHintRemoveDefinition") : "";
  }
  if (field.key === "definition" && field.definitionIndex === quickEntryState.draft.definitions.length - 1) {
    return t("quickEntryHintSubmit");
  }
  return "";
}

function updateQuickEntryRowState() {
  const fields = quickEntryFields();
  elements.quickEntryFields.querySelectorAll(".quick-entry-row").forEach((row, index) => {
    const current = index === quickEntryState.current;
    row.classList.toggle("is-current", current);
    row.querySelector(".quick-entry-hint").textContent = current ? quickEntryHint(fields[index]) : "";
  });
}

function renderQuickEntryFields() {
  const settings = dictionarySettings();
  const rows = quickEntryFields().map((field, index) => {
    const row = document.createElement("label");
    row.className = "quick-entry-row";
    const label = document.createElement("span");
    label.className = "quick-entry-label";
    label.textContent = field.label;
    // Native single-line inputs clip stacked diacritics (d͡ʒ, ɣ̟̃); reuse the
    // single-line textarea that the IPA fields use.
    const input = document.createElement("textarea");
    input.className = "ipa-single-line quick-entry-input";
    input.rows = 1;
    input.dataset.quickEntryIndex = String(index);
    input.value = quickEntryFieldValue(field);
    input.autocomplete = "off";
    input.spellcheck = false;
    if (field.maxLength) {
      input.maxLength = field.maxLength;
    }
    // Required fields are only marked here; Enter still moves on and the
    // submit check enforces them.
    if (quickEntryFieldIsRequired(field, settings)) {
      input.setAttribute("aria-required", "true");
      input.placeholder = t("quickEntryRequiredPlaceholder");
    }
    const hint = document.createElement("span");
    hint.className = "quick-entry-hint";
    hint.setAttribute("aria-hidden", "true");
    row.append(label, input, hint);
    return row;
  });
  elements.quickEntryFields.replaceChildren(...rows);
  updateQuickEntryRowState();
}

function focusQuickEntryField(index) {
  const input = quickEntryFieldInputs()[index];
  quickEntryState.current = index;
  updateQuickEntryRowState();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function setQuickEntryMessage(message = "") {
  elements.quickEntryMessage.textContent = message;
}

// Extra definitions left empty (meaning and tags) disappear once focus leaves
// them; the first definition always stays. Returns the kept field's new index.
function pruneEmptyQuickEntryDefinitions(keepIndex) {
  const keepField = quickEntryFields()[keepIndex];
  const definitions = quickEntryState.draft.definitions;
  const keepDefinition = definitions[keepField?.definitionIndex];
  const remaining = definitions.filter((definition, definitionIndex) => (
    definitionIndex === 0 || definition === keepDefinition || quickEntryDefinitionHasContent(definition)
  ));
  if (remaining.length === definitions.length) {
    return { removed: false, keepIndex };
  }
  quickEntryState.draft.definitions = remaining;
  if (!keepDefinition) {
    return { removed: true, keepIndex };
  }
  const definitionIndex = remaining.indexOf(keepDefinition);
  return {
    removed: true,
    keepIndex: quickEntryFields().findIndex((field) => (
      field.key === keepField.key && field.definitionIndex === definitionIndex
    )),
  };
}

function moveQuickEntryFocus(index) {
  const { removed, keepIndex } = pruneEmptyQuickEntryDefinitions(index);
  if (removed) {
    renderQuickEntryFields();
  }
  focusQuickEntryField(keepIndex);
}

function quickEntryFieldIsRequired(field, settings) {
  return field.key === "lemma"
    || (field.key === "pronunciation" && !settings.allowEmptyPronunciation)
    || (field.key === "tags" && !settings.allowEmptyTags)
    || (field.key === "definition" && field.definitionIndex === 0 && !settings.allowEmptyDefinitions);
}

function quickEntryEntryDraft() {
  const draft = quickEntryState.draft;
  return createEntryDraft({
    lemma: draft.lemma.trim(),
    pronunciation: draft.pronunciation.trim(),
    tags: parseTagListText(draft.tags),
    definitions: draft.definitions
      .map((definition) => ({
        meaning: definition.meaning.trim(),
        note: "",
        tags: parseTagListText(definition.tags),
      }))
      .filter((definition) => definition.meaning || definition.tags.length),
  });
}

// Fills the suggestion for an empty IPA or tags field; returns whether the
// Tab key was consumed.
function fillQuickEntrySuggestion(field, input) {
  if (input.value) {
    return false;
  }
  if (field.key === "pronunciation") {
    const lemma = quickEntryState.draft.lemma.trim();
    if (!lemma) {
      setQuickEntryMessage(t("ipaNeedsLemma"));
      return true;
    }
    input.value = generateIpaFromLemma(lemma);
  } else if (field.key === "tags" && quickEntryLastTagsForActiveDictionary().length) {
    input.value = serializeTagList(quickEntryLastTagsForActiveDictionary());
  } else if (field.key === "definitionTags" && quickEntryDefinitionTagsSuggestion(field.definitionIndex)) {
    input.value = serializeTagList(parseTagListText(quickEntryDefinitionTagsSuggestion(field.definitionIndex)));
  } else {
    return false;
  }
  setQuickEntryFieldValue(field, input.value);
  setQuickEntryMessage();
  updateQuickEntryRowState();
  updateQuickEntryDefinitionTagsSwitch();
  return true;
}

function handleQuickEntryFieldEnter(field, index) {
  if (field.key !== "definition") {
    moveQuickEntryFocus(index + 1);
    return;
  }
  if (!quickEntryFieldValue(field).trim()) {
    return;
  }
  const definitions = quickEntryState.draft.definitions;
  if (field.definitionIndex === definitions.length - 1) {
    definitions.push(createQuickEntryDefinition());
    renderQuickEntryFields();
  }
  moveQuickEntryFocus(index + 1);
}

// Removes an empty extra definition with its tag row; focus goes to the field
// before both.
function removeQuickEntryDefinition(field) {
  quickEntryState.draft.definitions.splice(field.definitionIndex, 1);
  renderQuickEntryFields();
  const fields = quickEntryFields();
  const previous = field.definitionIndex - 1;
  focusQuickEntryField(fields.findIndex((candidate) => (
    candidate.key === "definition" && candidate.definitionIndex === previous
  )));
}

function updateQuickEntryDefinitionTagsSwitch() {
  const input = elements.quickEntryDefinitionTagsInput;
  const locked = quickEntryDefinitionTagsShown && quickEntryHasDefinitionTags();
  input.checked = quickEntryDefinitionTagsShown;
  if (locked) {
    input.setAttribute("aria-disabled", "true");
    input.dataset.appTooltip = "always";
    input.dataset.appTooltipLabel = t("quickEntryDefinitionTagsLocked");
  } else {
    input.removeAttribute("aria-disabled");
    delete input.dataset.appTooltip;
    delete input.dataset.appTooltipLabel;
  }
}

// The shortcut keeps typing where it was: focus returns to the same field, or
// to its meaning when that field's tag row was hidden.
function toggleQuickEntryDefinitionTagsFromKeyboard() {
  if (quickEntryDefinitionTagsShown && quickEntryHasDefinitionTags()) {
    setQuickEntryMessage(t("quickEntryDefinitionTagsLocked"));
    return;
  }
  toggleQuickEntryDefinitionTags();
  focusQuickEntryField(quickEntryState.current);
}

// Turning the rows off only hides them, so it waits until every row is empty.
function toggleQuickEntryDefinitionTags() {
  if (quickEntryDefinitionTagsShown && quickEntryHasDefinitionTags()) {
    return;
  }
  const currentField = quickEntryFields()[quickEntryState.current];
  quickEntryDefinitionTagsShown = !quickEntryDefinitionTagsShown;
  renderQuickEntryFields();
  updateQuickEntryDefinitionTagsSwitch();
  const fields = quickEntryFields();
  const sameField = fields.findIndex((field) => (
    field.key === currentField.key && field.definitionIndex === currentField.definitionIndex
  ));
  quickEntryState.current = sameField >= 0
    ? sameField
    : fields.findIndex((field) => field.key === "definition" && field.definitionIndex === currentField.definitionIndex);
  updateQuickEntryRowState();
}

// Recent entries: the entries this opening created ("session", newest first),
// then the dictionary's entries by creation time ("earlier", pages of the
// entry query). The list loads once it is visible: at once beside the fields,
// on first unfolding in a narrow panel.
function createQuickEntryRecentState() {
  return {
    session: [],
    earlier: [],
    nextCursor: "",
    status: "idle",
    error: null,
    expanded: false,
    requestId: 0,
  };
}

function quickEntryRecentVisible() {
  return QUICK_ENTRY_SIDE_COLUMN_QUERY.matches || quickEntryState.recent.expanded;
}

function quickEntryRecentItemButton(entry) {
  const rawParts = dictionarySettings().entryListRawPartDisplay;
  const partText = entryOwnPartText(entry, undefined, { raw: rawParts });
  const meaningsHtml = entryDefinitionSummaryItems(entry)
    .map((item) => definitionSummaryItemHtml(item, { rawParts }))
    .join("  ");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "quick-entry-recent-item";
  button.dataset.quickEntryOpen = entry.id;
  button.innerHTML = `
    <span class="quick-entry-recent-line">
      <strong>${escapeHtml(entry.lemma)}</strong>
      ${partText ? `<small>${escapeHtml(partText)}</small>` : ""}
    </span>
    ${meaningsHtml ? `<span class="quick-entry-recent-meaning">${meaningsHtml}</span>` : ""}
  `;
  return button;
}

function quickEntryRecentGroupLabel(key) {
  const label = document.createElement("p");
  label.className = "quick-entry-recent-group";
  label.textContent = t(key);
  return label;
}

// Two sections, each led by its label; the labels show only when this
// opening has created entries.
function resetQuickEntryRecentList() {
  const session = document.createElement("div");
  session.dataset.quickEntryRecentSection = "session";
  session.append(quickEntryRecentGroupLabel("quickEntryRecentThisSession"));
  const earlier = document.createElement("div");
  earlier.dataset.quickEntryRecentSection = "earlier";
  const earlierLabel = quickEntryRecentGroupLabel("quickEntryRecentEarlier");
  earlierLabel.classList.add("is-earlier");
  earlier.append(earlierLabel);
  elements.quickEntryRecentList.replaceChildren(session, earlier);
  elements.quickEntryRecentScroller.scrollTop = 0;
}

function quickEntryRecentSection(name) {
  return elements.quickEntryRecentList.querySelector(`[data-quick-entry-recent-section="${name}"]`);
}

function appendQuickEntryRecentEarlier(entries) {
  const sessionIds = new Set(quickEntryState.recent.session.map((entry) => entry.id));
  quickEntryRecentSection("earlier").append(...entries
    .filter((entry) => !sessionIds.has(entry.id))
    .map(quickEntryRecentItemButton));
}

function updateQuickEntryRecentChrome() {
  const recent = quickEntryState.recent;
  const sessionCount = recent.session.length;
  const sessionSection = quickEntryRecentSection("session");
  const earlierSection = quickEntryRecentSection("earlier");
  const hasEarlier = earlierSection.childElementCount > 1;
  sessionSection.hidden = !sessionCount;
  earlierSection.firstElementChild.hidden = !sessionCount || !hasEarlier;
  elements.quickEntryRecentToggle.setAttribute("aria-expanded", String(recent.expanded));
  elements.quickEntryRecentSummary.innerHTML = sessionCount
    ? `<strong>${escapeHtml(recent.session[0].lemma)}</strong><span>· ${escapeHtml(formatText("quickEntryRecentSessionCount", { count: sessionCount }))}</span>`
    : "";
  const status = elements.quickEntryRecentStatus;
  if (recent.status === "loading") {
    status.textContent = t("loading");
  } else if (recent.status === "error") {
    const message = document.createElement("span");
    message.textContent = apiErrorToastMessage(recent.error, "quickEntryRecentLoadFailed");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "secondary-button";
    retry.dataset.controlTone = "neutral";
    retry.dataset.quickEntryRecentRetry = "";
    retry.textContent = t("quickEntryRecentRetry");
    status.replaceChildren(message, retry);
  } else if (recent.status === "ready" && !sessionCount && !hasEarlier) {
    status.textContent = t("quickEntryRecentEmpty");
  } else {
    status.replaceChildren();
  }
}

// A restart reads from the newest entry again, as many entries as are loaded
// plus a page: for the first page, and after a write made the cursor stale.
async function loadQuickEntryRecentPage(restart) {
  const recent = quickEntryState.recent;
  if (recent.status === "loading" || (!restart && !recent.nextCursor)) {
    return;
  }
  const params = new URLSearchParams({ sort: "createdDesc" });
  if (restart) {
    params.set("limit", String(Math.min(ENTRY_QUERY_WINDOW_PAGE_SIZE, recent.earlier.length + QUICK_ENTRY_RECENT_PAGE_SIZE)));
  } else {
    params.set("limit", String(QUICK_ENTRY_RECENT_PAGE_SIZE));
    params.set("cursor", recent.nextCursor);
  }
  const requestId = ++quickEntryRecentRequestSerial;
  recent.requestId = requestId;
  recent.status = "loading";
  recent.error = null;
  updateQuickEntryRecentChrome();
  let page;
  try {
    page = await api(`/api/dictionaries/${encodeURIComponent(activeDictionary().id)}/entries?${params}`);
  } catch (error) {
    if (quickEntryState?.recent !== recent || recent.requestId !== requestId) {
      return;
    }
    recent.status = "idle";
    if (!restart && error.code === "query_cursor_stale") {
      await loadQuickEntryRecentPage(true);
      return;
    }
    recent.status = "error";
    recent.error = error;
    updateQuickEntryRecentChrome();
    return;
  }
  if (quickEntryState?.recent !== recent || recent.requestId !== requestId) {
    return;
  }
  const earlierSection = quickEntryRecentSection("earlier");
  if (restart) {
    recent.earlier = page.items;
    earlierSection.replaceChildren(earlierSection.firstElementChild);
  } else {
    recent.earlier = [...recent.earlier, ...page.items];
  }
  appendQuickEntryRecentEarlier(page.items);
  recent.nextCursor = page.pageInfo.nextCursor || "";
  recent.status = "ready";
  updateQuickEntryRecentChrome();
  loadQuickEntryRecentPageNearEnd();
}

function loadQuickEntryRecentPageNearEnd() {
  const scroller = elements.quickEntryRecentScroller;
  if (
    scroller.clientHeight
    && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - QUICK_ENTRY_RECENT_LOAD_MARGIN
  ) {
    void loadQuickEntryRecentPage(false);
  }
}

function ensureQuickEntryRecentLoaded() {
  if (quickEntryState.recent.status === "idle" && quickEntryRecentVisible()) {
    void loadQuickEntryRecentPage(true);
  }
}

function toggleQuickEntryRecent() {
  quickEntryState.recent.expanded = !quickEntryState.recent.expanded;
  updateQuickEntryRecentChrome();
  ensureQuickEntryRecentLoaded();
}

function addQuickEntryRecentSessionEntry(entry) {
  quickEntryState.recent.session.unshift(entry);
  quickEntryRecentSection("session").firstElementChild.after(quickEntryRecentItemButton(entry));
  elements.quickEntryAnnouncement.textContent = formatText("quickEntryRecentAnnouncement", { lemma: entry.lemma });
  updateQuickEntryRecentChrome();
}

async function submitQuickEntry() {
  if (!quickEntryState || quickEntryState.submitting) {
    return false;
  }
  const dictionary = activeDictionary();
  const settings = dictionarySettings(dictionary);
  const fields = quickEntryFields();
  const candidate = quickEntryEntryDraft();
  const requirementMessage = entrySaveRequirementMessage(candidate, dictionary);
  if (requirementMessage) {
    setQuickEntryMessage(requirementMessage);
    // Tags text can parse to no tags (e.g. only separators); stay put then.
    const missingIndex = fields.findIndex((field) => (
      quickEntryFieldIsRequired(field, settings) && !quickEntryFieldValue(field).trim()
    ));
    moveQuickEntryFocus(missingIndex >= 0 ? missingIndex : quickEntryState.current);
    return false;
  }

  const now = new Date().toISOString();
  quickEntryState.submitting = true;
  elements.quickEntrySubmitButton.setAttribute("aria-busy", "true");
  try {
    const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries`, {
      method: "POST",
      body: JSON.stringify(entryApiPayload({ ...candidate, createdAt: now, updatedAt: now }, { omitId: true })),
    });
    const savedEntry = applySavedEntryResponse(dictionary.id, saved);
    resetEntryReadStateAfterSave();
    render({ preserveEditorSurface: Boolean(editorMode === "edit" || partialEditForm()) });
    quickEntryLastTags = { dictionaryId: dictionary.id, tags: arrangedTags(savedEntry.tags) };
    addQuickEntryRecentSessionEntry(savedEntry);
    quickEntryState.draft = createQuickEntryDraft();
    setQuickEntryMessage();
    renderQuickEntryFields();
    updateQuickEntryDefinitionTagsSwitch();
    focusQuickEntryField(0);
    return true;
  } catch (error) {
    setQuickEntryMessage(apiErrorToastMessage(error, "saveFailed"));
    return false;
  } finally {
    if (quickEntryState) {
      quickEntryState.submitting = false;
    }
    elements.quickEntrySubmitButton.removeAttribute("aria-busy");
  }
}

async function openQuickEntry() {
  if (!backendAvailable) {
    return false;
  }
  if (!activeDictionary()) {
    await showView("manager");
    showToast(t("createDictionaryFirstToast"));
    return false;
  }
  if (quickEntryIsOpen()) {
    focusQuickEntryField(quickEntryState.current);
    return true;
  }
  if (state.activeView !== "editor") {
    await showView("editor");
    if (state.activeView !== "editor") {
      return false;
    }
  }
  closeMobileDrawers();
  quickEntryState = {
    draft: createQuickEntryDraft(),
    current: 0,
    submitting: false,
    returnFocus: document.activeElement,
    recent: createQuickEntryRecentState(),
  };
  resetQuickEntryRecentList();
  updateQuickEntryRecentChrome();
  elements.quickEntryAnnouncement.textContent = "";
  setQuickEntryMessage();
  renderQuickEntryFields();
  updateQuickEntryDefinitionTagsSwitch();
  elements.quickEntryDialog.hidden = false;
  // The panel handles its own Escape, Enter and save keys while focus is inside it. A second
  // call that got past the await above reuses the layer instead of stacking another.
  quickEntryLayer ||= appOverlays.open({
    element: elements.quickEntryPanel,
    trapFocus: true,
    shortcuts: { newEntry: "pass", app: "pass", pageSave: "swallow" },
  });
  focusQuickEntryField(0);
  ensureQuickEntryRecentLoaded();
  return true;
}

function hideQuickEntry({ restoreFocus = true } = {}) {
  const returnFocus = quickEntryState?.returnFocus;
  quickEntryLayer.close();
  quickEntryLayer = null;
  elements.quickEntryDialog.hidden = true;
  elements.quickEntryFields.replaceChildren();
  elements.quickEntryRecentList.replaceChildren();
  elements.quickEntryRecentStatus.replaceChildren();
  elements.quickEntryAnnouncement.textContent = "";
  quickEntryState = null;
  if (restoreFocus && returnFocus?.isConnected && returnFocus.getClientRects().length) {
    returnFocus.focus({ preventScroll: true });
  }
}

async function requestCloseQuickEntry() {
  if (!quickEntryState || quickEntryState.submitting) {
    return false;
  }
  if (quickEntryHasDraft()) {
    const confirmed = await confirmUnsavedChanges(t("quickEntryUnsaved"), { save: submitQuickEntry });
    if (!confirmed) {
      focusQuickEntryField(quickEntryState.current);
      return false;
    }
  }
  hideQuickEntry();
  return true;
}

async function transferQuickEntryToFullEditor() {
  if (!quickEntryState || quickEntryState.submitting) {
    return false;
  }
  const started = await beginNewEntry(quickEntryEntryDraft());
  if (!started) {
    focusQuickEntryField(quickEntryState.current);
    return false;
  }
  hideQuickEntry({ restoreFocus: false });
  elements.lemmaInput.focus();
  return true;
}

async function openQuickEntryCreatedEntry(entryId) {
  if (await requestCloseQuickEntry()) {
    await switchToEntry(entryId);
  }
}

// The panel's own listener runs before the document's, so it checks that no layer, such as
// an unsaved-changes prompt, is open above it.
function handleQuickEntryKeydown(event) {
  if (appOverlays.top() !== quickEntryLayer || event.isComposing || event.keyCode === 229) {
    return;
  }
  const modifier = (event.ctrlKey || event.metaKey) && !event.altKey;
  if (modifier && event.key === "Enter") {
    event.preventDefault();
    void (event.shiftKey ? transferQuickEntryToFullEditor() : submitQuickEntry());
    return;
  }
  if (modifier && !event.shiftKey && event.key.toLocaleLowerCase() === "s") {
    event.preventDefault();
    void submitQuickEntry();
    return;
  }
  // Matches the "/" character, so layouts that type it with Shift work too.
  if (modifier && event.key === "/") {
    event.preventDefault();
    toggleQuickEntryDefinitionTagsFromKeyboard();
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    void requestCloseQuickEntry();
    return;
  }

  const input = event.target.closest?.("[data-quick-entry-index]");
  if (input && !modifier && !event.altKey) {
    const index = quickEntryFieldIndex(input);
    const field = quickEntryFields()[index];
    const lastIndex = quickEntryFieldInputs().length - 1;
    if (event.key === "Tab" && !event.shiftKey && fillQuickEntrySuggestion(field, input)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleQuickEntryFieldEnter(field, index);
      return;
    }
    if (event.key === "ArrowUp" && index > 0) {
      event.preventDefault();
      moveQuickEntryFocus(index - 1);
      return;
    }
    if (event.key === "ArrowDown" && index < lastIndex) {
      event.preventDefault();
      moveQuickEntryFocus(index + 1);
      return;
    }
    if (
      event.key === "Backspace"
      && field.key === "definition"
      && field.definitionIndex > 0
      && !input.value
      && !quickEntryState.draft.definitions[field.definitionIndex].tags.trim()
    ) {
      event.preventDefault();
      // Holding Backspace to clear a definition must not keep deleting rows.
      if (!event.repeat) {
        removeQuickEntryDefinition(field);
      }
      return;
    }
  }
}

async function beginEditEntry() {
  if (!selectedEntry()) {
    return false;
  }
  if (!(await closePendingEditsForPageSwitch())) {
    return false;
  }
  cancelPartialEdit();
  entryDraft = null;
  editorMode = "edit";
  render();
  elements.lemmaInput.focus();
  return true;
}

function cancelEntryEdit() {
  entryDraft = null;
  editorMode = "display";
  render();
}

// Escape is an explicit cancel, so unsaved changes always ask instead of
// following the dictionary's page-switch action.
async function requestFullEditCancel() {
  const returnFocus = document.activeElement;
  const action = fullEntryFormIsDirty()
    ? await appEditSwitchPrompt(t("fullEditSwitchPrompt"))
    : "discard";
  if (action === "discard") {
    cancelEntryEdit();
  } else if (action === "save") {
    await saveEntry({ preventDefault() {} });
  }
  // The dialog held focus, and a closed form cannot take it back.
  (editorMode === "edit" ? returnFocus : elements.editEntryButton)?.focus();
}

async function saveEntry(event) {
  event.preventDefault();

  const dictionary = activeDictionary();
  if (!dictionary) {
    showToast(t("createDictionaryFirstToast"));
    return false;
  }

  const entryId = elements.entryId.value || "";
  const wasNewEntry = !entryId;
  const existing = wasNewEntry ? null : selectedEntry();
  if (!wasNewEntry && (!existing || existing.id !== entryId)) {
    showToast(t("apiErrorEntryNotFound"));
    return false;
  }
  const previousLemma = existing?.lemma || "";
  const candidate = fullEntryFormCandidate(existing);

  const requirementMessage = entrySaveRequirementMessage(candidate, dictionary);
  if (requirementMessage) {
    showToast(requirementMessage);
    return false;
  }

  if (!wasNewEntry && entriesHaveSameSemantics(candidate, existing)) {
    entryDraft = null;
    editorMode = "display";
    render();
    showToast(t("noChangesToSave"));
    return true;
  }

  const now = new Date().toISOString();
  const entry = {
    ...candidate,
    ...(entryId ? { id: entryId } : {}),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  try {
    const sourceContext = wasNewEntry && entryDraft ? sourceCreationContexts.get(entryDraft) : null;
    if (sourceContext && sourceContext.dictionaryId !== dictionary.id) {
      showToast(t("sourceBindingConflict"));
      return false;
    }
    const payload = entryApiPayload(entry, { omitId: wasNewEntry });
    const saved = await api(
      wasNewEntry
        ? `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries${sourceContext ? "/create-source" : ""}`
        : `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/${encodeURIComponent(entryId)}`,
      {
        method: wasNewEntry ? "POST" : "PUT",
        body: JSON.stringify(sourceContext ? { entry: payload, sourceBinding: sourceContext } : payload),
      },
    );
    const savedEntry = applySavedEntryResponse(dictionary.id, saved, { select: true });
    entryDraft = null;
    editorMode = "display";
    resetEntryReadStateAfterSave();
    render();
    if (wasNewEntry || previousLemma !== savedEntry.lemma) {
      scheduleEntryCardScroll(savedEntry.id, prepareRootModeEntryNavigation(savedEntry.id));
    }
    showToast(t("savedEntry"));
    return true;
  } catch (error) {
    showApiErrorToast(error, "saveFailed");
    return false;
  }
}

// Applies an entry save response to the loaded dictionary and read caches.
// `select` makes the saved entry current before its detail is cached.
function applySavedEntryResponse(dictionaryId, saved, { select = false } = {}) {
  const savedEntry = saved.entry;
  applyEntryWriteToDictionary(dictionaryId, {
    updatedAt: savedEntry.updatedAt,
    summary: saved.summary,
    tagRegistry: saved.tagRegistry,
  });
  if (saved.ownerEntry) {
    cacheSavedEntryDetail(dictionaryId, saved.ownerEntry);
  }
  if (select) {
    state.selectedEntryId = savedEntry.id;
  }
  cacheSavedEntryDetail(dictionaryId, savedEntry);
  return savedEntry;
}

async function deleteSelectedEntry() {
  await deleteEntryById(selectedEntry());
}

function loadedEntryNavigationIds() {
  const ids = [];
  const seen = new Set();
  entryVirtualList.items.forEach((item) => {
    const row = item.value;
    const entryId = row?.entry?.id || row?.group?.root?.id || "";
    if (entryId && !seen.has(entryId)) {
      seen.add(entryId);
      ids.push(entryId);
    }
  });
  return ids;
}

function adjacentLoadedEntryId(entryId) {
  const ids = loadedEntryNavigationIds();
  const index = ids.indexOf(entryId);
  if (index < 0) {
    return "";
  }
  return ids[index + 1] || ids[index - 1] || "";
}

async function deleteEntryById(entry) {
  const dictionary = activeDictionary();
  if (!dictionary || !entry?.id) {
    return false;
  }

  const confirmed = await appConfirm(`${t("deleteConfirmEntry")} “${entry.lemma}”?`, { danger: true });
  if (!confirmed) {
    return false;
  }

  const deletingSelectedEntry = state.selectedEntryId === entry.id;
  const replacementEntryId = deletingSelectedEntry ? adjacentLoadedEntryId(entry.id) : state.selectedEntryId;
  const preservedSelectedEntry = deletingSelectedEntry ? null : selectedEntry();
  const preserveEditorSurface = !deletingSelectedEntry && Boolean(editorMode === "edit" || partialEditForm());
  try {
    const deleted = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/${encodeURIComponent(entry.id)}`, {
      method: "DELETE",
    });
    applyEntryWriteToDictionary(dictionary.id, deleted);
    if (deletingSelectedEntry) {
      state.selectedEntryId = replacementEntryId;
      editorMode = "display";
      entryDraft = null;
      cancelPartialEdit();
    } else if (preservedSelectedEntry?.id === state.selectedEntryId) {
      cacheSavedEntryDetail(dictionary.id, preservedSelectedEntry);
    }
    resetEntryReadStateAfterSave();
    render({ preserveEditorSurface });
    if (replacementEntryId) {
      scheduleEntryCardScroll(replacementEntryId);
    }
    showToast(t("deletedEntry"));
    return true;
  } catch (error) {
    showApiErrorToast(error, "saveFailed");
    return false;
  }
}

async function prepareNewDictionary() {
  if (!(await confirmLeaveUnsavedDictionaryForm())) {
    return;
  }
  state.selectedDictionaryConfigId = "";
  fillDictionaryForm(null);
  renderDictionaryManager();
  elements.dictionaryNameInput.focus();
}

async function saveDictionary(event) {
  event.preventDefault();

  const dictionaryId = elements.dictionaryId.value;
  const payload = {
    name: elements.dictionaryNameInput.value.trim(),
    language: elements.dictionaryLanguageInput.value.trim(),
    description: elements.dictionaryDescriptionInput.value.trim(),
  };

  if (!payload.name) {
    showToast(t("name"));
    return false;
  }

  if (dictionaryId && !dictionaryFormIsDirty()) {
    showToast(t("noChangesToSave"));
    return true;
  }

  try {
    if (dictionaryId) {
      const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionaryId)}/meta`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      updateDictionaryMetadataInState(saved);
      state.selectedDictionaryConfigId = dictionaryId;
      render();
      showToast(t("dictionarySaved"));
    } else {
      const created = await api("/api/dictionaries", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      state.selectedDictionaryConfigId = created.id;
      state.activeDictionaryId = created.id;
      resetRootExpansionState();
      state.selectedEntryId = "";
      editorMode = "display";
      showToast(t("dictionaryCreated"));
    }

    await refreshState();
    return true;
  } catch (error) {
    showApiErrorToast(error, "dictionarySaveFailed");
    return false;
  }
}

function invalidateDictionaryQueryCache(dictionaryId) {
  queryPageCache.invalidateDictionary(dictionaryId);
  entryDetailCache.invalidateDictionary(dictionaryId);
  invalidateEntryFilterFacts(dictionaryId);
  if (selectedEntryDetailState.dictionaryId === dictionaryId) {
    resetSelectedEntryDetailState();
  }
}

function replaceDictionaryInState(saved) {
  const normalized = normalizeDictionary(saved);
  invalidateDictionaryQueryCache(normalized.id);
  const dictionaryIndex = state.dictionaries.findIndex((dictionary) => dictionary.id === normalized.id);
  if (dictionaryIndex >= 0) {
    state.dictionaries[dictionaryIndex] = normalized;
  } else {
    state.dictionaries.push(normalized);
  }
  loadedDictionaryIds.add(normalized.id);
  return normalized;
}

// Applies a save response to a loaded dictionary. Only the parts the response
// carries are normalized; the rest of the loaded dictionary is kept as is.
function updateLoadedDictionary(dictionaryId, changes) {
  const dictionaryIndex = state.dictionaries.findIndex((dictionary) => dictionary.id === dictionaryId);
  if (dictionaryIndex < 0) {
    return null;
  }
  invalidateDictionaryQueryCache(dictionaryId);
  const next = { ...state.dictionaries[dictionaryIndex], ...changes };
  state.dictionaries[dictionaryIndex] = next;
  return next;
}

function updateDictionaryMetadataInState(payload) {
  if (!payload?.id) {
    return null;
  }
  const dictionaryIndex = state.dictionaries.findIndex((dictionary) => dictionary.id === payload.id);
  if (dictionaryIndex < 0) {
    return null;
  }
  invalidateDictionaryQueryCache(payload.id);
  const current = state.dictionaries[dictionaryIndex];
  const next = {
    ...current,
    ...(Object.hasOwn(payload, "name") ? { name: payload.name } : {}),
    ...(Object.hasOwn(payload, "language") ? { language: payload.language } : {}),
    ...(Object.hasOwn(payload, "description") ? { description: payload.description } : {}),
    ...(Object.hasOwn(payload, "createdAt") ? { createdAt: payload.createdAt } : {}),
    ...(Object.hasOwn(payload, "updatedAt") ? { updatedAt: payload.updatedAt } : {}),
    ...(Object.hasOwn(payload, "summary") ? { summary: normalizeDictionarySummary(payload.summary) } : {}),
  };
  state.dictionaries[dictionaryIndex] = next;
  return next;
}

function applyDictionaryModulePayload(payload) {
  return updateLoadedDictionary(payload.id, {
    updatedAt: payload.updatedAt,
    ...(Object.hasOwn(payload, "settings") ? { settings: normalizeDictionarySettings(payload.settings) } : {}),
    ...(Object.hasOwn(payload, "docs") ? { docs: normalizeDocs(payload.docs) } : {}),
    ...(Object.hasOwn(payload, "morphology") ? { morphology: normalizeMorphology(payload.morphology) } : {}),
  });
}

// Entry writes change the dictionary's time and counts; the entries themselves
// live in the query and detail caches, which the update invalidates.
function applyEntryWriteToDictionary(dictionaryId, { updatedAt, summary, tagRegistry: registry }) {
  return updateLoadedDictionary(dictionaryId, {
    updatedAt,
    summary: normalizeDictionarySummary(summary),
    ...(registry ? { tagRegistry: registry } : {}),
  });
}

function resetEntryReadStateAfterSave() {
  resetEntryQueryState();
  resetTagUsageState();
  resetRootGroupsQueryState();
  entryRelationsCache.clear();
  rootGroupDerivedStates.clear();
  if (activeFilterUsesEntryQuery()) {
    refreshActiveFilterFacts(activeDictionary());
  }
}

async function activateDictionary(dictionaryId) {
  const dictionary = state.dictionaries.find((item) => item.id === dictionaryId);
  if (!dictionary) {
    return;
  }

  try {
    await api(`/api/dictionaries/${encodeURIComponent(dictionaryId)}/activate`, { method: "POST" });
    state.activeDictionaryId = dictionary.id;
    resetRootExpansionState();
    state.selectedDictionaryConfigId = dictionary.id;
    state.selectedEntryId = "";
    resetSelectedEntryDetailState();
    editorMode = "display";
    activeFilter = null;
    rootMode = false;
    rootNavigationContextId = "";
    pendingEntryCardScroll = null;
    searchQuery = "";
    elements.searchInput.value = "";
    setPartFilterDraft("");
    await refreshState();
    showToast(`${t("switchedTo")} “${dictionary.name}”`);
  } catch (error) {
    showApiErrorToast(error, "dictionarySwitchFailed");
  }
}

async function deleteSelectedDictionary() {
  const dictionary = selectedDictionaryConfig();
  if (!dictionary) {
    return;
  }

  const confirmed = await appConfirm(`${t("deleteConfirmDictionary")} “${dictionary.name}” ${t("andItsEntries")} ${dictionaryEntryCount(dictionary)} ${t("entries")}?`, { danger: true });
  if (!confirmed) {
    return;
  }

  try {
    await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}`, { method: "DELETE" });
    forgetAnalysisViewState(dictionary.id);
    forgetQualityViewState(dictionary.id);
    corpusViewStates.delete(dictionary.id);
    runtimeEntrySearchProfiles.delete(dictionary.id);
    if (corpusDraftState?.dictionaryId === dictionary.id) {
      corpusDraftState = null;
    }
    if (corpusListState?.dictionaryId === dictionary.id) {
      corpusListState = null;
    }
    if (docsDraftState?.dictionaryId === dictionary.id) {
      docsDraftState = null;
    }
    state.selectedDictionaryConfigId = "";
    state.selectedEntryId = "";
    resetRootExpansionState();
    editorMode = "display";
    await refreshState();
    showToast(t("dictionaryDeleted"));
  } catch (error) {
    showApiErrorToast(error, "dictionaryDeleteFailed");
  }
}

function exportDictionary(dictionaryId) {
  if (!dictionaryId) {
    showToast(t("createDictionaryFirstToast"));
    return;
  }
  window.location.href = `/api/export?dictionaryId=${encodeURIComponent(dictionaryId)}`;
}

function isDictionaryImportPayload(payload) {
  if (Array.isArray(payload?.dictionaries)) {
    return payload.dictionaries.length > 0;
  }
  return Boolean(
    payload
    && typeof payload === "object"
    && !Array.isArray(payload)
    && (payload.id || payload.name || Array.isArray(payload.entries) || payload.settings || payload.docs || payload.corpus || payload.morphology)
  );
}

function dictionaryFromImportPayload(payload) {
  if (Array.isArray(payload?.dictionaries)) {
    return payload.dictionaries.find((item) => item?.id === payload.activeDictionaryId) || payload.dictionaries[0] || null;
  }
  return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
}

function isValidDictionaryId(id) {
  return /^dict-[a-z0-9-]+$/i.test(String(id || "").trim());
}

function importData(event) {
  const file = event.target.files[0];
  if (!file) {
    return;
  }

  const reader = new FileReader();
  reader.addEventListener("load", async () => {
    try {
      const imported = JSON.parse(reader.result);
      if (!isDictionaryImportPayload(imported)) {
        throw new Error("Invalid file");
      }
      const dictionary = dictionaryFromImportPayload(imported);
      const dictionaryId = String(dictionary.id || "").trim();
      let regenerateId = false;
      if (dictionaryId && !isValidDictionaryId(dictionaryId)) {
        regenerateId = await appConfirm(formatText("importInvalidIdMessage", {
          id: dictionaryId,
        }), {
          title: t("importInvalidIdTitle"),
          confirmText: t("importAndRegenerateId"),
          cancelText: t("cancel"),
        });
        if (!regenerateId) {
          return;
        }
      }
      const existing = !regenerateId ? state.dictionaries.find((item) => item.id === dictionaryId) : null;
      let overwrite = false;
      if (existing) {
        overwrite = await appConfirm(formatText("importOverwriteMessage", {
          id: dictionaryId,
          name: dictionary.name || t("unnamedDictionary"),
        }), {
          title: t("importOverwriteTitle"),
          confirmText: t("importAndOverwrite"),
          cancelText: t("cancel"),
          danger: true,
        });
        if (!overwrite) {
          return;
        }
      }
      const query = new URLSearchParams();
      if (overwrite) {
        query.set("overwrite", "true");
      }
      if (regenerateId) {
        query.set("regenerateId", "true");
      }
      const importUrl = `/api/import${query.toString() ? `?${query}` : ""}`;
      await api(importUrl, {
        method: "POST",
        body: JSON.stringify(imported),
      });
      if (overwrite) {
        corpusViewStates.delete(dictionary.id);
        forgetAnalysisViewState(dictionary.id);
        forgetQualityViewState(dictionary.id);
        runtimeEntrySearchProfiles.delete(dictionary.id);
        if (corpusDraftState?.dictionaryId === dictionary.id) {
          corpusDraftState = null;
        }
        if (corpusListState?.dictionaryId === dictionary.id) {
          corpusListState = null;
        }
        if (docsDraftState?.dictionaryId === dictionary.id) {
          docsDraftState = null;
        }
      }
      state.selectedEntryId = "";
      editorMode = "display";
      await refreshState();
      showToast(t("imported"));
    } catch (error) {
      showApiErrorToast(error, "importFailed");
    } finally {
      elements.importInput.value = "";
    }
  });
  reader.readAsText(file);
}

async function refreshState() {
  const serverState = await api("/api/state");
  backendAvailable = true;
  backendMessage = "";
  currentLanguage = serverState.uiLanguage;
  currentTheme = serverState.uiTheme;
  currentSkin = serverState.uiSkin;
  currentDensity = serverState.uiDensity;
  cacheUiPreferences({ uiTheme: currentTheme, uiSkin: currentSkin, uiDensity: currentDensity });
  await applyServerState({
    ...serverState,
    selectedEntryId: state.selectedEntryId,
    selectedDictionaryConfigId: state.selectedDictionaryConfigId || serverState.activeDictionaryId,
    activeView: state.activeView,
  });
  resetEntryQueryState();
  resetTagUsageState();
  render();
}

async function showView(view) {
  if (view !== state.activeView) {
    rememberProcessScroll();
    if (!(await confirmLeaveUnsavedConfigView())) {
      return;
    }
    const ready = await closePendingEditsForPageSwitch();
    if (!ready) {
      return;
    }
  }
  appPages.all().forEach((page) => {
    if (page.id !== view) {
      page.onOtherPageShown?.();
    }
  });
  // Rendering a configuration page fills its form with the saved values.
  if (view === state.activeView && appPages.get(view).formIsDirty?.()) {
    closeMobileDrawers();
    return;
  }
  state.activeView = view;
  render();
  closeMobileDrawers();
}

async function confirmLeaveUnsavedConfigView() {
  const page = appPages.get(state.activeView);
  return page.confirmLeave ? page.confirmLeave() : true;
}

// A modal dialog is on the top layer, so tooltips and toasts move into it while it is open.
// Escape reaches the dialog as its native cancel event. The save shortcut still saves the
// page: the morphology drawer edits the page's draft, and the tag page has no save shortcut.
function showSideDrawer(drawer) {
  hideAppTooltip();
  drawer.append(elements.appTooltip, elements.toast);
  drawer.showModal();
  sideDrawerLayers.set(drawer, appOverlays.open({
    element: drawer,
    trapFocus: true,
    shortcuts: { newEntry: "swallow", app: "pass", pageSave: "run" },
  }));
}

function hideSideDrawer(drawer) {
  hideAppTooltip();
  document.body.append(elements.appTooltip, elements.toast);
  drawer.close();
  sideDrawerLayers.get(drawer).close();
  sideDrawerLayers.delete(drawer);
}

function showToast(message) {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  toastTimer = setTimeout(() => {
    elements.toast.classList.remove("show");
    toastTimer = null;
  }, 2200);
}

// Every page is asked, not only the visible one: a draft outlives switching away from its page.
function hasUnsavedChangesOnExit() {
  const dictionary = activeDictionary();
  if (!dictionary) {
    return false;
  }
  return quickEntryHasDraft() || appPages.all().some((page) => page.hasUnsavedChangesOnExit?.(dictionary));
}

// Page fragments for the active dictionary are merged into one /autosave request.
function flushAutomaticModuleSaves() {
  const dictionary = activeDictionary();
  if (!dictionary) {
    return;
  }
  const fragments = appPages.all().map((page) => page.exitAutosave?.(dictionary)).filter(Boolean);
  if (!fragments.length) {
    return;
  }
  const body = Object.assign({ updatedAt: new Date().toISOString() }, ...fragments);
  const payload = JSON.stringify(body);
  const autosavePath = `/api/dictionaries/${encodeURIComponent(dictionary.id)}/autosave`;
  const queued = typeof navigator.sendBeacon === "function"
    && navigator.sendBeacon(autosavePath, new Blob([payload], { type: "application/json" }));
  if (queued) {
    return;
  }
  fetch(autosavePath, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true,
  }).catch((error) => console.error(error));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

elements.searchInput.addEventListener("input", (event) => {
  searchQuery = event.target.value;
  renderPartFilter();
  window.clearTimeout(entrySearchDebounceTimer);
  entrySearchDebounceTimer = window.setTimeout(() => {
    entrySearchDebounceTimer = 0;
    renderEntries();
  }, ENTRY_SEARCH_DEBOUNCE_MS);
});

elements.entrySearchConfigButton.addEventListener("click", () => {
  if (elements.entrySearchConfigButton.disabled) {
    return;
  }
  setEntrySearchConfigOpen(!entrySearchConfigOpen);
  if (entrySearchConfigOpen) {
    elements.entrySearchConfigMenu.querySelector("input:not(:disabled)")?.focus();
  }
});

elements.entryFilterButton.addEventListener("click", () => {
  if (elements.entryFilterButton.disabled) {
    return;
  }
  setEntryFilterMenuOpen(!entryFilterMenuOpen);
  if (entryFilterMenuOpen) {
    setPartFilterDraft(elements.partFilter.value, { focus: true });
  }
});

elements.entryFilterCancelButton.addEventListener("click", () => {
  setEntryFilterMenuOpen(false);
  elements.entryFilterButton.focus();
});

elements.entryFilterResetButton.addEventListener("click", () => {
  setPartFilterDraft("", { focus: true });
});

elements.partFilterChips.addEventListener("click", (event) => {
  const chip = event.target.closest("[data-part-value]");
  if (chip && !chip.disabled) {
    setPartFilterDraft(chip.dataset.partValue, { focus: true });
  }
});

elements.partFilterChips.addEventListener("keydown", (event) => {
  const chips = [...elements.partFilterChips.children].filter((chip) => !chip.disabled);
  const index = chips.indexOf(document.activeElement);
  const next = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1,
    Home: 0, End: chips.length - 1 }[event.key];
  if (next === undefined || index < 0 || !chips.length) {
    return;
  }
  event.preventDefault();
  const target = chips[(next + chips.length) % chips.length];
  setPartFilterDraft(target.dataset.partValue, { focus: true });
});

elements.entryFilterApplyButton.addEventListener("click", applyEntryFilterDraft);

elements.entrySearchConfigFields.addEventListener("change", (event) => {
  const dictionary = activeDictionary();
  const enabledField = event.target.dataset.runtimeSearchEnabled;
  const fuzzyField = event.target.dataset.runtimeSearchFuzzy;
  const field = enabledField || fuzzyField;
  if (!dictionary || !field || !ENTRY_SEARCH_FIELD_KEYS.includes(field)) {
    return;
  }
  const current = runtimeEntrySearchProfile(dictionary);
  if (enabledField
    && !event.target.checked
    && ENTRY_SEARCH_FIELD_KEYS.filter((key) => current.fields[key].enabled).length === 1) {
    event.target.checked = true;
    showToast(t("searchFieldRequired"));
    return;
  }
  const fields = Object.fromEntries(ENTRY_SEARCH_FIELD_KEYS.map((key) => [
    key,
    { ...current.fields[key] },
  ]));
  if (enabledField) {
    fields[field].enabled = event.target.checked;
  } else {
    fields[field].fuzzy = event.target.checked;
  }
  setRuntimeEntrySearchProfile({ fields }, dictionary);
  window.clearTimeout(entrySearchDebounceTimer);
  entrySearchDebounceTimer = 0;
  renderPartFilter();
  renderEntries();
});

elements.entrySearchDefaultButton.addEventListener("click", () => {
  const dictionary = activeDictionary();
  if (!dictionary) {
    return;
  }
  setRuntimeEntrySearchProfile(defaultEntrySearchProfile(dictionary), dictionary);
  window.clearTimeout(entrySearchDebounceTimer);
  entrySearchDebounceTimer = 0;
  renderPartFilter();
  renderEntries();
});

document.addEventListener("pointerdown", (event) => {
  if (skinPickerOpen
    && !elements.skinPickerMenu.contains(event.target)
    && !elements.skinToggleButton.contains(event.target)) {
    setSkinPickerOpen(false);
  }
  if (entrySearchConfigOpen
    && !elements.entrySearchConfigButton.contains(event.target)
    && !elements.entrySearchConfigMenu.contains(event.target)) {
    setEntrySearchConfigOpen(false);
  }
  if (entryFilterMenuOpen
    && !elements.entryFilterButton.contains(event.target)
    && !elements.entryFilterMenu.contains(event.target)) {
    setEntryFilterMenuOpen(false);
  }
}, true);

document.addEventListener("keydown", (event) => {
  if (skinPickerOpen && event.key === "Escape") {
    event.preventDefault();
    setSkinPickerOpen(false);
    elements.skinToggleButton.focus();
    return;
  }
  if (entrySearchConfigOpen && event.key === "Escape") {
    event.preventDefault();
    setEntrySearchConfigOpen(false);
    elements.entrySearchConfigButton.focus();
    return;
  }
  if (entryFilterMenuOpen && event.key === "Escape") {
    event.preventDefault();
    setEntryFilterMenuOpen(false);
    elements.entryFilterButton.focus();
  }
});

elements.rootModeToggleButton.addEventListener("click", () => {
  if (activeFilter) {
    return;
  }
  rootMode = !rootMode;
  setEntryFilterMenuOpen(false);
  rootNavigationContextId = "";
  if (rootMode) {
    setPartFilterDraft("");
  }
  renderPartFilter();
  renderEntries();
});

elements.expandAllRootsButton.addEventListener("click", () => {
  if (
    !rootMode
    || activeFilter
    || normalizeEntrySearchText(searchQuery)
    || rootGroupsQueryState.status !== "success"
  ) {
    return;
  }
  rootExpansionMode = "all";
  rootToggledGroups.clear();
  refreshRootGroupWindowHeightEstimates();
  renderPartFilter();
  renderEntries();
});

elements.collapseAllRootsButton.addEventListener("click", () => {
  if (!rootMode || activeFilter || normalizeEntrySearchText(searchQuery)) {
    return;
  }
  resetRootExpansionState();
  renderPartFilter();
  renderEntries();
});

elements.sortSelect.addEventListener("change", (event) => {
  entrySort = event.target.value;
  renderEntries();
});

elements.toolButtons.forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.view) {
      showView(button.dataset.view);
      return;
    }
    showToast(t("switchToolPlanned"));
  });
});

elements.definitionFormList.addEventListener("click", (event) => {
  const optionalButton = event.target.closest('[data-action="add-definition-optional"]');
  if (optionalButton) {
    renderDefinitionFormCardInPlace(
      optionalButton.closest(".definition-form-card"),
      optionalButton.dataset.optionalDefinitionField,
    );
    return;
  }

  const button = event.target.closest('[data-action="remove-definition"]');
  if (!button) {
    return;
  }
  button.closest(".definition-form-card").remove();
  renderDefinitionFormList(definitionFormStates(elements.definitionFormList));
});

elements.entryDisplay.addEventListener("contextmenu", (event) => {
  if (event.target.closest(".inline-partial-edit-form")) {
    return;
  }
  const section = event.target.closest("[data-edit-section]");
  if (!section || editorMode === "edit") {
    return;
  }
  event.preventDefault();
  openPartialEdit(section.dataset.editSection);
});

elements.entryDisplay.addEventListener("click", async (event) => {
  const exampleButton = event.target.closest("[data-open-example-item]");
  if (exampleButton) {
    openCorpusItem(exampleButton.dataset.openExampleItem).catch((error) => console.error(error));
    return;
  }

  const tagTarget = event.target.closest("[data-entry-tag-index]");
  if (tagTarget && elements.entryDisplay.contains(tagTarget)) {
    const entry = selectedEntry();
    if (entry) {
      event.preventDefault();
      event.stopPropagation();
      applyTagFilter(entry, tagTarget.dataset.entryTagValue || "");
    }
    return;
  }

  const cancelButton = event.target.closest('[data-action="cancel-partial-edit"]');
  if (cancelButton) {
    cancelPartialEdit();
    return;
  }

  const autoIpaButton = event.target.closest('[data-action="partial-auto-ipa"]');
  if (autoIpaButton) {
    const body = partialEditBody();
    const lemmaInput = body?.querySelector('[data-field="lemma"]');
    const pronunciationInput = body?.querySelector('[data-field="pronunciation"]');
    if (lemmaInput && pronunciationInput) {
      applyAutoIpa(pronunciationInput, lemmaInput);
    }
    return;
  }

  const addButton = event.target.closest('[data-action="add-partial-definition"]');
  if (addButton) {
    const list = partialEditBody()?.querySelector('[data-partial-definitions="true"]');
    const definitions = definitionFormStates(list);
    definitions.push(normalizeDefinition());
    renderPartialDefinitionList(definitions);
    return;
  }

  const optionalButton = event.target.closest('[data-action="add-definition-optional"]');
  if (optionalButton) {
    renderDefinitionFormCardInPlace(
      optionalButton.closest(".definition-form-card"),
      optionalButton.dataset.optionalDefinitionField,
    );
    return;
  }

  const removeButton = event.target.closest('[data-action="remove-partial-definition"]');
  if (!removeButton) {
    return;
  }
  removeButton.closest(".definition-form-card").remove();
  renderPartialDefinitionList(definitionFormStates(partialEditBody()?.querySelector('[data-partial-definitions="true"]')));
});

elements.entryDisplay.addEventListener("submit", (event) => {
  if (!event.target.closest(".inline-partial-edit-form")) {
    return;
  }
  savePartialEdit(event);
});

bindSourceAutocompleteInput(elements.sourceEntryInput);

elements.addDefinitionButton.addEventListener("click", () => {
  const definitions = definitionFormStates(elements.definitionFormList);
  definitions.push(normalizeDefinition());
  renderDefinitionFormList(definitions);
});

elements.entryList.addEventListener("pointerover", (event) => {
  const issue = event.target instanceof Element ? event.target.closest(".entry-quality-issue") : null;
  if (!issue || !elements.entryList.contains(issue)) {
    return;
  }
  updateEntryQualityIssueTooltipPlacement(issue);
});
elements.entryList.addEventListener("scroll", updateHoveredEntryQualityIssueTooltipPlacement, { passive: true });
// Scrolling by hand cancels a tick press still waiting for its window.
["wheel", "touchstart", "keydown"].forEach((type) => {
  elements.entryList.addEventListener(type, () => {
    entryListPendingJump = null;
  }, { passive: true });
});
document.addEventListener("scroll", (event) => {
  if (event.target instanceof Element && event.target.hasAttribute("data-edge-fade")) {
    scheduleEdgeFade(event.target);
  }
}, { capture: true, passive: true });
syncEdgeFades();

document.addEventListener("pointerover", (event) => {
  const target = appTooltipTargetFromEvent(event);
  if (!target || activeAppTooltipTarget === target) {
    return;
  }
  showAppTooltip(target);
});
document.addEventListener("pointerout", (event) => {
  const target = appTooltipTargetFromEvent(event);
  if (!target || activeAppTooltipTarget !== target) {
    return;
  }
  if (event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) {
    return;
  }
  if (!appTooltipTargetHasKeyboardFocus(target)) {
    hideAppTooltip();
  }
});
document.addEventListener("pointermove", syncAppTooltipVisibility, { passive: true });
document.addEventListener("pointerdown", () => {
  document.body.dataset.inputModality = "pointer";
}, { capture: true, passive: true });
document.addEventListener("keydown", () => {
  delete document.body.dataset.inputModality;
}, { capture: true });
document.addEventListener("pointercancel", hideAppTooltip);
document.addEventListener("mouseleave", hideAppTooltip);
window.addEventListener("blur", hideAppTooltip);
window.addEventListener("resize", () => {
  hideAppTooltip();
  setSkinPickerOpen(false);
});
window.addEventListener("scroll", hideAppTooltip, { passive: true });
document.addEventListener("scroll", (event) => {
  if (skinPickerOpen && !elements.skinPickerMenu.contains(event.target)) {
    setSkinPickerOpen(false);
  }
}, { capture: true, passive: true });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    hideAppTooltip();
    setSkinPickerOpen(false);
  }
});
[
  glassReducedTransparencyMediaQuery,
  glassForcedColorsMediaQuery,
].forEach((mediaQuery) => mediaQuery.addEventListener("change", () => {
  liquidGlassOpticalEngine?.setEnabled(currentSkin === "liquid-glass");
}));
// Runs after element handlers, so they can compare against the previous position.
document.addEventListener("pointermove", (event) => {
  lastPointerPosition = `${event.clientX},${event.clientY}`;
});
document.addEventListener("focusin", (event) => {
  if (skinPickerOpen
    && !elements.skinPickerMenu.contains(event.target)
    && !elements.skinToggleButton.contains(event.target)) {
    setSkinPickerOpen(false);
  }
  const target = appTooltipTargetFromEvent(event);
  if (target) {
    showAppTooltip(target);
  }
});
document.addEventListener("focusout", (event) => {
  const target = appTooltipTargetFromEvent(event);
  if (!target || activeAppTooltipTarget !== target) {
    return;
  }
  if (!target.matches(":hover")) {
    hideAppTooltip();
  }
});
elements.toolList.addEventListener("scroll", hideAppTooltip);
elements.navCollapseButton.addEventListener("click", () => {
  if (!wideNavMediaQuery.matches) {
    return;
  }
  shellState.wideNavCollapsed = !shellState.wideNavCollapsed;
  renderShellNav();
  scheduleListSidebarLayoutRefresh();
});
elements.mobileNavButton.addEventListener("click", () => {
  if (shellState.navDrawerOpen) {
    closeMobileDrawers();
    return;
  }
  openMobileNavDrawer();
});
elements.mobileEntryListButton.addEventListener("click", () => {
  if (shellState.browserDrawerOpen) {
    closeMobileEntryBrowserDrawer();
    return;
  }
  openMobileEntryBrowserDrawer();
});
elements.mobileNewEntryButton.addEventListener("click", handleNewEntryButtonClick);
elements.mobileDrawerBackdrop.addEventListener("click", closeMobileDrawers);
elements.addDictionaryButton.addEventListener("click", prepareNewDictionary);
elements.emptyCreateDictionaryButton.addEventListener("click", () => showView("manager"));
elements.settingsOpenDictionaryManagerButton.addEventListener("click", () => showView("manager"));
elements.analysisOpenDictionaryManagerButton.addEventListener("click", () => showView("manager"));
elements.qualityOpenDictionaryManagerButton.addEventListener("click", () => showView("manager"));
elements.docsOpenDictionaryManagerButton.addEventListener("click", () => showView("manager"));
elements.corpusOpenDictionaryManagerButton.addEventListener("click", () => showView("manager"));
elements.morphologyFunctionsOpenDictionaryManagerButton.addEventListener("click", () => showView("manager"));
elements.morphologyTablesOpenDictionaryManagerButton.addEventListener("click", () => showView("manager"));
elements.ipaOpenDictionaryManagerButton.addEventListener("click", () => showView("manager"));
elements.tagsOpenDictionaryManagerButton.addEventListener("click", () => showView("manager"));
elements.tagManagerSearchInput.addEventListener("input", () => {
  tagManagerState.query = elements.tagManagerSearchInput.value;
  renderTagManagerZones();
});
elements.tagManagerViewControl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-tag-view]");
  if (!button) {
    return;
  }
  tagManagerState.view = button.dataset.tagView;
  renderTagManagerViewControl();
  renderTagManagerZones();
});
elements.tagManagerAddButton.addEventListener("click", openTagAddRow);
elements.tagManagerDisplayToggle.addEventListener("click", () => {
  openTagDisplayDrawer();
});
elements.tagDisplayCloseButton.addEventListener("click", closeTagDisplayDrawer);
elements.tagDisplayDrawer.addEventListener("click", (event) => {
  if (event.target === elements.tagDisplayDrawer) {
    closeTagDisplayDrawer();
  }
});
elements.tagDisplayDrawer.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeTagDisplayDrawer();
});
dockedTagDisplayMediaQuery.addEventListener("change", () => {
  if (dockedTagDisplayMediaQuery.matches && elements.tagDisplayDrawer.open) {
    const focused = document.activeElement;
    closeTagDisplayDrawer();
    // The toggle is hidden here, so a field keeps the focus it had.
    focused.focus({ preventScroll: true });
  }
});
elements.tagManagerDisplayPanel.addEventListener("change", (event) => {
  const field = event.target.dataset.tagPref;
  if (field === "entryListTagDisplayLimit") {
    commitTagDisplayLimit(event.target);
  } else if (field) {
    saveTagPreference(field, event.target.type === "checkbox" ? event.target.checked : event.target.value);
  }
});
elements.tagManagerDisplayPanel.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.dataset.tagPref === "entryListTagDisplayLimit") {
    event.preventDefault();
    commitTagDisplayLimit(event.target);
  }
});
elements.tagManagerZones.addEventListener("click", (event) => {
  if (event.target.closest("[data-tag-retry]")) {
    resetTagUsageState();
    renderTagManager(activeDictionary());
    return;
  }
  const control = event.target.closest("[data-tag-control]");
  if (!control) {
    return;
  }
  const { tag } = control.closest("[data-tag]").dataset;
  if (control.dataset.tagControl === "count") {
    openTagEntries(tag);
  } else if (control.dataset.tagControl === "more") {
    const rect = control.getBoundingClientRect();
    openTagRowMenu(control, { clientX: rect.left, clientY: rect.bottom + 4 });
  } else if (control.dataset.tagControl === "conflict") {
    revealTagRow(control.dataset.tagTarget);
  }
});
// The display name input keeps the browser's own menu, for paste and input methods.
elements.tagManagerZones.addEventListener("contextmenu", (event) => {
  const row = event.target.closest("[data-tag]");
  if (row && !event.target.matches('[data-tag-control="label"]')) {
    event.preventDefault();
    openTagRowMenu(row, event);
  }
});
elements.tagManagerZones.addEventListener("change", (event) => {
  if (event.target.dataset.tagControl === "color") {
    const { tag } = event.target.closest("[data-tag]").dataset;
    changeTagRegistry({ op: "update", tag, color: event.target.checked ? "red" : "" });
  }
});
elements.tagManagerZones.addEventListener("focusin", (event) => {
  const row = event.target.closest("[data-tag]");
  if (row) {
    setActiveTagRow(row);
  }
});
elements.tagManagerZones.addEventListener("focusout", (event) => {
  if (event.target.dataset.tagControl === "label") {
    commitTagLabel(event.target);
  } else if (event.target.matches("[data-tag-add]") && !event.target.value.trim()) {
    closeTagAddRow();
  }
});
elements.tagManagerZones.addEventListener("keydown", handleTagZoneKeydown);
elements.tagManagerZones.addEventListener("dragstart", (event) => {
  const handle = event.target.closest(".tag-drag-handle, .tag-tile");
  if (!handle || handle.getAttribute("aria-disabled") === "true") {
    event.preventDefault();
    return;
  }
  const row = handle.closest("[data-tag]");
  tagDragState = { tag: row.dataset.tag, target: null, zones: tagDragZones(row.dataset.tag) };
  row.classList.add("dragging");
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("application/x-conlexicon-tag", row.dataset.tag);
});
elements.tagManagerZones.addEventListener("dragover", (event) => {
  if (!tagDragState) {
    return;
  }
  const target = tagDropTarget(event);
  if (!target) {
    setTagDropMarker(null);
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  const previous = tagDragState.target;
  if (previous?.zone !== target.zone || previous.index !== target.index) {
    setTagDropMarker(target);
  }
});
elements.tagManagerZones.addEventListener("drop", (event) => {
  if (!tagDragState?.target) {
    return;
  }
  event.preventDefault();
  const { tag, target } = tagDragState;
  finishTagDrag();
  moveTagRow(tagModel.tagMoveToIndex(tagManagerRows(), tag, target.partOfSpeech, target.index));
});
elements.tagManagerZones.addEventListener("dragend", finishTagDrag);
elements.entryListNewEntryButton.addEventListener("click", handleNewEntryButtonClick);
elements.quickEntryPanel.addEventListener("keydown", handleQuickEntryKeydown);
elements.quickEntryFields.addEventListener("input", (event) => {
  const input = event.target.closest("[data-quick-entry-index]");
  const field = quickEntryFields()[quickEntryFieldIndex(input)];
  setQuickEntryFieldValue(field, input.value);
  setQuickEntryMessage();
  updateQuickEntryRowState();
  updateQuickEntryDefinitionTagsSwitch();
});
// aria-disabled keeps the tooltip reachable; the click (also sent by Space)
// is cancelled here.
elements.quickEntryDefinitionTagsInput.addEventListener("click", (event) => {
  if (elements.quickEntryDefinitionTagsInput.getAttribute("aria-disabled") === "true") {
    event.preventDefault();
  }
});
elements.quickEntryDefinitionTagsInput.addEventListener("change", toggleQuickEntryDefinitionTags);
elements.quickEntryFields.addEventListener("focusin", (event) => {
  const index = quickEntryFieldIndex(event.target);
  if (index !== quickEntryState.current) {
    moveQuickEntryFocus(index);
  }
});
elements.quickEntryRecentList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-quick-entry-open]");
  if (button) {
    void openQuickEntryCreatedEntry(button.dataset.quickEntryOpen);
  }
});
elements.quickEntryRecentStatus.addEventListener("click", (event) => {
  if (event.target.closest("[data-quick-entry-recent-retry]")) {
    void loadQuickEntryRecentPage(!quickEntryState.recent.earlier.length);
  }
});
elements.quickEntryRecentToggle.addEventListener("click", toggleQuickEntryRecent);
elements.quickEntryRecentScroller.addEventListener("scroll", loadQuickEntryRecentPageNearEnd, { passive: true });
QUICK_ENTRY_SIDE_COLUMN_QUERY.addEventListener("change", () => {
  if (quickEntryIsOpen()) {
    ensureQuickEntryRecentLoaded();
  }
});
elements.closeQuickEntryButton.addEventListener("click", () => requestCloseQuickEntry());
elements.quickEntryFullEditButton.addEventListener("click", () => transferQuickEntryToFullEditor());
elements.quickEntrySubmitButton.addEventListener("click", () => submitQuickEntry());
elements.editEntryButton.addEventListener("click", beginEditEntry);
function selectAnalysisPage(page) {
  rememberProcessScroll();
  const analysisViewState = activeAnalysisViewState();
  analysisViewState.page = page;
  const firstSubpage = analysisSubpages(page)[0]?.[0] || "";
  if (firstSubpage && !analysisViewState.subpageByPage[page]) {
    analysisViewState.subpageByPage[page] = firstSubpage;
  }
  renderAnalysis(activeDictionary());
  restoreProcessScroll();
}

function handleAnalysisClick(event) {
  const tagManagerLink = event.target.closest("[data-tag-manager-tags]");
  if (tagManagerLink) {
    event.preventDefault();
    openTagManager(JSON.parse(tagManagerLink.dataset.tagManagerTags));
    return;
  }
  const tagSetsMoreButton = event.target.closest("[data-analysis-tag-sets-more]");
  if (tagSetsMoreButton) {
    analysisTagSetRenderState.visibleCount += 100;
    renderAnalysis(activeDictionary());
    return;
  }
  const partSetsMoreButton = event.target.closest("[data-analysis-part-sets-more]");
  if (partSetsMoreButton) {
    analysisPartSetRenderState.visibleCount += 100;
    renderAnalysis(activeDictionary());
    return;
  }
  const retryButton = event.target.closest("[data-analysis-retry]");
  if (retryButton) {
    void loadAnalysisQuery(retryButton.dataset.analysisRetry, activeDictionary(), { force: true });
    renderAnalysis(activeDictionary());
    return;
  }
  const destinationButton = event.target.closest("[data-analysis-destination-page]");
  if (destinationButton) {
    rememberProcessScroll();
    const analysisViewState = activeAnalysisViewState();
    const page = destinationButton.dataset.analysisDestinationPage || "overview";
    const requestedSubpage = destinationButton.dataset.analysisDestinationSubpage || "";
    analysisViewState.page = page;
    if (requestedSubpage && analysisSubpages(page).some(([subpage]) => subpage === requestedSubpage)) {
      analysisViewState.subpageByPage[page] = requestedSubpage;
    }
    renderAnalysis(activeDictionary());
    restoreProcessScroll();
    return;
  }
  const pageButton = event.target.closest("[data-analysis-page]");
  if (pageButton) {
    selectAnalysisPage(pageButton.dataset.analysisPage);
    return;
  }
  const subpageButton = event.target.closest("[data-analysis-subpage]");
  if (subpageButton) {
    rememberProcessScroll();
    const analysisViewState = activeAnalysisViewState();
    analysisViewState.subpageByPage[analysisViewState.page] = subpageButton.dataset.analysisSubpage || "";
    renderAnalysis(activeDictionary());
    restoreProcessScroll();
    return;
  }
  const templateLink = event.target.closest("[data-morphology-template-table]");
  if (templateLink) {
    void openMorphologyTemplateTable(templateLink.dataset.morphologyTemplateTable);
    return;
  }
  const filterTarget = event.target.closest("[data-active-filter-id]");
  if (filterTarget) {
    const action = analysisFilterRegistry.get(filterTarget.dataset.activeFilterId);
    activateFilter(action);
    return;
  }
  const target = event.target.closest("[data-entry-id]");
  if (!target) {
    return;
  }
  void navigateToEntryFromReport(target.dataset.entryId);
}
elements.analysisPanel.addEventListener("click", handleAnalysisClick);
elements.analysisHeaderTools.addEventListener("click", handleAnalysisClick);

function handleQualityClick(event) {
  const tagManagerLink = event.target.closest("[data-tag-manager-tags]");
  if (tagManagerLink) {
    event.preventDefault();
    openTagManager(JSON.parse(tagManagerLink.dataset.tagManagerTags));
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
    retryQuality(activeDictionary());
    return;
  }
  if (event.target.closest("[data-quality-issues-more]")) {
    void loadQualityIssueWindow(activeDictionary(), activeQualitySubpage(), { more: true });
    renderQuality(activeDictionary());
    return;
  }
  if (event.target.closest("[data-corpus-quality-more]")) {
    void loadCorpusQualityWindow(activeDictionary(), activeQualitySubpage(), { more: true });
    renderQuality(activeDictionary());
    return;
  }
  const corpusItemButton = event.target.closest("[data-corpus-quality-item]");
  if (corpusItemButton) {
    openCorpusItem(corpusItemButton.dataset.corpusQualityItem).catch((error) => console.error(error));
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
    const action = analysisFilterRegistry.get(filterTarget.dataset.activeFilterId);
    activateFilter(action);
    return;
  }
  const target = event.target.closest("[data-entry-id]");
  if (!target) {
    return;
  }
  void navigateToEntryFromReport(target.dataset.entryId);
}
elements.qualityPanel.addEventListener("click", handleQualityClick);
elements.qualityHeaderTools.addEventListener("click", handleQualityClick);
elements.qualityHeaderTools.addEventListener("change", (event) => {
  if (event.target.matches("[data-quality-category]")) selectQualitySubpage(event.target.value);
});
elements.activeFilterRefreshButton.addEventListener("click", refreshActiveFilter);
elements.activeFilterCycleButton.addEventListener("click", cycleActiveFilterVariant);
elements.activeFilterExitButton.addEventListener("click", clearActiveFilter);
elements.focusEntryListButton.addEventListener("click", focusCurrentEntryInBrowser);
elements.openLexicalNetworkButton.addEventListener("click", openLexicalNetwork);
elements.closeLexicalNetworkButton.addEventListener("click", closeLexicalNetwork);
elements.lexicalNetworkOverlay.addEventListener("click", (event) => {
  if (event.target === elements.lexicalNetworkOverlay) {
    closeLexicalNetwork();
  }
});
elements.autoIpaButton.addEventListener("click", () => applyAutoIpa());
elements.cancelEditButton.addEventListener("click", cancelEntryEdit);
elements.deleteEntryButton.addEventListener("click", deleteSelectedEntry);
elements.entryForm.addEventListener("submit", saveEntry);
elements.entryForm.addEventListener("input", scheduleFullEntryMorphologyRefresh);
elements.entryForm.addEventListener("click", (event) => {
  // Adding or removing a definition changes the contexts without an input event.
  if (event.target.closest('[data-action$="definition"]')) scheduleFullEntryMorphologyRefresh(event);
});
elements.dictionaryForm.addEventListener("submit", saveDictionary);
elements.settingsForm.addEventListener("submit", saveSettings);
elements.searchFieldEnabledInputs.forEach((input) => {
  input.addEventListener("change", syncEntrySearchSettingsControls);
});
elements.addSearchNormalizationRuleButton.addEventListener("click", () => {
  const card = createSearchNormalizationRuleCard();
  elements.searchNormalizationRuleList.append(card);
  card.querySelector("[data-search-rule-canonical]")?.focus();
});
elements.searchNormalizationRuleList.addEventListener("click", (event) => {
  if (event.target.closest('[data-action="remove-search-normalization-rule"]')) {
    event.target.closest(".search-normalization-rule-card")?.remove();
  }
});
setupListDragSort(elements.toolNavOrderList, { item: ".tool-order-card", onMove: syncToolNavOrderReset });
setupListDragSort(elements.entrySectionOrderList, { item: ".tool-order-card", onMove: syncEntrySectionOrderReset });
elements.toolNavOrderResetButton.addEventListener("click", () => renderToolNavOrderEditor());
elements.entrySectionOrderResetButton.addEventListener("click", () => renderEntrySectionOrderEditor());
elements.newCorpusItemButton.addEventListener("click", () => {
  startNewCorpusDraft().catch((error) => console.error(error));
});
elements.corpusSearchInput.addEventListener("input", () => {
  clearTimeout(corpusSearchTimer);
  corpusSearchTimer = setTimeout(() => {
    const viewState = activeCorpusViewState();
    viewState.query = elements.corpusSearchInput.value;
    renderCorpusList();
  }, 250);
});
elements.corpusItemList.addEventListener("click", (event) => {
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
elements.corpusItemList.addEventListener("contextmenu", (event) => {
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
elements.corpusItemList.addEventListener("keydown", (event) => {
  const card = event.target.closest?.(".corpus-item-card[draggable='true']");
  if (!card || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
    || !["ArrowUp", "ArrowDown"].includes(event.key)) {
    return;
  }
  event.preventDefault();
  moveCorpusItemBy(card.dataset.corpusItemId, event.key === "ArrowUp" ? -1 : 1);
});
elements.corpusItemList.addEventListener("dragstart", startCorpusDrag);
elements.corpusItemList.addEventListener("dragover", (event) => {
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
elements.corpusItemList.addEventListener("dragleave", (event) => {
  if (corpusDrag && !elements.corpusItemList.contains(event.relatedTarget)) {
    corpusDrag.inside = false;
    corpusDrag.marker.remove();
  }
});
elements.corpusItemList.addEventListener("drop", (event) => {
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
document.addEventListener("beforeinput", handleGlossBraceInput);
elements.corpusEditor.addEventListener("submit", (event) => {
  event.preventDefault();
  saveCorpus().catch((error) => console.error(error));
});
elements.corpusEditor.addEventListener("input", () => {
  syncCorpusEditorToDraft();
  scheduleCorpusPreview();
  scheduleCorpusSave();
});
// A format button keeps the content box focused, so its selection stays visible.
elements.corpusEditor.addEventListener("mousedown", (event) => {
  if (event.target.closest("[data-gloss-command]")) {
    event.preventDefault();
  }
});
elements.corpusEditor.addEventListener("click", (event) => {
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
    applyGlossInlineMark(elements.corpusEditor.querySelector("textarea[data-gloss-format]"), formatButton.dataset.glossCommand);
    return;
  }
  const unlinkButton = event.target.closest("[data-corpus-unlink]");
  if (unlinkButton) {
    unlinkCorpusDefinition(unlinkButton.dataset.corpusUnlink).catch((error) => console.error(error));
    return;
  }
  const entryButton = event.target.closest("[data-corpus-open-entry]");
  if (entryButton) {
    navigateToEntryFromReport(entryButton.dataset.corpusOpenEntry).catch((error) => console.error(error));
  }
});
elements.docsMarkdownInput.addEventListener("input", () => {
  const draft = ensureDocsDraft();
  if (draft) {
    draft.markdown = elements.docsMarkdownInput.value;
  }
  elements.docsPreview.innerHTML = renderMarkdown(elements.docsMarkdownInput.value);
  elements.docsPreview.scrollTop = viewScrollMemory.docsPreview;
  scheduleDocsSave();
});
window.addEventListener("scroll", () => {
  rememberProcessScroll();
  scheduleListSidebarHeightUpdate();
}, { passive: true });
elements.workspace.addEventListener("scroll", scheduleListSidebarHeightUpdate, { passive: true });
elements.docsMarkdownInput.addEventListener("scroll", rememberDocsPaneScroll, { passive: true });
elements.docsPreview.addEventListener("scroll", rememberDocsPaneScroll, { passive: true });
elements.saveDocsButton.addEventListener("click", () => saveLanguageDocs(true));
elements.morphologyFunctionsForm.addEventListener("submit", saveMorphologyFunctions);
bindMorphologyTemplatePage();
elements.morphologyTablesInfoButton.addEventListener("click", () => {
  appInfoDialog(t("morphologyTablesInfoTitle"), {
    html: morphologyTablesInfoHtml(),
  });
});
elements.corpusSyntaxButton.addEventListener("click", () => {
  appInfoDialog(t("corpusSyntaxTitle"), {
    html: corpusSyntaxInfoHtml(),
  });
});
elements.closeInfoDialogButton.addEventListener("click", closeInfoDialog);
elements.infoDialog.addEventListener("click", (event) => {
  if (event.target === elements.infoDialog) {
    closeInfoDialog();
  }
});
elements.confirmCancelButton.addEventListener("click", () => closeConfirmDialog(confirmDialogResults.cancel));
elements.confirmAlternateButton.addEventListener("click", () => closeConfirmDialog(confirmDialogResults.alternate));
elements.confirmAcceptButton.addEventListener("click", () => {
  if (confirmDialogPrompt) {
    acceptConfirmDialogPrompt().catch((error) => console.error(error));
    return;
  }
  closeConfirmDialog(confirmDialogResults.accept);
});
elements.confirmDialogInput.addEventListener("input", () => {
  if (confirmDialogPrompt) {
    refreshConfirmDialogPrompt();
  }
});
elements.confirmDialogInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    acceptConfirmDialogPrompt().catch((error) => console.error(error));
  }
});
elements.confirmDialog.addEventListener("click", (event) => {
  if (event.target === elements.confirmDialog && !confirmDialogPrompt?.busy) {
    closeConfirmDialog(confirmDialogResults.cancel);
  }
});
elements.docsModeControl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-doc-mode]");
  if (!button) {
    return;
  }
  docsViewMode = button.dataset.docMode;
  renderLanguageDocs(activeDictionary());
});
elements.ipaForm.addEventListener("submit", saveIpaSettings);
[
  elements.ipaVowelsInput,
  elements.ipaOnsetClustersInput,
  elements.ipaCodaClustersInput,
  elements.ipaComplexPhonemesInput,
].forEach((input) => {
  input.addEventListener("blur", () => {
    input.value = splitSymbolList(input.value).join(" ");
  });
});

elements.ipaMappingHelpButton.addEventListener("click", () => {
  appInfoDialog(t("ipaMappingHelpTitle"), {
    text: t("ipaMappingHelpBody"),
  });
});
elements.ipaSyllableHelpButton.addEventListener("click", () => {
  appInfoDialog(t("ipaSyllableHelpTitle"), {
    text: t("ipaSyllableHelpBody"),
  });
});
elements.batchIpaAllButton.addEventListener("click", () => batchGenerateIpa("all"));
elements.batchIpaMissingButton.addEventListener("click", () => batchGenerateIpa("missing"));
elements.addIpaMappingButton.addEventListener("click", () => {
  addIpaRule(elements.ipaMappingList);
  renderIpaSandbox();
});
setupListDragSort(elements.ipaMappingList, {
  item: ".ipa-rule-card",
  handle: ".ipa-rule-drag-handle",
  onMove: renderIpaSandbox,
});
elements.ipaSandboxInput.addEventListener("input", renderIpaSandbox);
elements.ipaSandboxToggle.addEventListener("click", () => {
  const expanded = elements.ipaSandboxToggle.getAttribute("aria-expanded") !== "true";
  elements.ipaSandboxToggle.setAttribute("aria-expanded", String(expanded));
});
elements.ipaForm.addEventListener("input", renderIpaSandbox);
elements.ipaForm.addEventListener("click", (event) => {
  const button = event.target.closest('[data-action="remove-ipa-rule"]');
  if (!button) {
    return;
  }
  button.closest(".ipa-rule-card").remove();
  renderIpaSandbox();
});
elements.deleteDictionaryButton.addEventListener("click", deleteSelectedDictionary);
elements.importInput.addEventListener("change", importData);
elements.themeToggleButton.addEventListener("click", async () => {
  if (themeChangePending) return;
  themeChangePending = true;
  const previousTheme = currentTheme;
  const nextTheme = currentTheme === "dark" ? "light" : "dark";
  try {
    const appearance = changeThemeAppearance(nextTheme, true);
    const save = Promise.resolve(appearance?.applied).then(async () => {
      if (!backendAvailable) return nextTheme;
      const saved = await api("/api/preferences", {
        method: "PUT",
        body: JSON.stringify({ uiTheme: nextTheme }),
      });
      return normalizeUiTheme(saved.uiTheme);
    });
    // Reconcile the saved preference after the shared transition releases its paint scope.
    const [saveResult] = await Promise.allSettled([save, appearance?.finished]);
    if (saveResult.status === "rejected") {
      changeThemeAppearance(previousTheme);
      showApiErrorToast(saveResult.reason, "themeSaveFailed");
    } else if (saveResult.value !== currentTheme) {
      changeThemeAppearance(saveResult.value);
    }
  } finally {
    themeChangePending = false;
  }
});
elements.skinToggleButton.addEventListener("click", () => {
  if (elements.skinToggleButton.disabled) {
    return;
  }
  setSkinPickerOpen(!skinPickerOpen, !skinPickerOpen);
});

elements.skinPickerMenu.addEventListener("click", (event) => {
  const option = event.target.closest("[data-skin-option]");
  if (option && !option.disabled) {
    selectUiSkin(option.dataset.skinOption);
    return;
  }
  const densityOption = event.target.closest("[data-density-option]");
  if (densityOption && !densityOption.disabled) {
    selectUiDensity(densityOption.dataset.densityOption);
  }
});

elements.skinPickerMenu.addEventListener("keydown", (event) => {
  const options = Array.from(elements.skinPickerMenu.querySelectorAll(":is([data-skin-option], [data-density-option]):not(:disabled)"));
  const currentIndex = options.indexOf(document.activeElement);
  let nextIndex = -1;
  if (event.key === "ArrowDown") {
    nextIndex = (currentIndex + 1) % options.length;
  } else if (event.key === "ArrowUp") {
    nextIndex = (currentIndex - 1 + options.length) % options.length;
  } else if (event.key === "Home") {
    nextIndex = 0;
  } else if (event.key === "End") {
    nextIndex = options.length - 1;
  }
  if (nextIndex >= 0) {
    event.preventDefault();
    options.forEach((option, index) => {
      option.tabIndex = index === nextIndex ? 0 : -1;
    });
    options[nextIndex].focus();
  }
});
elements.languageToggleButton.addEventListener("click", async () => {
  const previousLanguage = currentLanguage;
  const nextLanguage = currentLanguage === "zh" ? "en" : "zh";
  currentLanguage = nextLanguage;
  state.uiLanguage = nextLanguage;
  renderLocaleChange();
  if (!backendAvailable) {
    return;
  }
  elements.languageToggleButton.disabled = true;
  try {
    const saved = await api("/api/preferences", {
      method: "PUT",
      body: JSON.stringify({ uiLanguage: nextLanguage }),
    });
    currentLanguage = normalizeUiLanguage(saved.uiLanguage);
    state.uiLanguage = currentLanguage;
  } catch (error) {
    currentLanguage = previousLanguage;
    state.uiLanguage = previousLanguage;
    renderLocaleChange();
    showApiErrorToast(error, "languageSaveFailed");
  } finally {
    elements.languageToggleButton.disabled = false;
  }
});

document.addEventListener("click", (event) => {
  handleDefinitionExampleClick(event);
});
// Example lists come and go with the editors, so the sorting listens on the
// document; a drag that does not start on an example handle is left alone.
setupListDragSort(document, {
  item: ".definition-example",
  handle: ".definition-example-handle",
  onMove: (row) => notifyDefinitionChanged(row.closest(".definition-form-card")),
});

document.addEventListener("input", (event) => {
  if (event.target.matches?.("[data-example-search]")) {
    scheduleExampleSearch(event.target);
  }
});

// Tab in the empty search fills in the lemma and searches, like Tab fills a
// suggestion in quick entry; otherwise Tab moves focus as usual.
document.addEventListener("keydown", (event) => {
  const input = event.target;
  if (event.key !== "Tab" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
    || event.isComposing || !input.matches?.("[data-example-search]") || input.value) {
    return;
  }
  const lemma = exampleSearchLemma(input.closest(".definition-form-card"));
  if (!lemma) {
    return;
  }
  event.preventDefault();
  input.value = lemma;
  runExampleSearch(input).catch((error) => console.error(error));
});

document.addEventListener("input", (event) => {
  if (event.target.matches?.("textarea[data-auto-height]")) {
    fitAutoHeight(event.target);
  }
});

document.addEventListener("beforeinput", (event) => {
  if (!event.target.matches?.("textarea.ipa-single-line")) {
    return;
  }
  if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") {
    event.preventDefault();
  }
});

document.addEventListener("input", (event) => {
  const field = event.target;
  if (!field.matches?.("textarea.ipa-single-line") || !/[\r\n]/.test(field.value)) {
    return;
  }
  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? start;
  const normalizeLineBreaks = (value) => value.replace(/[\r\n]+/g, " ");
  const nextStart = normalizeLineBreaks(field.value.slice(0, start)).length;
  const nextEnd = normalizeLineBreaks(field.value.slice(0, end)).length;
  field.value = normalizeLineBreaks(field.value);
  field.setSelectionRange(nextStart, nextEnd);
}, true);

// Ctrl/Cmd+S submits a visible configuration form, so its native validation still runs.
function submitFormFromSaveShortcut(form, event) {
  if (form.hidden) {
    return false;
  }
  event.preventDefault();
  form.requestSubmit();
  return true;
}

function isSaveShortcutEvent(event) {
  return (event.ctrlKey || event.metaKey)
    && !event.altKey
    && !event.shiftKey
    && event.key.toLocaleLowerCase() === "s";
}

function isEditableShortcutTarget(target) {
  return Boolean(target?.closest?.("input, textarea, select, [contenteditable='true'], [contenteditable=''], [role='textbox']"));
}

// Ctrl/Cmd+Enter opens quick entry; adding Shift opens the full editor.
function isNewEntryShortcutEvent(event) {
  return (event.ctrlKey || event.metaKey)
    && !event.altKey
    && event.key === "Enter";
}

async function startNewEntry(fullEditor) {
  if (!backendAvailable) {
    return;
  }
  if (!fullEditor) {
    await openQuickEntry();
    return;
  }
  if (state.activeView !== "editor") {
    await showView("editor");
    if (state.activeView !== "editor") {
      return;
    }
  }
  await beginNewEntry();
}

function handleNewEntryButtonClick(event) {
  const fullEditor = (dictionarySettings().newEntryButtonAction === "full") !== event.shiftKey;
  startNewEntry(fullEditor).catch((error) => console.error(error));
}

function entryEditFormAt(target) {
  const inlineForm = partialEditForm();
  if (inlineForm?.contains(target)) {
    return inlineForm;
  }
  return fullEntryEditIsOpen() && elements.entryForm.contains(target) ? elements.entryForm : null;
}

// It listens in the capture phase, ahead of the document handler that routes keys through
// the overlay stack, so it asks the top layer itself.
function handleNewEntryShortcut(event) {
  if (!isNewEntryShortcutEvent(event)) {
    return false;
  }
  if (appOverlays.blocksShortcut("newEntry", event)) {
    return true;
  }
  event.preventDefault();
  event.stopPropagation();
  // Inside an open edit the same key saves, as it submits in quick entry.
  const editForm = event.shiftKey ? null : entryEditFormAt(event.target);
  if (editForm) {
    if (!event.repeat && !event.isComposing) {
      editForm.requestSubmit();
    }
    return true;
  }
  if (isEditableShortcutTarget(event.target)) {
    return true;
  }
  if (!event.repeat) {
    startNewEntry(event.shiftKey).catch((error) => console.error(error));
  }
  return true;
}

window.addEventListener("keydown", handleNewEntryShortcut, { capture: true });

async function focusEntrySearch() {
  if (state.activeView !== "editor") {
    await showView("editor");
    if (state.activeView !== "editor") {
      return;
    }
  }
  if (mobileShellMode()) {
    openMobileEntryBrowserDrawer();
  }
  elements.searchInput.focus();
  elements.searchInput.select();
}

function showShortcutHelp() {
  appInfoDialog(t("shortcutHelpTitle"), { html: shortcutHelpHtml() });
}

// Ctrl/Cmd+K works while typing, because it only moves focus. Ctrl/Cmd+E and ?
// wait until focus has left editable fields, like the new-entry shortcuts.
function handleAppShortcut(event) {
  if (event.isComposing || event.keyCode === 229) {
    return false;
  }
  const editable = isEditableShortcutTarget(event.target);
  const modifier = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  const letter = modifier ? event.key.toLocaleLowerCase() : "";
  const action = letter === "k" && backendAvailable && activeDictionary() ? focusEntrySearch
    : letter === "e" && !editable && state.activeView === "editor" && editorMode !== "edit" ? beginEditEntry
    : event.key === "?" && !event.ctrlKey && !event.metaKey && !event.altKey && !editable ? showShortcutHelp
    : null;
  if (!action) {
    return false;
  }
  if (appOverlays.blocksShortcut("app", event)) {
    return true;
  }
  event.preventDefault();
  if (!event.repeat) {
    closeEntryContextMenu();
    Promise.resolve(action()).catch((error) => console.error(error));
  }
  return true;
}

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented) {
    return;
  }

  if (event.target.matches?.("textarea.ipa-single-line") && event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    event.target.form?.requestSubmit();
    return;
  }

  // An open dialog, drawer or the lexical network takes Tab and Escape before the page does.
  if (appOverlays.handleKeydown(event)) {
    return;
  }

  if (event.key === "Escape" && closeMobileDrawers()) {
    return;
  }

  if (event.key === "Escape" && !event.isComposing && partialEditForm()?.contains(event.target)) {
    event.preventDefault();
    requestPartialEditCancel().catch((error) => console.error(error));
    return;
  }

  // Focus falls back to the body after a click on empty form space. Elsewhere,
  // such as the search box, Escape keeps its own meaning.
  if (event.key === "Escape" && !event.isComposing && fullEntryEditIsOpen()
    && (elements.entryForm.contains(event.target) || event.target === document.body)) {
    event.preventDefault();
    requestFullEditCancel().catch((error) => console.error(error));
    return;
  }

  if (handleGlossFormatShortcut(event) || handleNewEntryShortcut(event) || handleAppShortcut(event)) {
    return;
  }

  if (!isSaveShortcutEvent(event) || appOverlays.blocksShortcut("pageSave", event)) {
    return;
  }

  const inlineForm = partialEditForm();
  if (inlineForm) {
    event.preventDefault();
    inlineForm.requestSubmit();
    return;
  }

  if (fullEntryEditIsOpen()) {
    event.preventDefault();
    elements.entryForm.requestSubmit();
    return;
  }

  appPages.get(state.activeView).handleSaveShortcut?.(event);
});

window.addEventListener("beforeunload", (event) => {
  flushAutomaticModuleSaves();
  if (!hasUnsavedChangesOnExit()) {
    return;
  }
  event.preventDefault();
  event.returnValue = "";
});

window.addEventListener("pagehide", flushAutomaticModuleSaves);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    flushAutomaticModuleSaves();
  }
});

desktopNavMediaQuery.addEventListener("change", () => {
  renderShellNav();
  renderShellEntryBrowser();
  renderMobileAppBar();
  scheduleListSidebarLayoutRefresh();
});
wideNavMediaQuery.addEventListener("change", () => {
  renderShellNav();
  renderMobileAppBar();
  scheduleListSidebarLayoutRefresh();
});
// Like the navigation, "auto" follows both the media query and resize.
compactDensityMediaQuery.addEventListener("change", syncUiDensity);
window.addEventListener("resize", () => {
  renderShellNav();
  renderMobileAppBar();
  syncUiDensity();
  scheduleListSidebarLayoutRefresh(120);
  scheduleLexicalNetworkLayout();
});
elements.appShell.addEventListener("transitionend", (event) => {
  if (event.propertyName === "grid-template-columns") {
    scheduleListSidebarHeightUpdate();
  }
});

hydrateInitialUiPreferences();
applyLocale();
applyAppearance();
loadState();
