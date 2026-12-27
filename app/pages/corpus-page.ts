// The page owns editor lifetime, movement and leave decisions. Its window
// cache has snapshot lifetime and publishes only to the current list.
import { isCompositionKey } from "../core/dom.ts";
import { VirtualList } from "../components/virtual-list.ts";
import { aText, formatText, t } from "../core/i18n.ts";
import { appConfirm, appInfoDialog, appTextPrompt, showToast } from "../core/dialogs.ts";
import { showApiErrorToast, writeRefused } from "../core/api.ts";
import { showContextMenu } from "../core/context-menu.ts";
import * as glossModel from "../../lib/gloss-model.mts";

import { isPlainRecord } from "../../lib/plain-record.mts";
import type { Dictionary, PageDescriptor, View } from "../core/page-registry.ts";
import type { DictionaryInstance } from "../workspace/entry-writes.ts";
import type { Dictionaries } from "../workspace/dictionaries.ts";
import type { createDraftSaves } from "../workspace/draft-saves.ts";
import type { CorpusItemDetail, CorpusLink, CorpusMove, CorpusSaveResponse, CorpusText } from "../../lib/api-contract.mts";
import type { DictionarySettings } from "../../lib/dictionary-data-model.mts";
import type { VirtualController } from "../components/virtual-list.ts";
import type { CorpusQuery, CorpusListRow, CorpusSlot, CorpusSource, createCorpusQuery } from "../workspace/corpus-query.ts";
import type * as transport from "../workspace/corpus-api.ts";

export type CorpusRow =
  | { kind: "group"; name: string; label: string; menu: string; collapsed: boolean; count: number }
  | { kind: "placeholder" }
  | { kind: "item"; id: string; selected: boolean; draggable: boolean; dragging: boolean;
      label: string; issue: boolean; links: number; linkLabel: string };
type Open = ReturnType<typeof createDraftSaves>["corpus"];
type GroupCounts = Map<string, number>;
type Item = CorpusText & { id: string; linkCount: number };
interface Draft {
  dictionaryId: string;
  instance: DictionaryInstance;
  itemId: string;
  item: Item;
  saved: CorpusText;
  draft: CorpusText;
  anchorItemId: string;
  links: CorpusLink[];
  linksStatus: "loading" | "success" | "error";
  linkRead?: symbol;
  verifyGroup?: { from: string; merged: boolean; reading?: Promise<boolean> };
  queue: ReturnType<Open>;
  key: symbol;
}
interface Drag {
  card: HTMLElement;
  itemId: string;
  sourceKey: string;
  slot: number | null;
  clientY: number;
  inside: boolean;
  scrollFrame: number;
}
interface State {
  query: string;
  selectedItemId: string;
  collapsedGroups: Set<string>;
}
interface Elements {
  panel: HTMLElement;
  itemList: HTMLElement;
  browserSlot: HTMLElement;
  searchInput: HTMLInputElement;
  editor: HTMLElement;
}
interface CorpusEditor {
  elements(): Elements;
  view: {
    fields: { key: symbol } | null;
    id: string;
    group: string;
    groups: string[];
    preview: string;
    autoSave: boolean;
    deleting: boolean;
    linkStatus: string;
    listEmpty: boolean;
    failed: boolean;
    marker: number | null;
    links: {
      entryId: string;
      lemma: string;
      definitionId: string;
      summary: { number: number; parts: string; text: string };
    }[];
  };
  open(text: CorpusText): symbol;
  close(message?: string): void;
  read(key: symbol): CorpusText | null;
  composing(): boolean;
  rename(key: symbol, from: string, to: string): void;
  focus(key: symbol): Promise<void>;
}
type List = VirtualController<CorpusListRow, CorpusRow>;
interface Shell {
  pageSize: number;
  createCorpusQuery: typeof createCorpusQuery;
  openCorpusQueue: Open;
  deleteCorpusItem: typeof transport.deleteCorpusItem;
  moveCorpusItem: typeof transport.moveCorpusItem;
  renameCorpusGroup: typeof transport.renameCorpusGroup;
  unlinkCorpusDefinition: typeof transport.unlinkCorpusDefinition;
  readCorpusItem: typeof transport.readCorpusItem;
  readCorpusLinks: typeof transport.readCorpusLinks;
  readCorpusExpex: typeof transport.readCorpusExpex;
  reportDraftFailure(queue: Draft["queue"], key: string): void;
  activeDictionaryInstance(): DictionaryInstance | undefined;
  isDictionaryLoaded: Dictionaries["loaded"];
  activeDictionary(): Dictionary | null;
  activeView(): View;
  dictionarySettings(dictionary?: Dictionary): DictionarySettings;
  confirmUnsavedChanges(message: string, choices: { save(): Promise<boolean>; discard(): void | false }): Promise<boolean>;
  showView(view: "corpus"): Promise<unknown>;
  corpusChanged: Dictionaries["corpusChanged"];
  invalidateLinkedEntries: Dictionaries["invalidateLinkedEntries"];
  rows: List["surface"];
  listEffects: Parameters<typeof VirtualList.create>[2];
  editor: CorpusEditor;
  measureStickySidebarHeights(anchor: HTMLElement, offset: number): { height: number; restingHeight: number };
  definitionOwnParts(link: CorpusLink): string[];
  definitionSummaryPartsText(parts: string[]): string;
  navigateToEntryFromReport(id: string): void;
  corpusItemLabel(item: CorpusText): string;
  corpusGroupLabel(name: string): string;
}
function hasCode(error: unknown, value: string) {
  return error instanceof Error && "code" in error && error.code === value;
}

