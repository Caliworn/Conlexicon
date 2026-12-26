// Existing editing, query, persistence and layout controllers. Vue owns the view tree
// and supplies application state and the lifetime for these effects.
import type { ApiResponse, DictionaryIndexRow, RootGroup, EntrySummary } from "./lib/api-contract.mts";
import type { EntryRequirement } from "./lib/entry-edit-model.mts";
import type { View, RenderOptions } from "./app/core/page-registry.ts";
import type { FilterTitle, FilterAction } from "./app/components/filter-actions.ts";
import type { Segment } from "./app/components/list-segments.ts";
import type { EntryRow } from "./app/components/entry-row-layout.ts";
import type { QueryWindow } from "./app/workspace/query-windows.ts";
import type { ViewState } from "./ui/application.ts";
import { VirtualList } from "./app/components/virtual-list.ts";
import { ListSegments } from "./app/components/list-segments.ts";
import { createListOverview } from "./app/workspace/list-overview.ts";
import { createListCache } from "./app/workspace/list-cache.ts";
import { saveTagChange, saveTagPreference } from "./app/workspace/tag-api.ts";
import { createTagUsage } from "./app/workspace/tag-usage.ts";
import { aText, currentLanguage, formatText, t } from "./app/core/i18n.ts";
import { isSaveShortcutEvent } from "./app/core/dom.ts";
import { handleSelectionKeydown } from "./app/core/selection.ts";
import { createPageRegistry, labels } from "./app/core/page-registry.ts";
import { appOverlays } from "./app/core/overlays.ts";
import { configFormControls } from "./app/core/config-form.ts";
import { appEditSwitchPrompt, appInfoDialog, showToast } from "./app/core/dialogs.ts";
import { apiErrorToastMessage, showApiErrorToast } from "./app/core/api.ts";
import {
  prepareDictionarySave, prepareFunctionsSave, prepareIpaBatch, prepareIpaSave, prepareSettingsSave, previewAssignment,
} from "./app/workspace/config-api.ts";
import { createDraftSaves } from "./app/workspace/draft-saves.ts";
import { openTemplateSave } from "./app/workspace/template-save.ts";
import { createConfigBindings } from "./app/workspace/config-bindings.ts";
import { createCorpusQuery, CORPUS_PAGE_SIZE } from "./app/workspace/corpus-query.ts";
import {
  deleteCorpusItem, moveCorpusItem, renameCorpusGroup, unlinkCorpusDefinition,
  readCorpusItem, readCorpusLinks, readCorpusExpex, readCorpusPage,
} from "./app/workspace/corpus-api.ts";
import { changeDictionary, readDictionaryIndex, readDictionaryWorkspace } from "./app/workspace/dictionary-api.ts";
import { readEntry } from "./app/workspace/entry-api.ts";
import { removeEntry } from "./app/workspace/entry-removal.ts";
import { createEntryFilters, qualitySelectorEntryCount } from "./app/workspace/entry-filters.ts";
import { ENTRY_WINDOW_SIZE, QUALITY_SOURCE } from "./app/workspace/entry-query-api.ts";
import { createEntryQuery } from "./app/workspace/entry-query.ts";
import { loadedItems } from "./app/workspace/query-windows.ts";
import { ROOT_GROUP_WINDOW_SIZE } from "./app/workspace/root-group-query-api.ts";
import { createRootGroupQuery } from "./app/workspace/root-group-query.ts";
import { createEntryReads } from "./app/workspace/entry-reads.ts";
import { openEntryEdit } from "./app/workspace/entry-edit.ts";
import { createDictionaries } from "./app/workspace/dictionaries.ts";
import { openQuickEntrySession } from "./app/workspace/quick-entry.ts";
import { closeContextMenu, showContextMenu } from "./app/core/context-menu.ts";
import { GlossView } from "./app/components/gloss-view.ts";
import createAnalysisPage from "./app/pages/analysis-page.ts";
import { FilterActions } from "./app/components/filter-actions.ts";
import { createAnalysisQueries } from "./app/workspace/analysis-api.ts";
import createCorpusPage from "./app/pages/corpus-page.ts";
import createDocsPage from "./app/pages/docs-page.ts";
import createEditorPage from "./app/pages/editor-page.ts";
import createIpaPage from "./app/pages/ipa-page.ts";
import createManagerPage from "./app/pages/manager-page.ts";
import createMorphologyFunctionsPage from "./app/pages/morphology-functions-page.ts";
import createMorphologyTemplatePage from "./app/pages/morphology-template-page.ts";
import createQualityPage from "./app/pages/quality-page.ts";
import { createQualityQueries } from "./app/workspace/quality-api.ts";
import createSettingsPage from "./app/pages/settings-page.ts";
import createTagsPage from "./app/pages/tags-page.ts";
import { EntryLabels } from "./app/components/entry-labels.ts";
import { QualityLabels } from "./app/components/quality-labels.ts";
import { stableJson } from "./app/core/values.ts";
import { createEngine as createLiquidGlassEngine } from "./lib/liquid-glass-engine.mts";
import * as listNavigator from "./lib/list-navigator.mts";
import { EntryRowLayout } from "./app/components/entry-row-layout.ts";
import * as rootGroupLayout from "./lib/root-group-layout.mts";
import * as glossModel from "./lib/gloss-model.mts";
import * as ipaModel from "./lib/ipa-model.mts";
import * as searchNormalizationModel from "./lib/search-normalization-model.mts";
import { parseTagListText } from "./lib/tag-model.mts";

// A fresh set of page sessions per application, including queues and scroll positions.
interface ScrollOptions {
  rootId?: string;
  nearGroupIndex?: number;
  reportMissing?: boolean;
}
type LocationOutcome = "loaded" | "missing" | "failed";
type ActiveIndex = ApiResponse<"GET /api/state">;
type ToggledGroup = rootGroupLayout.ToggledRootGroup & { queryKey: string; queryId: number };
type ConfirmActions = { save?(): Promise<boolean> | false; discard?(): Promise<boolean> | void | boolean };
type EntryCard = ReturnType<ViewState["views"]["entries"]["project"]>;

export function createWorkbench(
  state: ViewState["state"], screen: ViewState["screen"], views: ViewState["views"],
) {
const analysisPage = createAnalysisPage();
const corpusPage = createCorpusPage();
const docsPage = createDocsPage();
const editorPage = createEditorPage();
const ipaPage = createIpaPage();
const managerPage = createManagerPage();
const morphologyFunctionsPage = createMorphologyFunctionsPage();
const morphologyTemplatePage = createMorphologyTemplatePage();
const qualityPage = createQualityPage();
const settingsPage = createSettingsPage();
const tagsPage = createTagsPage();
const appPages = createPageRegistry([
  analysisPage,
  corpusPage,
  docsPage,
  editorPage,
  ipaPage,
  managerPage,
  morphologyFunctionsPage,
  morphologyTemplatePage,
  qualityPage,
  settingsPage,
  tagsPage,
]);

const { appearance, toolbar, shell, reading, measurements: { scheduleEdgeFade } } = views;
const preferences = appearance.current;
const { mobile: mobileShellMode, close: closeMobileDrawers } = shell;
const { hide: hideAppTooltip, sync: syncAppTooltipVisibility } = views.tooltips;
// The "auto" density is compact in desktop windows up to 920px tall.
const compactDensityMediaQuery = window.matchMedia("(min-width: 800px) and (max-height: 920px)");
const glassReducedTransparencyMediaQuery = window.matchMedia("(prefers-reduced-transparency: reduce)");
const glassForcedColorsMediaQuery = window.matchMedia("(forced-colors: active)");
const NO_PART_FILTER_VALUE = "__conlexicon_no_part__";

const queryPageCache = createListCache();
const liquidGlassOpticalEngine = createLiquidGlassEngine({
  workerUrl: "lib/liquid-glass-map-worker.mts",
  maxBytes: 32 * 1024 * 1024,
  // The product keeps baked highlights only; refraction stays in the Lab.
  refraction: false,
});
let lastPointerPosition = "";
let rootMode = false;
let rootExpansionMode: "manual" | "all" = "manual";
// Root groups the user toggled against the mode: expanded by hand, or collapsed
// under "expand all". A value records where the group sits in the query it was
// last loaded in (null until then), so a window that is no longer loaded can
// still be sized (recordToggledRootGroups).
const rootToggledGroups = new Map<string, ToggledGroup | null>();
// The group in which an entry was last chosen or located.
let rootNavigationContextId = "";
// A filter was just opened or changed and its first result is to be selected.
let selectFirstFilterResult = false;
const entryConditions = toolbar.init({
  dictionary: activeDictionary,
  controls: renderPartFilter,
  refresh: refreshEntryList,
  applyFilter: applyEntryFilterDraft,
  hideTooltip: hideAppTooltip,
});
const entryFilters = createEntryFilters({
  dictionary: activeDictionary,
  changed: renderPartFilter,
});
const entryQuery = createEntryQuery({
  dictionary: activeDictionary,
  selectedId: () => state.selectedEntryId,
  started: reading.list.begin,
  arrived: entryResultsArrived,
  failed() {
    renderEntries();
  },
  located: entryLocated,
  expired: () => restartListAfterStale(false),
}, entryConditions, entryFilters);
const rootGroupQuery = createRootGroupQuery({
  dictionary: activeDictionary,
  keep: (rootId) => rootId === rootNavigationContextId || rootId === state.selectedEntryId,
  started: reading.list.begin,
  stored: recordToggledRootGroups,
  arrived: rootGroupsArrived,
  entriesArrived() {
    renderEntries();
    flushPendingEntryCardScroll();
  },
  failed() {
    renderPartFilter();
    renderEntries();
  },
  located: rootGroupLocated,
  expired: () => restartListAfterStale(true),
}, entryConditions, queryPageCache);
const tagUsage = createTagUsage({
  dictionary: activeDictionary,
  instance: activeDictionaryInstance,
  online: () => screen.online,
  changed() {
    renderPartFilter();
    appPages.get(state.activeView).onTagUsageLoaded?.();
  },
}, queryPageCache);
const entryReads = createEntryReads({
  dictionary: activeDictionary,
  selectedId: () => state.selectedEntryId,
  beginDetail: reading.detail.begin,
  endDetail: reading.detail.finish,
  refreshDetail: () => editorCommands().refreshDetail(),
  refreshRelations: refreshEntryRelationConsumers,
});
const { selectedEntry, relationState } = entryReads;
const dictionaries = createDictionaries({
  activeId: () => state.activeDictionaryId,
  lists: [entryQuery, entryFilters, rootGroupQuery, queryPageCache],
  entryReads,
  resetEntries: entryQuery.reset,
  resetTags: tagUsage.reset,
  resetRoots: rootGroupQuery.reset,
  resumeEntries: refreshEditorReads,
  loadedTagUsageRows: tagUsage.loaded,
  setTagUsageRows: tagUsage.accept,
  renderCounts(dictionary) {
    if (dictionary.id === state.activeDictionaryId) renderHeader();
    appPages.get(state.activeView).renderCounts?.(dictionary);
  },
});
let entryCardScrollRequestId = 0;
let pendingEntryCardScroll: { entryId: string; options: ScrollOptions } | null = null;
let listSidebarHeightFrame = 0;
let listSidebarLayoutRefreshFrame = 0;
let listSidebarLayoutRefreshUntil = 0;
// Estimated entry card heights per density; measured cards replace them.
// The compact card is about 91px with a one-line definition (styles.css
// "Compact density"); both keep the comfortable estimate's ~10% margin.
const ENTRY_CARD_ESTIMATED_HEIGHT = { comfortable: 145, compact: 100 };
// The viewer's density preference resolved to the body attribute's value.
function resolvedUiDensity() {
  if (preferences.uiDensity === "auto") {
    return compactDensityMediaQuery.matches ? "compact" : "comfortable";
  }
  return preferences.uiDensity;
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
  rowLayout.reset();
  return true;
}
function syncUiDensity() {
  if (!applyUiDensity()) {
    return;
  }
  renderEntryListContent();
  scheduleListSidebarLayoutRefresh();
}
const listEffects = { afterUpdate: views.afterUpdate, scheduleEdgeFade };
const entryVirtualList = VirtualList.create<EntryRow, EntryCard>(entryCardEstimatedHeight(), views.entries, {
  ...listEffects,
  updated: () => entryListNavigator?.update(),
  empty() {
    entryListNavigatorLayout = EntryRowLayout.layoutRows([]);
    setEntryListNavigatorActive(false);
  },
});
// Both modes use one navigator; results without an overview still get a thumb.
let entryListNavigator: listNavigator.ListNavigator<Segment> | null = null;
let entryListNavigatorHoldsLoads = false;
let entryListNavigatorLayout = EntryRowLayout.layoutRows([]);
const listOverview = createListOverview(syncEntryListOverview);
const projectSegments = ListSegments.create();
// A tick press waiting for its window to load.
type Jump = { kind: "entry" | "root"; index: number; query: NonNullable<ReturnType<typeof currentListQuery>> };
let entryListPendingJump: Jump | null = null;
let entryListJumpTarget: Jump | null = null;

function cancelSegmentJump() {
  entryListPendingJump = null;
  entryListJumpTarget = null;
}

let elements: ReturnType<typeof shell.elements>;

function finishAppBoot() {
  requestAnimationFrame(() => {
    if (lifetime.signal.aborted) return;
    updateListSidebarHeight();
    document.body.classList.remove("app-booting");
    document.body.classList.add("app-boot-settling");
    requestAnimationFrame(() => {
      document.body.classList.remove("app-boot-settling");
    });
  });
}

// Only startup exposes the reconnect button. Later refreshes retain their
// existing page, selection and write recovery policy.
async function loadState() {
  const first = screen.connection === "initial";
  if (lifetime.signal.aborted || (!first && screen.connection !== "offline")) return;
  screen.connection = first ? "connecting" : "retrying";
  const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(30_000)]);
  try {
    const ticket = appearance.startRead();
    const serverState = await readDictionaryIndex(signal);
    if (lifetime.signal.aborted) return;
    appearance.accept(ticket, serverState);
    await applyServerState(serverState, signal);
    if (lifetime.signal.aborted) return;
    screen.connection = "online";
  } catch (error) {
    if (lifetime.signal.aborted) return;
    screen.connection = "offline";
    console.error(error);
  }
  resumeEditorView();
  render();
  if (first) finishAppBoot();
}

