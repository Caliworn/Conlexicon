// The "Morphology Tables" page: one shared draft of the morphology module per dictionary, shown
// in a structure view (slots, rules, inheritance, assignment trial) and a tables view (rows,
// columns, cells, word-form trial). The controller owns transitions, persistence and keyboard/drag
// operations. Vue owns both layouts, the preview, the confirmation and the input nodes.
import { FilterActions } from "../components/filter-actions.ts";
import { aText, t } from "../core/i18n.js";
import { scheduleEdgeFade, syncEdgeFades } from "../core/dom.js";
import { appOverlays } from "../core/overlays.ts";
import { appConfirm, hideSideDrawer, showSideDrawer, showToast } from "../core/dialogs.ts";
import { api, showApiErrorToast } from "../core/api.ts";
import { showContextMenu } from "../core/context-menu.ts";
import * as draftModel from "../../lib/morphology-draft-model.mts";
import * as morphologyModel from "../../lib/morphology-model.mts";
import * as searchNormalizationModel from "../../lib/search-normalization-model.mts";

export default function createMorphologyTemplatePage() {
  let shell;
  // The page panel, its header and the header tools; set by init().
  const dom = {};
  const morphologyPageStates = new Map();
  let morphologyDragState = null;
  let morphologyTrialRequestId = 0;
  let morphologyLayoutObserver;
  let morphologyCompactTrial;

  // ---- State ----------------------------------------------------------------------------------

  function newMorphologyPageState(dictionary) {
    return {
      dictionaryId: dictionary.id,
      view: "structure",
      selectedTableId: "",
      trial: { mode: "tags", tagsText: "", entryQuery: "", entry: null, entryStatus: "idle", contextKey: "merged" },
      formTrial: { lemma: "", autoFilled: false },
      impact: newMorphologyImpactState(),
      drawer: null,
      pick: null,
      ...morphologyPageBase(dictionary),
    };
  }

  function morphologyPageBase(dictionary) {
    const saved = structuredClone(dictionary.morphology);
    return {
      saved,
      savedJson: shell.stableJson(saved),
      draft: structuredClone(saved),
      lineage: new Map(),
      parentPickerTableId: "",
      undo: null,
      saving: false,
    };
  }

  // The draft survives leaving and returning; it follows the saved module while it has no edits.
  function morphologyPageState(dictionary = shell.activeDictionary()) {
    let page = morphologyPageStates.get(dictionary.id);
    if (!page) {
      page = newMorphologyPageState(dictionary);
      morphologyPageStates.set(dictionary.id, page);
    } else if (page.savedJson !== shell.stableJson(dictionary.morphology) && !morphologyPageIsDirty(page)) {
      shell.tables.resetRules(page);
      Object.assign(page, morphologyPageBase(dictionary));
    }
    if (page.selectedTableId && !draftModel.findTable(page.draft, page.selectedTableId)) {
      page.selectedTableId = "";
    }
    return page;
  }

  function morphologyPageIsDirty(page) {
    return draftModel.draftIsDirty(page.draft, page.saved, page.lineage);
  }

  function morphologyTemplatesAreDirty(dictionary = shell.activeDictionary()) {
    const page = dictionary && morphologyPageStates.get(dictionary.id);
    return Boolean(page && morphologyPageIsDirty(page));
  }

  function discardMorphologyDraft(dictionary = shell.activeDictionary()) {
    const page = morphologyPageStates.get(dictionary.id);
    if (!page) return;
    shell.tables.resetRules(page);
    Object.assign(page, morphologyPageBase(dictionary), { pick: null });
    cancelMorphologyImpact(page);
  }

  // Leaving the page clears the undo record once any unsaved check has passed.
  async function confirmLeaveMorphologyTemplates() {
    const dictionary = shell.activeDictionary();
    const page = morphologyPageStates.get(dictionary.id);
    if (!page) return true;
    // Leaving during a save follows its outcome: a successful save leaves, a failed or cancelled
    // one stays with the draft and its undo record.
    if (page.savePromise && !(await page.savePromise)) return false;
    if (morphologyPageIsDirty(page)) {
      const left = await shell.confirmUnsavedChanges(t("unsavedMorphologyTablesConfirm"), {
        save: () => saveMorphologyTemplates(),
        discard: () => discardMorphologyDraft(dictionary),
      });
      if (!left) return false;
    }
    morphologyFinishDrag();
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

  function morphologyRuleTextError(sourceText, functions) {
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
  function morphologyDraftProblems(page) {
    const functions = page.draft.functions;
    const cellErrors = [];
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

  function morphologyTableLabel(morphology, tableId) {
    const table = draftModel.findTable(morphology, tableId);
    return table ? shell.tables.title(table) : tableId;
  }

  function morphologySummaryCounts(dictionary) {
    const queryState = shell.analysisQueryStateFor("morphology", dictionary);
    if (queryState.status === "idle") void shell.loadAnalysisQuery("morphology", dictionary);
    if (queryState.status !== "ready") return { status: queryState.status === "error" ? "error" : "loading" };
    return {
      status: "ready",
      response: queryState.response,
      counts: new Map(queryState.response.summary.tables.map((row) => [row.tableId, row.assignedEntryCount])),
    };
  }

  function morphologyTagUsage(dictionary) {
    shell.startTagUsageCheck(dictionary);
    const rows = shell.loadedTagUsageRows(dictionary);
    if (!rows) return null;
    const normalize = searchNormalizationModel.normalizeStructuralKey;
    return new Map(rows.map((row) => [normalize(row.tag), row.entryCount]));
  }

  // Session changes publish a snapshot. Measurements and focus need the patched
  // controls, and lose permission if the user has left, switched or edited again.
  let layoutRequest = 0;
  let attachedPage = null;

  function afterPageUpdate(page, task) {
    const instance = shell.activeDictionaryInstance();
    const ticket = layoutRequest;
    shell.afterUpdate(() => {
      if (ticket === layoutRequest && shell.activeDictionaryInstance() === instance
          && shell.activeView() === "morphology-tables" && attachedPage === page) task();
    });
  }

  function releaseTemplateLayout() {
    layoutRequest++;
    const drawer = dom.panel?.querySelector(".morphology-drawer[open]");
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
    if (page.view === "tables" && !page.selectedTableId) page.selectedTableId = page.draft.slots[0]?.tables[0].id || "";
    const focus = morphologyFocusSnapshot(panel);
    if (page.view !== "structure" || !morphologyStructureIsNarrow()) page.drawer = null;
    const drawer = panel.querySelector(".morphology-drawer[open]");
    if (drawer && !page.drawer) hideSideDrawer(drawer);
    morphologyFinishDrag();
    renderMorphologyTemplateDerived(dictionary);
    afterPageUpdate(page, () => {
      const current = panel.querySelector(".morphology-drawer");
      if (page.drawer && current && !current.open) showSideDrawer(current);
      syncEdgeFades();
      observeMorphologyLayout();
      if (page.pendingFocus || (focus && document.activeElement === document.body)) morphologyRestoreFocus(panel, focus);
    });
  }

  function renderMorphologyTemplateDerived(dictionary = shell.activeDictionary()) {
    if (!dictionary || shell.activeView() !== "morphology-tables" || dictionary !== shell.activeDictionary()) return;
    const page = morphologyPageState(dictionary);
    if (page !== attachedPage) return;
    const problems = morphologyDraftProblems(page);
    syncMorphologyImpact(page, dictionary, problems);
    shell.tables.status(page, morphologyPageIsDirty(page));
    shell.tables.drawer(page, morphologyCompactTrial.matches);
    const structure = page.view === "structure";
    shell.tables.publish(page, {
      problems,
      counts: structure ? morphologySummaryCounts(dictionary) : { status: "loading" },
      usage: structure ? morphologyTagUsage(dictionary) : null,
      serialize: shell.serializeTagList,
    });
    if (!structure) afterPageUpdate(page, () => {
      const list = dom.panel.querySelector(".morphology-table-list");
      if (list) scheduleEdgeFade(list);
    });
    if (morphologyDragState) morphologyDragState.positions = null;
  }

  function observeMorphologyLayout() {
    const panel = dom.panel;
    const header = dom.header;
    const workspace = panel.closest(".workspace");
    const update = () => {
      if (shell.activeView() !== "morphology-tables" || panel.hidden) return;
      // The rail and table list stick below the header, so measure it before sizing them.
      shell.measureStickyViewHeader(header);
      panel.style.setProperty("--morphology-workspace-height", shell.mobileShellMode() ? `${workspace.clientHeight}px` : "100dvh");
      updateMorphologyTableListHeight();
      if (panel.querySelector(".morphology-drawer[open]") && !morphologyStructureIsNarrow()) {
        closeMorphologyDrawer({ docked: true });
      }
    };
    if (morphologyLayoutObserver) return update();
    morphologyLayoutObserver = new ResizeObserver(update);
    morphologyLayoutObserver.observe(header);
    morphologyLayoutObserver.observe(workspace);
    update();
  }

  function updateMorphologyTableListHeight() {
    const slot = dom.panel.querySelector(".morphology-table-list-slot");
    if (!slot?.getClientRects().length) return;
    const list = slot.querySelector(".morphology-table-list");
    const stickyOffset = Number.parseFloat(getComputedStyle(list).insetBlockStart);
    const { height, restingHeight } = shell.measureStickySidebarHeights(slot, stickyOffset, { minBottomGap: 12 });
    slot.style.setProperty("--morphology-table-list-height", `${height}px`);
    slot.style.setProperty("--morphology-table-list-slot-min-height", `${restingHeight}px`);
  }

  function morphologyFocusSnapshot(panel) {
    const active = document.activeElement;
    if (!(panel.contains(active) || dom.tools.contains(active)) || !active.dataset.mtpFocus) return null;
    return { key: active.dataset.mtpFocus, start: active.selectionStart, end: active.selectionEnd };
  }

  function morphologyRestoreFocus(panel, snapshot, { preventScroll = false } = {}) {
    const page = morphologyPageState();
    const key = page.pendingFocus || snapshot?.key;
    page.pendingFocus = "";
    if (!key) return;
    const target = panel.querySelector(`[data-mtp-focus="${CSS.escape(key)}"]`)
      || document.querySelector(`[data-mtp-focus="${CSS.escape(key)}"]`);
    const layer = appOverlays.top();
    if (!target || (layer && !layer.element.contains(target))) return;
    target.focus({ preventScroll });
    if (snapshot && snapshot.key === key && typeof snapshot.start === "number" && target.setSelectionRange) {
      target.setSelectionRange(snapshot.start, snapshot.end);
    }
  }

  function morphologyFocusAfterRender(key) {
    morphologyPageState().pendingFocus = key;
  }

  function showMorphologyDrawer(page) {
    shell.tables.drawer(page, morphologyCompactTrial.matches);
    afterPageUpdate(page, () => {
      const dialog = dom.panel.querySelector(".morphology-drawer");
      if (page.drawer && dialog && !dialog.open) showSideDrawer(dialog);
    });
  }

  function closeMorphologyDrawer({ docked = false } = {}) {
    const page = attachedPage;
    if (!page?.drawer) return;
    const { pane, returnFocus } = page.drawer;
    const drawer = dom.panel.querySelector(".morphology-drawer[open]");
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
  function morphologyApply(result, { undoMessage = "", rerender = true, focus = "", select = "" } = {}) {
    const page = morphologyPageState();
    if (result.error) {
      morphologyReportOperationError(page, result.error);
      return false;
    }
    page.draft = result.morphology;
    if (result.lineage) {
      page.lineage = result.lineage;
      if (page.undo && !draftModel.undoSurvivesCoordinateChange(page.undo.record, result.family)) page.undo = null;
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

  function morphologyCreateTable(slotId = null) {
    const page = morphologyPageState();
    const afterSlotId = !slotId && page.selectedTableId
      ? draftModel.locateTable(page.draft, page.selectedTableId)?.slot.id
      : null;
    const result = draftModel.createTable(page.draft, { slotId, afterSlotId });
    morphologyApply(result, { focus: "prop-title", select: result.tableId });
  }

  function morphologyReportOperationError(page, error) {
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

  function morphologySelectTable(tableId, { view, focus, openDrawer = false } = {}) {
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

  function morphologyAxisName(axis, item, shape) {
    const index = shape[axis].findIndex(({ id }) => id === item.id);
    return item.label || String(index >= 0 ? index + 1 : "");
  }

  function morphologyRemoveAxis(table, axis, itemId) {
    const page = morphologyPageState();
    const shape = draftModel.rootTable(page.draft, table.id);
    const index = shape[axis].findIndex(({ id }) => id === itemId);
    const item = shape[axis][index];
    const result = draftModel.removeAxisItem(page.draft, shape.id, axis, itemId);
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

  function morphologyDeleteTable(tableId) {
    const page = morphologyPageState();
    const table = draftModel.findTable(page.draft, tableId);
    const result = draftModel.deleteTable(page.draft, tableId);
    if (result.error) {
      morphologyReportOperationError(page, result.error);
      return;
    }
    const location = draftModel.locateTable(page.draft, tableId);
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
    const result = draftModel.applyUndo(page.draft, page.undo.record);
    if (result.invalid) {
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

  function morphologyDetach(tableId) {
    const page = morphologyPageState();
    const result = draftModel.detachTable(page.draft, tableId, page.lineage);
    morphologyApply(result, { focus: page.view === "structure" ? `card:${tableId}` : "table-title" });
  }

  // ---- Menus -------------------------------------------------------------------------------------

  function morphologyMoveSlotBy(slotId, delta) {
    const page = morphologyPageState();
    const index = page.draft.slots.findIndex(({ id }) => id === slotId);
    if (index + delta < 0 || index + delta >= page.draft.slots.length) return;
    morphologyApply(draftModel.moveSlot(page.draft, slotId, index + delta), { focus: `slot-handle:${slotId}` });
  }

  function morphologyMoveTableBy(tableId, delta) {
    const page = morphologyPageState();
    const { slot, index } = draftModel.locateTable(page.draft, tableId);
    if (index + delta < 0 || index + delta >= slot.tables.length) return;
    morphologyApply(draftModel.moveTableInSlot(page.draft, tableId, index + delta), { focus: `card:${tableId}` });
  }

  function openMorphologySlotMenu(slot, event) {
    const page = morphologyPageState();
    const { slotId } = slot.dataset;
    const handle = slot.querySelector('[data-mtp-action="slot-menu"]');
    const index = page.draft.slots.findIndex(({ id }) => id === slotId);
    showContextMenu(shell.tables.menuPosition(event, handle), aText("槽位操作", "Slot actions"), [
      { key: "new-table", label: aText("在此槽位新建表格", "New table in this slot"), handler: () => morphologyCreateTable(slotId) },
      { key: "up", label: `${aText("上移", "Move up")}  Alt+↑`, separatorBefore: true, disabledReason: index === 0 ? aText("已在最上面", "Already first") : "", handler: () => morphologyMoveSlotBy(slotId, -1) },
      { key: "down", label: `${aText("下移", "Move down")}  Alt+↓`, disabledReason: index === page.draft.slots.length - 1 ? aText("已在最下面", "Already last") : "", handler: () => morphologyMoveSlotBy(slotId, 1) },
    ], { returnFocus: handle });
  }

  function openMorphologyCardMenu(card, event) {
    const page = morphologyPageState();
    const tableId = card.dataset.tableId;
    const table = draftModel.findTable(page.draft, tableId);
    const { slot, index } = draftModel.locateTable(page.draft, tableId);
    const children = draftModel.childTableIds(page.draft, tableId);
    const otherSlots = page.draft.slots.filter(({ id }) => id !== slot.id);
    const actions = [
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

  function openMorphologySlotPicker(card, tableId, slots) {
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

  function openMorphologyParentPicker(tableId) {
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

  async function morphologyChooseParent(parentId, choice) {
    const page = morphologyPageState();
    const tableId = page.parentPickerTableId;
    const restoreChoiceFocus = () => {
      if (page.parentPickerTableId === tableId) {
        morphologyRestoreFocus(dom.panel, { key: `parent-choice:${parentId}` }, { preventScroll: true });
      }
    };
    if (choice === "cross-chain") {
      const draft = page.draft;
      const source = morphologyTableLabel(draft, tableId);
      const target = morphologyTableLabel(draft, parentId);
      const accepted = await appConfirm(aText(
        `“${source}”及其后代将采用“${target}”所在继承链的表头。行列按当前顺序对应，模板格和逐词覆写随坐标迁移。沿用父表的格会改用新父表的内容。`,
        `“${source}” and its descendants will use the headers from “${target}”’s chain. Cells and entry overrides move by the current row and column positions. Inherited cells will use the new parent’s contents.`,
      ), { title: aText("跨链设置父表", "Set a parent from another chain"), confirmText: aText("设置父表", "Set parent") });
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

  function openMorphologyAxisMenu(header, event) {
    const page = morphologyPageState();
    const table = draftModel.findTable(page.draft, page.selectedTableId);
    const shape = draftModel.rootTable(page.draft, table.id);
    const { axis, itemId } = header.dataset;
    const rows = axis === "rows";
    const index = shape[axis].findIndex(({ id }) => id === itemId);
    const item = shape[axis][index];
    const name = morphologyAxisName(axis, item, shape);
    const returnFocus = header.querySelector("[data-mtp-focus]");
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
    const insert = (offset, label) => ({
      key: `insert-${offset}`,
      label: `${label}${affects}`,
      handler: () => {
        const result = draftModel.insertAxisItem(page.draft, table.id, axis, index + offset);
        morphologyApply(result, { focus: `axis:${axis}:${result.itemId}` });
      },
    });
    const move = (delta, label, keys) => ({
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

  function openMorphologyCellMenu(cell, event) {
    const page = morphologyPageState();
    const table = draftModel.findTable(page.draft, page.selectedTableId);
    const { rowId, columnId } = cell.dataset;
    const record = draftModel.ownCell(table, rowId, columnId);
    const returnFocus = cell.querySelector("[data-mtp-focus]");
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

  function morphologyStartPick(pick) {
    const page = morphologyPageState();
    const cursor = pick.kind === "cell"
      ? { rowId: pick.rowId, columnId: pick.columnId }
      : { itemId: pick.itemId };
    page.pick = { ...pick, cursor };
    renderMorphologyTemplateDerived();
    const grid = dom.panel.querySelector('[data-mtp-region="grid"]');
    grid.focus();
  }

  function morphologyEndPick(confirm) {
    const page = morphologyPageState();
    const pick = page.pick;
    page.pick = null;
    const table = draftModel.findTable(page.draft, page.selectedTableId);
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
    const name = (id) => morphologyAxisName(pick.kind, shape[pick.kind].find((item) => item.id === id), shape);
    const message = pick.kind === "rows"
      ? aText(`已将“${name(pick.itemId)}”行设为同“${name(pick.cursor.itemId)}”（覆盖 ${result.overwrittenCount || 0} 格）`, `Row “${name(pick.itemId)}” now refers to “${name(pick.cursor.itemId)}” (${result.overwrittenCount || 0} cells replaced)`)
      : aText(`已将“${name(pick.itemId)}”列设为同“${name(pick.cursor.itemId)}”（覆盖 ${result.overwrittenCount || 0} 格）`, `Column “${name(pick.itemId)}” now refers to “${name(pick.cursor.itemId)}” (${result.overwrittenCount || 0} cells replaced)`);
    if (!morphologyApply(result, { undoMessage: message, focus: sourceFocus }) || result.undo) return;
    showToast(message);
  }

  function handleMorphologyPickKeydown(event) {
    const page = morphologyPageState();
    if (!page.pick || event.isComposing) return false;
    const shape = draftModel.rootTable(page.draft, page.selectedTableId);
    const { pick } = page;
    const step = (axis, id, delta) => {
      const items = shape[axis];
      const index = items.findIndex((item) => item.id === id);
      return items[Math.max(0, Math.min(items.length - 1, index + delta))].id;
    };
    const moves = { ArrowUp: ["rows", -1], ArrowDown: ["rows", 1], ArrowLeft: ["columns", -1], ArrowRight: ["columns", 1] };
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

  function morphologyMeasureDragPositions(drag, origin) {
    drag.width = origin.width;
    drag.height = origin.height;
    drag.positions = drag.items.map((item) => {
      const rect = item.getBoundingClientRect();
      return {
        top: rect.top - origin.top,
        bottom: rect.bottom - origin.top,
        middleX: rect.left + rect.width / 2 - origin.left,
        middleY: rect.top + rect.height / 2 - origin.top,
      };
    });
  }

  function morphologyStartDrag(source) {
    const type = source.dataset.mtpDrag;
    const item = source.closest(".morphology-table-card, .morphology-slot, .morphology-axis-header");
    const axis = item.dataset.axis;
    const container = axis ? item.closest(".morphology-grid") : item.parentElement;
    const selector = axis
      ? `.morphology-axis-header[data-axis="${axis}"]`
      : type === "table" ? ".morphology-table-card" : ".morphology-slot";
    const items = [...container.querySelectorAll(selector)];
    const drag = {
      type, axis, item, container, selector,
      startIndex: items.indexOf(item),
      items: items.filter((node) => node !== item),
    };
    morphologyMeasureDragPositions(drag, container.getBoundingClientRect());
    item.dataset.mtpDragging = "";
    return drag;
  }

  function morphologyDragTarget(drag, event) {
    const { container, type, axis, items } = drag;
    if (type === "table") {
      const row = event.target.closest(".morphology-card-row");
      if (!row) return null;
      if (row !== container) return { slotId: row.closest("[data-slot-id]").dataset.slotId, element: row, side: "into" };
    } else if (!container.contains(event.target) || (axis && !event.target.closest(drag.selector))) {
      return null;
    }

    // The container moves with its content when the workspace or grid scrolls.
    const origin = container.getBoundingClientRect();
    if (!drag.positions || origin.width !== drag.width || origin.height !== drag.height) {
      morphologyMeasureDragPositions(drag, origin);
    }
    const x = event.clientX - origin.left;
    const y = event.clientY - origin.top;
    const index = shell.firstSlotPast(drag.positions, (position) => {
      // Flex cards stretch to their line's height. A line's end is the next line's start.
      if (type === "table") return y < position.top || (y < position.bottom && x < position.middleX);
      return axis === "columns" ? x < position.middleX : y < position.middleY;
    });
    return { index, element: items[index] || items.at(-1), side: index < items.length ? "before" : "after" };
  }

  function morphologySetDropMarker(drag, target) {
    const element = target?.element;
    if (drag.marker === element && element?.dataset.mtpDrop === target?.side) return;
    drag.marker?.removeAttribute("data-mtp-drop");
    if (element) element.dataset.mtpDrop = target.side;
    drag.marker = element;
  }

  function morphologyFinishDrag() {
    const drag = morphologyDragState;
    if (!drag) return;
    morphologySetDropMarker(drag, null);
    drag.item.removeAttribute("data-mtp-dragging");
    morphologyDragState = null;
  }

  function morphologyCommitDrop(drag, target) {
    const page = morphologyPageState();
    if (drag.type === "table") {
      const { tableId } = drag.item.dataset;
      const result = target.slotId
        ? draftModel.moveTableToSlot(page.draft, tableId, target.slotId)
        : draftModel.moveTableInSlot(page.draft, tableId, target.index);
      morphologyApply(result, { focus: `card:${tableId}` });
    } else if (drag.type === "slot") {
      const { slotId } = drag.item.dataset;
      morphologyApply(draftModel.moveSlot(page.draft, slotId, target.index), { focus: `slot-handle:${slotId}` });
    } else {
      const { itemId } = drag.item.dataset;
      morphologyApply(draftModel.moveAxisItem(page.draft, page.selectedTableId, drag.axis, itemId, target.index), { focus: `axis:${drag.axis}:${itemId}` });
    }
  }

  // ---- Save --------------------------------------------------------------------------------------

  function morphologyLocateProblem(problems) {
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
        : `${aText("规则有误，未保存", "A rule has errors; nothing was saved")}：${cell.message}`);
    }
  }

  // Saves the draft snapshot taken now. Deletions that drop entry data ask first and resend the same
  // snapshot with the confirmed summary; the draft stays locked until the attempt ends. A call while
  // a save is running returns that save, so the leave check can wait for it and nothing is sent twice.
  function saveMorphologyTemplates() {
    const dictionary = shell.activeDictionary();
    const page = morphologyPageState(dictionary);
    if (!page.savePromise) {
      page.savePromise = runMorphologySave(dictionary, page).finally(() => {
        page.savePromise = null;
      });
    }
    return page.savePromise;
  }

  async function runMorphologySave(dictionary, page) {
    const instance = shell.activeDictionaryInstance();
    if (!instance) return false;
    const panel = dom.panel;
    if (page.parentPickerTableId) closeMorphologyParentPicker();
    const problems = morphologyDraftProblems(page);
    if (problems.ruleErrors.length || problems.cycles.length || problems.cellErrors.length) {
      morphologyLocateProblem(problems);
      return false;
    }
    if (!morphologyPageIsDirty(page)) return true;
    const snapshot = {
      morphology: draftModel.morphologyForSave(page.draft),
      coordinateMappings: draftModel.coordinateMappingsForSave(page.draft, page.saved, page.lineage),
    };
    const clearedTemplateReferences = draftModel.clearedTemplateReferenceCount(page.saved, page.draft, page.lineage);
    const focus = morphologyFocusSnapshot(panel);
    const drawerFocus = Boolean(document.activeElement.closest(".morphology-drawer"));
    page.saving = true;
    shell.tables.status(page, true);
    let confirmation = {};
    let navigateTo = "";
    try {
      for (;;) {
        try {
          const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/morphology`, {
            method: "PUT",
            body: JSON.stringify({ ...snapshot, ...confirmation }),
          });
          const savedDictionary = shell.moduleSaved(instance, saved);
          if (!savedDictionary || shell.activeDictionaryInstance() !== instance) return false;
          const keep = { view: page.view, selectedTableId: page.selectedTableId, trial: page.trial, formTrial: page.formTrial };
          shell.tables.commitRules(page);
          Object.assign(page, morphologyPageBase(savedDictionary), keep);
          cancelMorphologyImpact(page);
          showToast(t("dictionarySaved"));
          return true;
        } catch (error) {
          if (error.code !== "morphology_references_in_use" || shell.activeDictionaryInstance() !== instance) throw error;
          // The modal drawer would cover the dialog. page.drawer is kept, so the render below
          // reopens the drawer, unless the answer leaves the page.
          const drawer = panel.querySelector(".morphology-drawer[open]");
          if (drawer) hideSideDrawer(drawer);
          const answer = await shell.tables.confirmRemoval(page, error.details, clearedTemplateReferences);
          if (shell.activeDictionaryInstance() !== instance) return false;
          if (answer.entryId) {
            navigateTo = answer.entryId;
            page.drawer = null;
            return false;
          }
          if (!answer.confirmed) return false;
          confirmation = {
            confirmReferenceRemoval: true,
            confirmedReferences: {
              referenceCount: error.details.referenceCount,
              targets: error.details.targets.map(({ tableId, rowId, columnId, entryCount }) => ({
                tableId, ...(rowId ? { rowId } : {}), ...(columnId ? { columnId } : {}), entryCount,
              })),
            },
          };
        }
      }
    } catch (error) {
      if (shell.activeDictionaryInstance() === instance) morphologyReportSaveError(page, error);
      else console.error("Template save failed after changing dictionaries", error);
      return false;
    } finally {
      page.saving = false;
      // A successful save replaced the dictionary object; rendering the one captured before the
      // request would read the old module as "saved" and reset the page to it.
      if (shell.activeView() === "morphology-tables" && shell.activeDictionaryInstance() === instance) {
        const located = Boolean(page.pendingFocus);
        renderMorphologyTemplatePage(shell.activeDictionary());
        // Inert fields lose focus in both layouts. A validation target, navigation
        // or a newer modal always takes precedence over the old selection.
        if (focus && !located && !navigateTo) afterPageUpdate(page, () => {
          if (drawerFocus && !page.drawer) return;
          const snapshot = focus.key === "save" && !morphologyPageIsDirty(page) ? { key: `view:${page.view}` } : focus;
          if (drawerFocus || document.activeElement === document.body) morphologyRestoreFocus(panel, snapshot, { preventScroll: true });
        });
      }
      if (navigateTo) setTimeout(() => {
        if (shell.activeDictionaryInstance() === instance) void shell.navigateToEntryFromReport(navigateTo);
      });
    }
  }

  function morphologyReportSaveError(page, error) {
    const details = error.details || {};
    if (error.code === "morphology_table_has_children") {
      showToast(aText("这张表仍被其他表继承，先解除它们的继承", "Other tables still inherit from this table; detach them first"));
      if (details.childTableIds?.[0]) page.selectedTableId = details.childTableIds[0];
      return;
    }
    if (error.code === "invalid_morphology_match_rule" && details.tableId && details.row) {
      const table = draftModel.findTable(page.draft, details.tableId);
      const rows = draftModel.collectRuleRows(table).filter(({ empty }) => !empty);
      const row = rows[details.row - 1];
      page.view = "structure";
      page.selectedTableId = details.tableId;
      if (row) morphologyFocusAfterRender(`rule:${row.index}:all`);
    } else if (error.code === "invalid_morphology_cell" && details.tableId && details.rowId) {
      page.view = "tables";
      page.selectedTableId = details.tableId;
      morphologyFocusAfterRender(`cell:${details.rowId}:${details.columnId}`);
    } else if (details.tableId && draftModel.findTable(page.draft, details.tableId)) {
      page.selectedTableId = details.tableId;
    }
    showApiErrorToast(error, "dictionarySaveFailed");
  }

  // ---- Counts and entry jumps -------------------------------------------------------------------

  async function morphologyOpenTableEntries(tableId) {
    const dictionary = shell.activeDictionary();
    const counts = morphologySummaryCounts(dictionary);
    if (counts.status !== "ready") return;
    const page = morphologyPageState(dictionary);
    const label = shell.tables.title(draftModel.findTable(page.saved, tableId));
    const action = FilterActions.feature(counts.response.source, [{
      category: "table", value: tableId, titleDescriptor: FilterActions.value("activeFilterMorphologyTable", label),
      resultCount: counts.counts.get(tableId) || 0,
    }], "table", tableId);
    await shell.activateFilter(action);
  }

  // Opened from the analysis page: go through the unsaved checks, then show the table.
  async function openMorphologyTemplateTable(tableId) {
    const dictionary = shell.activeDictionary();
    const page = morphologyPageState(dictionary);
    await shell.showView("morphology-tables");
    if (shell.activeView() !== "morphology-tables") return;
    if (draftModel.findTable(page.draft, tableId)) {
      morphologySelectTable(tableId, { view: "structure", focus: `card:${tableId}` });
    }
  }

  // ---- Save impact preview -----------------------------------------------------------------------

  const MORPHOLOGY_IMPACT_DELAY = 400;

  function newMorphologyImpactState(open = false) {
    return { key: "", status: "idle", result: null, timer: 0, controller: null, open };
  }

  // Drops the pending and in-flight preview and its result; the next draft change starts over.
  function cancelMorphologyImpact(page) {
    clearTimeout(page.impact.timer);
    page.impact.controller?.abort();
    page.impact = newMorphologyImpactState(page.impact.open);
  }

  // Runs after every draft render. It previews only when the rules a save would submit change
  // which tables can apply, the same key the server uses to decide on reassignment.
  function syncMorphologyImpact(page, dictionary, problems) {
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

  async function requestMorphologyImpact(page, dictionary, draft, key) {
    const controller = new AbortController();
    Object.assign(page.impact, { timer: 0, controller, status: "loading" });
    const instance = shell.activeDictionaryInstance();
    const isCurrent = () => page.impact.controller === controller && shell.activeDictionaryInstance() === instance
      && morphologyPageStates.get(dictionary.id) === page;
    try {
      const result = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/morphology/assignment-preview`, {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          slots: draft.slots.map((slot) => ({
            id: slot.id,
            tables: slot.tables.map(({ id, matchRules }) => ({ id, matchRules })),
          })),
        }),
      });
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

  // An example entry goes into the assignment trial, which explains it against the draft.
  function morphologyTrialImpactSample(page, button) {
    page.trial.mode = "entry";
    page.trial.contextKey = "merged";
    if (morphologyStructureIsNarrow()) page.drawer = { pane: "trial", returnFocus: button.dataset.mtpFocus };
    renderMorphologyTemplatePage();
    void morphologyPickTrialEntry({ id: button.dataset.entryId, lemma: button.dataset.lemma });
  }

  // ---- Assignment trial entry picker -------------------------------------------------------------

  function resetMorphologyTrialEntry(page) {
    morphologyTrialRequestId += 1;
    page.trial.entry = null;
    page.trial.entryStatus = "idle";
    page.trial.contextKey = "merged";
  }

  async function morphologyPickTrialEntry(summary) {
    const dictionary = shell.activeDictionary();
    const page = morphologyPageState(dictionary);
    resetMorphologyTrialEntry(page);
    const instance = shell.activeDictionaryInstance();
    const requestId = morphologyTrialRequestId;
    const isCurrent = () => requestId === morphologyTrialRequestId
      && shell.activeView() === "morphology-tables" && shell.activeDictionaryInstance() === instance && attachedPage === page;
    page.trial.entryQuery = summary.lemma || "";
    page.trial.entryStatus = "loading";
    renderMorphologyTemplateDerived(dictionary);
    try {
      const entry = await shell.readEntry(dictionary.id, summary.id);
      if (!isCurrent()) return;
      page.trial.entry = entry;
      page.trial.entryStatus = "ready";
      if (!page.formTrial.lemma.trim() || page.formTrial.autoFilled) {
        page.formTrial = { lemma: entry.lemma, autoFilled: true };
      }
    } catch (error) {
      if (!isCurrent()) return;
      page.trial.entryStatus = "error";
      console.error(error);
    }
    renderMorphologyTemplateDerived();
  }

  // ---- Events ------------------------------------------------------------------------------------

  function handleMorphologyPageInput(event) {
    const page = morphologyPageState();
    const target = event.target;
    if (target.dataset.mtpProp) {
      morphologyApply(draftModel.updateTable(page.draft, page.selectedTableId, { [target.dataset.mtpProp]: target.value }), { rerender: false });
      return;
    }
    if (target.hasAttribute("data-mtp-slot-name")) {
      const slotId = target.closest("[data-slot-id]").dataset.slotId;
      morphologyApply(draftModel.renameSlot(page.draft, slotId, target.value), { rerender: false });
      return;
    }
    if (target.dataset.mtpRuleField) {
      const index = Number(target.closest("[data-rule-index]").dataset.ruleIndex);
      const table = draftModel.findTable(page.draft, page.selectedTableId);
      const matchRules = table.matchRules.length ? structuredClone(table.matchRules) : [{ all: [], none: [] }];
      matchRules[index] = { ...matchRules[index], [`${target.dataset.mtpRuleField}Text`]: target.value };
      morphologyApply(draftModel.updateTable(page.draft, table.id, { matchRules }), { rerender: false });
      return;
    }
    if (target.matches("[data-mtp-cell-rule]")) {
      const cell = target.closest("[data-row-id]");
      morphologyApply(draftModel.setRuleText(page.draft, page.selectedTableId, cell.dataset.rowId, cell.dataset.columnId, target.value), { rerender: false });
      return;
    }
    if (target.matches("[data-mtp-axis-label]")) {
      const header = target.closest("[data-axis]");
      morphologyApply(draftModel.setAxisLabel(page.draft, page.selectedTableId, header.dataset.axis, header.dataset.itemId, target.value), { rerender: false });
      return;
    }
    if (target.dataset.mtpTrial === "tags") {
      page.trial.tagsText = target.value;
      renderMorphologyTemplateDerived();
      return;
    }
    if (target.dataset.mtpTrial === "entry") {
      if (page.trial.entryQuery === target.value) return;
      page.trial.entryQuery = target.value;
      if (page.trial.entryStatus !== "idle") {
        resetMorphologyTrialEntry(page);
        renderMorphologyTemplateDerived();
      }
      return;
    }
    if (target.dataset.mtpField === "form-trial") {
      page.formTrial = { lemma: target.value, autoFilled: false };
      renderMorphologyTemplateDerived();
    }
  }

  function handleMorphologyPageClick(event) {
    const page = morphologyPageState();
    if (event.target.matches(".morphology-drawer")) {
      closeMorphologyDrawer();
      return;
    }
    if (page.pick) {
      const cell = event.target.closest(".morphology-grid-cell, .morphology-axis-header");
      if (cell && dom.panel.querySelector('[data-mtp-region="grid"]').contains(cell)) {
        event.preventDefault();
        const rowId = cell.dataset.rowId || (cell.dataset.axis === "rows" ? cell.dataset.itemId : "");
        const columnId = cell.dataset.columnId || (cell.dataset.axis === "columns" ? cell.dataset.itemId : "");
        if (page.pick.kind === "cell" && rowId && columnId) page.pick.cursor = { rowId, columnId };
        else if (page.pick.kind === "rows" && rowId) page.pick.cursor = { itemId: rowId };
        else if (page.pick.kind === "columns" && columnId) page.pick.cursor = { itemId: columnId };
        else return;
        morphologyEndPick(true);
        return;
      }
    }
    const actionNode = event.target.closest("[data-mtp-action]");
    const action = actionNode?.dataset.mtpAction;
    if (!action) {
      const card = event.target.closest(".morphology-table-card");
      if (card && !event.target.closest("summary, button, a")) {
        morphologySelectTable(card.dataset.tableId, { focus: `card:${card.dataset.tableId}`, openDrawer: true });
      }
      return;
    }
    const card = actionNode.closest(".morphology-table-card");
    const tableId = actionNode.dataset.targetTableId || card?.dataset.tableId;
    switch (action) {
      case "view":
        page.view = actionNode.dataset.viewName;
        page.pick = null;
        page.parentPickerTableId = "";
        page.drawer = null;
        morphologyFocusAfterRender(`view:${page.view}`);
        renderMorphologyTemplatePage();
        break;
      case "save":
        void saveMorphologyTemplates();
        break;
      case "discard":
        discardMorphologyDraft();
        renderMorphologyTemplatePage();
        break;
      case "undo":
        morphologyUndo();
        break;
      case "new-table":
        morphologyCreateTable();
        break;
      case "card-menu":
        openMorphologyCardMenu(card, event);
        break;
      case "choose-parent":
        if (!actionNode.disabled) void morphologyChooseParent(tableId, actionNode.dataset.parentChoice);
        break;
      case "cancel-parent-picker":
        closeMorphologyParentPicker();
        break;
      case "slot-menu":
        openMorphologySlotMenu(actionNode.closest("[data-slot-id]"), event);
        break;
      case "axis-menu":
        openMorphologyAxisMenu(actionNode.closest(".morphology-axis-header"), event);
        break;
      case "cell-menu":
        openMorphologyCellMenu(actionNode.closest(".morphology-grid-cell"), event);
        break;
      case "select-table":
        morphologySelectTable(tableId, { focus: page.view === "structure" ? `card:${tableId}` : "table-title" });
        break;
      case "impact-toggle":
        page.impact.open = !page.impact.open;
        renderMorphologyTemplateDerived();
        break;
      case "impact-retry":
        page.impact.key = "";
        renderMorphologyTemplateDerived();
        break;
      case "impact-sample":
        morphologyTrialImpactSample(page, actionNode);
        break;
      case "open-drawer":
        page.drawer = { pane: actionNode.dataset.pane, returnFocus: actionNode.dataset.mtpFocus };
        showMorphologyDrawer(page);
        break;
      case "close-drawer":
        closeMorphologyDrawer();
        break;
      case "add-rule": {
        const table = draftModel.findTable(page.draft, page.selectedTableId);
        const matchRules = [...(table.matchRules.length ? table.matchRules : [{ all: [], none: [] }]), { all: [], none: [] }];
        morphologyApply(draftModel.updateTable(page.draft, table.id, { matchRules }), { focus: `rule:${matchRules.length - 1}:all` });
        break;
      }
      case "remove-rule": {
        const index = Number(actionNode.closest("[data-rule-index]").dataset.ruleIndex);
        const table = draftModel.findTable(page.draft, page.selectedTableId);
        const matchRules = table.matchRules.filter((_, ruleIndex) => ruleIndex !== index);
        shell.tables.removeRule(page, index);
        morphologyApply(draftModel.updateTable(page.draft, table.id, { matchRules }), { focus: `rule:${Math.max(0, index - 1)}:all` });
        break;
      }
      case "edit-cells":
        morphologySelectTable(page.selectedTableId, { view: "tables", focus: "table-title" });
        break;
      case "edit-structure":
        morphologySelectTable(page.selectedTableId, { view: "structure", focus: "prop-title", openDrawer: true });
        break;
      case "append-row": {
        const table = draftModel.findTable(page.draft, page.selectedTableId);
        const result = draftModel.insertAxisItem(page.draft, table.id, "rows", table.rows.length);
        morphologyApply(result, { focus: `axis:rows:${result.itemId}` });
        break;
      }
      case "append-column": {
        const table = draftModel.findTable(page.draft, page.selectedTableId);
        const result = draftModel.insertAxisItem(page.draft, table.id, "columns", table.columns.length);
        morphologyApply(result, { focus: `axis:columns:${result.itemId}` });
        break;
      }
      case "trial-mode":
        page.trial.mode = actionNode.dataset.trialMode;
        page.trial.contextKey = "merged";
        morphologyFocusAfterRender(page.trial.mode === "tags" ? "trial-tags" : "trial-entry");
        renderMorphologyTemplatePage();
        break;
      case "trial-context":
        page.trial.contextKey = actionNode.dataset.contextKey;
        renderMorphologyTemplateDerived();
        actionNode.focus();
        break;
      case "trial-details":
        event.preventDefault();
        page.trial.detailsOpen = !actionNode.parentElement.open;
        shell.tables.drawer(page, morphologyCompactTrial.matches);
        break;
      case "locate-rule":
        morphologySelectTable(tableId, { focus: `rule:${actionNode.dataset.ruleIndex}:all`, openDrawer: true });
        break;
      case "retry-counts":
        void shell.loadAnalysisQuery("morphology", shell.activeDictionary(), { force: true });
        renderMorphologyTemplateDerived();
        break;
      case "open-entries":
        void morphologyOpenTableEntries(tableId);
        break;
      default:
        break;
    }
  }

  function handleMorphologyPageKeydown(event) {
    const page = morphologyPageState();
    if (page.pick && handleMorphologyPickKeydown(event)) return;
    if (event.isComposing || event.keyCode === 229) return;
    if (page.parentPickerTableId) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMorphologyParentPicker();
      }
      return;
    }
    const target = event.target;
    if (shell.tables.isMenuKey(event)) {
      const cell = target.closest(".morphology-grid-cell");
      const header = target.closest(".morphology-axis-header");
      const card = target.closest(".morphology-table-card");
      const handle = target.closest('[data-mtp-drag="slot"]');
      if (cell || header || card || handle) {
        event.preventDefault();
        if (cell) openMorphologyCellMenu(cell, null);
        else if (header) openMorphologyAxisMenu(header, null);
        else if (handle) openMorphologySlotMenu(handle.closest("[data-slot-id]"), null);
        else openMorphologyCardMenu(card, null);
      }
      return;
    }
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      if (event.key === "Enter" && target.matches(".morphology-table-card")) {
        event.preventDefault();
        morphologySelectTable(target.dataset.tableId, { focus: `card:${target.dataset.tableId}`, openDrawer: true });
      }
      return;
    }
    const vertical = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const horizontal = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (target.matches(".morphology-table-card") && horizontal) {
      event.preventDefault();
      morphologyMoveTableBy(target.dataset.tableId, horizontal);
    } else if (target.matches('[data-mtp-drag="slot"]') && vertical) {
      event.preventDefault();
      morphologyMoveSlotBy(target.closest("[data-slot-id]").dataset.slotId, vertical);
    } else if (target.matches("[data-mtp-axis-label]")) {
      const header = target.closest("[data-axis]");
      const delta = header.dataset.axis === "rows" ? vertical : horizontal;
      if (!delta) return;
      event.preventDefault();
      const shape = draftModel.rootTable(page.draft, page.selectedTableId);
      const index = shape[header.dataset.axis].findIndex(({ id }) => id === header.dataset.itemId);
      if (index + delta < 0 || index + delta >= shape[header.dataset.axis].length) return;
      morphologyApply(draftModel.moveAxisItem(page.draft, shape.id, header.dataset.axis, header.dataset.itemId, index + delta), {
        focus: `axis:${header.dataset.axis}:${header.dataset.itemId}`,
      });
    }
  }

  function init(shellApi) {
    shell = shellApi;
    const panel = document.querySelector("#morphologyTablesPanel");
    const header = document.querySelector("#morphologyTablesHeader");
    const tools = document.querySelector("#morphologyTablesHeaderTools");
    Object.assign(dom, { panel, header, tools });
    morphologyCompactTrial = window.matchMedia("(max-height: 700px)");
    morphologyCompactTrial.addEventListener("change", compactLayoutChanged);
  }

  function compactLayoutChanged() {
    if (attachedPage) shell.tables.drawer(attachedPage, morphologyCompactTrial.matches);
  }

  const events = {
    input: handleMorphologyPageInput,
    click: handleMorphologyPageClick,
    keydown: handleMorphologyPageKeydown,
    pick: morphologyPickTrialEntry,
    close: closeMorphologyDrawer,
    dragend: morphologyFinishDrag,
    change(event) {
      if (event.target.dataset.mtpField === "table-select") {
        morphologySelectTable(event.target.value, { focus: "table-select" });
      }
    },
    contextmenu(event) {
      const page = morphologyPageState();
      if (page.pick || page.parentPickerTableId) {
        event.preventDefault();
        return;
      }
      const target = event.target;
      const cell = target.closest(".morphology-grid-cell");
      const header = target.closest(".morphology-axis-header");
      const card = target.closest(".morphology-table-card");
      const slot = target.matches("[data-mtp-slot-name]") ? null : target.closest("[data-slot-id]");
      if (!cell && !header && !card && !slot) return;
      event.preventDefault();
      if (cell) openMorphologyCellMenu(cell, event);
      else if (header) openMorphologyAxisMenu(header, event);
      else if (card) openMorphologyCardMenu(card, event);
      else openMorphologySlotMenu(slot, event);
    },
    dragstart(event) {
      const source = event.target.closest?.("[data-mtp-drag]");
      if (!source) return;
      morphologyFinishDrag();
      morphologyDragState = morphologyStartDrag(source);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-conlexicon-morphology", morphologyDragState.type);
    },
    dragover(event) {
      const drag = morphologyDragState;
      if (!drag) return;
      const target = morphologyDragTarget(drag, event);
      morphologySetDropMarker(drag, target);
      if (!target) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    dragleave(event) {
      if (morphologyDragState && !dom.panel.contains(event.relatedTarget)) morphologySetDropMarker(morphologyDragState, null);
    },
    drop(event) {
      const drag = morphologyDragState;
      if (!drag) return;
      const target = morphologyDragTarget(drag, event);
      morphologyFinishDrag();
      if (!target) return;
      event.preventDefault();
      if (target.index !== drag.startIndex) morphologyCommitDrop(drag, target);
    },
  };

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
        saveMorphologyTemplates().catch((error) => console.error(error));
      }
      return true;
    },
    hasUnsavedChangesOnExit: (dictionary) => morphologyTemplatesAreDirty(dictionary),
    dispose() {
      morphologyCompactTrial?.removeEventListener("change", compactLayoutChanged);
      morphologyFinishDrag();
      for (const page of morphologyPageStates.values()) cancelMorphologyImpact(page);
      morphologyPageStates.clear();
      releaseTemplateLayout();
    },
    commands: {
      events,
      forgetViewState(dictionaryId) {
        const page = morphologyPageStates.get(dictionaryId);
        if (page && page === attachedPage) releaseTemplateLayout();
        if (page) cancelMorphologyImpact(page);
        morphologyPageStates.delete(dictionaryId);
      },
      // Opened from the analysis page.
      openTable: (tableId) => openMorphologyTemplateTable(tableId),
      // The morphology analysis query answered while this page shows its dictionary.
      renderDerived: (dictionary) => renderMorphologyTemplateDerived(dictionary),
    },
  };
}
