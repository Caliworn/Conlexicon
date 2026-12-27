// The "Morphology Tables" page: one shared draft of the morphology module per dictionary, shown
// in a structure view (slots, rules, inheritance, assignment trial) and a tables view (rows,
// columns, cells, word-form trial). The controller owns transitions, persistence and keyboard/drag
// operations. Vue owns both layouts, the preview, the confirmation and the input nodes.
import { isCompositionKey } from "../core/dom.ts";
import { FilterActions } from "../components/filter-actions.ts";
import { aText, t } from "../core/i18n.ts";
import { appOverlays } from "../core/overlays.ts";
import { appConfirm, hideSideDrawer, showSideDrawer, showToast } from "../core/dialogs.ts";
import { showApiErrorToast } from "../core/api.ts";
import { showContextMenu } from "../core/context-menu.ts";
import * as draftModel from "../../lib/morphology-draft-model.mts";
import * as morphologyModel from "../../lib/morphology-model.mts";
import * as searchNormalizationModel from "../../lib/search-normalization-model.mts";

import type { Dictionary, PageDescriptor, View } from "../core/page-registry.ts";
import type { DictionaryInstance } from "../workspace/entry-writes.ts";
import type { Dictionaries } from "../workspace/dictionaries.ts";
import type { createAnalysisQueries, AnalysisResult } from "../workspace/analysis-api.ts";
import type { openTemplateSave, Removal, TemplateSave } from "../workspace/template-save.ts";
import type { previewAssignment } from "../workspace/config-api.ts";
import type { EntryReads } from "../workspace/entry-reads.ts";
import type { MenuAction } from "../core/context-menu.ts";
import type { FilterAction } from "../components/filter-actions.ts";
import type { EntryDetail, EntrySummary } from "../../lib/api-contract.mts";
import type { Morphology, MorphologyFunctions, MorphologyAxisItem, MorphologyShape, CellCoordinate } from "../../lib/morphology-model.mts";
import type { DraftSlot, DraftTable, MorphologyAxis, MorphologyDraft } from "../../lib/morphology-draft-model.mts";
import { TemplateDrag, type TemplateMove } from "../components/template-drag.ts";
import { isPlainRecord } from "../../lib/plain-record.mts";

type Queries = ReturnType<typeof createAnalysisQueries>;
type MorphologyReport = Extract<AnalysisResult, { kind: "morphology" }>;
type Counts = { status: "loading" | "error" } | { status: "ready"; response: MorphologyReport; counts: Map<string, number> };
type FormFocus = { key: string; start?: number | null; end?: number | null };
type Pane = "properties" | "trial";
type TrialEntry = Pick<EntrySummary, "id" | "lemma">;
type AxisTarget = { kind: MorphologyAxis; itemId: string };
type CellTarget = { kind: "cell" } & CellCoordinate;
export type PickTarget = (AxisTarget & { cursor: { itemId: string } }) | (CellTarget & { cursor: CellCoordinate });

export interface AssignmentTrial {
  mode: "tags" | "entry";
  tagsText: string;
  entryQuery: string;
  selection: { id: string; generation: number } | null;
  entryStatus: "idle" | "loading" | "error" | "ready";
  entry: EntryDetail | null;
  contextKey: string;
  detailsOpen?: boolean;
}

export interface TemplateProblems {
  cycles: ReturnType<typeof draftModel.referenceCycles>;
  ruleErrors: ReturnType<typeof draftModel.ruleRowErrors>;
  cellErrors: Array<CellCoordinate & { tableId: string; message: string }>;
}

export interface Impact {
  key: string;
  open: boolean;
  status: "idle" | "pending" | "loading" | "ready" | "rule_error" | "error";
  result: (Awaited<ReturnType<typeof previewAssignment>> & { key: string }) | null;
  timer: number;
  controller: AbortController | null;
}

type Edit =
  | { error: draftModel.DraftOperationError }
  | ({ error?: undefined; morphology: MorphologyDraft; cellEdits?: draftModel.CellEdits; undo?: draftModel.DraftUndo | null }
     & { lineage?: draftModel.AxisLineage; family?: readonly string[] });

export interface TemplateSession {
  readonly owner: DictionaryInstance;
  readonly save: TemplateSave;
  view: "tables" | "structure";
  selectedTableId: string;
  draft: MorphologyDraft;
  saved: Morphology;
  lineage: draftModel.AxisLineage;
  trial: AssignmentTrial;
  formTrial: { lemma: string; autoFilled: boolean };
  impact: Impact;
  drawer: { pane: Pane; returnFocus: string } | null;
  pick: PickTarget | null;
  parentPickerTableId: string;
  pendingFocus?: string;
  undo: { message: string; record: draftModel.DraftUndo } | null;
}

export interface TemplateInputs {
  problems: TemplateProblems;
  counts: Counts;
  usage: Map<string, number> | null;
  serialize(tags: string[]): string;
}

interface Elements { panel: HTMLElement; header: HTMLElement; tools: HTMLElement }
interface Surface {
  elements(): Elements;
  resetRules(page: TemplateSession): void;
  commitRules(page: TemplateSession): void;
  removeRule(page: TemplateSession, index: number): void;
  clear(): void;
  title(table: { title: string }): string;
  status(page: TemplateSession): void;
  drawer(page: TemplateSession, compact: boolean): void;
  publish(page: TemplateSession, inputs: TemplateInputs): void;
  confirmRemoval(page: TemplateSession, info: Removal, cleared: number): Promise<{ confirmed: boolean; entryId?: string }>;
  menuPosition(event: MouseEvent | null, anchor: HTMLElement): { clientX: number; clientY: number };
  isMenuKey(event: KeyboardEvent): boolean;
}

interface Shell {
  tables: Surface;
  openTemplateSave: typeof openTemplateSave;
  previewAssignment: typeof previewAssignment;
  activeDictionary(): Dictionary | null;
  activeDictionaryInstance(): DictionaryInstance | undefined;
  moduleSaved: Dictionaries["moduleSaved"];
  afterUpdate(task: () => void): void;
  details: Pick<EntryReads, "loadDetail" | "detailGeneration">;
  activeView(): View;
  showView(view: View): Promise<unknown>;
  confirmUnsavedChanges(message: string, actions: { save(): Promise<boolean>; discard(): Promise<boolean> }): Promise<boolean>;
  activateFilter(action: FilterAction): Promise<boolean>;
  navigateToEntryFromReport(id: string): Promise<unknown>;
  analysisQueryStateFor: Queries["state"];
  loadAnalysisQuery: Queries["load"];
  loadedTagUsageRows(dictionary: Dictionary): { tag: string; entryCount: number }[] | null;
  startTagUsageCheck(dictionary: Dictionary): void;
  mobileShellMode(): boolean;
  measureStickyViewHeader(header: HTMLElement): void;
  measureStickySidebarHeights(slot: HTMLElement, offset: number, options: { minBottomGap: number }): { height: number; restingHeight: number };
  serializeTagList(tags: string[]): string;
}