export default function createCorpusPage() {
  let shell: Shell;
  let dom: Elements;
  let stackedMediaQuery: MediaQueryList;
  // A composition holds the displayed query until it ends. Only a confirmed
  // value gets a timer. Redraws during either phase keep the current window.
  let pendingSearch: { view: State; timer?: number } | undefined;
  let corpusPreviewFrame = 0;
  let revealFrame = 0;
  let menuFrame = 0;
  let corpusListState: CorpusQuery | null = null;
  let listVersion = 0;
  let opening: symbol | null = null;
  let revealing: symbol | null = null;
  let checkingDeletion: symbol | null = null;
  const deletions = new WeakMap<DictionaryInstance, Set<string>>();
  const unlinking = new WeakMap<DictionaryInstance, Set<string>>();
  let disposed = false;
  let leaving = false;
  // While a group rename is in flight, neither the auto-save timer nor the
  // page-hide flush sends the corpus item, so no save can restore the old group.
  let corpusGroupRenameInFlight = false;
  // Moves in the group list: local reorders run in key order and may wait for a
  // page to load; the requests they queue are sent one at a time.
  let corpusMoveInput = Promise.resolve();
  let corpusMoveRequests = Promise.resolve();
  let corpusDrag: Drag | null = null;
  const corpusViewStates = new WeakMap<DictionaryInstance, State>();
  let corpusDraftState: Draft | null = null;
  // Corpus rows have fixed heights in styles.css (item card 44px, group header
  // 32px, each plus the row's 2px gap), so these estimates are exact.
  const CORPUS_ITEM_ROW_HEIGHT = 46;
  const CORPUS_GROUP_ROW_HEIGHT = 34;
  let corpusVirtualList: List;

  function init(shellApi: Shell) {
    shell = shellApi;
    corpusVirtualList = VirtualList.create<CorpusListRow, CorpusRow>(CORPUS_ITEM_ROW_HEIGHT, shell.rows, shell.listEffects);
    stackedMediaQuery = window.matchMedia("(max-width: 980px)");
    dom = shell.editor.elements();
  }

  function cancelPendingSearch() {
    clearTimeout(pendingSearch?.timer);
    pendingSearch = undefined;
  }

  function search(event: Event) {
    cancelPendingSearch();
    revealing = null;
    const view = activeCorpusViewState();
    pendingSearch = { view };
    // Edge can finish with compositionend and no subsequent plain input.
    if (event.type === "compositionstart" || (event instanceof InputEvent && event.isComposing)) return;
    // Keep confirmed text across a page switch, but debounce the actual query.
    view.query = dom.searchInput.value;
    pendingSearch.timer = setTimeout(() => {
      pendingSearch = undefined;
      if (disposed || view !== activeCorpusViewState()) return;
      renderCorpusList();
    }, 250);
  }

  function toggleGroup(group: string) {
    revealing = null;
    const { collapsedGroups } = activeCorpusViewState();
    if (collapsedGroups.has(group)) collapsedGroups.delete(group);
    else collapsedGroups.add(group);
    renderCorpusList();
  }

  function moveKey(id: string, event: KeyboardEvent) {
    if (!(event.currentTarget instanceof HTMLElement) || isCompositionKey(event) || !event.currentTarget.draggable || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    moveCorpusItemBy(id, event.key === "ArrowUp" ? -1 : 1);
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

  function activeCorpusViewState(): State {
    const owner = shell.activeDictionaryInstance();
    const previous = owner && corpusViewStates.get(owner);
    if (previous) return previous;
    const state = { query: "", selectedItemId: "", collapsedGroups: new Set<string>() };
    if (owner) corpusViewStates.set(owner, state);
    return state;
  }

  function resetCorpusListData(dictionary: Dictionary | null) {
    const owner = shell.activeDictionaryInstance();
    if (disposed || !owner || !dictionary || owner.id !== dictionary.id) return;
    if (corpusListState?.instance !== owner) listVersion++;
    corpusListState?.dispose();
    const current = () => corpusListState === list && shell.activeDictionaryInstance() === owner && shell.activeView() === "corpus";
    const list: CorpusQuery = shell.createCorpusQuery(owner, dictionary.updatedAt, {
      ready: () => corpusMoveRequests,
      groupsChanged() { if (current()) renderCorpusEditor(); },
      rowsChanged() { if (current()) renderCorpusList(); },
      failed(error) { if (current()) showApiErrorToast(error, "corpusLoadFailed"); },
    });
    corpusListState = list;
    return list.loadGroups();
  }

  // Redrawing a failed slot never retries it. A new search or pressing
  // Retry is a fresh read without resetting the editor or its selection.
  function retry() {
    const list = corpusListState;
    if (!list) return;
    const searchKey = corpusSearchKey(activeCorpusViewState(), list);
    if (!searchKey && list.status === "error") void list.loadGroups();
    for (const [key, source] of list.sources) {
      if (searchKey ? key === searchKey : key.startsWith("group:")) {
        for (const index of source.pages.keys()) list.retry(key, index);
      }
    }
    renderCorpusList();
  }

  function corpusSearchKey(viewState: State, list: CorpusQuery) {
    if (pendingSearch?.view === viewState) return list.searchKey;
    const query = viewState.query.trim();
    return query ? `search:${query}` : "";
  }

  // Rows of the list: a header per group, also when every item is ungrouped,
  // so the group menu is always reachable, and a row per item; or the flat
  // results of a search.
  function corpusListRows(viewState: State, list: CorpusQuery, searchKey: string): CorpusListRow[] {
    if (searchKey) {
      const total = list.sources.get(searchKey)?.total ?? 0;
      return Array.from({ length: total }, (_, index) => ({ kind: "item", sourceKey: searchKey, index }));
    }
    return (list.groups || []).flatMap<CorpusListRow>((group) => {
      const collapsed = viewState.collapsedGroups.has(group.name);
      const header: CorpusListRow = { kind: "group", name: group.name, count: group.count, collapsed };
      if (collapsed) {
        return [header];
      }
      const sourceKey = `group:${group.name}`;
      return [
        header,
        ...Array.from({ length: group.count }, (_, index): CorpusSlot => ({ kind: "item", sourceKey, index })),
      ];
    });
  }

  function corpusRowItem(row: CorpusSlot) {
    const page = corpusListState?.sources.get(row.sourceKey)?.pages.get(Math.floor(row.index / shell.pageSize));
    return page?.status === "success" ? page.items[row.index % shell.pageSize] || null : null;
  }

  function projectCorpusRow(row: CorpusListRow, viewState: State): CorpusRow {
    if (row.kind === "group") {
      const label = shell.corpusGroupLabel(row.name);
      return { ...row, label, menu: formatText("corpusGroupActions", { group: label }) };
    }
    const item = corpusRowItem(row);
    if (!item) return { kind: "placeholder" };
    return {
      kind: "item", id: item.id, selected: item.id === viewState.selectedItemId,
      dragging: corpusDrag?.itemId === item.id, draggable: row.sourceKey.startsWith("group:"),
      ...corpusItemSummary(corpusShownItem(item)),
    };
  }

  // The item being edited shows its draft name and content in the list as it is
  // typed, before the save comes back.
  function corpusShownItem(item: Item) {
    const draftState = corpusDraftState;
    return draftState?.itemId === item.id
      ? { ...item, name: draftState.draft.name.trim(), content: draftState.draft.content }
      : item;
  }

  function corpusItemSummary(item: Item) {
    return {
      label: shell.corpusItemLabel(item),
      issue: glossModel.parseGloss(item.content).issues.length > 0,
      links: item.linkCount,
      linkLabel: formatText("corpusItemLinkCount", { count: item.linkCount }),
    };
  }

  function refreshCorpusDraftRow() {
    const draftState = corpusDraftState;
    if (!draftState) return;
    shell.rows.update('item:' + draftState.itemId, row => ({
      ...row, ...corpusItemSummary(corpusShownItem(cachedCorpusItem(draftState.itemId) || draftState.item)),
    }));
  }

  function corpusRowKey(row: CorpusListRow) {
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
    const list = corpusListState;
    const searchKey = corpusSearchKey(viewState, list);
    const listKey = "" + listVersion + "|" + searchKey;
    const source = list.searchFor(searchKey);
    const rows = corpusListRows(viewState, list, searchKey);
    const failed = searchKey
      ? source?.pages.get(0)?.status === "error"
      : list.status === "error";
    const loading = !failed && (searchKey ? source?.total === null : list.status === "loading");
    shell.editor.view.failed = failed;
    shell.editor.view.listEmpty = !failed && !loading && !rows.length && !searchKey;
    if (!rows.length) {
      // Keep the current window while a save refreshes the same list.
      if (loading && corpusVirtualList.resetToken === listKey && corpusVirtualList.items.length) {
        return;
      }
      list.range([], [viewState.selectedItemId]);
      corpusVirtualList.empty(dom.itemList, {
        title: failed ? t("corpusLoadFailed") : loading ? t("loading") : t(searchKey ? "noCorpusMatches" : "noCorpusItems"),
      });
      return;
    }
    corpusVirtualList.render(dom.itemList, rows, {
      resetToken: listKey,
      getKey: corpusRowKey,
      getEstimatedHeight: (row) => (row.kind === "group" ? CORPUS_GROUP_ROW_HEIGHT : CORPUS_ITEM_ROW_HEIGHT),
      getSizeCacheKey: (row, key) => {
        const item = row.kind === "item" ? corpusRowItem(row) : null;
        return item ? `${key}|${item.updatedAt}|${item.name}|${item.linkCount}` : key;
      },
      renderItem: (row) => projectCorpusRow(row, viewState),
      onRangeChange: (range) => {
        list.range(range.items, [viewState.selectedItemId, corpusDrag?.itemId ?? ""]);
        shell.editor.view.failed = failed || range.items.some(row => row.kind === "item"
          && list.sources.get(row.sourceKey)?.pages.get(Math.floor(row.index / shell.pageSize))?.status === "error");
      },
    });
  }

  function corpusTextOf(item: CorpusText) {
    // Compare with the text as the controls present it. A textarea exposes
    // CRLF and CR as LF, even when the imported source is untouched.
    return {
      name: item.name.replace(/[\r\n]/g, "").trim(),
      group: item.group.replace(/[\r\n]/g, "").trim(),
      content: item.content.replace(/\r\n?/g, "\n"),
    };
  }

  // A new draft has an empty item ID and uses its initial fields as the baseline.
  // Saved items use the last server response as the baseline. A new draft's
  // anchor is the item it is created after, if it is still in that group.
  function setCorpusDraft(dictionary: Dictionary, item: Item, { anchorItemId = "" } = {}) {
    opening = null;
    const instance = shell.activeDictionaryInstance();
    if (!instance || instance.id !== dictionary.id) return;
    const draft = { name: item.name, group: item.group, content: item.content };
    corpusDraftState?.queue.cancelTimer();
    const draftState: Draft = {
      dictionaryId: dictionary.id,
      instance,
      itemId: item.id,
      item,
      saved: corpusTextOf(item),
      draft,
      key: shell.editor.open(draft),
      anchorItemId,
      links: [],
      linksStatus: item.id ? "loading" : "success",
      queue: shell.openCorpusQueue(dictionary.id, {
        current: () => corpusDraftState === draftState && shell.activeDictionaryInstance() === instance,
        automatic: () => shell.dictionarySettings().corpusAutoSave,
        composing: shell.editor.composing,
        structurePending: () => corpusGroupRenameInFlight || Boolean(draftState.verifyGroup)
          || Boolean(deletions.get(instance)?.has(draftState.itemId)),
        itemId: () => draftState.itemId,
        anchorItemId,
        read() {
          syncCorpusEditorToDraft();
          return draftState.draft;
        },
        saved: () => draftState.saved,
        apply: (result) => applyCorpusItemSaved(draftState, result),
        failureChanged(problem) {
          shell.editor.view.autoSave = !problem && shell.dictionarySettings().corpusAutoSave;
          if (!problem) return;
          shell.reportDraftFailure(draftState.queue, corpusUnconfirmedKey(draftState));
          if (problem.kind === "unconfirmed") {
            // A lost creation can change quality totals, a committed
            // edit can also change the examples shown on linked entries.
            // Never select a candidate by matching its text.
            shell.invalidateLinkedEntries(instance);
            void resetCorpusListData(shell.activeDictionary());
          }
        },
      }),
    };
    corpusDraftState = draftState;
    renderCorpusEditor();
    if (item.id) {
      void loadCorpusItemLinks(dictionary, draftState);
    }
    return draftState;
  }

  function cachedCorpusItem(itemId: string) {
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

  async function openCorpusDraft(dictionary: Dictionary, itemId: string) {
    const cached = cachedCorpusItem(itemId);
    if (cached) {
      setCorpusDraft(dictionary, cached);
      return;
    }
    const request = Symbol();
    opening = request;
    const instance = shell.activeDictionaryInstance();
    const previous = corpusDraftState;
    const current = () => opening === request && instance === shell.activeDictionaryInstance()
      && activeCorpusViewState().selectedItemId === itemId && previous === corpusDraftState
      && !previous?.queue.dirty();
    try {
      const { item, location } = await shell.readCorpusItem(dictionary.id, itemId);
      if (!current()) {
        return;
      }
      setCorpusDraft(dictionary, item);
      return location;
    } catch (error) {
      if (!current()) {
        return;
      }
      if (hasCode(error, "corpus_item_not_found")) {
        activeCorpusViewState().selectedItemId = "";
        renderCorpusEditor();
        return;
      }
      showApiErrorToast(error, "corpusLoadFailed");
      return;
    }
  }

  async function loadCorpusItemLinks(dictionary: Dictionary, draftState: Draft) {
    const read = Symbol();
    draftState.linkRead = read;
    let changed = false;
    try {
      const { links } = await shell.readCorpusLinks(dictionary.id, draftState.itemId);
      if (corpusDraftState !== draftState || draftState.linkRead !== read) {
        return;
      }
      changed = draftState.item.linkCount !== links.length;
      draftState.links = links;
      draftState.item = { ...draftState.item, linkCount: links.length };
      draftState.linksStatus = "success";
    } catch (error) {
      if (corpusDraftState !== draftState || draftState.linkRead !== read) {
        return;
      }
      draftState.linksStatus = "error";
      console.error(error);
    }
    if (changed && corpusListState?.instance === draftState.instance) {
      corpusListState.updateItem(draftState.itemId, row => ({ ...row, linkCount: draftState.links.length }));
      renderCorpusList();
    }
    renderCorpusLinks();
  }

  function onEntryDeleted(dictionary: Dictionary, entryId: string) {
    // The response doesn't list affected corpus items. Refresh their
    // counts separately from the form and its current autosave queue.
    void resetCorpusListData(dictionary);
    const draft = corpusDraftState;
    if (!draft?.itemId) return;
    if (draft.linksStatus !== "success") {
      void loadCorpusItemLinks(dictionary, draft);
      return;
    }
    const links = draft.links.filter((link) => link.entryId !== entryId);
    if (links.length === draft.links.length) return;
    draft.links = links;
    draft.item = { ...draft.item, linkCount: links.length };
    renderCorpusLinks();
  }

  // Leaving the edited item saves it under auto-save; otherwise the user
  // chooses to save, discard or stay. Resolves false when the user stays.
  // Item choices and cross-page jumps compete for the same in-flight write.
  // Only the first destination can consume the answer.
  async function resolveCorpusDraft() {
    if (leaving || shell.editor.composing()) return false;
    leaving = true;
    const instance = shell.activeDictionaryInstance();
    try {
      return await resolveCurrentDraft() && instance === shell.activeDictionaryInstance();
    } finally {
      leaving = false;
    }
  }

  async function resolveCurrentDraft() {
    const draft = corpusDraftState;
    if (!draft) return true;
    const { queue } = draft;
    if (queue.pending) return queue.pending;
    if (!queue.dirty()) {
      if (!draft.itemId) discardCorpusDraft();
      return true;
    }
    if (deletions.get(draft.instance)?.has(draft.itemId)) return false;
    if (queue.autoSaveEnabled()) return queue.save();
    const message = queue.failure?.kind === "unconfirmed" ? t(corpusUnconfirmedKey(draft)) : t("unsavedCorpusConfirm");
    return shell.confirmUnsavedChanges(message, {
      save: () => draft.verifyGroup ? saveCorpus() : queue.save(),
      discard: () => corpusDraftState === draft && discardCorpusDraft(),
    });
  }

  async function selectCorpusItem(itemId: string, reveal?: symbol) {
    if (!reveal) revealing = null;
    const dictionary = shell.activeDictionary();
    const owner = shell.activeDictionaryInstance();
    if (!dictionary || !owner || deletions.get(owner)?.has(itemId) || corpusDraftState?.itemId === itemId) {
      return;
    }
    if (!(await resolveCorpusDraft())) {
      return;
    }
    activeCorpusViewState().selectedItemId = itemId;
    corpusDraftState = null;
    renderCorpusList();
    renderCorpusEditor();
    return openCorpusDraft(dictionary, itemId);
  }

  // Opens the group holding an item, loads its window and scrolls to it.
  async function revealCorpusItem(
    dictionary: Dictionary, itemId: string, request: symbol, known?: { group: string; index: number },
  ) {
    const owner = corpusDraftState;
    const list = corpusListState;
    if (!owner || !list || revealing !== request) return;
    const current = () => revealing === request && list === corpusListState && owner === corpusDraftState
      && owner.instance === shell.activeDictionaryInstance() && shell.activeView() === "corpus";
    // A cold open already returned the position; reuse it within this intent.
    const location = known ?? (await shell.readCorpusItem(dictionary.id, itemId)).location;
    if (!current()) return;
    const viewState = activeCorpusViewState();
    cancelPendingSearch();
    viewState.query = "";
    dom.searchInput.value = "";
    viewState.collapsedGroups.delete(location.group);
    if (!list.groups) {
      await list.loadGroups();
      if (!current()) return;
    }
    await list.load(`group:${location.group}`, Math.floor(location.index / shell.pageSize));
    if (!current()) return;
    renderCorpusList();
    cancelAnimationFrame(revealFrame);
    revealFrame = requestAnimationFrame(() => {
      revealFrame = 0;
      if (!current()) return;
      revealing = null;
      corpusVirtualList.scrollTo(`item:${itemId}`, "auto");
    });
  }

  async function openCorpusItem(itemId: string) {
    await shell.showView("corpus");
    const dictionary = shell.activeDictionary();
    if (shell.activeView() !== "corpus" || !dictionary) {
      return;
    }
    const request = Symbol("reveal");
    revealing = request;
    const location = await selectCorpusItem(itemId, request);
    if (revealing === request && corpusDraftState?.itemId === itemId) {
      try {
        await revealCorpusItem(dictionary, itemId, request, location);
      } catch (error) {
        if (revealing === request && corpusDraftState?.itemId === itemId && shell.activeView() === "corpus") {
          showApiErrorToast(error, "corpusLoadFailed");
        }
      } finally {
        if (revealing === request && !revealFrame) revealing = null;
      }
    }
  }

  // ---- Order within a group ----
  // A move is applied to the loaded pages first, then sent as "before / after
  // this neighbour", which stays valid when the windows are out of date.

  function corpusSourceItemAt(source: CorpusSource, index: number) {
    const page = source.pages.get(Math.floor(index / shell.pageSize));
    return page?.status === "success" ? page.items[index % shell.pageSize] || null : null;
  }

  function corpusSourceIndexOf(source: CorpusSource, itemId: string) {
    for (const [pageIndex, page] of source.pages) {
      const offset = page.status === "success" ? page.items.findIndex((item) => item.id === itemId) : -1;
      if (offset >= 0) {
        return pageIndex * shell.pageSize + offset;
      }
    }
    return -1;
  }

  function corpusGroupSourceKeyOf(itemId: string) {
    for (const [key, source] of corpusListState?.sources || []) {
      if (key.startsWith("group:") && corpusSourceIndexOf(source, itemId) >= 0) {
        return key;
      }
    }
    return "";
  }

  // Moves the item at `from` to `to` in the loaded pages; false when a page in
  // between is not loaded, so the order can only be read again.
  function moveCorpusSourceItem(source: CorpusSource, from: number, to: number) {
    const step = to > from ? 1 : -1;
    for (let index = from; index !== to + step; index += step) {
      if (!corpusSourceItemAt(source, index)) {
        return false;
      }
    }
    // The complete path was checked above, with no asynchronous gap.
    function setAt(index: number, item: CorpusItemDetail | null) {
      const page = source.pages.get(Math.floor(index / shell.pageSize));
      if (!page || !item) throw new Error("Missing corpus move window");
      page.items[index % shell.pageSize] = item;
    }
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
  function queueCorpusMove(itemId: string, findTarget: (index: number, total: number) => { to: number } | null) {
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
      if (!source?.total) return;
      let move = findTarget(corpusSourceIndexOf(source, itemId), source.total);
      if (!move) {
        return;
      }
      if (!corpusSourceItemAt(source, move.to)) {
        await listState.load(sourceKey, Math.floor(move.to / shell.pageSize));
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
      if (!neighbour || from < 0) return;
      const body = move.to < from ? { beforeItemId: neighbour.id } : { afterItemId: neighbour.id };
      const moved = moveCorpusSourceItem(source, from, move.to);
      // Pages still loading were read in the old order, and search results
      // follow the group order, so both are read again when shown.
      listState.changedOrder(sourceKey);
      renderCorpusList();
      if (moved) {
        corpusVirtualList.scrollTo(`item:${itemId}`, "auto");
      }
      queueCorpusMoveRequest(listState, dictionary, sourceKey, itemId, body, moved ? move.to : -1);
    }).catch((error) => console.error(error));
  }

  function queueCorpusMoveRequest(
    listState: CorpusQuery, dictionary: Dictionary, sourceKey: string, itemId: string, body: CorpusMove, expectedIndex: number,
  ) {
    const epoch = listState.moveEpoch;
    corpusMoveRequests = corpusMoveRequests.then(async () => {
      if (listState.moveEpoch !== epoch || !shell.isDictionaryLoaded(listState.instance)) {
        return;
      }
      let result;
      try {
        result = await shell.moveCorpusItem(dictionary.id, itemId, body);
      } catch (error) {
        if (corpusListState !== listState || !shell.isDictionaryLoaded(listState.instance)) return;
        listState.moveEpoch += 1;
        showApiErrorToast(error, writeRefused(error) ? "saveFailed" : "corpusMoveUnconfirmed");
        reloadCorpusGroupSource(listState, sourceKey);
        return;
      }
      if (!shell.corpusChanged(listState.instance, result)) return;
      if (corpusListState !== listState) {
        return;
      }
      listState.syncedUpdatedAt = result.updatedAt;
      if (result.location.index !== expectedIndex || sourceKey !== "group:" + result.location.group) {
        reloadCorpusGroupSource(listState, sourceKey);
      }
    }).catch((error) => console.error(error));
  }

  // Reads the loaded pages of a group again, ahead of any later key.
  function reloadCorpusGroupSource(listState: CorpusQuery, sourceKey: string) {
    corpusMoveInput = corpusMoveInput.then(async () => {
      const source = listState.sources.get(sourceKey);
      if (corpusListState !== listState || !source) {
        return;
      }
      const pageIndexes = [...source.pages.keys()];
      listState.forget(sourceKey);
      renderCorpusList();
      await Promise.all(pageIndexes.map((pageIndex) => listState.load(sourceKey, pageIndex)));
    }).catch((error) => console.error(error));
  }

  function moveCorpusItemBy(itemId: string, delta: number) {
    queueCorpusMove(itemId, (index, total) => {
      const to = index + delta;
      return index >= 0 && to >= 0 && to < total ? { to } : null;
    });
  }

  // `slot` is the gap the item is dropped into, 0 being before the first item.
  function dropCorpusItem(itemId: string, slot: number) {
    queueCorpusMove(itemId, (index) => {
      if (index < 0 || slot === index || slot === index + 1) {
        return null;
      }
      return { to: slot < index ? slot : slot - 1 };
    });
  }

  // The gap under the pointer within the dragged item's group, or null outside
  // it. Offsets come from the virtual list, so rows not rendered count too.
  function corpusDropSlot(drag: Drag, clientY: number) {
    const list = dom.itemList;
    const { offsets, indexByKey } = corpusVirtualList;
    const name = drag.sourceKey.slice("group:".length);
    const headerIndex = indexByKey.get(`group:${name}`);
    const itemCount = corpusListState?.groups?.find((group) => group.name === name)?.count;
    if (headerIndex === undefined || !itemCount) {
      return null;
    }
    const y = clientY - list.getBoundingClientRect().top + list.scrollTop;
    const rowIndex = VirtualList.indexAt(offsets, y);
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

  // The insertion line is a Vue sibling of the virtual spacers, in the
  // same coordinate space as the row offsets.
  function updateCorpusDropMarker() {
    const drag = corpusDrag;
    if (!drag) return;
    const slot = corpusDropSlot(drag, drag.clientY);
    const source = corpusListState?.sources.get(drag.sourceKey);
    const from = source ? corpusSourceIndexOf(source, drag.itemId) : -1;
    drag.slot = slot === null || slot === from || slot === from + 1 ? null : slot;
    const header = corpusVirtualList.indexByKey.get("group:" + drag.sourceKey.slice("group:".length));
    shell.editor.view.marker = drag.slot === null || header === undefined
      ? null : corpusVirtualList.offsets[header + 1 + drag.slot] - 1;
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
    drag.card.removeEventListener("dragend", finishCorpusDrag);
    shell.editor.view.marker = null;
    shell.rows.update("item:" + drag.itemId, row => ({ ...row, dragging: false }));
  }

  function startCorpusDrag(event: DragEvent) {
    if (!(event.target instanceof Element) || !event.dataTransfer) return;
    const card = event.target.closest<HTMLElement>(".corpus-item-card[draggable='true']");
    const itemId = card?.dataset.corpusItemId;
    if (!card || !itemId) return;
    const sourceKey = corpusGroupSourceKeyOf(itemId);
    if (!sourceKey) {
      event.preventDefault();
      return;
    }
    finishCorpusDrag();
    corpusDrag = { card, itemId, sourceKey, slot: null, clientY: event.clientY, inside: true, scrollFrame: 0 };
    shell.rows.update("item:" + itemId, row => ({ ...row, dragging: true }));
    // The card can be recycled while the list scrolls; dragend still reaches it.
    card.addEventListener("dragend", finishCorpusDrag, { once: true });
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-conlexicon-corpus-item", itemId);
  }

  // ---- Group menu ----

  function openCorpusGroupMenu(name: string, position: { clientX: number; clientY: number }, returnFocus: HTMLElement | null) {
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

  function openCorpusItemMenu(itemId: string, event: MouseEvent, returnFocus: HTMLElement) {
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

  function focusCorpusGroupMenuButton(name: string) {
    const button = [...dom.itemList.querySelectorAll<HTMLElement>("[data-corpus-group-menu]")]
      .find((element) => element.dataset.corpusGroupMenu === name);
    button?.focus({ preventScroll: true });
  }

  // The clipboard write is started within the click, with a promise for the
  // text, because Safari only allows writes during a user action; an empty
  // group rejects that promise, so the clipboard keeps what it had.
  async function copyCorpusGroupExpex(group: string) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      return;
    }
    syncCorpusEditorToDraft();
    const draftState = corpusDraftState;
    const unsaved = draftState && corpusFormIsDirty(dictionary)
      && [draftState.saved.group, draftState.draft.group.trim()].includes(group);
    const request = shell.readCorpusExpex(dictionary.id, group);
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
  function shortCorpusGroupName(name: string) {
    const characters = Array.from(name);
    return characters.length > 10 ? `${characters.slice(0, 9).join("")}…` : name;
  }

  function describeCorpusGroupRename(from: string, counts: GroupCounts, value: string) {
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

  // Confirm the item's actual group before the next PUT. Keep both its
  // unsent text and any explicit group choice made during the request.
  async function verifyRenamedGroup(draft: Draft) {
    const review = draft.verifyGroup;
    if (!review) return true;
    if (review.reading) return review.reading;
    review.reading = checkRenamedGroup(draft, review).finally(() => { review.reading = undefined; });
    return review.reading;
  }

  async function checkRenamedGroup(draft: Draft, review: NonNullable<Draft["verifyGroup"]>) {
    const current = () => corpusDraftState === draft && shell.activeDictionaryInstance() === draft.instance;
    try {
      const { item } = await shell.readCorpusItem(draft.dictionaryId, draft.itemId);
      if (!current()) return false;
      if (item.group !== review.from) applyCorpusGroupRenamed(draft.instance, review.from, item.group, review.merged);
      draft.verifyGroup = undefined;
      draft.queue.reviewed();
      renderCorpusEditor();
      return true;
    } catch (error) {
      if (current()) {
        draft.queue.requireReview(error);
        showApiErrorToast(error, "corpusRenameReadFailed");
      }
      return false;
    }
  }

  // The old name must not come back through any save after the rename: pending
  // auto-save changes are saved first, and while the request is in flight the
  // auto-save timer and the page-hide flush leave the corpus item alone. The
  // dialog stays busy until the result is in the draft and its saved baseline.
  async function confirmCorpusGroupRename(dictionary: Dictionary, from: string, counts: GroupCounts, value: string) {
    const instance = shell.activeDictionaryInstance();
    const to = value.trim();
    const queue = corpusDraftState?.queue;
    if (corpusDraftState && queue?.failure?.kind === "unconfirmed") {
      showToast(t(corpusUnconfirmedKey(corpusDraftState)));
      return false;
    }
    if (queue?.pending || (shell.dictionarySettings(dictionary).corpusAutoSave && queue?.dirty())) {
      if (!(await queue.save())) return false;
    }
    if (!instance || shell.activeDictionaryInstance() !== instance) return false;
    corpusGroupRenameInFlight = true;
    queue?.cancelTimer();
    try {
      let result;
      try {
        result = await shell.renameCorpusGroup(dictionary.id, from, to, Boolean(counts.get(to)));
      } catch (error) {
        if (hasCode(error, "corpus_group_rename_conflict")) {
          // Not a failure: the dialog now describes the current target.
          showToast(t("apiErrorCorpusGroupRenameConflict"));
          if (error instanceof Error && "details" in error && isPlainRecord(error.details)
            && typeof error.details.count === "number") counts.set(to, error.details.count);
          return false;
        }
        if (shell.activeDictionaryInstance() !== instance) return false;
        if (!writeRefused(error)) {
          console.error(error);
          const draft = corpusDraftState;
          if (draft?.instance === instance && draft.itemId && draft.saved.group === from) {
            draft.verifyGroup = { from, merged: Boolean(counts.get(to)) };
            if (!(await verifyRenamedGroup(draft))) return true;
          }
          await resetCorpusListData(shell.activeDictionary());
          if (shell.activeDictionaryInstance() === instance) showToast(t("corpusRenameUnconfirmed"));
          return true;
        }
        showApiErrorToast(error, "saveFailed");
        if (hasCode(error, "corpus_group_not_found")) {
          await resetCorpusListData(dictionary);
          return true;
        }
        return false;
      }
      const saved = shell.corpusChanged(instance, result);
      if (!saved || shell.activeDictionaryInstance() !== instance) return false;
      applyCorpusGroupRenamed(instance, from, to, Boolean(counts.get(to)));
      await resetCorpusListData(saved);
      if (shell.activeDictionaryInstance() !== instance) return false;
      renderCorpusEditor();
      corpusVirtualList.scrollTo(`group:${to}`, "auto");
      return true;
    } finally {
      corpusGroupRenameInFlight = false;
      corpusDraftState?.queue.schedule();
    }
  }

  function applyCorpusGroupRenamed(instance: DictionaryInstance, from: string, to: string, merged: boolean) {
    const draftState = corpusDraftState;
    if (draftState?.instance === instance && draftState.saved.group === from) {
      draftState.saved.group = to;
      draftState.item = { ...draftState.item, group: to };
      shell.editor.rename(draftState.key, from, to);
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
  }

  async function renameCorpusGroup(from: string) {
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
    cancelAnimationFrame(menuFrame);
    menuFrame = requestAnimationFrame(() => {
      if (!disposed && shell.activeView() === "corpus") focusCorpusGroupMenuButton(renamed?.trim() ?? from);
    });
  }


  // The item being edited is copied as it is in the form.
  async function copyCorpusExpex(item: Item) {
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

  function renderCorpusEditor() {
    const draft = corpusDraftState;
    if (!draft) {
      const hasItems = Boolean(corpusListState?.groups?.length);
      const selecting = Boolean(activeCorpusViewState().selectedItemId);
      shell.editor.close(t(selecting ? "loading" : hasItems ? "noCorpusSelection" : "noCorpusItems"));
      return;
    }
    Object.assign(shell.editor.view, {
      id: draft.itemId, group: shell.corpusGroupLabel(draft.saved.group),
      groups: (corpusListState?.groups || []).map(group => group.name).filter(Boolean),
      autoSave: shell.dictionarySettings().corpusAutoSave && !draft.queue.failure,
      deleting: Boolean(deletions.get(draft.instance)?.has(draft.itemId)),
      preview: draft.draft.content,
    });
    renderCorpusLinks();
  }

  function renderCorpusLinks() {
    const draft = corpusDraftState;
    if (!draft || shell.editor.view.fields?.key !== draft.key) return;
    shell.editor.view.linkStatus = draft.linksStatus !== "success"
      ? draft.linksStatus === "error" ? "corpusLoadFailed" : "loading"
      : draft.links.length ? "" : "noCorpusItemLinks";
    shell.editor.view.links = draft.links.map(link => {
      const { number, parts, meaning } = corpusLinkSummaryItem(link);
      return {
        entryId: link.entryId, lemma: link.lemma, definitionId: link.definitionId,
        summary: { number, parts: shell.definitionSummaryPartsText(parts), text: meaning },
      };
    });
  }

  // The linked definition as a summary item, numbered by its place in the entry.
  function corpusLinkSummaryItem(link: CorpusLink) {
    return { meaning: link.meaning, number: link.definitionPosition + 1, parts: shell.definitionOwnParts(link) };
  }

  function corpusLinkText(link: CorpusLink) {
    const { meaning, number, parts } = corpusLinkSummaryItem(link);
    return [link.lemma, `${number}.`, shell.definitionSummaryPartsText(parts), meaning].filter(Boolean).join(" ");
  }

  // Removes one definition's link to the open item; both stay. The item's own
  // text is not saved or changed.
  async function unlinkCorpusDefinition(definitionId: string) {
    const dictionary = shell.activeDictionary();
    const draftState = corpusDraftState;
    const link = draftState?.links.find((candidate) => candidate.definitionId === definitionId);
    if (!dictionary || !link || !draftState) {
      return;
    }
    if (!(await appConfirm(formatText("unlinkCorpusDefinitionConfirm", { definition: corpusLinkText(link) }), {
      confirmText: t("unlinkExample"),
      danger: true,
    }))) {
      return;
    }
    const owner = draftState.instance;
    if (owner !== shell.activeDictionaryInstance() || draftState !== corpusDraftState) return;
    const pending = unlinking.get(owner) ?? new Set<string>();
    const id = draftState.itemId;
    if (pending.has(id) || deletions.get(owner)?.has(id)) return;
    pending.add(id);
    unlinking.set(owner, pending);
    let result;
    try {
      result = await shell.unlinkCorpusDefinition(dictionary.id, id, definitionId);
      if (result.entryId !== link.entryId) throw new Error("Missing or mismatched corpus unlink receipt");
    } catch (error) {
      if (!shell.isDictionaryLoaded(owner)) return;
      const refused = writeRefused(error);
      if (!refused) shell.invalidateLinkedEntries(owner);
      if (shell.activeDictionaryInstance() !== owner) return;
      if (!refused || hasCode(error, "corpus_link_not_found")) {
        const open = corpusDraftState;
        if (open?.instance === owner && open.itemId === id) await loadCorpusItemLinks(dictionary, open);
        else if (corpusListState?.instance === owner) void resetCorpusListData(shell.activeDictionary());
      }
      if (shell.activeDictionaryInstance() === owner) showApiErrorToast(error, refused ? "saveFailed" : "corpusUnlinkUnconfirmed");
      return;
    } finally {
      pending.delete(id);
    }
    if (!shell.corpusChanged(owner, result) || owner !== shell.activeDictionaryInstance()) return;
    draftState.linkRead = undefined;
    draftState.links = result.links;
    draftState.item = { ...draftState.item, linkCount: result.links.length };
    if (corpusListState?.instance === owner) {
      corpusListState.syncedUpdatedAt = result.updatedAt;
      corpusListState.updateItem(id, (item) => ({ ...item, linkCount: result.links.length }));
      renderCorpusList();
    }
    if (corpusDraftState === draftState) renderCorpusLinks();
    else if (corpusDraftState?.itemId === id) void loadCorpusItemLinks(dictionary, corpusDraftState);
  }

  function syncCorpusEditorToDraft() {
    const draft = corpusDraftState;
    if (draft) draft.draft = shell.editor.read(draft.key) ?? draft.draft;
  }

  function edited() {
    opening = revealing = null;
    syncCorpusEditorToDraft();
    corpusDraftState?.queue.edited();
    if (corpusPreviewFrame) cancelAnimationFrame(corpusPreviewFrame);
    const owner = corpusDraftState;
    corpusPreviewFrame = requestAnimationFrame(() => {
      corpusPreviewFrame = 0;
      if (!owner || owner !== corpusDraftState) return;
      shell.editor.view.preview = owner.draft.content;
      refreshCorpusDraftRow();
    });
  }

  function corpusFormIsDirty(dictionary = shell.activeDictionary()) {
    return Boolean(dictionary && corpusDraftState?.dictionaryId === dictionary.id && corpusDraftState.queue.dirty());
  }

  function discardCorpusDraft() {
    if (!corpusDraftState) return;
    const unconfirmed = corpusDraftState.queue.failure?.kind === "unconfirmed";
    corpusDraftState.queue.discard();
    if (unconfirmed) {
      // The response may have been lost after a commit. Reload the selected
      // item on return rather than restoring the previous local baseline.
      corpusDraftState = null;
      renderCorpusEditor();
      return;
    }
    if (corpusDraftState.itemId) {
      corpusDraftState.draft = { ...corpusDraftState.saved };
      corpusDraftState.key = shell.editor.open(corpusDraftState.draft);
      refreshCorpusDraftRow();
    } else {
      corpusDraftState = null;
    }
    renderCorpusEditor();
  }

  // Saved text goes back into every cached window; a new group changes the item
  // position, so the list is read again.
  function applyCorpusItemSaved(draftState: Draft, result: CorpusSaveResponse) {
    const created = !draftState.itemId;
    const groupChanged = draftState.saved.group !== result.item.group;
    draftState.itemId = result.item.id;
    draftState.item = result.item;
    draftState.saved = corpusTextOf(result.item);
    if (created) activeCorpusViewState().selectedItemId = result.item.id;
    shell.editor.view.id = result.item.id;
    shell.editor.view.group = shell.corpusGroupLabel(draftState.saved.group);
    const savedDictionary = shell.corpusChanged(draftState.instance, result);
    if (savedDictionary && corpusListState?.instance === draftState.instance) {
      if (created || groupChanged) {
        void resetCorpusListData(savedDictionary);
      } else {
        corpusListState.syncedUpdatedAt = result.updatedAt;
        corpusListState.updateItem(result.item.id, () => result.item, true);
        renderCorpusList();
      }
    }
  }

  function corpusUnconfirmedKey(draft: Draft) {
    return draft.itemId ? "draftSaveUnconfirmed" : "corpusCreationUnconfirmed";
  }

  async function saveCorpus() {
    const draft = corpusDraftState;
    if (corpusGroupRenameInFlight) return false;
    if (!draft) {
      showToast(t("noChangesToSave"));
      return true;
    }
    const { queue } = draft;
    if (queue.pending) return queue.pending;
    if (deletions.get(draft.instance)?.has(draft.itemId)) return false;
    if (draft.verifyGroup && !(await verifyRenamedGroup(draft))) return false;
    if (!draft.itemId && queue.failure?.kind === "unconfirmed") {
      const returnFocus = document.activeElement;
      const confirmed = await appConfirm(t(corpusUnconfirmedKey(draft)), { confirmText: t("createEntryAgain") });
      if (corpusDraftState !== draft) return false;
      if (returnFocus instanceof HTMLElement && dom.editor.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
      if (!confirmed) return false;
    }
    const changed = !draft.itemId || queue.dirty();
    // An explicit save can also create a completely empty corpus item.
    const saved = await queue.save(!draft.itemId);
    if (saved && corpusDraftState === draft) showToast(t(changed ? "corpusSaved" : "noChangesToSave"));
    return saved;
  }

  // A new item follows the current one in its group, so a text can be entered
  // sentence by sentence. The anchor is taken after the unsaved check: a new
  // draft saved by it is the anchor, and a discarded new draft passes its
  // anchor and group on. The item menu names the anchor itself.
  async function startNewCorpusDraft({ after = null }: { after?: Item | null } = {}) {
    const dictionary = shell.activeDictionary();
    revealing = null;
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
    cancelPendingSearch();
    viewState.query = "";
    viewState.collapsedGroups.delete(group);
    dom.searchInput.value = "";
    const opened = setCorpusDraft(dictionary, { id: "", name: "", group, content: "", linkCount: 0 }, { anchorItemId });
    renderCorpusList();
    if (opened) await shell.editor.focus(opened.key);
  }

  function corpusLinkSummary(links: CorpusLink[]) {
    const shown = links.slice(0, 5).map(corpusLinkText);
    return links.length > shown.length
      ? formatText("corpusLinksMore", { links: shown.join("、"), count: links.length })
      : shown.join("、");
  }

  // Deletes the open item or, from the item menu, another one; then the open
  // item and its unsaved changes stay.
  async function deleteCorpusItem(item?: Item) {
    const dictionary = shell.activeDictionary();
    const instance = shell.activeDictionaryInstance();
    if (!dictionary || !instance || !item?.id) return;
    const { id } = item;
    const pending = deletions.get(instance) ?? new Set<string>();
    if (pending.has(id) || unlinking.get(instance)?.has(id)) return;
    deletions.set(instance, pending);
    const draft = corpusDraftState;
    const operation = Symbol();
    checkingDeletion = operation;
    const visible = () => shell.activeView() === "corpus" && shell.activeDictionaryInstance() === instance && !disposed;
    const current = () => visible() && checkingDeletion === operation && corpusDraftState === draft;
    if (draft?.itemId === id && draft.queue.pending && !(await draft.queue.pending)) return;
    if (!current()) return;
    let links;
    try {
      // Only this visit and draft may present a confirmation for the row.
      links = (await shell.readCorpusLinks(dictionary.id, id)).links;
    } catch (error) {
      if (current()) showApiErrorToast(error, "corpusLoadFailed");
      return;
    }
    if (!current()) return;
    const name = shell.corpusItemLabel(corpusShownItem(item));
    const message = links.length
      ? formatText("deleteLinkedCorpusItemConfirm", { name, links: corpusLinkSummary(links) })
      : formatText("deleteCorpusItemConfirm", { name });
    if (!(await appConfirm(message, { danger: true })) || !current()) return;

    pending.add(id);
    if (draft?.itemId === id) {
      draft.queue.cancelTimer();
      shell.editor.view.deleting = true;
    }
    try {
      if (draft?.itemId === id && draft.queue.pending && !(await draft.queue.pending)) return;
      let saved: Dictionary | null;
      let confirmed = true;
      try {
        const result = await shell.deleteCorpusItem(dictionary.id, id, links.length > 0);
        saved = shell.corpusChanged(instance, result);
      } catch (error) {
        if (!shell.isDictionaryLoaded(instance)) return;
        if (writeRefused(error)) {
          if (visible()) showApiErrorToast(error, "saveFailed");
          return;
        }
        console.error(error);
        confirmed = false;
        shell.invalidateLinkedEntries(instance);
        if (shell.activeDictionaryInstance() !== instance) return;
        let missing = false;
        try {
          await shell.readCorpusItem(instance.id, id);
        } catch (checkError) {
          missing = hasCode(checkError, "corpus_item_not_found");
          if (!missing) {
            if (draft?.itemId === id && corpusDraftState === draft) draft.queue.requireReview(checkError);
            console.error("Could not verify corpus deletion", checkError);
          }
        }
        if (shell.activeDictionaryInstance() !== instance) return;
        if (!missing) {
          if (visible()) showToast(t("corpusDeleteUnconfirmed"));
          return;
        }
        saved = shell.activeDictionary();
      }
      if (!saved) return;
      const view = corpusViewStates.get(instance);
      if (view?.selectedItemId === id) view.selectedItemId = "";
      if (corpusDraftState?.instance === instance && corpusDraftState.itemId === id) {
        corpusDraftState.queue.cancelTimer();
        corpusDraftState = null;
      }
      if (!visible()) {
        if (corpusListState?.instance === instance) {
          corpusListState.dispose();
          corpusListState = null;
        }
        return;
      }
      await resetCorpusListData(saved);
      if (!visible()) return;
      renderCorpusEditor();
      showToast(t(confirmed ? "corpusItemDeleted" : "corpusDeleteAbsent"));
    } finally {
      pending.delete(id);
      if (corpusDraftState?.instance === instance && corpusDraftState.itemId === id) {
        shell.editor.view.deleting = false;
        corpusDraftState.queue.schedule();
      }
    }
  }

  function renderCorpus(dictionary = shell.activeDictionary()) {
    if (!dictionary) {
      corpusListState?.dispose();
      corpusListState = null;
      corpusVirtualList.empty(dom.itemList, { title: "" });
      shell.editor.close();
      return;
    }
    if (corpusDraftState && corpusDraftState.instance !== shell.activeDictionaryInstance()) {
      corpusDraftState.queue.cancelTimer();
      corpusDraftState = null;
    }
    const stale = !corpusListState
      || corpusListState.instance !== shell.activeDictionaryInstance()
      || corpusListState.syncedUpdatedAt !== (dictionary.updatedAt || "");
    const viewState = activeCorpusViewState();
    if (pendingSearch?.view !== viewState) dom.searchInput.value = viewState.query;
    if (stale) {
      void resetCorpusListData(dictionary);
    }
    renderCorpusList();
    const itemId = corpusDraftState?.itemId || viewState.selectedItemId;
    if (itemId && (!corpusDraftState || (stale && !corpusFormIsDirty(dictionary)))) {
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

  function refreshCorpusEditorLocale() {
    syncCorpusEditorToDraft();
    renderCorpusEditor();
  }

  return {
    id: "corpus",
    init,
    render: (dictionary) => renderCorpus(dictionary),
    renderLocale: (dictionary) => renderCorpusLocale(dictionary),
    onEntryDeleted,
    onOtherPageShown() {
      opening = revealing = checkingDeletion = null;
      cancelPendingSearch();
      finishCorpusDrag();
    },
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
    hasUnsavedChangesOnExit: () => corpusGroupRenameInFlight || (corpusDraftState?.queue.protectExit() ?? false),
    exitAutosave: () => corpusDraftState?.queue.exit() ?? null,
    resumeAutosave: () => corpusDraftState?.queue.resume(),
    dispose() {
      disposed = true;
      corpusListState?.dispose();
      corpusVirtualList?.dispose();
      opening = revealing = null;
      finishCorpusDrag();
      cancelPendingSearch();
      cancelAnimationFrame(revealFrame);
      cancelAnimationFrame(menuFrame);
      cancelAnimationFrame(corpusPreviewFrame);
      corpusDraftState?.queue.cancelTimer();
      corpusDraftState = corpusListState = null;
    },
    commands: {
      openItem: openCorpusItem,
      search, edited, moveKey, retry,
      toggle: toggleGroup,
      dragStart: startCorpusDrag,
      dragOver(event: DragEvent) {
        if (!corpusDrag) {
          return;
        }
        event.preventDefault();
        corpusDrag.clientY = event.clientY;
        corpusDrag.inside = true;
        updateCorpusDropMarker();
        if (event.dataTransfer) event.dataTransfer.dropEffect = corpusDrag.slot === null ? "none" : "move";
        runCorpusDragAutoScroll();
      },
      dragLeave(event: DragEvent) {
        if (corpusDrag && !(event.relatedTarget instanceof Node && dom.itemList.contains(event.relatedTarget))) {
          corpusDrag.inside = false;
          shell.editor.view.marker = null;
        }
      },
      drop(event: DragEvent) {
        if (!corpusDrag) {
          return;
        }
        event.preventDefault();
        const { itemId, slot } = corpusDrag;
        finishCorpusDrag();
        if (slot !== null) {
          dropCorpusItem(itemId, slot);
        }
      },
      save: saveCorpus, select: (id: string) => selectCorpusItem(id),
      create: () => startNewCorpusDraft(),
      syntax: () => appInfoDialog(t("corpusSyntaxTitle"), { topic: "corpus" }),
      remove: () => deleteCorpusItem(corpusDraftState?.item),
      copy: () => corpusDraftState && copyCorpusExpex(corpusDraftState.item),
      unlink: unlinkCorpusDefinition,
      openEntry: (id: string) => shell.navigateToEntryFromReport(id),
      itemMenu(id: string, event: MouseEvent) {
        if (event.currentTarget instanceof HTMLElement) openCorpusItemMenu(id, event, event.currentTarget);
      },
      groupMenu(name: string, event: MouseEvent) {
        const control = event.currentTarget;
        if (!(control instanceof HTMLElement)) return;
        if (event.type === "contextmenu") {
          openCorpusGroupMenu(name, event, control.querySelector("[data-corpus-group-menu]"));
        } else {
          const rect = control.getBoundingClientRect();
          openCorpusGroupMenu(name, { clientX: rect.left, clientY: rect.bottom + 4 }, control);
        }
      },
      refreshEditorLocale: refreshCorpusEditorLocale,
      cancelScheduledSave: () => corpusDraftState?.queue.cancelTimer(),
      forgetViewState(dictionaryId: string) {
        const owner = corpusListState?.instance;
        if (owner?.id === dictionaryId) corpusViewStates.delete(owner);
        if (corpusDraftState?.dictionaryId === dictionaryId) {
          corpusDraftState.queue.cancelTimer();
          corpusDraftState = null;
          shell.editor.close();
        }
        if (corpusListState?.dictionaryId === dictionaryId) {
          cancelPendingSearch();
          corpusListState.dispose();
          corpusListState = null;
        }
      },
    },
  } satisfies PageDescriptor;
}