async function applyServerState(source: ActiveIndex, signal?: AbortSignal, reconcile?: (index: ActiveIndex) => void) {
  await dictionaries.refresh(source, signal);
  // Only publish the change after all reads have succeeded. Reconciliation
  // can still compare the outgoing selection with the incoming index.
  reconcile?.(source);
  state.activeDictionaryId = source.activeDictionaryId;
  state.selectedDictionaryConfigId ||= source.activeDictionaryId;
  ensureValidAppState();
}

function activeDictionary() {
  return dictionaries.workspace(state.activeDictionaryId);
}

const entryLabels = EntryLabels.create(activeDictionary);
const rowLayout = EntryRowLayout.create({
  list: entryVirtualList, labels: entryLabels, conditions: entryConditions, filters: entryFilters,
  pageSize: ENTRY_WINDOW_SIZE, expansion: rootExpansionState, expanded: rootGroupIsExpanded, toggles: rootToggledGroupsByWindow,
});
const {
  activeTagDisplayIdentity, arrangedTags, definitionOwnParts, definitionSummaryPartsText, dictionarySettings,
  entryDefinitionSummaryItems, entryListChips, entryOwnPartText,
  entryPartText, entrySummaryHint, serializeTagList, tagHint, tagIdentityText, tagIsPart, tagIsRedHighlighted,
  tagRegistry,
} = entryLabels;
const { qualityIssueText, qualityIssueModuleLabel, qualityIssueSeverityLabel } = QualityLabels;

function normalize(value: string) {
  return searchNormalizationModel.normalizeSearchText(value, {
    locale: currentLanguage === "zh" ? "zh-CN" : "en-US",
  });
}

function render(options: RenderOptions = {}) {
  closeContextMenu();
  ensureValidAppState();
  if (state.activeView !== "editor") {
    toolbar.close();
  }
  applyLocale();
  applyAppearance();
  hideAppTooltip();
  renderAvailability();
  shell.sync();
  renderHeader();
  renderToolNav();
  renderActiveView(options);
  restoreProcessScroll();
  scheduleListSidebarHeightUpdate();
  liquidGlassOpticalEngine.syncMappedSurfaces();
}

function renderLocaleChange() {
  closeContextMenu();
  applyLocale();
  applyAppearance();
  refreshEditableSurfaceLocale();
  hideAppTooltip();
  renderAvailability();
  shell.sync();
  renderHeader();
  renderToolNav();
  renderLocaleActiveView();
  restoreProcessScroll();
  scheduleListSidebarHeightUpdate();
  liquidGlassOpticalEngine.syncMappedSurfaces();
}

function renderAppearanceChange() {
  hideAppTooltip();
  applyAppearance();
  applyLocale();
  liquidGlassOpticalEngine.syncMappedSurfaces();
}

function renderActiveView(options: RenderOptions = {}) {
  appPages.get(state.activeView).render(activeDictionary(), options);
}

function renderLocaleActiveView() {
  appPages.get(state.activeView).renderLocale?.(activeDictionary());
}

// The page scrolls the window on desktop and the workspace in the mobile shell.
function pageScrollTop() {
  return mobileShellMode() ? elements.workspace.scrollTop : window.scrollY;
}

function scrollPageTo(top: number) {
  (mobileShellMode() ? elements.workspace : window).scrollTo({ top, behavior: "auto" });
}

function rememberProcessScroll() {
  if (state.activeView === "analysis") {
    analysisPage.commands.rememberScroll(pageScrollTop());
  } else if (state.activeView === "quality") {
    qualityPage.commands.rememberScroll(pageScrollTop());
  }
}

function restoreProcessScroll() {
  if (state.activeView !== "docs" && state.activeView !== "analysis" && state.activeView !== "quality") {
    return;
  }
  const owner = state.activeView;
  requestAnimationFrame(() => {
    if (lifetime.signal.aborted || owner !== state.activeView) return;
    if (state.activeView === "docs") {
      // The docs view fits the viewport; only its panes scroll.
      docsPage.commands.restorePaneScroll();
    } else if (state.activeView === "analysis") {
      scrollPageTo(analysisPage.commands.rememberedScroll());
    } else if (state.activeView === "quality") {
      scrollPageTo(qualityPage.commands.rememberedScroll());
    }
  });
}

function ensureValidAppState() {
  if (!activeDictionary()) {
    state.activeDictionaryId = dictionaries.list()[0]?.id || "";
    state.selectedEntryId = "";
    if (!state.activeDictionaryId) {
      state.selectedDictionaryConfigId = "";
      editorCommands().closeEditor();
      return;
    }
  }

  if (!dictionaries.get(state.selectedDictionaryConfigId)) {
    state.selectedDictionaryConfigId = state.activeDictionaryId;
  }

  if (!Object.hasOwn(labels, state.activeView)) {
    state.activeView = "editor";
  }
}

function applyLocale() {
  document.documentElement.lang = currentLanguage === "zh" ? "zh-CN" : "en";
  document.body.classList.toggle("english-locale", currentLanguage === "en");
}

function refreshEditableSurfaceLocale() {
  corpusPage.commands.refreshEditorLocale();
}

function applyAppearance() {
  const darkThemeActive = preferences.uiTheme === "dark";
  document.body.classList.toggle("dark-theme", darkThemeActive);
  if (preferences.uiSkin !== "classic") {
    document.body.dataset.uiSkin = preferences.uiSkin;
  } else {
    delete document.body.dataset.uiSkin;
  }
  applyUiDensity();
  liquidGlassOpticalEngine.setEnabled(preferences.uiSkin === "liquid-glass");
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
  return currentListQuery()?.status === "success";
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
    if (rootMode) {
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
      entryVirtualList.scrollStable(key, stableScrollOptions)
      && pendingEntryCardScroll?.entryId === entryId
    ) {
      pendingEntryCardScroll = null;
    }
  });
}

function revealEntryBrowserForResults() {
  shell.open("entries");
}

function focusCurrentEntryInBrowser() {
  const entryId = state.selectedEntryId;
  if (!entryId) {
    return;
  }
  scheduleEntryCardScroll(entryId, { reportMissing: true });
  if (mobileShellMode()) {
    shell.open("entries");
    return;
  }
  scheduleListSidebarLayoutRefresh();
  requestAnimationFrame(() => {
    if (lifetime.signal.aborted) return;
    remeasureEntryVirtualList();
    flushPendingEntryCardScroll();
  });
}