export default function createMorphologyTemplatePage() {
  let shell: Shell;
  let dom: Elements;
  const morphologyPageStates = new Map<string, TemplateSession>();
  const drag = TemplateDrag.create(morphologyCommitDrop);
  let morphologyLayoutObserver: ResizeObserver | null;
  let morphologyCompactTrial: MediaQueryList;

  // ---- State ----------------------------------------------------------------------------------

  function newMorphologyPageState(dictionary: Dictionary, owner: DictionaryInstance) {
    const page: TemplateSession = {
      get save() { return save; },
      owner,
      view: "structure",
      selectedTableId: "",
      trial: { mode: "tags", tagsText: "", entryQuery: "", selection: null, entry: null, entryStatus: "idle", contextKey: "merged" },
      formTrial: { lemma: "", autoFilled: false },
      impact: newMorphologyImpactState(),
      drawer: null,
      pick: null,
      ...morphologyPageBase(dictionary),
    };
    const save = bindTemplateSave(page);
    return page;
  }

  // The workspace replaces a module on commit. Preserve that read-only
  // snapshot by identity and edit a separate copy.
  function morphologyPageBase(dictionary: Dictionary) {
    const saved = dictionary.morphology;
    return {
      saved,
      draft: structuredClone(saved),
      lineage: new Map<string, Map<string, string>>(),
      parentPickerTableId: "",
      undo: null,
    };
  }

  // The draft survives leaving and returning; it follows the saved module while it has no edits.
  function morphologyPageState(dictionary = shell.activeDictionary()) {
    const owner = shell.activeDictionaryInstance();
    if (!dictionary || owner?.id !== dictionary.id) throw new Error("Missing active morphology dictionary");
    let page = morphologyPageStates.get(dictionary.id);
    if (!page || page.owner !== owner) {
      if (page) cancelMorphologyImpact(page);
      page = newMorphologyPageState(dictionary, owner);
      morphologyPageStates.set(dictionary.id, page);
    } else if (page.saved !== dictionary.morphology && !page.save.dirty()) {
      shell.tables.resetRules(page);
      Object.assign(page, morphologyPageBase(dictionary));
    }
    if (page.selectedTableId && !draftModel.findTable(page.draft, page.selectedTableId)) {
      page.selectedTableId = "";
    }
    return page;
  }

  function morphologyTemplatesAreDirty(dictionary = shell.activeDictionary()) {
    const page = dictionary && morphologyPageStates.get(dictionary.id);
    return Boolean(page && page.save.dirty());
  }

  function discardMorphologyDraft() {
    const dictionary = shell.activeDictionary();
    const page = attachedPage;
    if (!page || !dictionary || page.owner !== shell.activeDictionaryInstance()) return;
    shell.tables.resetRules(page);
    Object.assign(page, morphologyPageBase(dictionary), { pick: null });
    cancelMorphologyImpact(page);
  }

  // Leaving the page clears the undo record once any unsaved check has passed.
  async function confirmLeaveMorphologyTemplates() {
    const page = attachedPage;
    if (!page) return true;
    if (!await page.save.leave() || attachedPage !== page || page.owner !== shell.activeDictionaryInstance()) return false;
    drag.finish();
    if (page.trial.entryStatus === "loading") resetMorphologyTrialEntry(page);
    cancelMorphologyImpact(page);
    page.undo = null;
    page.pick = null;
    page.parentPickerTableId = "";
    page.drawer = null;
    releaseTemplateLayout();
    return true;
  }

  // ---- Derived data ---------------------------------------------------------------------------

  function morphologyRuleTextError(sourceText: string, functions: MorphologyFunctions) {
    const model = morphologyModel;
    for (const reference of model.extractMorphologyReferences(sourceText)) {
      if (reference.unterminated) return aText("缺少 }", "Missing }");
      const body = reference.body.trim();
      if (!body || body.toLowerCase() === "lemma") continue;
      for (const part of body.split(",")) {
        const parsed = model.parseMorphologyReplacement(part);
        if (!parsed.valid) return `{${body}}：${parsed.reason}`;
      }
    }
    for (const call of model.extractMorphologyFunctionCalls(sourceText)) {
      if (call.invalidOffset) return aText(`${call.name} 的位置必须是正整数`, `${call.name} offset must be a positive integer`);
      if (call.name === "left" || call.name === "right") continue;
      const configured = functions[call.name] || [];
      if (!configured.length) return aText(`${call.name} 还没有配置识别对象`, `${call.name} has no recognition objects`);
      const invalid = call.options.filter((option) => !configured.includes(option));
      if (invalid.length) return aText(`${call.name}(${invalid.join(", ")}) 不在识别对象中`, `${call.name}(${invalid.join(", ")}) is not configured`);
    }
    return "";
  }

  // Everything that blocks saving, located by table, rule row or cell.
  function morphologyDraftProblems(page: TemplateSession): TemplateProblems {
    const functions = page.draft.functions;
    const cellErrors: TemplateProblems["cellErrors"] = [];
    draftModel.allTables(page.draft).forEach((table) => table.cells.forEach((cell) => {
      if (cell.kind !== "rule") return;
      const message = morphologyRuleTextError(cell.sourceText, functions);
      if (message) cellErrors.push({ tableId: table.id, rowId: cell.rowId, columnId: cell.columnId, message });
    }));
    return {
      ruleErrors: draftModel.ruleRowErrors(page.draft),
      cycles: draftModel.referenceCycles(page.draft),
      cellErrors,
    };
  }

  function morphologyTableLabel(morphology: Morphology, tableId: string) {
    const table = draftModel.findTable(morphology, tableId);
    return table ? shell.tables.title(table) : tableId;
  }

  function morphologySummaryCounts(dictionary: Dictionary): Counts {
    const queryState = shell.analysisQueryStateFor("morphology", dictionary);
    if (queryState.status === "idle") void shell.loadAnalysisQuery("morphology", dictionary);
    if (queryState.status !== "ready" || queryState.response?.kind !== "morphology") return { status: queryState.status === "error" ? "error" : "loading" };
    return {
      status: "ready",
      response: queryState.response,
      counts: new Map(queryState.response.summary.tables.map((row) => [row.tableId, row.assignedEntryCount])),
    };
  }

  function morphologyTagUsage(dictionary: Dictionary) {
    shell.startTagUsageCheck(dictionary);
    const rows = shell.loadedTagUsageRows(dictionary);
    if (!rows) return null;
    const normalize = searchNormalizationModel.normalizeStructuralKey;
    return new Map(rows.map((row) => [normalize(row.tag), row.entryCount]));
  }

  // Session changes publish a snapshot. Measurements and focus need the patched
  // controls, and lose permission if the user has left, switched or edited again.
  let layoutRequest = 0;
  let attachedPage: TemplateSession | null = null;

  function afterPageUpdate(page: TemplateSession, task: () => void) {
    const instance = shell.activeDictionaryInstance();
    const ticket = layoutRequest;
    shell.afterUpdate(() => {
      if (ticket === layoutRequest && shell.activeDictionaryInstance() === instance
          && shell.activeView() === "morphology-tables" && attachedPage === page) task();
    });
  }

  function releaseTemplateLayout() {
    layoutRequest++;
    const drawer = dom.panel?.querySelector<HTMLDialogElement>(".morphology-drawer[open]");
    if (drawer) hideSideDrawer(drawer);
    morphologyLayoutObserver?.disconnect();
    morphologyLayoutObserver = null;
    attachedPage = null;
    shell.tables.clear();
  }

  function renderMorphologyTemplatePage(dictionary = shell.activeDictionary()) {
    if (shell.activeView() !== "morphology-tables") return;
    if (!dictionary) return releaseTemplateLayout();
    const { panel } = dom;
    const page = morphologyPageState(dictionary);
    if (attachedPage && attachedPage !== page) releaseTemplateLayout();
    attachedPage = page;
    layoutRequest++;
    if (page.view === "tables" && !page.selectedTableId) page.selectedTableId = page.draft.slots[0]?.tables[0]?.id || "";
    const focus = morphologyFocusSnapshot(panel);
    const drawer = panel.querySelector<HTMLDialogElement>(".morphology-drawer[open]");
    if (page.view !== "structure" || shouldDock(drawer)) page.drawer = null;
    if (drawer && !page.drawer) hideSideDrawer(drawer);
    drag.finish();
    renderMorphologyTemplateDerived(dictionary);
    afterPageUpdate(page, () => {
      const current = panel.querySelector<HTMLDialogElement>(".morphology-drawer");
      if (page.drawer && current && !current.open) showSideDrawer(current);
      observeMorphologyLayout();
      if (page.pendingFocus || (focus && document.activeElement === document.body)) morphologyRestoreFocus(panel, focus);
    });
  }

  function renderMorphologyTemplateDerived(dictionary = shell.activeDictionary()) {
    if (!dictionary || shell.activeView() !== "morphology-tables" || dictionary !== shell.activeDictionary()) return;
    const page = morphologyPageState(dictionary);
    if (page !== attachedPage) return;
    const { selection } = page.trial;
    if (selection && selection.generation !== shell.details.detailGeneration(dictionary.id)) {
      void loadTrialEntry(page, selection.id);
    }
    const problems = morphologyDraftProblems(page);
    syncMorphologyImpact(page, dictionary, problems);
    shell.tables.status(page);
    shell.tables.drawer(page, morphologyCompactTrial.matches);
    const structure = page.view === "structure";
    shell.tables.publish(page, {
      problems,
      counts: structure ? morphologySummaryCounts(dictionary) : { status: "loading" },
      usage: structure ? morphologyTagUsage(dictionary) : null,
      serialize: shell.serializeTagList,
    });
    drag.invalidate();
  }

  function observeMorphologyLayout() {
    const panel = dom.panel;
    const header = dom.header;
    const workspace = panel.closest<HTMLElement>(".workspace");
    if (!workspace) return;
    const update = () => {
      if (shell.activeView() !== "morphology-tables" || panel.hidden) return;
      // The rail and table list stick below the header, so measure it before sizing them.
      shell.measureStickyViewHeader(header);
      panel.style.setProperty("--morphology-workspace-height", shell.mobileShellMode() ? `${workspace.clientHeight}px` : "100dvh");
      updateMorphologyTableListHeight();
      dockMorphologyDrawer();
    };
    if (morphologyLayoutObserver) return update();
    morphologyLayoutObserver = new ResizeObserver(update);
    morphologyLayoutObserver.observe(header);
    morphologyLayoutObserver.observe(workspace);
    update();
  }

  function updateMorphologyTableListHeight() {
    const slot = dom.panel.querySelector<HTMLElement>(".morphology-table-list-slot");
    if (!slot?.getClientRects().length) return;
    const list = slot.querySelector(".morphology-table-list");
    if (!list) return;
    const stickyOffset = Number.parseFloat(getComputedStyle(list).insetBlockStart);
    const { height, restingHeight } = shell.measureStickySidebarHeights(slot, stickyOffset, { minBottomGap: 12 });
    slot.style.setProperty("--morphology-table-list-height", `${height}px`);
    slot.style.setProperty("--morphology-table-list-slot-min-height", `${restingHeight}px`);
  }

  function morphologyFocusSnapshot(panel: HTMLElement): FormFocus | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !(panel.contains(active) || dom.tools.contains(active)) || !active.dataset.mtpFocus) return null;
    const key = active.dataset.mtpFocus;
    return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
      ? { key, start: active.selectionStart, end: active.selectionEnd } : { key };
  }

  function morphologyRestoreFocus(panel: HTMLElement, snapshot: FormFocus | null, { preventScroll = false } = {}) {
    const page = morphologyPageState();
    const key = page.pendingFocus || snapshot?.key;
    page.pendingFocus = "";
    if (!key) return;
    const target = panel.querySelector<HTMLElement>(`[data-mtp-focus="${CSS.escape(key)}"]`)
      || document.querySelector<HTMLElement>(`[data-mtp-focus="${CSS.escape(key)}"]`);
    const layer = appOverlays.top();
    if (!target || (layer && !layer.element.contains(target))) return;
    target.focus({ preventScroll });
    if (snapshot && snapshot.key === key && typeof snapshot.start === "number" && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
      target.setSelectionRange(snapshot.start, snapshot.end ?? snapshot.start);
    }
  }

  function morphologyFocusAfterRender(key: string) {
    morphologyPageState().pendingFocus = key;
  }

  function showMorphologyDrawer(page: TemplateSession) {
    shell.tables.drawer(page, morphologyCompactTrial.matches);
    afterPageUpdate(page, () => {
      const dialog = dom.panel.querySelector<HTMLDialogElement>(".morphology-drawer");
      if (page.drawer && dialog && !dialog.open) showSideDrawer(dialog);
    });
  }

  function shouldDock(drawer: HTMLDialogElement | null) {
    return !drawer?.hasAttribute("data-composing") && !morphologyStructureIsNarrow();
  }

  function dockMorphologyDrawer() {
    if (!attachedPage?.drawer) return;
    const drawer = dom.panel.querySelector<HTMLDialogElement>(".morphology-drawer[open]");
    if (drawer && shouldDock(drawer)) closeMorphologyDrawer({ docked: true });
  }

  function closeMorphologyDrawer({ docked = false } = {}) {
    const page = attachedPage;
    if (!page?.drawer) return;
    const { pane, returnFocus } = page.drawer;
    const drawer = dom.panel.querySelector<HTMLDialogElement>(".morphology-drawer[open]");
    const focus = morphologyFocusSnapshot(dom.panel);
    page.drawer = null;
    if (drawer) hideSideDrawer(drawer);
    shell.tables.drawer(page, morphologyCompactTrial.matches);
    afterPageUpdate(page, () => {
      if (docked) {
        const firstField = pane === "properties" ? "prop-title" : `trial-${page.trial.mode}`;
        morphologyRestoreFocus(dom.panel, focus && !focus.key.startsWith("close:") ? focus : { key: firstField });
      } else {
        morphologyRestoreFocus(dom.panel, { key: returnFocus }, { preventScroll: true });
      }
    });
  }

  // ---- Draft changes -----------------------------------------------------------------------------

  // `select` names a table the change created. It is selected only once the new draft is in place:
  // reading the page state earlier would drop a selection the old draft does not contain.
  function morphologyApply(result: Edit, { undoMessage = "", rerender = true, focus = "", select = "" } = {}) {
    const page = morphologyPageState();
    if (result.error) {
      morphologyReportOperationError(page, result.error);
      return false;
    }
    page.draft = result.morphology;
    if (result.lineage) {
      page.lineage = result.lineage;
      if (result.family && page.undo && !draftModel.undoSurvivesCoordinateChange(page.undo.record, result.family)) page.undo = null;
    }
    if (select) {
      page.selectedTableId = select;
      if (page.view === "structure" && morphologyStructureIsNarrow()) {
        page.drawer = { pane: "properties", returnFocus: `card:${select}` };
      }
    }
    if (result.undo) {
      page.undo = { record: result.undo, message: undoMessage };
    } else if (page.undo && result.cellEdits) {
      page.undo.record = draftModel.undoAfterCellEdits(page.undo.record, result.cellEdits);
    }
    if (focus) morphologyFocusAfterRender(focus);
    if (rerender) renderMorphologyTemplatePage();
    else renderMorphologyTemplateDerived();
    if (select) afterPageUpdate(page, () => {
      dom.panel.querySelector(`.morphology-table-card[data-table-id="${CSS.escape(select)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
    return true;
  }

  function morphologyCreateTable(slotId: string | null = null) {
    const page = morphologyPageState();
    const afterSlotId = !slotId && page.selectedTableId
      ? draftModel.locateTable(page.draft, page.selectedTableId)?.slot.id
      : null;
    const result = draftModel.createTable(page.draft, { slotId, afterSlotId });
    morphologyApply(result, { focus: "prop-title", select: result.tableId });
  }

  function morphologyReportOperationError(page: TemplateSession, error: draftModel.DraftOperationError) {
    if (error.kind === "cycle") {
      const shape = error.shape || draftModel.rootTable(page.draft, error.tableId);
      showToast(aText(
        `会在“${morphologyTableLabel(page.draft, error.tableId)}”的 ${morphologyModel.morphologyCellLabel(shape, error.rowId, error.columnId)} 形成引用循环，未修改。`,
        `This would create a reference loop at ${morphologyModel.morphologyCellLabel(shape, error.rowId, error.columnId)} in “${morphologyTableLabel(page.draft, error.tableId)}”; nothing changed.`,
      ));
    } else if (error.kind === "has_children") {
      showToast(aText(`先解除 ${error.childTableIds.length} 张子表的继承`, `Detach its ${error.childTableIds.length} child tables first`));
    }
  }

  function morphologySelectTable(tableId: string, { view, focus, openDrawer = false }: {
    view?: TemplateSession["view"]; focus?: string; openDrawer?: boolean;
  } = {}) {
    const page = morphologyPageState();
    page.selectedTableId = tableId;
    page.pick = null;
    page.parentPickerTableId = "";
    if (view) page.view = view;
    if (page.view === "structure" && openDrawer && morphologyStructureIsNarrow()) {
      page.drawer = { pane: "properties", returnFocus: `card:${tableId}` };
    }
    // An opened drawer takes the focus unless the caller names a field inside it.
    const focusKey = page.view === "structure" && page.drawer?.pane === "properties" && (!focus || focus.startsWith("card:"))
      ? "prop-title" : focus;
    if (focusKey) morphologyFocusAfterRender(focusKey);
    renderMorphologyTemplatePage();
  }

  function morphologyStructureIsNarrow() {
    return dom.panel.getBoundingClientRect().width < 760;
  }

  function morphologyAxisName(axis: MorphologyAxis, item: MorphologyAxisItem, shape: MorphologyShape) {
    const index = shape[axis].findIndex(({ id }) => id === item.id);
    return item.label || String(index >= 0 ? index + 1 : "");
  }

  function morphologyRemoveAxis(table: DraftTable, axis: MorphologyAxis, itemId: string) {
    const page = morphologyPageState();
    const shape = draftModel.rootTable(page.draft, table.id);
    const index = shape[axis].findIndex(({ id }) => id === itemId);
    const item = shape[axis][index];
    const result = draftModel.removeAxisItem(page.draft, shape.id, axis, itemId);
    if (result.error) return morphologyReportOperationError(page, result.error);
    const name = morphologyAxisName(axis, item, shape);
    const parts = [axis === "rows" ? aText(`已删除“${name}”行`, `Deleted row “${name}”`) : aText(`已删除“${name}”列`, `Deleted column “${name}”`)];
    if (result.clearedRootReferenceCount) parts.push(aText(`另有 ${result.clearedRootReferenceCount} 格的引用变回未填写`, `${result.clearedRootReferenceCount} referring cells are now unfilled`));
    if (result.clearedChildReferenceCount) parts.push(aText(`${result.clearedChildReferenceCount} 格子表引用恢复继承`, `${result.clearedChildReferenceCount} child cells inherit again`));
    const neighbour = shape[axis][index + 1] || shape[axis][index - 1];
    morphologyApply(result, {
      undoMessage: parts.join(aText("，", "; ")),
      focus: table.inheritsFrom ? "" : `axis:${axis}:${neighbour.id}`,
    });
  }

  function morphologyDeleteTable(tableId: string) {
    const page = morphologyPageState();
    const location = draftModel.locateTable(page.draft, tableId);
    if (!location) return;
    const { table } = location;
    const result = draftModel.deleteTable(page.draft, tableId);
    if (result.error) {
      morphologyReportOperationError(page, result.error);
      return;
    }
    const neighbour = location.slot.tables[location.index + 1] || location.slot.tables[location.index - 1]
      || page.draft.slots[location.slotIndex + 1]?.tables[0] || page.draft.slots[location.slotIndex - 1]?.tables[0];
    page.selectedTableId = neighbour?.id || "";
    morphologyApply(result, {
      undoMessage: aText(`已删除表格“${shell.tables.title(table)}”`, `Deleted table “${shell.tables.title(table)}”`),
      focus: neighbour ? (page.view === "structure" ? `card:${neighbour.id}` : "table-title") : "new-table",
    });
  }

  function morphologyUndo() {
    const page = morphologyPageState();
    if (!page.undo) return;
    const result = draftModel.applyUndo(page.draft, page.undo.record);
    if ("invalid" in result && result.invalid) {
      page.undo = null;
      showToast(aText("这次操作已无法撤销", "This change can no longer be undone"));
      renderMorphologyTemplateDerived();
      return;
    }
    if (result.error) {
      morphologyReportOperationError(page, result.error);
      return;
    }
    page.draft = result.morphology;
    page.undo = null;
    if (result.focusTableId) page.selectedTableId = result.focusTableId;
    if (result.focusAxis) morphologyFocusAfterRender(`axis:${result.focusAxis.axis}:${result.focusAxis.itemId}`);
    else if (result.focusTableId) morphologyFocusAfterRender(page.view === "structure" ? `card:${result.focusTableId}` : "table-title");
    renderMorphologyTemplatePage();
  }

  function morphologyDetach(tableId: string) {
    const page = morphologyPageState();
    const result = draftModel.detachTable(page.draft, tableId, page.lineage);
    morphologyApply(result, { focus: page.view === "structure" ? `card:${tableId}` : "table-title" });
  }

  // ---- Menus -------------------------------------------------------------------------------------

  function morphologyMoveSlotBy(slotId: string, delta: number) {
    const page = morphologyPageState();
    const index = page.draft.slots.findIndex(({ id }) => id === slotId);
    if (index + delta < 0 || index + delta >= page.draft.slots.length) return;
    morphologyApply(draftModel.moveSlot(page.draft, slotId, index + delta), { focus: `slot-handle:${slotId}` });
  }

  function morphologyMoveTableBy(tableId: string, delta: number) {
    const page = morphologyPageState();
    const location = draftModel.locateTable(page.draft, tableId);
    if (!location) return;
    const { slot, index } = location;
    if (index + delta < 0 || index + delta >= slot.tables.length) return;
    morphologyApply(draftModel.moveTableInSlot(page.draft, tableId, index + delta), { focus: `card:${tableId}` });
  }

  function openMorphologySlotMenu(slot: HTMLElement, event: MouseEvent | null) {
    const page = morphologyPageState();
    const { slotId } = slot.dataset;
    const handle = slot.querySelector<HTMLElement>('[data-mtp-drag="slot"]');
    if (!handle || !slotId) return;
    const index = page.draft.slots.findIndex(({ id }) => id === slotId);
    showContextMenu(shell.tables.menuPosition(event, handle), aText("槽位操作", "Slot actions"), [
      { key: "new-table", label: aText("在此槽位新建表格", "New table in this slot"), handler: () => morphologyCreateTable(slotId) },
      { key: "up", label: `${aText("上移", "Move up")}  Alt+↑`, separatorBefore: true, disabledReason: index === 0 ? aText("已在最上面", "Already first") : "", handler: () => morphologyMoveSlotBy(slotId, -1) },
      { key: "down", label: `${aText("下移", "Move down")}  Alt+↓`, disabledReason: index === page.draft.slots.length - 1 ? aText("已在最下面", "Already last") : "", handler: () => morphologyMoveSlotBy(slotId, 1) },
    ], { returnFocus: handle });
  }

  function openMorphologyCardMenu(card: HTMLElement, event: MouseEvent | null) {
    const page = morphologyPageState();
    const tableId = card.dataset.tableId;
    if (!tableId) return;
    const location = draftModel.locateTable(page.draft, tableId);
    if (!location) return;
    const { table, slot, index } = location;
    const children = draftModel.childTableIds(page.draft, tableId);
    const otherSlots = page.draft.slots.filter(({ id }) => id !== slot.id);
    const actions: MenuAction[] = [
      { key: "back", label: `${aText("前移", "Move back")}  Alt+←`, disabledReason: index === 0 ? aText("已在槽位最前", "Already first in the slot") : "", handler: () => morphologyMoveTableBy(tableId, -1) },
      { key: "forward", label: `${aText("后移", "Move forward")}  Alt+→`, disabledReason: index === slot.tables.length - 1 ? aText("已在槽位最后", "Already last in the slot") : "", handler: () => morphologyMoveTableBy(tableId, 1) },
      {
        key: "move-to-slot",
        label: aText("移到槽位…", "Move to slot…"),
        separatorBefore: true,
        disabledReason: otherSlots.length ? "" : aText("没有其他槽位", "There is no other slot"),
        handler: () => openMorphologySlotPicker(card, tableId, otherSlots),
      },
    ];
    if (slot.tables.length > 1) {
      actions.push({
        key: "extract",
        label: aText("移出为独立槽位", "Move into its own slot"),
        handler: () => morphologyApply(draftModel.extractTableToOwnSlot(page.draft, tableId), { focus: `card:${tableId}` }),
      });
    }
    actions.push({
      key: "child",
      label: aText("新建继承此表的子表", "New child table inheriting from this"),
      separatorBefore: true,
      handler: () => {
        const result = draftModel.createChildTable(page.draft, tableId);
        morphologyApply(result, { focus: "prop-title", select: result.tableId });
      },
    });
    actions.push({
      key: "create-parent",
      label: aText("新建父表", "New parent table"),
      handler: () => {
        const result = draftModel.createParentTable(page.draft, tableId);
        if (page.undo) page.undo.record = draftModel.undoAfterCreateParent(page.undo.record, tableId, result.tableId);
        morphologyApply(result, { focus: "prop-title", select: result.tableId });
      },
    });
    actions.push({
      key: "parent",
      label: aText("设置父表…", "Set parent…"),
      handler: () => openMorphologyParentPicker(tableId),
    });
    if (table.inheritsFrom) {
      actions.push({
        key: "detach",
        label: aText("解除继承", "Detach from parent"),
        handler: () => morphologyDetach(tableId),
      });
    }
    actions.push({
      key: "cells",
      label: aText("编辑格", "Edit cells"),
      handler: () => morphologySelectTable(tableId, { view: "tables", focus: "table-title" }),
    });
    actions.push({
      key: "delete",
      label: aText("删除表格", "Delete table"),
      danger: true,
      disabledReason: children.length ? aText(`先解除 ${children.length} 张子表的继承`, `Detach its ${children.length} child tables first`) : "",
      handler: () => morphologyDeleteTable(tableId),
    });
    showContextMenu(shell.tables.menuPosition(event, card), aText("表格操作", "Table actions"), actions, { returnFocus: card });
  }

  function openMorphologySlotPicker(card: HTMLElement, tableId: string, slots: DraftSlot[]) {
    const page = morphologyPageState();
    showContextMenu(shell.tables.menuPosition(null, card), aText("移到槽位", "Move to slot"), slots.map((slot) => {
      const index = page.draft.slots.indexOf(slot);
      const names = slot.tables.map((table) => shell.tables.title(table)).join(aText("、", ", "));
      return {
        key: slot.id,
        label: `${slot.name || aText(`槽位 ${index + 1}`, `Slot ${index + 1}`)}（${names}）`,
        handler: () => morphologyApply(draftModel.moveTableToSlot(page.draft, tableId, slot.id), { focus: `card:${tableId}` }),
      };
    }), { returnFocus: card });
  }

  function openMorphologyParentPicker(tableId: string) {
    const page = morphologyPageState();
    page.selectedTableId = tableId;
    page.parentPickerTableId = tableId;
    page.drawer = null;
    morphologyFocusAfterRender("parent-picker-cancel");
    renderMorphologyTemplatePage();
  }

  function closeMorphologyParentPicker() {
    const page = morphologyPageState();
    const tableId = page.parentPickerTableId;
    page.parentPickerTableId = "";
    morphologyFocusAfterRender(`card:${tableId}`);
    renderMorphologyTemplatePage();
  }

  async function morphologyChooseParent(parentId: string, choice: draftModel.ParentChoice) {
    const page = morphologyPageState();
    const tableId = page.parentPickerTableId;
    const restoreChoiceFocus = () => {
      if (page.parentPickerTableId === tableId) {
        morphologyRestoreFocus(dom.panel, { key: `parent-choice:${parentId}` }, { preventScroll: true });
      }
    };
    if (choice !== "same-chain" && choice !== "cross-chain") return;
    if (choice === "cross-chain") {
      const draft = page.draft;
      const source = morphologyTableLabel(draft, tableId);
      const target = morphologyTableLabel(draft, parentId);
      const accepted = await appConfirm(aText(
        `“${source}”及其后代将采用“${target}”所在继承链的表头。行列按当前顺序对应，模板格和逐词覆写随坐标迁移。沿用父表的格会改用新父表的内容。`,
        `“${source}” and its descendants will use the headers from “${target}”’s chain. Cells and entry overrides move by the current row and column positions. Inherited cells will use the new parent’s contents.`,
      ), { title: aText("跨链设置父表", "Set a parent from another chain"), confirmText: aText("设置父表", "Set parent") });
      if (attachedPage !== page || page.owner !== shell.activeDictionaryInstance()) return;
      if (!accepted || page.draft !== draft || page.parentPickerTableId !== tableId) {
        restoreChoiceFocus();
        return;
      }
    }
    const result = draftModel.changeParent(page.draft, tableId, parentId, page.lineage);
    if (result.error) {
      morphologyReportOperationError(page, result.error);
      restoreChoiceFocus();
      return;
    }
    page.parentPickerTableId = "";
    morphologyApply(result, { focus: `card:${tableId}` });
  }

  function openMorphologyAxisMenu(header: HTMLElement, event: MouseEvent | null) {
    const page = morphologyPageState();
    const table = draftModel.findTable(page.draft, page.selectedTableId);
    if (!table) return;
    const shape = draftModel.rootTable(page.draft, table.id);
    const { axis, itemId } = header.dataset;
    if (!itemId || (axis !== "rows" && axis !== "columns")) return;
    const rows = axis === "rows";
    const index = shape[axis].findIndex(({ id }) => id === itemId);
    const item = shape[axis][index];
    const name = morphologyAxisName(axis, item, shape);
    const returnFocus = header.querySelector<HTMLElement>("[data-mtp-focus]");
    const fill = {
      key: "fill",
      label: rows ? aText("整行同…", "Whole row same as…") : aText("整列同…", "Whole column same as…"),
      separatorBefore: !table.inheritsFrom,
      disabledReason: shape[axis].length < 2 ? (rows ? aText("只有一行", "There is only one row") : aText("只有一列", "There is only one column")) : "",
      handler: () => morphologyStartPick({ kind: axis, itemId }),
    };
    if (table.inheritsFrom) {
      showContextMenu(shell.tables.menuPosition(event, header), name, [fill], { returnFocus });
      return;
    }
    const descendants = draftModel.descendantTableIds(page.draft, table.id).length - 1;
    const affects = descendants ? aText(`（会同时影响 ${descendants} 张子表）`, ` (also affects ${descendants} child tables)`) : "";
    const insert = (offset: number, label: string) => ({
      key: `insert-${offset}`,
      label: `${label}${affects}`,
      handler: () => {
        const result = draftModel.insertAxisItem(page.draft, table.id, axis, index + offset);
        morphologyApply(result, { focus: `axis:${axis}:${result.itemId}` });
      },
    });
    const move = (delta: number, label: string, keys: string) => ({
      key: `move-${delta}`,
      label: `${label}  ${keys}`,
      separatorBefore: delta < 0,
      disabledReason: index + delta < 0 || index + delta >= shape[axis].length ? aText("已在边上", "Already at the edge") : "",
      handler: () => morphologyApply(draftModel.moveAxisItem(page.draft, table.id, axis, itemId, index + delta), { focus: `axis:${axis}:${itemId}` }),
    });
    showContextMenu(shell.tables.menuPosition(event, header), name, [
      insert(0, rows ? aText("在上方插入行", "Insert row above") : aText("在左侧插入列", "Insert column left")),
      insert(1, rows ? aText("在下方插入行", "Insert row below") : aText("在右侧插入列", "Insert column right")),
      move(-1, rows ? aText("上移", "Move up") : aText("左移", "Move left"), rows ? "Alt+↑" : "Alt+←"),
      move(1, rows ? aText("下移", "Move down") : aText("右移", "Move right"), rows ? "Alt+↓" : "Alt+→"),
      fill,
      {
        key: "delete",
        label: `${rows ? aText("删除行", "Delete row") : aText("删除列", "Delete column")}${affects}`,
        danger: true,
        disabledReason: shape[axis].length === 1 ? (rows ? aText("表格至少要有一行", "A table needs at least one row") : aText("表格至少要有一列", "A table needs at least one column")) : "",
        handler: () => morphologyRemoveAxis(table, axis, itemId),
      },
    ], { returnFocus });
  }

  function openMorphologyCellMenu(cell: HTMLElement, event: MouseEvent | null) {
    const page = morphologyPageState();
    const table = draftModel.findTable(page.draft, page.selectedTableId);
    const { rowId, columnId } = cell.dataset;
    if (!table || !rowId || !columnId) return;
    const record = draftModel.ownCell(table, rowId, columnId);
    const returnFocus = cell.querySelector<HTMLElement>("[data-mtp-focus]");
    const focus = `cell:${rowId}:${columnId}`;
    showContextMenu(shell.tables.menuPosition(event, cell), aText("格操作", "Cell actions"), [
      {
        key: "absent",
        label: aText("标为不存在", "Mark as absent"),
        disabledReason: record?.kind === "absent" ? aText("这一格已标为不存在", "This cell is already absent") : "",
        handler: () => morphologyApply(draftModel.setCellRecord(page.draft, table.id, rowId, columnId, { kind: "absent" }), { focus }),
      },
      {
        key: "refer",
        label: aText("设为同…", "Same as…"),
        handler: () => morphologyStartPick({ kind: "cell", rowId, columnId }),
      },
      {
        key: "clear",
        label: table.inheritsFrom ? aText("恢复继承", "Inherit again") : aText("清除内容", "Clear content"),
        separatorBefore: true,
        disabledReason: record ? "" : (table.inheritsFrom ? aText("这一格已在继承", "This cell already inherits") : aText("这一格还没有内容", "This cell has no content")),
        handler: () => morphologyApply(draftModel.setCellRecord(page.draft, table.id, rowId, columnId, null), { focus }),
      },
    ], { returnFocus });
  }

  // ---- Cell picking ------------------------------------------------------------------------------

  function morphologyStartPick(pick: CellTarget | AxisTarget) {
    const page = morphologyPageState();
    page.pick = pick.kind === "cell"
      ? { ...pick, cursor: { rowId: pick.rowId, columnId: pick.columnId } }
      : { ...pick, cursor: { itemId: pick.itemId } };
    renderMorphologyTemplateDerived();
    dom.panel.querySelector<HTMLElement>('.morphology-grid-scroll')?.focus();
  }

  function morphologyEndPick(confirm: boolean) {
    const page = morphologyPageState();
    const pick = page.pick;
    if (!pick) return;
    page.pick = null;
    const table = draftModel.findTable(page.draft, page.selectedTableId);
    if (!table) return;
    const shape = draftModel.rootTable(page.draft, table.id);
    const sourceFocus = pick.kind === "cell" ? `cell:${pick.rowId}:${pick.columnId}` : `axis:${pick.kind}:${pick.itemId}`;
    if (!confirm) {
      morphologyFocusAfterRender(sourceFocus);
      renderMorphologyTemplatePage();
      return;
    }
    if (pick.kind === "cell") {
      if (pick.cursor.rowId === pick.rowId && pick.cursor.columnId === pick.columnId) {
        showToast(aText("一格不能引用自己", "A cell cannot refer to itself"));
        page.pick = pick;
        return;
      }
      morphologyApply(draftModel.setCellRecord(page.draft, table.id, pick.rowId, pick.columnId, {
        kind: "refer", targetRowId: pick.cursor.rowId, targetColumnId: pick.cursor.columnId,
      }), { focus: sourceFocus });
      return;
    }
    if (pick.cursor.itemId === pick.itemId) {
      showToast(aText("不能引用自己", "It cannot refer to itself"));
      page.pick = pick;
      return;
    }
    const result = draftModel.fillAxisReferences(page.draft, table.id, pick.kind, pick.itemId, pick.cursor.itemId);
    if (result.error) return morphologyReportOperationError(page, result.error);
    const name = (id: string) => {
      const match = shape[pick.kind].find(item => item.id === id);
      return match ? morphologyAxisName(pick.kind, match, shape) : id;
    };
    const message = pick.kind === "rows"
      ? aText(`已将“${name(pick.itemId)}”行设为同“${name(pick.cursor.itemId)}”（覆盖 ${result.overwrittenCount || 0} 格）`, `Row “${name(pick.itemId)}” now refers to “${name(pick.cursor.itemId)}” (${result.overwrittenCount || 0} cells replaced)`)
      : aText(`已将“${name(pick.itemId)}”列设为同“${name(pick.cursor.itemId)}”（覆盖 ${result.overwrittenCount || 0} 格）`, `Column “${name(pick.itemId)}” now refers to “${name(pick.cursor.itemId)}” (${result.overwrittenCount || 0} cells replaced)`);
    if (!morphologyApply(result, { undoMessage: message, focus: sourceFocus }) || result.undo) return;
    showToast(message);
  }

  function handleMorphologyPickKeydown(event: KeyboardEvent, page: TemplateSession) {
    if (!page.pick) return false;
    const shape = draftModel.rootTable(page.draft, page.selectedTableId);
    const { pick } = page;
    const step = (axis: MorphologyAxis, id: string, delta: number) => {
      const items = shape[axis];
      const index = items.findIndex((item) => item.id === id);
      return items[Math.max(0, Math.min(items.length - 1, index + delta))].id;
    };
    const moves: Record<string, [MorphologyAxis, number]> = { ArrowUp: ["rows", -1], ArrowDown: ["rows", 1], ArrowLeft: ["columns", -1], ArrowRight: ["columns", 1] };
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      morphologyEndPick(false);
      return true;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      morphologyEndPick(true);
      return true;
    }
    if (moves[event.key]) {
      const [axis, delta] = moves[event.key];
      event.preventDefault();
      event.stopPropagation();
      if (pick.kind === "cell") {
        const field = axis === "rows" ? "rowId" : "columnId";
        pick.cursor = { ...pick.cursor, [field]: step(axis, pick.cursor[field], delta) };
      } else if (pick.kind === axis) {
        pick.cursor = { itemId: step(axis, pick.cursor.itemId, delta) };
      }
      renderMorphologyTemplateDerived();
      return true;
    }
    // Other keys are left to the page, but typing never edits cells while picking.
    if (event.key.length === 1) event.preventDefault();
    return true;
  }

  // ---- Drag and drop -----------------------------------------------------------------------------

  function morphologyCommitDrop(move: TemplateMove) {
    const page = attachedPage;
    if (!page || page.save.saving || page.pick || page.parentPickerTableId) return;
    if (move.kind === "transfer") {
      morphologyApply(draftModel.moveTableToSlot(page.draft, move.tableId, move.slotId), { focus: `card:${move.tableId}` });
      return;
    }
    const { from, index } = move;
    if (from.kind === "table") {
      morphologyApply(draftModel.moveTableInSlot(page.draft, from.id, index), { focus: `card:${from.id}` });
    } else if (from.kind === "slot") {
      morphologyApply(draftModel.moveSlot(page.draft, from.id, index), { focus: `slot-handle:${from.id}` });
    } else if (from.kind === "axis") {
      morphologyApply(draftModel.moveAxisItem(page.draft, page.selectedTableId, from.axis, from.id, index),
        { focus: `axis:${from.axis}:${from.id}` });
    }
  }

  // ---- Save --------------------------------------------------------------------------------------

  function morphologyLocateProblem(problems: TemplateProblems) {
    const page = morphologyPageState();
    const rule = problems.ruleErrors[0];
    if (rule) {
      morphologySelectTable(rule.tableId, { view: "structure", focus: `rule:${rule.index}:all`, openDrawer: true });
      showToast(aText("匹配规则有误，未保存", "A match rule has errors; nothing was saved"));
      return;
    }
    const cell = problems.cycles[0] || problems.cellErrors[0];
    if (cell) {
      page.view = "tables";
      morphologySelectTable(cell.tableId, { view: "tables", focus: `cell:${cell.rowId}:${cell.columnId}` });
      showToast(problems.cycles[0]
        ? aText("引用形成了循环，未保存", "References form a loop; nothing was saved")
        : `${aText("规则有误，未保存", "A rule has errors; nothing was saved")}：${problems.cellErrors[0].message}`);
    }
  }

  function bindTemplateSave(page: TemplateSession): TemplateSave {
    const { panel } = dom;
    let focus: FormFocus | null = null;
    let drawerFocus = false;
    let navigateTo = "";
    const current = () => shell.activeView() === "morphology-tables" && attachedPage === page && shell.activeDictionaryInstance() === page.owner;
    return shell.openTemplateSave({
      page,
      instance: shell.activeDictionaryInstance,
      moduleSaved: shell.moduleSaved,
      validate() {
        if (!current()) return false;
        if (page.parentPickerTableId) closeMorphologyParentPicker();
        const problems = morphologyDraftProblems(page);
        if (!problems.ruleErrors.length && !problems.cycles.length && !problems.cellErrors.length) return true;
        morphologyLocateProblem(problems);
        return false;
      },
      lock() {
        focus = morphologyFocusSnapshot(panel);
        drawerFocus = Boolean(document.activeElement?.closest(".morphology-drawer"));
        navigateTo = "";
        shell.tables.status(page);
      },
      async confirm(info, cleared) {
        if (!current()) return false;
        const drawer = panel.querySelector<HTMLDialogElement>(".morphology-drawer[open]");
        if (drawer) hideSideDrawer(drawer);
        const answer = await shell.tables.confirmRemoval(page, info, cleared);
        if (!current()) return false;
        if (answer.entryId) {
          navigateTo = answer.entryId;
          page.drawer = null;
        }
        return answer.confirmed;
      },
      apply(dictionary) {
        shell.tables.commitRules(page);
        Object.assign(page, morphologyPageBase(dictionary));
        cancelMorphologyImpact(page);
      },
      prompt(actions, unconfirmed) {
        return shell.confirmUnsavedChanges(t(unconfirmed ? "draftSaveUnconfirmed" : "unsavedMorphologyTablesConfirm"), {
          save: actions.save,
          async discard() {
            if (!await actions.discard() || !current()) return false;
            discardMorphologyDraft();
            return true;
          },
        });
      },
      saved() { if (current()) showToast(t("dictionarySaved")); },
      failed(error, unconfirmed) {
        if (!current()) return;
        if (unconfirmed) showApiErrorToast(error, "draftSaveUnconfirmed");
        else morphologyReportSaveError(page, error);
      },
      refreshFailed(error) { showApiErrorToast(error, "configRefreshFailed"); },
      unlock() {
        if (!current()) return;
        const located = Boolean(page.pendingFocus);
        renderMorphologyTemplatePage();
        // Inert fields lose focus in both layouts. A validation target, navigation
        // or a newer modal always takes precedence over the old selection.
        if (focus && !located && !navigateTo) {
          const snapshot = focus.key === "save" && !page.save.dirty() ? { key: `view:${page.view}` } : focus;
          afterPageUpdate(page, () => {
            if ((drawerFocus && page.drawer) || document.activeElement === document.body) {
              morphologyRestoreFocus(panel, snapshot, { preventScroll: true });
            }
          });
        }
        const target = navigateTo;
        if (target) setTimeout(() => {
          if (current() && !page.save.saving) void shell.navigateToEntryFromReport(target);
        });
      },
    });
  }

  async function revertTemplate(page: TemplateSession) {
    if (!await page.save.revert() || page !== attachedPage || shell.activeDictionaryInstance() !== page.owner) return;
    discardMorphologyDraft();
    renderMorphologyTemplatePage();
  }

  function morphologyReportSaveError(page: TemplateSession, error: unknown) {
    if (!isPlainRecord(error)) return showApiErrorToast(error, "dictionarySaveFailed");
    const details = isPlainRecord(error.details) ? error.details : {};
    const tableId = typeof details.tableId === "string" ? details.tableId : "";
    const table = draftModel.findTable(page.draft, tableId);
    if (error.code === "morphology_table_has_children") {
      showToast(aText("这张表仍被其他表继承，先解除它们的继承", "Other tables still inherit from this table; detach them first"));
      if (Array.isArray(details.childTableIds) && typeof details.childTableIds[0] === "string") {
        page.selectedTableId = details.childTableIds[0];
      }
      return;
    }
    if (error.code === "invalid_morphology_match_rule" && table && typeof details.row === "number") {
      const rows = draftModel.collectRuleRows(table).filter(({ empty }) => !empty);
      const row = rows[details.row - 1];
      page.view = "structure";
      page.selectedTableId = tableId;
      if (row) morphologyFocusAfterRender(`rule:${row.index}:all`);
    } else if (error.code === "invalid_morphology_cell" && table && typeof details.rowId === "string" && typeof details.columnId === "string") {
      page.view = "tables";
      page.selectedTableId = tableId;
      morphologyFocusAfterRender(`cell:${details.rowId}:${details.columnId}`);
    } else if (table) {
      page.selectedTableId = tableId;
    }
    showApiErrorToast(error, "dictionarySaveFailed");
  }

  // ---- Counts and entry jumps -------------------------------------------------------------------

  async function morphologyOpenTableEntries(tableId: string) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) return;
    const counts = morphologySummaryCounts(dictionary);
    if (counts.status !== "ready") return;
    const page = morphologyPageState(dictionary);
    const label = morphologyTableLabel(page.saved, tableId);
    const action = FilterActions.feature(counts.response.source, [{
      category: "table", value: tableId, titleDescriptor: FilterActions.value("activeFilterMorphologyTable", label),
      resultCount: counts.counts.get(tableId) || 0,
    }], "table", tableId);
    if (action) await shell.activateFilter(action);
  }

  // Opened from the analysis page: go through the unsaved checks, then show the table.
  async function openMorphologyTemplateTable(tableId: string) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) return;
    const owner = shell.activeDictionaryInstance();
    await shell.showView("morphology-tables");
    const page = attachedPage;
    if (!page || page.owner !== owner || shell.activeView() !== "morphology-tables") return;
    if (draftModel.findTable(page.draft, tableId)) {
      morphologySelectTable(tableId, { view: "structure", focus: `card:${tableId}` });
    }
  }

  // ---- Save impact preview -----------------------------------------------------------------------

  const MORPHOLOGY_IMPACT_DELAY = 400;

  function newMorphologyImpactState(open = false): Impact {
    return { key: "", status: "idle", result: null, timer: 0, controller: null, open };
  }

  // Drops the pending and in-flight preview and its result; the next draft change starts over.
  function cancelMorphologyImpact(page: TemplateSession) {
    clearTimeout(page.impact.timer);
    page.impact.controller?.abort();
    page.impact = newMorphologyImpactState(page.impact.open);
  }

  // Runs after every draft render. It previews only when the rules a save would submit change
  // which tables can apply, the same key the server uses to decide on reassignment.
  function syncMorphologyImpact(page: TemplateSession, dictionary: Dictionary, problems: TemplateProblems) {
    const model = morphologyModel;
    const { impact } = page;
    if (problems.ruleErrors.length) {
      clearTimeout(impact.timer);
      impact.controller?.abort();
      Object.assign(impact, { key: "", status: "rule_error", timer: 0, controller: null });
      return;
    }
    const draft = draftModel.morphologyForSave(page.draft);
    const key = model.morphologyAssignmentKey(draft);
    if (key === model.morphologyAssignmentKey(page.saved)) {
      if (impact.status !== "idle") cancelMorphologyImpact(page);
      return;
    }
    if (key === impact.key) return;
    clearTimeout(impact.timer);
    impact.controller?.abort();
    Object.assign(impact, { key, status: "pending", controller: null });
    impact.timer = setTimeout(() => void requestMorphologyImpact(page, dictionary, draft, key), MORPHOLOGY_IMPACT_DELAY);
  }

  async function requestMorphologyImpact(page: TemplateSession, dictionary: Dictionary, draft: Morphology, key: string) {
    const controller = new AbortController();
    Object.assign(page.impact, { timer: 0, controller, status: "loading" });
    const instance = shell.activeDictionaryInstance();
    const isCurrent = () => page.impact.controller === controller && shell.activeDictionaryInstance() === instance
      && morphologyPageStates.get(dictionary.id) === page;
    try {
      const result = await shell.previewAssignment(dictionary.id, draft, controller.signal);
      if (!isCurrent()) return;
      Object.assign(page.impact, { status: "ready", result: { ...result, key }, controller: null });
    } catch (error) {
      // An aborted or superseded request belongs to a draft that is no longer shown.
      if (!isCurrent()) return;
      console.error(error);
      Object.assign(page.impact, { status: "error", controller: null });
    }
    if (shell.activeView() === "morphology-tables" && shell.activeDictionary()?.id === dictionary.id) {
      renderMorphologyTemplateDerived();
    }
  }

  // ---- Assignment trial entry picker -------------------------------------------------------------

  function resetMorphologyTrialEntry(page: TemplateSession) {
    page.trial.selection = null;
    page.trial.entry = null;
    page.trial.entryStatus = "idle";
    page.trial.contextKey = "merged";
  }

  function forgetTrialEntry(page: TemplateSession) {
    resetMorphologyTrialEntry(page);
    page.trial.entryQuery = "";
    if (page.formTrial.autoFilled) page.formTrial = { lemma: "", autoFilled: false };
  }

  function morphologyPickTrialEntry(summary: TrialEntry) {
    const page = morphologyPageState();
    page.trial.contextKey = "merged";
    page.trial.entryQuery = summary.lemma;
    void loadTrialEntry(page, summary.id);
    renderMorphologyTemplateDerived();
  }

  async function loadTrialEntry(page: TemplateSession, id: string) {
    const dictionaryId = page.owner.id;
    const generation = shell.details.detailGeneration(dictionaryId);
    const selection = { id, generation };
    const isCurrent = () => page.trial.selection === selection && attachedPage === page
      && page.owner === shell.activeDictionaryInstance() && shell.activeView() === "morphology-tables"
      && generation === shell.details.detailGeneration(dictionaryId);
    page.trial.selection = selection;
    page.trial.entry = null;
    page.trial.entryStatus = "loading";
    try {
      const entry = await shell.details.loadDetail(dictionaryId, id);
      if (!isCurrent()) return;
      page.trial.entry = entry;
      page.trial.entryQuery = entry.lemma;
      page.trial.entryStatus = "ready";
      if (!page.formTrial.lemma.trim() || page.formTrial.autoFilled) {
        page.formTrial = { lemma: entry.lemma, autoFilled: true };
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof Error && "code" in error && error.code === "entry_not_found") {
        forgetTrialEntry(page);
      } else {
        page.trial.entryStatus = "error";
        console.error(error);
      }
    }
    renderMorphologyTemplateDerived();
  }

  // ---- Events ------------------------------------------------------------------------------------

  // Controls bind directly to these actions. Only positional gestures
  // (context menus, drag, shortcuts and grid picking) inspect the live DOM.
  function openMenu(target: Element, event: MouseEvent | null, wholeSlot = true) {
    const page = attachedPage;
    if (!page || page.pick || page.parentPickerTableId || page.save.saving) return false;
    const cell = target.closest<HTMLElement>(".morphology-grid-cell");
    const header = target.closest<HTMLElement>(".morphology-axis-header");
    const card = target.closest<HTMLElement>(".morphology-table-card");
    const slot = target.matches("[data-mtp-slot-name]") || (!wholeSlot && !target.matches('[data-mtp-drag="slot"]'))
      ? null : target.closest<HTMLElement>("[data-slot-id]");
    if (cell) openMorphologyCellMenu(cell, event);
    else if (header) openMorphologyAxisMenu(header, event);
    else if (card) openMorphologyCardMenu(card, event);
    else if (slot) openMorphologySlotMenu(slot, event);
    else return false;
    return true;
  }

  const edits = {
    property(key: "title" | "notes", value: string) {
      const page = morphologyPageState();
      morphologyApply(draftModel.updateTable(page.draft, page.selectedTableId, { [key]: value }), { rerender: false });
    },
    slot(slotId: string, value: string) {
      morphologyApply(draftModel.renameSlot(morphologyPageState().draft, slotId, value), { rerender: false });
    },
    rule(index: number, field: "allText" | "noneText", value: string) {
      const page = morphologyPageState();
      const table = draftModel.findTable(page.draft, page.selectedTableId);
      if (!table) return;
      const matchRules: draftModel.DraftMatchRule[] = table.matchRules.length ? [...table.matchRules] : [{ all: [], none: [] }];
      matchRules[index] = { ...matchRules[index], [field]: value };
      morphologyApply(draftModel.updateTable(page.draft, table.id, { matchRules }), { rerender: false });
    },
    addRule() {
      const page = morphologyPageState();
      const table = draftModel.findTable(page.draft, page.selectedTableId);
      if (!table) return;
      const matchRules = [...(table.matchRules.length ? table.matchRules : [{ all: [], none: [] }]), { all: [], none: [] }];
      morphologyApply(draftModel.updateTable(page.draft, table.id, { matchRules }), { focus: `rule:${matchRules.length - 1}:all` });
    },
    removeRule(index: number) {
      const page = morphologyPageState();
      const table = draftModel.findTable(page.draft, page.selectedTableId);
      if (!table || !table.matchRules[index]) return;
      const matchRules = table.matchRules.filter((_, ruleIndex) => ruleIndex !== index);
      shell.tables.removeRule(page, index);
      morphologyApply(draftModel.updateTable(page.draft, table.id, { matchRules }), { focus: `rule:${Math.max(0, index - 1)}:all` });
    },
    cell(rowId: string, columnId: string, value: string) {
      const page = morphologyPageState();
      morphologyApply(draftModel.setRuleText(page.draft, page.selectedTableId, rowId, columnId, value), { rerender: false });
    },
    axis(axis: MorphologyAxis, itemId: string, value: string) {
      const page = morphologyPageState();
      morphologyApply(draftModel.setAxisLabel(page.draft, page.selectedTableId, axis, itemId, value), { rerender: false });
    },
    append(axis: MorphologyAxis) {
      const page = morphologyPageState();
      const table = draftModel.findTable(page.draft, page.selectedTableId);
      if (!table || !table[axis]) return;
      const result = draftModel.insertAxisItem(page.draft, table.id, axis, table[axis].length);
      morphologyApply(result, { focus: `axis:${axis}:${result.itemId}` });
    },
  };

  const trial = {
    tags(value: string) {
      morphologyPageState().trial.tagsText = value;
      renderMorphologyTemplateDerived();
    },
    query(value: string) {
      const page = morphologyPageState();
      if (page.trial.entryQuery === value) return;
      page.trial.entryQuery = value;
      if (page.trial.entryStatus !== "idle") {
        resetMorphologyTrialEntry(page);
        renderMorphologyTemplateDerived();
      }
    },
    lemma(value: string) {
      morphologyPageState().formTrial = { lemma: value, autoFilled: false };
      renderMorphologyTemplateDerived();
    },
    mode(next: AssignmentTrial["mode"]) {
      const page = morphologyPageState();
      page.trial.mode = next;
      page.trial.contextKey = "merged";
      morphologyFocusAfterRender(next === "tags" ? "trial-tags" : "trial-entry");
      renderMorphologyTemplatePage();
    },
    context(key: string) {
      morphologyPageState().trial.contextKey = key;
      renderMorphologyTemplateDerived();
    },
    details(open: boolean) {
      const page = morphologyPageState();
      page.trial.detailsOpen = open;
      shell.tables.drawer(page, morphologyCompactTrial.matches);
    },
    locate(error: { tableId: string; index: number } | undefined) {
      if (error) morphologySelectTable(error.tableId, { focus: `rule:${error.index}:all`, openDrawer: true });
    },
    sample(entry: TrialEntry) {
      const page = morphologyPageState();
      page.trial.mode = "entry";
      page.trial.contextKey = "merged";
      if (morphologyStructureIsNarrow()) page.drawer = { pane: "trial", returnFocus: "impact-sample:" + entry.id };
      renderMorphologyTemplatePage();
      morphologyPickTrialEntry(entry);
    },
    toggleImpact() {
      const { impact } = morphologyPageState();
      impact.open = !impact.open;
      renderMorphologyTemplateDerived();
    },
    retryImpact() {
      morphologyPageState().impact.key = "";
      renderMorphologyTemplateDerived();
    },
    pick: morphologyPickTrialEntry,
  };

  const actions = {
    ...drag.events,
    edits, trial,
    keydown: handleMorphologyPageKeydown,
    close: () => closeMorphologyDrawer(),
    dock: dockMorphologyDrawer,
    open(pane: Pane) {
      const page = morphologyPageState();
      page.drawer = { pane, returnFocus: "drawer:" + pane };
      showMorphologyDrawer(page);
    },
    switchView(view: TemplateSession["view"]) {
      const page = morphologyPageState();
      page.view = view;
      page.pick = null;
      page.parentPickerTableId = "";
      page.drawer = null;
      morphologyFocusAfterRender("view:" + view);
      renderMorphologyTemplatePage();
    },
    save() { return attachedPage?.save.submit(); },
    discard() { if (attachedPage) return revertTemplate(attachedPage); },
    undo: morphologyUndo,
    create: () => morphologyCreateTable(),
    cancelParent: closeMorphologyParentPicker,
    parent(id: string, choice?: draftModel.ParentChoice) {
      if (choice) return morphologyChooseParent(id, choice);
    },
    select(id: string, focus?: string) {
      const page = morphologyPageState();
      morphologySelectTable(id, { focus: focus ?? (page.view === "structure" ? `card:${id}` : "table-title") });
    },
    selectCard(event: MouseEvent, id: string) {
      if (event.target instanceof Element && !event.target.closest("summary, button, a")) {
        morphologySelectTable(id, { focus: `card:${id}`, openDrawer: true });
      }
    },
    editCells() {
      morphologySelectTable(morphologyPageState().selectedTableId, { view: "tables", focus: "table-title" });
    },
    editStructure() {
      morphologySelectTable(morphologyPageState().selectedTableId, { view: "structure", focus: "prop-title", openDrawer: true });
    },
    selectReference(event: MouseEvent) {
      const pick = attachedPage?.pick;
      if (!pick || !(event.target instanceof Element)) return;
      const cell = event.target.closest<HTMLElement>(".morphology-grid-cell, .morphology-axis-header");
      if (!cell) return;
      event.preventDefault();
      event.stopPropagation();
      const rowId = cell.dataset.rowId || (cell.dataset.axis === "rows" ? cell.dataset.itemId : "");
      const columnId = cell.dataset.columnId || (cell.dataset.axis === "columns" ? cell.dataset.itemId : "");
      if (pick.kind === "cell" && rowId && columnId) pick.cursor = { rowId, columnId };
      else if (pick.kind === "rows" && rowId) pick.cursor = { itemId: rowId };
      else if (pick.kind === "columns" && columnId) pick.cursor = { itemId: columnId };
      else return;
      morphologyEndPick(true);
    },
    retryCounts() {
      const dictionary = shell.activeDictionary();
      if (!dictionary) return;
      void shell.loadAnalysisQuery("morphology", dictionary, { force: true });
      renderMorphologyTemplateDerived();
    },
    entries: morphologyOpenTableEntries,
    contextmenu(event: MouseEvent) {
      if (attachedPage?.pick || attachedPage?.parentPickerTableId
          || (event.target instanceof Element && openMenu(event.target, event))) event.preventDefault();
    },
  };

  function handleMorphologyPageKeydown(event: KeyboardEvent) {
    if (isCompositionKey(event)) return;
    const page = morphologyPageState();
    if (handleMorphologyPickKeydown(event, page)) return;
    if (page.parentPickerTableId) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMorphologyParentPicker();
      }
      return;
    }
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (shell.tables.isMenuKey(event)) {
      if (openMenu(target, null, false)) event.preventDefault();
      return;
    }
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      if (event.key === "Enter" && target.matches(".morphology-table-card") && target.dataset.tableId) {
        event.preventDefault();
        morphologySelectTable(target.dataset.tableId, { focus: `card:${target.dataset.tableId}`, openDrawer: true });
      }
      return;
    }
    const vertical = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const horizontal = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (target.matches(".morphology-table-card") && target.dataset.tableId && horizontal) {
      event.preventDefault();
      morphologyMoveTableBy(target.dataset.tableId, horizontal);
    } else if (target.matches('[data-mtp-drag="slot"]') && vertical) {
      event.preventDefault();
      const id = target.closest<HTMLElement>("[data-slot-id]")?.dataset.slotId;
      if (id) morphologyMoveSlotBy(id, vertical);
    } else if (target.matches("[data-mtp-axis-label]")) {
      const { axis, itemId } = target.closest<HTMLElement>("[data-axis]")?.dataset ?? {};
      if (!itemId || (axis !== "rows" && axis !== "columns")) return;
      const delta = axis === "rows" ? vertical : horizontal;
      if (!delta) return;
      event.preventDefault();
      const shape = draftModel.rootTable(page.draft, page.selectedTableId);
      const index = shape[axis].findIndex(({ id }) => id === itemId);
      if (index < 0 || index + delta < 0 || index + delta >= shape[axis].length) return;
      morphologyApply(draftModel.moveAxisItem(page.draft, shape.id, axis, itemId, index + delta), {
        focus: `axis:${axis}:${itemId}`,
      });
    }
  }

  function init(shellApi: Shell) {
    shell = shellApi;
    dom = shell.tables.elements();
    morphologyCompactTrial = window.matchMedia("(max-height: 700px)");
    morphologyCompactTrial.addEventListener("change", compactLayoutChanged);
  }

  function compactLayoutChanged() {
    if (attachedPage) shell.tables.drawer(attachedPage, morphologyCompactTrial.matches);
  }

  return {
    id: "morphology-tables",
    init,
    render: (dictionary) => renderMorphologyTemplatePage(dictionary),
    renderLocale: (dictionary) => renderMorphologyTemplatePage(dictionary),
    onEntryDeleted: (dictionary) => renderMorphologyTemplateDerived(dictionary),
    onTagUsageLoaded: () => renderMorphologyTemplateDerived(),
    updateLayout: () => updateMorphologyTableListHeight(),
    confirmLeave: () => (shell.activeDictionary() ? confirmLeaveMorphologyTemplates() : true),
    // Held or repeated presses and presses during a save are only kept from the browser.
    handleSaveShortcut(event) {
      if (dom.panel.hidden) {
        return false;
      }
      event.preventDefault();
      if (!event.repeat && !dom.panel.inert) {
        attachedPage?.save.submit().catch((error) => console.error(error));
      }
      return true;
    },
    hasUnsavedChangesOnExit: (dictionary) => morphologyTemplatesAreDirty(dictionary),
    dispose() {
      morphologyCompactTrial?.removeEventListener("change", compactLayoutChanged);
      drag.finish();
      for (const page of morphologyPageStates.values()) {
        page.save.dispose();
        cancelMorphologyImpact(page);
      }
      morphologyPageStates.clear();
      releaseTemplateLayout();
    },
    commands: {
      actions,
      entryDeleted(owner: DictionaryInstance, id: string) {
        const page = morphologyPageStates.get(owner.id);
        if (page?.owner === owner && page.trial.selection?.id === id) forgetTrialEntry(page);
      },
      forgetViewState(dictionaryId: string) {
        const page = morphologyPageStates.get(dictionaryId);
        if (page && page === attachedPage) releaseTemplateLayout();
        if (page) {
          page.save.dispose();
          cancelMorphologyImpact(page);
        }
        morphologyPageStates.delete(dictionaryId);
      },
      // Opened from the analysis page.
      openTable: (tableId: string) => openMorphologyTemplateTable(tableId),
      // The morphology analysis query answered while this page shows its dictionary.
      renderDerived: (dictionary: Dictionary | null) => renderMorphologyTemplateDerived(dictionary),
    },
  } satisfies PageDescriptor;
}