// The slot's resting height keeps the sticky sidebar from lengthening its own scroll container.
function measureStickySidebarHeights(anchor: HTMLElement, stickyOffset: number, { minHeight = 0, minBottomGap = 20 } = {}) {
  const workspace = elements.workspace;
  const scrollsInWorkspace = mobileShellMode();
  const viewportTop = scrollsInWorkspace ? workspace.getBoundingClientRect().top + workspace.clientTop : 0;
  const viewportHeight = scrollsInWorkspace ? workspace.clientHeight : window.innerHeight;
  const scrollTop = pageScrollTop();
  const top = anchor.getBoundingClientRect().top;
  const bottomPadding = Number.parseFloat(getComputedStyle(workspace).paddingBottom) || 0;
  const bottom = viewportTop + viewportHeight - Math.max(minBottomGap, bottomPadding);
  const stickyTop = viewportTop + stickyOffset;
  const heightAt = (anchorTop: number) => Math.round(Math.max(minHeight, bottom - Math.max(stickyTop, anchorTop)));
  return { height: heightAt(top), restingHeight: heightAt(top + scrollTop) };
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

function updateEntryBrowserHeight() {
  const browser = elements.entryBrowser;
  const slot = elements.entryBrowserSlot;
  if (!browser || !slot || browser.hidden || state.activeView !== "editor" || mobileShellMode()) {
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
  const anchor = entryVirtualList.capture();
  const width = Math.round(container.clientWidth);
  if (entryVirtualList.width && width && entryVirtualList.width !== width) {
    entryVirtualList.sizes.clear();
  }
  entryVirtualList.width = width;
  entryVirtualList.rebuildOffsets();
  entryVirtualList.restore(anchor);
  entryVirtualList.clamp();
  entryVirtualList.renderWindow();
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

function syncEntryVirtualListAfterBrowserLayoutChange(options: { widthChanged?: boolean; scrollPin?: ReturnType<typeof entryVirtualListScrollPin> } = {}) {
  const container = entryVirtualList.container;
  if (!container || container.offsetParent === null) {
    return;
  }
  const scrollPin = options.scrollPin || entryVirtualListScrollPin();
  if (options.widthChanged) {
    const anchor = entryVirtualList.capture();
    entryVirtualList.sizes.clear();
    entryVirtualList.width = Math.round(container.clientWidth);
    entryVirtualList.rebuildOffsets();
    entryVirtualList.restore(anchor);
  } else if (scrollPin?.wasAtBottom) {
    container.scrollTop = Math.max(0, (entryVirtualList.offsets[entryVirtualList.offsets.length - 1] || 0) - container.clientHeight);
  } else {
    container.scrollTop = scrollPin?.scrollTop || 0;
  }
  entryVirtualList.clamp();
  entryVirtualList.renderWindow();
}

function renderAvailability() {
  screen.hasDictionary = Boolean(activeDictionary());
  // Never allow the previous dictionary's form to be edited during a switch.
  screen.changing = managerPage.commands.changingWorkspace();
  screen.overwriting = managerPage.commands.overwriting();
}

function renderToolNav() {
  screen.order = dictionarySettings().toolNavOrder.filter((id): id is View => Object.hasOwn(labels, id));
}

function renderHeader() {
  const dictionary = activeDictionary();
  screen.fullEntry = dictionarySettings().newEntryButtonAction === "full";
  screen.dictionaryName = dictionary?.name || "";
  const language = dictionary?.language ? " · " + dictionary.language : "";
  screen.dictionaryMeta = dictionary ? dictionaryStatsText(dictionary) + language : "";
}

async function applyEntryFilterDraft(part: string) {
  if (!activeDictionary()) return false;
  if (part) return activateFilter(entryPartFilterAction(part));
  entryFilters.clear();
  setRootMode(false);
  entryQuery.reset();
  resumeEntryList();
  revealEntryBrowserForResults();
  render({ preserveEditorSurface: editorSurfaceIsOpen() });
  return true;
}

// What the list shows or waits for. Null when the conditions have changed since
// it was asked for.
function currentListQuery() {
  return (rootMode ? rootGroupQuery : entryQuery).current();
}

function renderPartFilter() {
  const dictionary = activeDictionary();
  const current = currentEntryPartFilter();
  const pending = current && current !== NO_PART_FILTER_VALUE ? [current] : [];
  const parts = tagUsage.parts(dictionary) ?? pending;
  const raw = dictionarySettings(dictionary).filterMenuRawTagDisplay;
  toolbar.configure({
    owner: activeDictionaryInstance(),
    part: parts.includes(current) || current === NO_PART_FILTER_VALUE ? current : "",
    parts: [
      { value: "", label: t("filterAny") },
      { value: NO_PART_FILTER_VALUE, label: t("noPart") },
      ...parts.map(value => ({
        value, label: raw ? value : tagIdentityText(activeTagDisplayIdentity(value, dictionary)),
        hint: tagHint(value, tagIsRedHighlighted(value) ? "chip part-chip highlight-tag" : "chip part-chip"),
      })),
    ],
    title: activeFilterDisplayTitle(dictionary),
    cycle: entryFilters.canCycle(),
    filtered: Boolean(entryFilters.current()),
  });
  renderEntryListStatus();
}

function renderEntryListStatus() {
  toolbar.result(currentListQuery(), rootMode,
    rootExpansionMode !== "all" || rootToggledGroups.size > 0,
    rootExpansionMode !== "manual" || rootToggledGroups.size > 0);
}

// Normal mode positions by result index: an entry covers one result and an
// unloaded window its whole range. Root mode rows carry a weight instead, their
// estimated height (lib/root-group-layout.mts), and cover that much each.
function entryListNavigatorRows() {
  const { items } = entryVirtualList;
  if (entryListNavigatorLayout.items !== items) {
    entryListNavigatorLayout = EntryRowLayout.layoutRows(items);
  }
  return { rows: entryListNavigatorLayout.rows, offsets: entryVirtualList.offsets, total: entryListNavigatorLayout.total };
}

function setEntryListNavigatorActive(active: boolean) {
  entryListNavigator ||= listNavigator.createListNavigator<Segment>({
    frame: elements.entryListUpdateFrame,
    list: elements.entryList,
    getLayout: entryListNavigatorRows,
    renderWindow: () => entryVirtualList.renderWindow(),
    setLoadsHeld: (held) => {
      entryListNavigatorHoldsLoads = held;
      if (held) {
        cancelSegmentJump();
        abandonEntryCardScroll();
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
  entryListNavigator.setActive(active && state.activeView === "editor");
  if (active && state.activeView === "editor") {
    syncEntryListOverview();
  }
}

// The bubble's position. Normal mode counts results. Root mode positions by
// weight but reads in groups: exact on a loaded row, and inside a window that
// has not loaded an even share of its groups, which is approximate while its
// groups differ in height (expand all, or a search).
function entryListPositionText(index: number) {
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
  const groupIndex = EntryRowLayout.rootIndex(entryVirtualList.items[low].value, (index - rows[low].start) / rows[low].count);
  const position = (groupIndex + 1).toLocaleString();
  const groups = (EntryRowLayout.rootIndex(entryVirtualList.items[rows.length - 1].value, 1) + 1).toLocaleString();
  return aText(`${position} / ${groups} 组`, `${position} / ${groups} groups`);
}

// The group at the middle of the list's viewport. Locating an entry that
// belongs to several root groups picks the group nearest to it.
function rootViewportGroupIndex() {
  const { container, offsets, items } = entryVirtualList;
  if (!items.length || !container) {
    return 0;
  }
  const position = container.scrollTop + container.clientHeight / 2;
  const index = VirtualList.indexAt(offsets, position);
  const height = offsets[index + 1] - offsets[index];
  return EntryRowLayout.rootIndex(items[index].value, height > 0 ? (position - offsets[index]) / height : 0);
}

// Only a hover can start an overview read. A new search or a 409 rebuild
// has a new query object, even if its conditions match the previous one.
function requestEntryListOverview() {
  const query = currentListQuery();
  if (state.activeView === "editor" && query?.status === "success") listOverview.hover(query, rootMode);
}

function syncEntryListOverview() {
  if (state.activeView !== "editor") return;
  const query = currentListQuery();
  const result = query?.status === "success" ? listOverview.get(query, rootMode) : null;
  entryListNavigator?.setOverview(projectSegments(
    result, entryVirtualList.estimatedItemHeight, rootExpansionState(), result?.root ? rootToggledGroupRecords() : [],
  ));
}

// A tick press scrolls to the estimate at once, then lands on the segment's
// first entry, or first root, once its window has loaded.
function jumpEntryListToSegment(bucket: Segment) {
  const query = currentListQuery();
  if (state.activeView !== "editor" || query?.status !== "success" || !listOverview.get(query, rootMode)) return;
  abandonEntryCardScroll();
  cancelSegmentJump();
  elements.entryList.scrollTop = listNavigator.scrollTopForIndex(entryListNavigatorRows(), bucket.start);
  // Bound to the query it was made in: the same index in another query is another entry.
  entryListPendingJump = { kind: rootMode ? "root" : "entry", index: bucket.target, query };
  entryVirtualList.renderWindow();
  alignEntryListJump();
}

function alignEntryListJump() {
  if (entryListPendingJump === null) {
    return;
  }
  if (entryListPendingJump.query !== currentListQuery()) {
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
  entryListJumpTarget = target;
  entryVirtualList.scrollStable(entryVirtualList.items[index].key, {
    alignStart: true,
    isCurrent: () => target === entryListJumpTarget && target.query === currentListQuery() && state.activeView === "editor",
  });
}

/* Starts what the entry list needs: its query, the tag usage and the facts of the
   filter bar. Drawing never does. The events that change the query, bring the
   editor back or drop its results call this. A read that matches the current
   conditions is left alone, also one that failed, so a second call costs nothing. */
function resumeEntryList() {
  const dictionary = activeDictionary();
  if (!dictionary || !screen.online || state.activeView !== "editor") {
    return;
  }
  entryFilters.loadFacts();
  tagUsage.start(dictionary);
  if (rootMode) {
    rootGroupQuery.start();
  } else {
    entryQuery.start();
    // The results may already be here, for a selection that was cleared since.
    selectArrivedEntry();
  }
}

function refreshEntryList() {
  if (state.activeView !== "editor") {
    return;
  }
  resumeEntryList();
  renderEntries();
}

function renderEntries() {
  renderEntryListContent();
  renderEntryListStatus();
}

function renderEntryListContent() {
  const dictionary = activeDictionary();
  if (!dictionary) {
    listOverview.reset();
    reading.list.finish();
    reading.list.settled = false;
    entryVirtualList.empty(elements.entryList, emptyState(t("noDictionary")));
    return;
  }

  const query = currentListQuery();
  if (query?.status !== "success") {
    renderEntryListWithoutResults(rootMode
      ? aText("无法加载词根模式", "Could not load root mode")
      : aText("无法加载词条列表", "Could not load entries"));
    return;
  }
  listOverview.retain(query, rootMode);
  if (query.total) {
    const { rows, options } = rowLayout.build(query);
    entryVirtualList.render(elements.entryList, rows, {
      ...options,
      renderItem: views.entries.project,
      onRangeChange(range) {
        if (state.activeView !== "editor" || currentListQuery() !== query) return;
        const windows = new Set(range.items.map(row => row.windowPageIndex));
        const load = !entryListNavigatorHoldsLoads;
        if ("metrics" in query) rootGroupQuery.show(windows, { load, open: EntryRowLayout.openGroups(range.items) });
        else entryQuery.show(windows, { load });
      },
    });
    setEntryListNavigatorActive(true);
    alignEntryListJump();
  } else {
    entryVirtualList.empty(elements.entryList, entryListEmptyState());
  }
  reading.list.finish();
  reading.list.settled = true;
}

// The current query has no results yet: it failed, is loading, or has not started
// because a typed search waits for its delay or a write-back is still being
// recorded. Only a failure replaces rows that are already on screen.
function renderEntryListWithoutResults(failure: string) {
  const failed = currentListQuery()?.status === "error";
  if (!failed && reading.list.settled) {
    return;
  }
  if (failed) {
    listOverview.reset();
    reading.list.finish();
  }
  reading.list.settled = false;
  entryVirtualList.empty(elements.entryList, failed
    ? emptyState(failure, aText("请刷新或稍后重试。", "Refresh or try again later."))
    : emptyState(aText("加载中", "Loading"), ""));
}

// An empty dictionary and a search or filter without results read differently.
function entryListEmptyState() {
  return dictionaryEntryCount(activeDictionary()) === 0
    ? emptyState(t("noEntries"), t("noEntriesBody"))
    : emptyState(t("noMatch"), t("noMatchBody"));
}

function rootSearchExpandsGroups() {
  return Boolean(entryConditions.normalizedText());
}

function rootExpansionState() {
  return { expandAll: rootExpansionMode === "all", search: rootSearchExpandsGroups() };
}

function rootGroupIsExpanded(group: RootGroup) {
  return rootGroupLayout.groupIsExpanded(group, rootExpansionState(), rootToggledGroups.has(group.root.id));
}

// Navigating to a derived entry needs its group open.
function expandRootGroup(rootId: string) {
  if (rootExpansionMode === "all") {
    rootToggledGroups.delete(rootId);
  } else if (!rootToggledGroups.has(rootId)) {
    rootToggledGroups.set(rootId, null);
    recordLoadedRootGroups();
  }
}

// A group toggled in a loaded window has a known place at once. The navigator's
// segments count its derived entries only from then on.
function recordLoadedRootGroups() {
  const query = rootGroupQuery.current();
  query?.windows.forEach((window) => recordToggledRootGroups(window, query.key, query.id));
}

// A group index holds only for the query it was read in: after the search or the
// sort changes, a toggled group counts again once its window has loaded.
function recordToggledRootGroups(window: Readonly<QueryWindow<RootGroup>>, queryKey: string, queryId: number) {
  window.items.forEach(({ root, derivedCount, matchedDerivedCount }, position) => {
    if (rootToggledGroups.has(root.id)) {
      rootToggledGroups.set(root.id, { queryKey, queryId, groupIndex: window.offset + position, derivedCount, matchedDerivedCount });
    }
  });
}

// The toggled groups whose place in the current query is known.
function rootToggledGroupRecords() {
  const query = rootGroupQuery.current();
  return [...rootToggledGroups.values()].filter((record): record is ToggledGroup => record !== null && record.queryId === query?.id && record.queryKey === query?.key);
}

function rootToggledGroupsByWindow() {
  const byWindow = new Map<number, rootGroupLayout.ToggledRootGroup[]>();
  rootToggledGroupRecords().forEach((record) => {
    const index = Math.floor(record.groupIndex / ROOT_GROUP_WINDOW_SIZE);
    byWindow.set(index, [...(byWindow.get(index) || []), record]);
  });
  return byWindow;
}

function resetRootExpansionState() {
  rootExpansionMode = "manual";
  rootToggledGroups.clear();
  rootGroupQuery.dropEntries();
  rowLayout.resetRoots();
}

// With nothing selected, the editor shows the first entry of the plain list. A filter opened
// from elsewhere selects its first result, once. This runs when the first window arrives and
// when the list resumes with its results in place. An edit started while the query was pending
// keeps its entry and form: the filter's request is used up and only the list changes. A new
// entry being drafted has no selection either and is left alone.
function selectArrivedEntry() {
  const query = entryQuery.current();
  if (query?.status !== "success" || state.activeView !== "editor" || rootMode) return;
  const firstEntry = loadedItems(query.windows)[0];
  const filtered = Boolean(entryFilters.current());
  if (!firstEntry || (filtered ? !selectFirstFilterResult : state.selectedEntryId)) return;
  selectFirstFilterResult = false;
  if (editorSurfaceIsOpen()) return;
  state.selectedEntryId = firstEntry.id;
  if (filtered) editorCommands().closeEditor();
  void entryReads.loadSelected();
  renderEditorEntrySelection();
  if (filtered) scheduleEntryCardScroll(firstEntry.id);
}

function entryResultsArrived(first: boolean) {
  if (first) {
    selectArrivedEntry();
    if (entryFilters.current()) renderPartFilter();
  }
  renderEntries();
  flushPendingEntryCardScroll();
}

function rootGroupsArrived(first: boolean) {
  if (first) renderPartFilter();
  renderEntries();
  flushPendingEntryCardScroll();
}

// A chosen or just edited entry stays selected when pending filter results arrive.
function keepSelectedEntry() {
  if (state.selectedEntryId) selectFirstFilterResult = false;
}

// The query of either mode can expire. Only the one on screen starts the list again: the
// other is read anew when its mode is back.
function restartListAfterStale(inRootMode: boolean) {
  queryPageCache.invalidateDictionary(state.activeDictionaryId);
  void dictionaries.refreshCounts(activeDictionaryInstance());
  if (rootMode !== inRootMode) return;
  // The entry may have other roots now, so the group it was in only says where to look.
  const groupIndex = entryVirtualList.indexByKey.get(`root:${rootNavigationContextId}`);
  const group = groupIndex === undefined ? undefined : entryVirtualList.items[groupIndex].value;
  const nearGroupIndex = group?.kind === "root" ? group.groupIndex : undefined;
  refreshEntryList();
  // An entry that was being located is looked for in the new results.
  if (!pendingEntryCardScroll) scheduleEntryCardScroll(state.selectedEntryId, { nearGroupIndex });
}

function toggleRoot(group: RootGroup) {
  // Collapsing drops the derived entries; expanding retries a failed load.
  if (rootGroupIsExpanded(group) || rootGroupQuery.current()?.entries.get(group.root.id)?.status === "error") {
    rootGroupQuery.dropEntries(group.root.id);
  }
  if (rootToggledGroups.has(group.root.id)) {
    rootToggledGroups.delete(group.root.id);
  } else {
    rootToggledGroups.set(group.root.id, null);
  }
  recordLoadedRootGroups();
  renderPartFilter();
  renderEntries();
}

// Only navigation and edits can request fresh data. A layout or locale change
// just draws the current state, including an outstanding failure.
function resumeEditorView() {
  if (state.activeView !== "editor") return;
  resumeEntryList();
  if (editorSurfaceIsOpen()) return;
  entryReads.resumeSelection();
  views.network.resumeRelations();
}

// A write-back dropped what the entry page had read. Its receipt can arrive after
// returning there, so nothing else would read the open entry again.
function refreshEditorReads() {
  resumeEditorView();
  if (state.activeView === "editor") renderEntries();
}

function refreshAfterEntryChange() {
  resumeEditorView();
  render({ preserveEditorSurface: editorSurfaceIsOpen() });
}

function renderEditorEntrySelection() {
  closeContextMenu();
  editorCommands().refreshDetail();
  views.network.render();
  scheduleListSidebarHeightUpdate();
}

function showEntryContextMenu(event: MouseEvent, entry: EntrySummary, options: ScrollOptions = {}) {
  showContextMenu(event, t("entryContextMenu"), [
    {
      key: "edit",
      label: t("editEntry"),
      handler: () => editEntryFromContextMenu(entry.id, options),
    },
    {
      key: "derived",
      label: t("createDerivedEntry"),
      handler: () => editorCommands().beginDerivedEntry(entry),
    },
    {
      key: "delete",
      label: t("delete"),
      danger: true,
      disabledReason: editorCommands().isSaving() ? t("savingEntry") : "",
      handler: () => editorCommands().deleteEntry(entry),
    },
  ], { returnFocus: event.currentTarget instanceof HTMLElement ? event.currentTarget : null, scrollContainers: [elements.entryList], onClose: syncAppTooltipVisibility });
}

// A cancelled switch ends the whole action, also when the entry was already selected.
async function editEntryFromContextMenu(entryId: string, options: ScrollOptions = {}) {
  const switched = await switchToEntry(entryId, options);
  if (switched && state.selectedEntryId === entryId) {
    await editorCommands().beginEditEntry();
  }
}

function updateEntryQualityIssueTooltipPlacement(issueElement: Element) {
  const tooltip = issueElement.querySelector<HTMLElement>(".entry-quality-issue-tooltip");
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

// Resolves to whether the entry ended up selected; false when the switch was cancelled, the
// entry no longer exists or another selection came first.
async function switchToEntry(entryId: string, options: ScrollOptions = {}) {
  if (!entryId || !activeDictionary()) return false;

  const ready = await closePendingEditsForPageSwitch();
  if (!ready) {
    return false;
  }

  const previousEntryId = state.selectedEntryId;
  const previousRootNavigationContextId = rootNavigationContextId;
  state.selectedEntryId = entryId;
  keepSelectedEntry();
  abandonEntryCardScroll();
  editorCommands().closeEditor();
  const scrollTicket = entryCardScrollRequestId;
  const navigationOptions = prepareRootModeEntryNavigation(entryId, options);
  const pending = entryReads.loadSelected();
  renderEditorEntrySelection();
  const result = await pending;
  if (!result || entryReads.selectedDetail() !== result) return false;
  if (result.status === "error" && result.missing) {
    state.selectedEntryId = previousEntryId !== entryId ? previousEntryId : "";
    rootNavigationContextId = previousRootNavigationContextId;
    void entryReads.loadSelected();
    renderEditorEntrySelection();
    showToast(t("apiErrorEntryNotFound"));
    return false;
  }
  if (scrollTicket === entryCardScrollRequestId && state.activeView === "editor") {
    scheduleEntryCardScroll(entryId, navigationOptions);
    if (shell.ui.drawer === "entries") {
      closeMobileDrawers();
      if (previousEntryId !== entryId) scrollPageTo(0);
    }
  }
  return true;
}

async function navigateToEntryFromReport(entryId: string) {
  if (!entryId) {
    return;
  }
  entryFilters.clear();
  await showView("editor");
  if (state.activeView !== "editor") {
    return;
  }
  await switchToEntry(entryId);
}

function prepareRootModeEntryNavigation(entryId: string, options: ScrollOptions = {}) {
  if (!rootMode) {
    return options;
  }

  let rootId = String(options.rootId || "");
  if (!rootId) {
    const groups = loadedItems(rootGroupQuery.current()?.windows || []);
    rootId = groups.some(({ root }) => root.id === entryId) ? entryId : "";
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

function scheduleEntryCardScroll(entryId: string, options: ScrollOptions = {}) {
  cancelSegmentJump();
  if (!entryId) {
    return;
  }
  pendingEntryCardScroll = {
    entryId,
    options: { ...options },
  };
  flushPendingEntryCardScroll();
}

// The list stays where it is while the detail of another chosen entry loads.
function abandonEntryCardScroll() {
  pendingEntryCardScroll = null;
  entryCardScrollRequestId += 1;
  entryQuery.abandonLocation();
  rootGroupQuery.abandonLocation();
}

// An entry that was being located in one mode must not move the list of the other.
function setRootMode(value: boolean) {
  if (rootMode === value) return;
  rootMode = value;
  listOverview.reset();
  cancelSegmentJump();
  abandonEntryCardScroll();
}

function entryLocated(entryId: string, outcome: LocationOutcome) {
  if (outcome === "loaded") {
    renderEntries();
    flushPendingEntryCardScroll();
  } else if (pendingEntryCardScroll?.entryId === entryId) {
    if (outcome === "missing" && pendingEntryCardScroll.options.reportMissing) showToast(t("currentEntryNotInList"));
    pendingEntryCardScroll = null;
  }
}

function ensureQueryWindowForEntryScroll(entryId: string, options: ScrollOptions) {
  if (!rootMode) {
    entryQuery.locate(entryId);
    return;
  }
  const rootId = rootGroupQuery.locate(entryId, {
    rootId: options.rootId,
    // Measured once per scroll request.
    near: () => (options.nearGroupIndex ??= rootViewportGroupIndex()),
  });
  if (rootId) openLocatedRootGroup(entryId, rootId);
}

function openLocatedRootGroup(entryId: string, rootId: string) {
  rootNavigationContextId = rootId;
  if (rootId !== entryId) expandRootGroup(rootId);
}

// An entry chosen while a typed search waits for its delay is not located yet,
// so the answer can still be for the one before it.
function rootGroupLocated(entryId: string, outcome: LocationOutcome, rootId?: string) {
  if (pendingEntryCardScroll?.entryId !== entryId) return;
  if (outcome === "loaded" && rootId) {
    openLocatedRootGroup(entryId, rootId);
    pendingEntryCardScroll.options.rootId = rootId;
  }
  entryLocated(entryId, outcome);
}

// The editor page's commands; the page registers itself from its own file.
function editorCommands() {
  return editorPage.commands;
}

// Navigation away from the entry resolves an open partial or full edit first.
function closePendingEditsForPageSwitch(options?: { resumeList?: boolean }) {
  return editorCommands().closePendingEdits(options);
}

// Whether a full or partial edit is open. Renders that only change the list keep it in place
// (preserveEditorSurface), and an automatic selection leaves it alone.
function editorSurfaceIsOpen() {
  return editorCommands().editorSurfaceIsOpen();
}

async function activateFilter(action: (FilterAction & { preferredEntryId?: string }) | null) {
  const dictionary = activeDictionary();
  if (!dictionary || !action?.variants?.length) {
    return false;
  }

  // A filter opened from another page leaves it like any other page switch.
  const ready = state.activeView === "editor"
    ? await closePendingEditsForPageSwitch({ resumeList: false })
    : await leaveActiveView();
  if (!ready) {
    return false;
  }

  entryFilters.open(action.variants);
  setRootMode(false);
  const current = entryFilters.current();
  if (current && "initialSearchText" in current && current.initialSearchText) {
    entryConditions.setText(current.initialSearchText);
  }
  announcePageShown("editor");
  state.activeView = "editor";
  revealEntryBrowserForResults();
  selectFirstFilterResult = !action.preferredEntryId;
  if (action.preferredEntryId) {
    state.selectedEntryId = action.preferredEntryId;
  }
  entryQuery.reset();
  resumeEditorView();
  render();
  if (state.selectedEntryId) {
    scheduleEntryCardScroll(state.selectedEntryId);
  }
  return true;
}

async function applyTagFilter(entry: { id?: string }, tag: string) {
  const dictionary = activeDictionary();
  if (!dictionary || !tag) {
    return;
  }

  const action = tagIsPart(tag, dictionary) ? entryPartFilterAction(tag) : tagActiveFilterAction(tag);
  if (action) await activateFilter({ ...action, preferredEntryId: entry.id });
}

function clearActiveFilter() {
  if (!entryFilters.current()) {
    return;
  }
  entryFilters.clear();
  toolbar.close();
  entryQuery.reset();
  resumeEntryList();
  // Refreshing, clearing or cycling the filter only changes the list; an open edit stays.
  render({ preserveEditorSurface: editorSurfaceIsOpen() });
}

function activeFilterDisplayTitle(dictionary = activeDictionary()) {
  const filter = entryFilters.current();
  return filter ? activeFilterTitleText(filter.titleDescriptor, dictionary) : "";
}

function activeFilterTitleText(descriptor: FilterTitle, dictionary = activeDictionary()) {
  if (descriptor.key !== "activeFilterFieldValue") {
    return t(descriptor.key);
  }
  const value = descriptor.valueKey
    ? t(descriptor.valueKey)
    : descriptor.valueType === "tagList"
      ? descriptor.values.map((tag) => tagIdentityText(activeTagDisplayIdentity(tag, dictionary))).join(" + ")
      : descriptor.valueType === "tag"
      ? tagIdentityText(activeTagDisplayIdentity(descriptor.value, dictionary))
      : descriptor.value;
  return formatText(descriptor.key, {
    label: t(descriptor.labelKey || "activeFilterMode"),
    value,
  });
}

function tagActiveFilterAction(tag: string) {
  const dictionary = activeDictionary();
  if (!dictionary || !tag) {
    return null;
  }
  return FilterActions.structure(FilterActions.value("tags", tag, { valueType: "tag" }), {
    tags: { values: [tag], mode: "any" },
  });
}

function currentEntryPartFilter() {
  const current = entryFilters.current();
  return current && "filter" in current ? current.filter.part : "";
}

function entryPartFilterAction(part: string) {
  const normalizedPart = part || NO_PART_FILTER_VALUE;
  const titleDescriptor = normalizedPart === NO_PART_FILTER_VALUE
    ? FilterActions.value("activeFilterPartOfSpeech", "", { valueKey: "noPart" })
    : FilterActions.value("activeFilterPartOfSpeech", normalizedPart, { valueType: "tag" });
  return FilterActions.structure(titleDescriptor, { part: normalizedPart });
}

function refreshActiveFilter() {
  if (!entryFilters.current()) {
    return;
  }
  entryQuery.discard();
  resumeEntryList();
  revealEntryBrowserForResults();
  render({ preserveEditorSurface: editorSurfaceIsOpen() });
  scheduleEntryCardScroll(state.selectedEntryId);
}

function cycleActiveFilterVariant() {
  if (!entryFilters.cycle()) {
    return;
  }
  selectFirstFilterResult = true;
  entryQuery.reset();
  resumeEntryList();
  revealEntryBrowserForResults();
  render({ preserveEditorSurface: editorSurfaceIsOpen() });
}

function dictionaryStatsText(dictionary: DictionaryIndexRow | null) {
  if (!dictionary) {
    return "";
  }
  const entryCount = dictionaryEntryCount(dictionary);
  const rootCount = dictionaryRootCountSummary(dictionary);
  return `${entryCount ?? "—"} ${t("entries")} · ${rootCount ?? "—"} ${t("roots")}`;
}

function dictionaryEntryCount(dictionary: DictionaryIndexRow | null) {
  const summaryCount = dictionary?.summary?.entryCount;
  return summaryCount ?? null;
}

function dictionaryRootCountSummary(dictionary: DictionaryIndexRow | null) {
  const summaryCount = dictionary?.summary?.rootCount;
  return summaryCount ?? null;
}

function refreshEntryRelationConsumers(entryId: string) {
  const entry = selectedEntry();
  if (entry?.id === entryId) {
    editorCommands().relationLoaded(entry);
  }
  views.network.relationLoaded(entryId);
}

const { load: loadAnalysisQuery, state: analysisQueryStateFor, forget: forgetAnalysisQueries } = createAnalysisQueries({
  owner: activeDictionaryInstance,
  loaded: dictionaries.loaded,
  ipa: dictionary => dictionary.settings.ipa,
  changed(name) {
    if (name === "morphology" && state.activeView === "morphology-tables") {
      morphologyTemplatePage.commands.renderDerived(activeDictionary());
    }
    if (state.activeView === "analysis") analysisPage.commands.queryLoaded(name);
  },
});

async function confirmUnsavedChanges(message: string, actions: ConfirmActions) {
  const action = await appEditSwitchPrompt(message);
  if (action === "cancel") {
    return false;
  }
  try {
    if (action === "save") {
      const saved = await actions.save?.();
      return saved !== false;
    }
    if (action === "discard") {
      return (await actions.discard?.()) !== false;
    }
  } catch (error) {
    console.error(error);
    return false;
  }
  return true;
}

const { bindModuleForm, bindConfigForm } = createConfigBindings({
  instance: activeDictionaryInstance,
  moduleSaved: dictionaries.moduleSaved,
  confirm: (key, actions) => confirmUnsavedChanges(t(key), actions),
  notify: key => showToast(t(key)),
  failed(error, key, detailed) {
    if (detailed) showToast(apiErrorToastMessage(error, key, " "));
    else showApiErrorToast(error, key);
  },
});

// The Vue root mounts each native form once. Keyboard submissions retain
// the browser's own validation and arrive at that form's submit handler.
function controls(ref: { value?: HTMLFormElement }) {
  if (!ref.value) throw new Error("Missing configuration form");
  return configFormControls(ref.value, {
    signal: lifetime.signal, pageScrollTop, scrollPageTo, closeMobileDrawers,
    configStatus: key => { screen.configStatus = key; },
  });
}

// The tags page opens the entry list filtered by a tag from its counts and row menus.
async function openTagEntries(tag: string) {
  await showView("editor");
  if (state.activeView === "editor") {
    await applyTagFilter({}, tag);
  }
}

// Corpus item paths and labels; the entry editor's example search and the quality page use
// them as well as the corpus page.
function corpusItemLabel(item: { name: string; content: string }) {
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
    || GlossView.sourceLines(item.content).map((line) => line.trim()).find(Boolean)
    || "";
  return text || t("corpusItemFallback");
}

function corpusGroupLabel(name: string) {
  return name || t("corpusUngrouped");
}

function generateIpaFromLemma(lemma: string, ipaSettings = activeDictionary()?.settings.ipa) {
  return ipaModel.generateIpaFromLemma(lemma, ipaSettings);
}

function emptyState(title: string, body?: string) {
  return { title, body };
}

function requirementMessage(missing: EntryRequirement[]) {
  return missing.map(({ key }) => t(key)).join(currentLanguage === "en" ? " · " : "；");
}

function activeDictionaryInstance() {
  return dictionaries.instance(state.activeDictionaryId);
}

function loadedEntryNavigationIds() {
  const ids: string[] = [];
  const seen = new Set<string>();
  entryVirtualList.items.forEach((item) => {
    const row = item.value;
    const entryId = "entry" in row ? row.entry.id : row.kind === "root" ? row.group.root.id : "";
    if (entryId && !seen.has(entryId)) {
      seen.add(entryId);
      ids.push(entryId);
    }
  });
  return ids;
}

function adjacentLoadedEntryId(entryId: string) {
  const ids = loadedEntryNavigationIds();
  const index = ids.indexOf(entryId);
  if (index < 0) {
    return "";
  }
  return ids[index + 1] || ids[index - 1] || "";
}

// Drops what the pages keep for a dictionary that was deleted or overwritten by an import.
function forgetDictionaryViewStates(dictionaryId: string) {
  dictionaries.retire(dictionaryId);
  forgetAnalysisQueries(dictionaryId);
  analysisPage.commands.forgetViewState(dictionaryId);
  qualityPage.commands.forgetViewState(dictionaryId);
  corpusPage.commands.forgetViewState(dictionaryId);
  morphologyTemplatePage.commands.forgetViewState(dictionaryId);
  entryConditions.forget(dictionaryId);
  docsPage.commands.forgetDraft(dictionaryId);
}

// POST returns the new, empty dictionary. Adopt it before reloading the
// index so a failed refresh cannot turn a confirmed creation into a retry.
function adoptCreatedDictionary(created: ApiResponse<"POST /api/dictionaries">) {
  const dictionaryId = created.id;
  dictionaries.adopt(created);
  state.selectedDictionaryConfigId = dictionaryId;
  state.activeDictionaryId = dictionaryId;
  resetRootExpansionState();
  state.selectedEntryId = "";
  editorCommands().closeEditor();
}

function forgetDeletedDictionary(dictionaryId: string) {
  forgetDictionaryViewStates(dictionaryId);
  state.selectedDictionaryConfigId = "";
  state.selectedEntryId = "";
  resetRootExpansionState();
  editorCommands().closeEditor();
}

function resetAfterImport(dictionaryId: string, overwrite: boolean) {
  if (overwrite) {
    forgetDictionaryViewStates(dictionaryId);
    resetRootExpansionState();
  }
  state.selectedEntryId = "";
  editorCommands().closeEditor();
}

function resetAfterActivation() {
  resetRootExpansionState();
  state.selectedEntryId = "";
  entryReads.resetDetail();
  editorCommands().closeEditor();
  entryFilters.clear();
  setRootMode(false);
  rootNavigationContextId = "";
  abandonEntryCardScroll();
  entryConditions.setText("");
  toolbar.close();
}

async function refreshState(signal?: AbortSignal, reconcile?: (index: ActiveIndex) => void) {
  const ticket = appearance.startRead();
  const serverState = await readDictionaryIndex(signal);
  screen.connection = "online";
  appearance.accept(ticket, serverState);
  await applyServerState(serverState, signal, reconcile);
  entryQuery.reset();
  tagUsage.reset();
  resumeEditorView();
  render();
}

async function showView(view: View) {
  if (view !== state.activeView && !(await leaveActiveView())) {
    return;
  }
  if (!(await managerPage.commands.ensureWorkspace())) return;
  announcePageShown(view);
  // Rendering a configuration page fills its form with the saved values.
  if (view === state.activeView && appPages.get(view).formIsDirty?.()) {
    closeMobileDrawers();
    return;
  }
  const changed = state.activeView !== view;
  if (changed) abandonEntryCardScroll();
  if (changed && screen.overwriting && view !== "manager") showToast(t("overwritePending"));
  state.activeView = view;
  resumeEditorView();
  render();
  closeMobileDrawers();
  if (changed && !["analysis", "quality", "docs"].includes(view)) scrollPageTo(0);
}

// Every way off the active page (the navigation, page jumps, filters opened from a report)
// goes through this: the scroll position is remembered, then the page's own unsaved check and
// the pending entry edits get their say. False means the user stayed.
async function leaveActiveView() {
  rememberProcessScroll();
  const page = appPages.get(state.activeView);
  if (page.confirmLeave && !(await page.confirmLeave())) {
    return false;
  }
  return closePendingEditsForPageSwitch({ resumeList: false });
}

function announcePageShown(view: View) {
  if (view !== "editor") {
    cancelSegmentJump();
    entryListNavigator?.setActive(false);
  }
  appPages.all().forEach((page) => {
    if (page.id !== view) {
      page.onOtherPageShown?.();
    }
  });
}

// Every page is asked, not only the visible one: a draft can outlive switching away from its
// page. A first dictionary can be typed in while there is no active one.
function hasUnsavedChangesOnExit() {
  const dictionary = activeDictionary();
  return views.quick.hasDraft() || appPages.all().some((page) => page.hasUnsavedChangesOnExit?.(dictionary));
}

const draftSaves = createDraftSaves({
  keepalive: "keepalive" in Request.prototype,
  sendBeacon: navigator.sendBeacon?.bind(navigator),
});

// A background failure must not spend the toast's lifetime in a hidden
// tab. As with other toasts, only the most recent notice is shown.
let deferredDraftNotice: (() => void) | null = null;
function reportDraftFailure(queue: { failure: { kind: string; error?: unknown } | null; dirty(): boolean }, unconfirmedKey: string) {
  const { failure } = queue;
  if (!failure) return;
  const notify = () => {
    if (failure.kind === "unconfirmed") showToast(apiErrorToastMessage(failure.error, unconfirmedKey, " "));
    else showApiErrorToast(failure.error, "saveFailed");
  };
  if (document.visibilityState === "hidden") {
    deferredDraftNotice = () => {
      if (queue.failure === failure && queue.dirty()) notify();
    };
  } else {
    notify();
  }
}

// Register all outgoing writes before beforeunload checks their coverage.
function flushAutomaticModuleSaves() {
  const dictionary = activeDictionary();
  if (!dictionary) return;
  draftSaves.flush(dictionary.id, appPages.all().map((page) => page.exitAutosave?.(dictionary)));
}

function resumeAutomaticModuleSaves() {
  const dictionary = activeDictionary();
  if (!dictionary) return;
  if (deferredDraftNotice && document.visibilityState === "visible") {
    deferredDraftNotice();
    deferredDraftNotice = null;
  }
  for (const page of appPages.all()) page.resumeAutosave?.(dictionary);
}

function isEditableShortcutTarget(target: EventTarget | null) {
  return Boolean(target instanceof Element && target.closest("input, textarea, select, [contenteditable='true'], [contenteditable=''], [role='textbox']"));
}

// Ctrl/Cmd+Enter opens quick entry; adding Shift opens the full editor.
function isNewEntryShortcutEvent(event: KeyboardEvent) {
  return (event.ctrlKey || event.metaKey)
    && !event.altKey
    && event.key === "Enter";
}

function editorIsActive() { return state.activeView === "editor"; }

async function startNewEntry(fullEditor: boolean) {
  if (!screen.online) {
    return;
  }
  if (fullEditor && managerPage.commands.isChangingDictionary()) return;
  if (!fullEditor) {
    await views.quick.open();
    return;
  }
  if (state.activeView !== "editor") {
    await showView("editor");
    if (!editorIsActive()) return;
  }
  await editorCommands().beginNewEntry();
}

function handleNewEntryButtonClick(event: MouseEvent) {
  const fullEditor = (dictionarySettings().newEntryButtonAction === "full") !== event.shiftKey;
  startNewEntry(fullEditor).catch((error) => console.error(error));
}

// It listens in the capture phase, ahead of the document handler that routes keys through
// the overlay stack, so it asks the top layer itself.
function handleNewEntryShortcut(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || !isNewEntryShortcutEvent(event)) {
    return false;
  }
  if (appOverlays.blocksShortcut("newEntry", event)) return true;
  if (shell.ui.drawer && !appOverlays.top()) {
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  event.preventDefault();
  event.stopPropagation();
  // Inside an open edit the same key saves, as it submits in quick entry.
  // While the form is inert its focus may already have moved to the body.
  if (!event.shiftKey && editorCommands().isSaving()) return true;
  const editForm = event.shiftKey ? null : editorCommands().editFormAt(event.target);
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

async function focusEntrySearch() {
  if (state.activeView !== "editor") {
    await showView("editor");
    if (!editorIsActive()) return;
  }
  if (mobileShellMode()) {
    shell.open("entries");
  }
  await toolbar.focus();
}

function showShortcutHelp() {
  appInfoDialog(t("shortcutHelpTitle"), { topic: "shortcuts" });
}

// Ctrl/Cmd+K works while typing, because it only moves focus. Ctrl/Cmd+E and ?
// wait until focus has left editable fields, like the new-entry shortcuts.
function handleAppShortcut(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) {
    return false;
  }
  const editable = isEditableShortcutTarget(event.target);
  const modifier = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  const letter = modifier ? event.key.toLocaleLowerCase() : "";
  const action = letter === "k" && screen.online && activeDictionary() ? focusEntrySearch
    : letter === "e" && !screen.editorsLocked && !editable && state.activeView === "editor" && editorCommands().mode() !== "edit" ? editorCommands().beginEditEntry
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
    closeContextMenu();
    if (letter === "e") closeMobileDrawers();
    Promise.resolve(action()).catch((error) => console.error(error));
  }
  return true;
}

  const lifetime = new AbortController();
  function connect() {
    const { signal } = lifetime;
    elements = shell.elements();
    views.sources.init({
      activeDictionaryInstance, entrySummaryHint,
      lastPointerPosition: () => lastPointerPosition,
      parts: (summary) => serializeTagList(arrangedTags(summary.parts || [])
        .map(part => tagIdentityText(activeTagDisplayIdentity(part)))),
    });
    measureScrollbarWidth();
    window.addEventListener("resize", measureScrollbarWidth, { signal });
    document.addEventListener("keydown", handleSelectionKeydown, { signal });
    views.entries.init({
      entryConditions, dictionarySettings, activeDictionary, entryOwnPartText,
      entryDefinitionSummaryItems, definitionSummaryPartsText, entryListChips,
      qualityIssueText, qualityIssueModuleLabel, qualityIssueSeverityLabel,
      rootSearchExpandsGroups,
    });
    views.editor.init({
      activeDictionary,
      entrySummaryHint,
      activeTagDisplayIdentity,
      sources: views.sources,
      morphology: views.morphology,
      arrangedTags,
      entryPartText,
      entrySearchQueryOptions: entryConditions.options,
      highlightSearchText: views.entries.highlight,
      parseTagListText,
      serializeTagList,
      tagIdentityText,
      tagIsRedHighlighted,
      tagRegistry,
    });
    editorPage.init({
      editor: views.editor,
      detailPanel: () => shell.detail.value,
      network: views.network,
      afterUpdate: views.afterUpdate,
      activeView: () => state.activeView,
      selectedEntryId: () => state.selectedEntryId,
      setSelectedEntryId: (entryId) => {
        state.selectedEntryId = entryId;
      },
      detailStatus: () => entryReads.selectedDetail()?.status,
      detailRequest: reading.detail,
      syncGlassSurfaces: () => liquidGlassOpticalEngine.syncMappedSurfaces(),
      renderPartFilter,
      renderEntries,
      refreshEntryList,
      activeDictionary,
      adjacentLoadedEntryId,
      applyTagFilter,
      beginEntryDeletion: dictionaries.entries.beginDeletion,
      notifyEntryDeleted(entryId) {
        const dictionary = activeDictionary();
        if (dictionary) appPages.get(state.activeView).onEntryDeleted?.(dictionary, entryId);
      },
      removeEntry: (owner, id) => removeEntry(owner, id, dictionaries.loaded),
      recoverEntries: dictionaries.entries.recover,
      scrollTicket: () => entryCardScrollRequestId,
      closeMobileDrawers,
      activeDictionaryInstance,
      openEntryEdit: (dictionary, opening, form) => openEntryEdit({
        dictionary,
        activeDictionary: activeDictionaryInstance,
        selectedEntryId: () => state.selectedEntryId,
        settings: dictionarySettings,
        writes: dictionaries.entries,
      }, opening, form),
      dictionarySettings,
      loadSelectedDetail: entryReads.loadSelected,
      relationState,
      requirementMessage,
      generateIpaFromLemma,
      keepSelectedEntry,
      pageScrollTop,
      refreshAfterEntryChange,
      scheduleEntryCardScroll: (id, prepare) => scheduleEntryCardScroll(id, prepare ? prepareRootModeEntryNavigation(id) : {}),
      scrollPageTo,
      selectedEntry,
      showView,
    });
    // Scrolling by hand cancels a tick press still waiting for its window.
    ["wheel", "touchstart", "keydown"].forEach((type) => {
      elements.entryList.addEventListener(type, cancelSegmentJump, { signal, passive: true });
    });
    document.addEventListener("pointerdown", () => {
      document.body.dataset.inputModality = "pointer";
    }, { signal, capture: true, passive: true });
    document.addEventListener("keydown", () => {
      delete document.body.dataset.inputModality;
    }, { signal, capture: true });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) hideAppTooltip();
    }, { signal });
    [
      glassReducedTransparencyMediaQuery,
      glassForcedColorsMediaQuery,
    ].forEach((mediaQuery) => mediaQuery.addEventListener("change", () => {
      liquidGlassOpticalEngine.setEnabled(preferences.uiSkin === "liquid-glass");
    }, { signal }));
    // Runs after element handlers, so they can compare against the previous position.
    document.addEventListener("pointermove", (event) => {
      lastPointerPosition = `${event.clientX},${event.clientY}`;
    }, { signal });
    window.addEventListener("scroll", () => {
      rememberProcessScroll();
      scheduleListSidebarHeightUpdate();
    }, { signal, passive: true });
    views.quick.init({
      activeDictionaryInstance,
      isChangingDictionary: managerPage.commands.isChangingDictionary,
      activeView: () => state.activeView,
      backendAvailable: () => screen.online,
      dictionarySettings,
      showView,
      closeMobileDrawers,
      confirmUnsavedChanges,
      parseTagListText,
      serializeTagList,
      arrangedTags,
      generateIpaFromLemma,
      requirementMessage,
      openQuickEntrySession: (dictionary, read) => openQuickEntrySession({
        dictionary,
        activeDictionary: activeDictionaryInstance,
        settings: dictionarySettings,
        writes: dictionaries.entries,
      }, read),
      // A full or partial edit stays open while an entry is created through the overlay.
      renderAfterEntryCreated: refreshAfterEntryChange,
      beginNewEntry: (readDraft) => editorCommands().beginNewEntry(readDraft),
      focusLemmaInput: () => editorCommands().focusLemmaInput(),
      switchToEntry,
      definitionSummaryPartsText,
      entryDefinitionSummaryItems,
      entryOwnPartText,
    });
    views.network.init({
      activeDictionaryInstance,
      isEditor: () => state.activeView === "editor",
      selectedEntry,
      closePendingEditsForPageSwitch,
      setDisplayMode: () => editorCommands().closeEditor(),
      // Closing the network leaves the detail on the entry it last showed.
      selectEntryForDisplay: (entryId) => {
        state.selectedEntryId = entryId;
        keepSelectedEntry();
        editorCommands().closeEditor();
      },
      prepareRootModeEntryNavigation,
      loadSelectedDetail: entryReads.loadSelected,
      waitForDetailFocus: (pending) => editorCommands().waitForDetailFocus(pending),
      renderEditorEntrySelection,
      scheduleEntryCardScroll,
      loadRelations: entryReads.loadRelations,
      relationState,
      entryPartText,
      entrySummaryHint,
      hideAppTooltip,
    });
    docsPage.init({
      layout: views.docs,
      openDocsQueue: draftSaves.docs,
      reportDraftFailure,
      activeDictionaryInstance,
      isDictionaryLoaded: dictionaries.loaded,
      readSavedDocs: async (id) => {
        const { docs, updatedAt } = await readDictionaryWorkspace(id);
        return { id, docs, updatedAt };
      },
      dictionarySettings,
      moduleSaved: dictionaries.moduleSaved,
      confirmUnsavedChanges,
    });
    morphologyFunctionsPage.init({
      controls: controls(views.forms.functions),
      draft: views.functions,
      bindModuleForm,
      prepareSave: prepareFunctionsSave,
      activeDictionary,
    });
    ipaPage.init({
      controls: controls(views.forms.ipa),
      draft: views.ipa,
      bindModuleForm,
      prepareSave: prepareIpaSave,
      prepareIpaBatch,
      activeDictionary,
      dictionarySettings,
      activeDictionaryInstance,
      beginIpaBatch: dictionaries.beginIpaBatch,
      stableJson,
    });
    settingsPage.init({
      controls: controls(views.forms.settings),
      draft: views.settings,
      bindModuleForm,
      prepareSave: prepareSettingsSave,
      activeDictionary,
      dictionarySettings,
      renderToolNav,
      stableJson,
      cancelScheduledDocsSave: () => docsPage.commands.cancelScheduledSave(),
      cancelScheduledCorpusSave: () => corpusPage.commands.cancelScheduledSave(),
    });
    managerPage.init({
      controls: controls(views.forms.manager),
      manager: views.manager,
      bindConfigForm,
      renderAvailability,
      prepareSave: prepareDictionarySave,
      readDictionaryIndex,
      dictionaries: dictionaries.list,
      selectedDictionaryConfigId: () => state.selectedDictionaryConfigId,
      selectDictionaryConfig: (dictionaryId) => {
        state.selectedDictionaryConfigId = dictionaryId;
      },
      dictionaryStatsText,
      dictionaryEntryCount,
      stableJson,
      refreshState,
      profileSaved: dictionaries.profileSaved,
      changeDictionary,
      activeDictionaryId: () => state.activeDictionaryId,
      resetAfterActivation,
      adoptCreatedDictionary,
      forgetDeletedDictionary,
      resetAfterImport,
    });
    tagsPage.init({
      table: views.tags,
      activeView: () => state.activeView,
      activeDictionary,
      activeDictionaryInstance,
      isDictionaryLoaded: dictionaries.loaded,
      dictionarySettings,
      normalize,
      tagUsage: tagUsage.state,
      startTagUsageCheck: tagUsage.start,
      retryTagUsage: tagUsage.retry,
      saveTagChange, saveTagPreference,
      reconcileTags: dictionaries.reconcileTags,
      tagsChanged: dictionaries.tagsChanged,
      tagPreferencesSaved: dictionaries.tagPreferencesSaved,
      showView,
      openTagEntries,
    });
    analysisPage.init({
      activeDictionary,
      NO_PART_FILTER_VALUE,
      analysisQueryStateFor,
      loadAnalysisQuery,
      activateFilter,
      activeTagDisplayIdentity,
      tagIsPart,
      navigateToEntryFromReport,
      openTagManager: (tags) => tagsPage.commands.open(tags),
      openTemplateTable: (tableId) => morphologyTemplatePage.commands.openTable(tableId),
      rememberProcessScroll,
      restoreProcessScroll,
      publish(report) {
        if (report === views.analysis.value) return;
        views.analysis.value = report;
        views.afterUpdate(() => {
          if (report !== views.analysis.value) return;
          liquidGlassOpticalEngine.syncMappedSurfaces();
        });
      },
    });
    qualityPage.init({
      activeDictionary,
      activeDictionaryInstance,
      activeView: () => state.activeView,
      createQueries: createQualityQueries,
      publish(report) {
        if (report === views.quality.value) return;
        views.quality.value = report;
        views.afterUpdate(() => {
          if (report !== views.quality.value) return;
          liquidGlassOpticalEngine.syncMappedSurfaces();
        });
      },
      QUALITY_SOURCE,
      qualityIssueText,
      qualitySelectorEntryCount,
      activateFilter,
      navigateToEntryFromReport,
      corpusItemLabel,
      openCorpusItem: (itemId) => corpusPage.commands.openItem(itemId),
      openTagManager: (tags) => tagsPage.commands.open(tags),
      rememberProcessScroll,
      restoreProcessScroll,
    });
    corpusPage.init({
      openCorpusQueue: draftSaves.corpus,
      deleteCorpusItem,
      moveCorpusItem,
      renameCorpusGroup,
      unlinkCorpusDefinition,
      reportDraftFailure,
      activeDictionaryInstance,
      isDictionaryLoaded: dictionaries.loaded,
      activeDictionary,
      activeView: () => state.activeView,
      dictionarySettings,
      confirmUnsavedChanges,
      showView,
      corpusChanged: dictionaries.corpusChanged,
      invalidateLinkedEntries: dictionaries.invalidateLinkedEntries,
      listEffects,
      rows: views.corpusRows,
      editor: views.corpus,
      measureStickySidebarHeights,
      definitionOwnParts,
      definitionSummaryPartsText,
      navigateToEntryFromReport,
      createCorpusQuery, pageSize: CORPUS_PAGE_SIZE,
      readCorpusItem, readCorpusLinks, readCorpusExpex,
      corpusItemLabel,
      corpusGroupLabel,
    });
    morphologyTemplatePage.init({
      openTemplateSave, previewAssignment,
      afterUpdate: views.afterUpdate,
      tables: views.tables,
      activeDictionary,
      activeDictionaryInstance,
      readEntry,
      activeView: () => state.activeView,
      showView,
      confirmUnsavedChanges,
      activateFilter,
      navigateToEntryFromReport,
      moduleSaved: dictionaries.moduleSaved,
      analysisQueryStateFor,
      loadAnalysisQuery,
      startTagUsageCheck: tagUsage.start,
      loadedTagUsageRows: tagUsage.loaded,
      measureStickySidebarHeights,
      measureStickyViewHeader: views.measurements.measureStickyViewHeader,
      mobileShellMode,
      serializeTagList,
    });
    document.addEventListener("beforeinput", (event) => {
      if (!(event.target instanceof HTMLTextAreaElement) || !event.target.matches(".ipa-single-line")) {
        return;
      }
      if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") {
        event.preventDefault();
      }
    }, { signal });
    document.addEventListener("input", (event) => {
      const field = event.target;
      if (!(field instanceof HTMLTextAreaElement) || !field.matches(".ipa-single-line") || !/[\r\n]/.test(field.value)) {
        return;
      }
      const start = field.selectionStart ?? field.value.length;
      const end = field.selectionEnd ?? start;
      const normalizeLineBreaks = (value: string) => value.replace(/[\r\n]+/g, " ");
      const nextStart = normalizeLineBreaks(field.value.slice(0, start)).length;
      const nextEnd = normalizeLineBreaks(field.value.slice(0, end)).length;
      field.value = normalizeLineBreaks(field.value);
      field.setSelectionRange(nextStart, nextEnd);
    }, { signal, capture: true });
    window.addEventListener("keydown", handleNewEntryShortcut, { signal, capture: true });
    document.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (appOverlays.handleKeydown(event)) return;
      const layer = appOverlays.top();
      if (layer && (!(event.target instanceof Node) || !layer.element.contains(event.target)) && !isSaveShortcutEvent(event)) return;

      if (event.target instanceof HTMLTextAreaElement && event.target.matches(".ipa-single-line") && event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        event.target.form?.requestSubmit();
        return;
      }

      if (shell.keydown(event)) return;

      if (event.key === "Escape" && editorCommands().handleEscape(event)) {
        return;
      }

      if (handleNewEntryShortcut(event) || handleAppShortcut(event)) {
        return;
      }

      if (screen.editorsLocked && isSaveShortcutEvent(event)) {
        event.preventDefault();
        return;
      }
      if (!isSaveShortcutEvent(event) || appOverlays.blocksShortcut("pageSave", event)) {
        return;
      }

      appPages.get(state.activeView).handleSaveShortcut?.(event);
    }, { signal });
    window.addEventListener("beforeunload", (event) => {
      flushAutomaticModuleSaves();
      if (!hasUnsavedChangesOnExit()) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    }, { signal });
    window.addEventListener("pagehide", flushAutomaticModuleSaves, { signal });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) resumeAutomaticModuleSaves();
    }, { signal });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        flushAutomaticModuleSaves();
      } else {
        resumeAutomaticModuleSaves();
      }
    }, { signal });
    shell.init({
      closeMenus() {
        hideAppTooltip();
        toolbar.close();
        appearance.close();
      },
      layout: scheduleListSidebarLayoutRefresh,
      revealEntries() {
        remeasureEntryVirtualList();
        flushPendingEntryCardScroll();
      },
    }, lifetime.signal);
    compactDensityMediaQuery.addEventListener("change", syncUiDensity, { signal });
    window.addEventListener("resize", () => {
      syncUiDensity();
      scheduleListSidebarLayoutRefresh(120);
      views.network.scheduleLayout();
    }, { signal });
    appearance.init({
      online: () => screen.online, appearance: renderAppearanceChange,
      density: syncUiDensity, locale: renderLocaleChange, hideTooltip: hideAppTooltip,
    });
    applyLocale();
    applyAppearance();
  }

  function dispose() {
    lifetime.abort();
    appearance.dispose();
    cancelSegmentJump();
    abandonEntryCardScroll();
    entryReads.dispose();
    entryQuery.dispose();
    entryFilters.dispose();
    rootGroupQuery.dispose();
    tagUsage.dispose();
    listOverview.reset();
    entryListNavigator?.dispose();
    queryPageCache.clear();
    reading.dispose();
    entryVirtualList.dispose();
    views.quick.dispose();
    views.network.dispose();
    appPages.dispose();
    forgetAnalysisQueries();
    toolbar.dispose();
    views.measurements.dispose();
    cancelAnimationFrame(listSidebarHeightFrame);
    cancelAnimationFrame(listSidebarLayoutRefreshFrame);
    liquidGlassOpticalEngine.setEnabled(false);
  }

  const actions = {
    showView, reconnect: loadState, toggleRoot, applyTagFilter, showEntryContextMenu,
    registerSurface: (button: HTMLElement) => liquidGlassOpticalEngine.registerMappedSurface(button),
    unregisterSurface: (button: HTMLElement) => liquidGlassOpticalEngine.unregisterMappedSurface(button),
    functions: morphologyFunctionsPage.commands,
    settings: settingsPage.commands,
    ipa: ipaPage.commands,
    docs: docsPage.commands,
    corpus: corpusPage.commands,
    template: morphologyTemplatePage.commands.actions,
    quality: qualityPage.commands,
    analysis: analysisPage.commands,
    editor: editorPage.commands,
    activeDictionaryInstance,
    dictionarySettings,
    selectedEntryLemma: () => selectedEntry()?.lemma || "",
    searchExamples: (id: string, query: string, signal: AbortSignal) => readCorpusPage(id, { q: query, limit: "8" }, signal),
    corpusItemLabel,
    corpusGroupLabel,
    openCorpusItem: (id: string) => corpusPage.commands.openItem(id),
    switchToEntry,
    manager: managerPage.commands,
    hideAppTooltip,
    onRootModeToggleButtonClick: () => {
      if (entryFilters.current()) {
        return;
      }
      setRootMode(!rootMode);
      toolbar.close();
      rootNavigationContextId = "";
      resumeEntryList();
      renderPartFilter();
      renderEntries();
    },
    onExpandAllRootsButtonClick: () => {
      if (
        !rootMode
        || entryConditions.normalizedText()
        || rootGroupQuery.current()?.status !== "success"
      ) {
        return;
      }
      rootExpansionMode = "all";
      rootToggledGroups.clear();
      rowLayout.resetRoots();
      renderPartFilter();
      renderEntries();
    },
    onCollapseAllRootsButtonClick: () => {
      if (!rootMode || entryConditions.normalizedText()) {
        return;
      }
      resetRootExpansionState();
      renderPartFilter();
      renderEntries();
    },
    onEntryListPointerover: (event: PointerEvent) => {
      const issue = event.target instanceof Element ? event.target.closest(".entry-quality-issue") : null;
      if (!issue || !elements.entryList.contains(issue)) {
        return;
      }
      updateEntryQualityIssueTooltipPlacement(issue);
    },
    onEntryListScroll: updateHoveredEntryQualityIssueTooltipPlacement,
    newEntry: handleNewEntryButtonClick,
    onActiveFilterRefreshButtonClick: refreshActiveFilter,
    onActiveFilterCycleButtonClick: cycleActiveFilterVariant,
    onActiveFilterExitButtonClick: clearActiveFilter,
    onFocusEntryListButtonClick: focusCurrentEntryInBrowser,
    onWorkspaceScroll: scheduleListSidebarHeightUpdate,
    onMorphologyTablesInfoButtonClick: () => {
      appInfoDialog(t("morphologyTablesInfoTitle"), { topic: "morphology" });
    },
    onAppShellTransitionend: (event: TransitionEvent) => {
      if (event.propertyName === "grid-template-columns") {
        scheduleListSidebarHeightUpdate();
      }
    },
  };
  return { connect, dispose, actions, start: loadState };
}
