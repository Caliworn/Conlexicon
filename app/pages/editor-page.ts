// The page owns controls, focus and scroll. The workspace owns each
// manual edit and applies writes without selecting entries or navigating.
import { aText, t } from "../core/i18n.ts";
import { appConfirm, appEditSwitchPrompt, showToast } from "../core/dialogs.ts";
import { appOverlays } from "../core/overlays.ts";
import { closeContextMenu } from "../core/context-menu.ts";
import { showApiErrorToast } from "../core/api.ts";

import { applyTextEdit, isCompositionKey } from "../core/dom.ts";
import type { Dictionary, PageDescriptor, View } from "../core/page-registry.ts";
import type { EntryDetail, EntrySummary, EntryRelations, SourceBinding } from "../../lib/api-contract.mts";
import type { DictionarySettings } from "../../lib/dictionary-data-model.mts";
import type { EditFields, EntryDraft, EntryRequirement, NewEntryDraft } from "../../lib/entry-edit-model.mts";
import type { DictionaryInstance, EntryWrites } from "../workspace/entry-writes.ts";
import type { EntryReads } from "../workspace/entry-reads.ts";
import type { openEntryEdit } from "../workspace/entry-edit.ts";
import type { removeEntry } from "../workspace/entry-removal.ts";

type Session = ReturnType<typeof openEntryEdit>;
type Opening = Parameters<typeof openEntryEdit>[1];
type EntryForm = Parameters<typeof openEntryEdit>[2];
type Failure = Parameters<EntryForm["failed"]>[0];
type Relation = ReturnType<EntryReads["relationState"]>;
type DetailRead = ReturnType<EntryReads["loadSelected"]>;
type Destination = Pick<EntryDetail, "id" | "lemma">;
type PartialSection = Exclude<keyof EditFields, "full">;
type NewOptions = { sourceSummaries?: EntrySummary[]; sourceBinding?: SourceBinding };
type BasicInput = HTMLTextAreaElement | HTMLInputElement;

// View contract. Full and partial use the same live read functions. Only the
// requested part is passed to the versioned edit in the workspace.
export interface EditorSurface {
  display: boolean;
  saving: boolean;
  symbols: string[];
  statusOnly(message: string, failed?: boolean): void;
  describe(entry: EntryDetail, settings: DictionarySettings, dictionary: Dictionary): void;
  showSources(entry: EntryDetail, result?: EntryRelations): void;
  showDerived(derived: EntrySummary[]): void;
  addSummaries(summaries: EntrySummary[]): void;
  openFull(initial: EntryDraft, settings: DictionarySettings, summaries: EntrySummary[], instance: DictionaryInstance): void;
  showPartial(section: PartialSection, entry: EntryDetail): symbol;
  attachPartial(entry: EntryDetail, summaries: EntrySummary[], instance: DictionaryInstance): void;
  ownsPartial(key: symbol): boolean;
  close(): void;
  refreshMorphology(): void;
  focusLemma(): void;
  focusEditButton(): void;
  form(): HTMLFormElement;
  fields: { [K in keyof EditFields]: { section: K; read(): EditFields[K] } };
}

interface Shell {
  editor: EditorSurface;
  detailPanel(): HTMLElement | undefined;
  network: { render(): void };
  activeView(): View;
  selectedEntryId(): string;
  setSelectedEntryId(id: string): void;
  detailStatus(): "success" | "loading" | "error" | undefined;
  detailRequest: { settled: boolean; readonly retained: boolean; finish(): void };
  syncGlassSurfaces(): void;
  renderPartFilter(): void;
  renderEntries(): void;
  refreshEntryList(): void;
  activeDictionary(): Dictionary | null;
  adjacentLoadedEntryId(id: string): string;
  applyTagFilter(entry: EntryDetail, tag: string): void;
  beginEntryDeletion: EntryWrites["beginDeletion"];
  notifyEntryDeleted(dictionary: DictionaryInstance, id: string): void;
  removeEntry(owner: DictionaryInstance, entryId: string): ReturnType<typeof removeEntry>;
  recoverEntries: EntryWrites["recover"];
  scrollTicket(): number;
  closeMobileDrawers(): void;
  activeDictionaryInstance(): DictionaryInstance | undefined;
  openEntryEdit(owner: DictionaryInstance, opening: Opening, form: EntryForm): Session;
  dictionarySettings(): DictionarySettings;
  captureEditIntent(): () => boolean;
  loadSelectedDetail: EntryReads["loadSelected"];
  relationState: EntryReads["relationState"];
  requirementMessage(missing: EntryRequirement[]): string;
  generateIpaFromLemma(lemma: string): string;
  keepSelectedEntry(): void;
  pageScrollTop(): number;
  refreshAfterEntryChange(): void;
  scheduleEntryCardScroll(id: string, prepareRoot?: boolean): void;
  scrollPageTo(top: number): void;
  selectedEntry: EntryReads["selectedEntry"];
  showView(view: "manager"): Promise<unknown>;
  afterUpdate(callback?: () => void): Promise<void>;
}
interface Edit {
  session: Session;
  entry?: EntryDetail;
  form: HTMLFormElement;
  focus: HTMLElement | null;
  returnEntryId: string;
  scrollTop: number;
  statusTimer: number;
  morphologyTimer: number;
  selection: [number, number, "forward" | "backward" | "none"] | null;
}

function isText(input: HTMLElement | null): input is BasicInput {
  return input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement;
}
function isPartial(value: string | undefined): value is PartialSection {
  return value === "basic" || value === "definitions" || value === "etymology" || value === "notes" || value === "morphology";
}

export default function createEditorPage() {
  let shell: Shell;
  let editor: EditorSurface;
  let currentEdit: Edit | null = null;
  let removingEdit: { edit: Edit; pending: Promise<boolean>; leaving: boolean } | null = null;
  const removals = new WeakMap<DictionaryInstance, Set<string>>();
  let partialEditHost: HTMLElement | null = null;
  let disposed = false;

  function init(shellApi: Shell) {
    shell = shellApi;
    editor = shell.editor;
  }

  function rememberFocus(event: FocusEvent) {
    if (event.target instanceof HTMLElement && currentEdit?.form.contains(event.target)) currentEdit.focus = event.target;
  }

  // Also guard synthetic actions and a drop from before the form went inert.
  function guardEdit(event: Event) {
    if (currentEdit && (currentEdit.session.saving || removingEdit?.edit === currentEdit) && event.target instanceof Node && currentEdit.form.contains(event.target)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  function editSection(event: MouseEvent) {
    if (!(event.target instanceof Element) || event.target.closest(".inline-partial-edit-form")) return;
    const section = event.target.closest<HTMLElement>("[data-edit-section]");
    if (!section || editingFullEntry()) return;
    event.preventDefault();
    const key = section.dataset.editSection;
    if (isPartial(key) && (section !== partialEditHost || !currentEdit?.session.saving)) void openPartialEdit(key, section);
  }

  function filterTag(tag: string) {
    const entry = shell.selectedEntry();
    if (entry) return shell.applyTagFilter(entry, tag);
  }

  function startEdit(owner: DictionaryInstance, form: HTMLFormElement, opening: Opening, returnEntryId = ""): Edit {
    const session = shell.openEntryEdit(owner, opening, {
      invalid: (missing) => {
        shell.closeMobileDrawers();
        showToast(shell.requirementMessage(missing));
        const { field } = missing[0];
        form.querySelector<HTMLElement>(`[name="${field}"], [data-field="${field}"]`)?.focus();
      },
      lock: () => lockEntryForm(edit),
      unlock: () => unlockEntryForm(edit),
      failed: (result) => entrySaveFailed(edit, result),
      finish: (savedEntry, navigating) => finishEntrySave(edit, savedEntry, navigating),
      discard: (navigating) => discardEntryEdit(edit, navigating),
      prompt: async (reason) => {
        const action = await appEditSwitchPrompt(editSwitchMessage());
        if (reason === "escape" && action === "cancel" && currentEdit === edit) {
          edit.focus?.focus({ preventScroll: true });
        }
        return action;
      },
      confirmRetry: async () => {
        const confirmed = await appConfirm(editSwitchMessage(), {
          confirmText: t(edit.session.retryRisk === "entry" ? "createEntryAgain" : "saveEntryAgain"),
        });
        if (!confirmed && currentEdit === edit) edit.focus?.focus({ preventScroll: true });
        return confirmed;
      },
    });
    // The workspace calls hooks only from submit, leave or close.
    const edit: Edit = {
      session, form, entry: opening.entry, focus: null, returnEntryId,
      scrollTop: 0, selection: null, statusTimer: 0, morphologyTimer: 0,
    };
    currentEdit = edit;
    return edit;
  }

  function editingFullEntry() {
    return currentEdit !== null && !partialEditHost;
  }

  function entryFormIsDirty() {
    return currentEdit?.session.dirty() ?? false;
  }

  // Discarding an unconfirmed save drops the list query without resuming it
  // (EntryWrites.recover), because the edit may be closing on the way to another
  // page or filter. Those pass resumeList: false and start the query they need.
  async function closePendingEditsForPageSwitch({ resumeList = true } = {}) {
    const edit = currentEdit;
    if (!edit) return true;
    if (removingEdit?.edit === edit && edit.session.dirty()) {
      // A refused delete keeps a dirty draft. Never submit that draft
      // while the row may be disappearing. Only the first destination waits.
      if (removingEdit.leaving) return false;
      removingEdit.leaving = true;
      return removingEdit.pending;
    }
    try {
      const left = await edit.session.leave();
      if (left && resumeList && edit.session.unconfirmed) shell.refreshEntryList();
      return left;
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  function editSwitchMessage() {
    const { unconfirmed, retryRisk } = currentEdit?.session ?? {};
    if (retryRisk) return t(retryRisk === "entry" ? "entryCreationUnconfirmed" : "entryExamplesUnconfirmed");
    if (unconfirmed) return t("entrySaveUnconfirmed");
    return t(editingFullEntry() ? "fullEditSwitchPrompt" : "partialEditSwitchPrompt");
  }

  function renderDetail() {
    if (editingFullEntry() || currentEdit?.session.saving || currentEdit?.session.unconfirmed) return;
    const dictionary = shell.activeDictionary();

    if (!dictionary) {
      shell.detailRequest.finish();
      shell.detailRequest.settled = false;
      editor.display = false;
      editor.statusOnly("");
      return;
    }

    const status = shell.detailStatus();
    // Quick entry can invalidate the detail under a partial edit. Until the edit
    // closes and reads it again, redraw the entry the edit started from.
    const entry = shell.selectedEntry() || currentEdit?.entry;
    const retainingStaleDetail = status === "loading" && shell.detailRequest.retained;

    if (retainingStaleDetail) {
      editor.display = true;
      return;
    }

    // With nothing selected the panel stays empty; the list explains why.
    editor.display = Boolean(entry || shell.selectedEntryId());

    if (!entry) {
      shell.detailRequest.settled = false;
      if (shell.selectedEntryId()) {
        const failed = status === "error";
        editor.statusOnly(failed
          ? aText("无法加载词条详情", "Could not load entry details")
          : aText("加载中", "Loading"), failed);
      }
      return;
    }

    editor.describe(entry, shell.dictionarySettings(), dictionary);
    shell.detailRequest.settled = true;
    // A write under a partial edit drops the relations, even if the detail is
    // still valid. Keep the sections on screen until the edit closes.
    const relations = shell.relationState(entry.id);
    if (!currentEdit || relations.status !== "idle") {
      renderEntryRelationSections(entry, relations);
    }
  }

  function sourceSummaries(relationState: Relation) {
    return relationState.status === "success"
      ? relationState.relation.sources.map((source) => source.matchedEntry).filter(entry => entry !== null) : [];
  }

  function renderEntryRelationSections(entry: EntryDetail, relationState: Relation) {
    editor.showSources(entry, relationState.status === "success" ? relationState.relation : undefined);
    renderDerivedEntries(relationState);
  }

  async function beginSourceEntry(owner: EntryDetail | null, sourcePosition: number) {
    if (!owner || owner !== shell.selectedEntry()) return false;
    const source = owner.etymology.sources[sourcePosition];
    const lemma = source?.text?.trim();
    if (!lemma || source.entryId) {
      return false;
    }
    const sourceBinding = {
      ownerEntryId: owner.id,
      sourcePosition,
      expectedUpdatedAt: owner.updatedAt,
      expectedSources: owner.etymology.sources.map((item) => ({ ...item })),
    };
    return beginNewEntry(() => ({ lemma }), { sourceBinding });
  }

  function renderDerivedEntries(relationState: Relation) {
    const derived = relationState.status === "success" ? relationState.relation.derivedEntries : [];
    editor.showDerived(derived);
    shell.afterUpdate(shell.syncGlassSurfaces);
  }

  function startFullEdit(
    opening: { entry: EntryDetail } | { draft: NewEntryDraft; sourceBinding?: SourceBinding },
    owner: DictionaryInstance, returnId = "", summaries?: EntrySummary[],
  ) {
    const edit = startEdit(owner, editor.form(), { ...opening, ...editor.fields.full }, returnId);
    shell.detailRequest.finish();
    const initial = edit.session.initial;
    const relations = shell.relationState(initial.id);
    editor.display = false;
    editor.openFull(initial, shell.dictionarySettings(), summaries ?? sourceSummaries(relations), owner);
    renderDerivedEntries(relations);
    shell.refreshAfterEntryChange();
    void shell.afterUpdate(() => {
      if (currentEdit === edit && !appOverlays.top()) editor.focusLemma();
    });
  }

  // Lemma, tags and definitions change which tables apply and what they generate.
  function scheduleFullEntryMorphologyRefresh(event?: Event) {
    if (!currentEdit || !editingFullEntry() || (event?.target instanceof Element
      && event.target.closest(".entry-morphology-controls"))) return;
    const edit = currentEdit;
    clearTimeout(edit.morphologyTimer);
    edit.morphologyTimer = setTimeout(() => {
      if (edit !== currentEdit || edit.session.saving) return;
      edit.morphologyTimer = 0;
      editor.refreshMorphology();
    }, 200);
  }

  function insertSymbolIntoInput(symbol: string, input?: BasicInput) {
    if (!input || input.selectionStart === null || input.selectionEnd === null) return;
    const next = input.selectionStart + symbol.length;
    applyTextEdit(input, {
      start: input.selectionStart, end: input.selectionEnd, text: symbol, selectionStart: next, selectionEnd: next,
    });
  }

  function applyAutoIpa(target?: BasicInput, source?: BasicInput) {
    if (!target || !source) return;
    const lemma = source.value.trim();
    if (!lemma) {
      showToast(t("ipaNeedsLemma"));
      return;
    }
    const text = shell.generateIpaFromLemma(lemma);
    applyTextEdit(target, {
      start: 0, end: target.value.length, text, selectionStart: text.length, selectionEnd: text.length,
    });
    showToast(t("ipaGenerated"));
  }

  async function entryToEdit() {
    const dictionary = shell.activeDictionaryInstance();
    const id = shell.selectedEntryId();
    if (!dictionary || !id || !(await closePendingEditsForPageSwitch())) return null;
    // Discarding an unconfirmed update invalidates the selected detail.
    const mayEdit = shell.captureEditIntent();
    const result = await shell.loadSelectedDetail();
    if (disposed || dictionary !== shell.activeDictionaryInstance() || id !== shell.selectedEntryId() || !mayEdit()) return null;
    return result?.status === "success" && result.entry === shell.selectedEntry() ? result.entry : null;
  }

  async function openPartialEdit(section: PartialSection, host: HTMLElement) {
    const entry = await entryToEdit();
    const owner = shell.activeDictionaryInstance();
    if (!entry || !owner || currentEdit || !host.isConnected || host.hidden) return;
    const key = editor.showPartial(section, entry);
    await shell.afterUpdate();
    if (!editor.ownsPartial(key)) return;
    const form = host.querySelector<HTMLFormElement>(".inline-partial-edit-form");
    if (disposed || currentEdit || !form || owner !== shell.activeDictionaryInstance()
      || shell.activeView() !== "editor" || entry !== shell.selectedEntry()) {
      if (!currentEdit) editor.close();
      return;
    }
    partialEditHost = host;
    editor.attachPartial(entry, sourceSummaries(shell.relationState(entry.id)), owner);
    startEdit(owner, form, { ...editor.fields[section], entry });
    await shell.afterUpdate();
    // Definitions open on the meaning; the tags field before it is secondary.
    if (!editor.ownsPartial(key) || appOverlays.top()) return;
    (form.querySelector<HTMLElement>('[data-field="meaning"]') ||
      form.querySelector<HTMLElement>(".partial-edit-body :is(input,textarea)"))?.focus();
  }

  // Whether a full or partial edit is open. Renders that only change the list keep it in place
  // (preserveEditorSurface), and an automatic selection leaves it alone.
  function editorSurfaceIsOpen() {
    return Boolean(currentEdit);
  }

  // Closing the network passes its pending read. Leaving a partial edit
  // after quick entry may still need to reload the invalidated detail.
  async function waitForDetailFocus(pending?: DetailRead) {
    if (!pending) {
      const loading = shell.detailStatus() === "loading";
      pending = shell.loadSelectedDetail();
      if (!loading) renderDetail();
    }
    // The trigger or section may be hidden or inert until the read settles.
    if (!appOverlays.top()) shell.detailPanel()?.focus({ preventScroll: true });
    const result = await pending;
    if (result?.status !== "success" || result.entry !== shell.selectedEntry()
      || shell.activeView() !== "editor" || currentEdit
      || disposed || document.activeElement !== shell.detailPanel() || appOverlays.top()) return null;
    return result.entry;
  }

  // Keep keyboard users at the section they just edited instead of the body.
  async function focusClosedPartialEditHost(host: HTMLElement | null) {
    if (!host) return;
    const entry = shell.selectedEntry() || await waitForDetailFocus();
    await shell.afterUpdate();
    if (!entry || disposed || currentEdit || !host.isConnected || host.hidden || shell.activeView() !== "editor" || appOverlays.top()) return;
    host.tabIndex = -1;
    host.addEventListener("blur", () => host.removeAttribute("tabindex"), { once: true });
    host.focus({ preventScroll: true });
  }

  async function beginNewEntry(readDraft: () => NewEntryDraft = () => ({}), { sourceSummaries = [], sourceBinding }: NewOptions = {}) {
    const dictionary = shell.activeDictionaryInstance();
    if (!dictionary) {
      await shell.showView("manager");
      showToast(t("createDictionaryFirstToast"));
      return false;
    }
    if (!(await closePendingEditsForPageSwitch()) || currentEdit || disposed || dictionary !== shell.activeDictionaryInstance() || shell.activeView() !== "editor") {
      return false;
    }

    // Quick entry stays editable while the previous form is saving.
    const draft = readDraft();
    const returnEntryId = shell.selectedEntryId();
    shell.setSelectedEntryId("");
    startFullEdit({ draft, sourceBinding }, dictionary, returnEntryId, sourceSummaries);
    return true;
  }

  async function beginDerivedEntry(sourceEntry: EntrySummary) {
    if (!sourceEntry) {
      return;
    }
    const started = await beginNewEntry(() => ({
      etymology: {
        sources: [{ entryId: sourceEntry.id, text: sourceEntry.lemma || sourceEntry.id }],
        description: "",
      },
    }), { sourceSummaries: [sourceEntry] });
    if (!started) {
      return;
    }
    showToast(t("derivedEntryDraft"));
  }

  async function beginEditEntry() {
    const entry = await entryToEdit();
    const owner = shell.activeDictionaryInstance();
    if (!entry || !owner || currentEdit) return false;
    startFullEdit({ entry }, owner);
    return true;
  }

  // Dropping a new entry goes back to the entry shown before it was started; dropping an edit
  // keeps the entry.
  function discardEntryEdit(edit: Edit, navigating: boolean) {
    const host = partialEditHost;
    const refresh = editingFullEntry() || edit.session.unconfirmed;
    closeEditor();
    if (edit.returnEntryId) shell.setSelectedEntryId(edit.returnEntryId);
    shell.keepSelectedEntry();
    if (!navigating) {
      if (refresh) shell.refreshAfterEntryChange();
      // Read relations dropped during the edit. Cached ones are reused.
      else if (shell.selectedEntry()) void shell.loadSelectedDetail();
      void focusClosedPartialEditHost(host);
    }
  }

  function cancelEntryEdit() {
    if (!removingEdit) currentEdit?.session.cancel();
  }

  async function requestEditCancel() {
    if (removingEdit) return;
    const full = editingFullEntry();
    if (await currentEdit?.session.leave("escape") && full) await shell.afterUpdate(editor.focusEditButton);
  }

  function saveEntry(event: Event) {
    event.preventDefault();
    if (!removingEdit && event.target === currentEdit?.form) currentEdit.session.submit().catch((error) => console.error(error));
  }

  function lockEntryForm(edit: Edit, saving = true) {
    const { form, focus } = edit;
    // A cell menu is mounted on the body, outside the inert subtree.
    closeContextMenu();
    edit.scrollTop = shell.pageScrollTop();
    edit.selection = isText(focus) && focus.selectionStart !== null && focus.selectionEnd !== null
      ? [focus.selectionStart, focus.selectionEnd, focus.selectionDirection ?? "none"]
      : null;
    form.setAttribute("aria-busy", "true");
    if (saving) edit.statusTimer = setTimeout(() => { if (edit === currentEdit) editor.saving = true; }, 200);
    form.inert = true;
  }

  function unlockEntryForm(edit: Edit) {
    clearTimeout(edit.statusTimer);
    closeContextMenu();
    if (edit === currentEdit) editor.saving = false;
    edit.form.inert = false;
    edit.form.removeAttribute("aria-busy");
  }

  function restoreEntryFocus(edit: Edit) {
    shell.closeMobileDrawers();
    const { focus, selection } = edit;
    // A modal opened during the write owns the next keystroke.
    if (focus && !appOverlays.top()?.trapFocus && edit.form.contains(focus)) {
      focus.focus({ preventScroll: true });
      if (selection && isText(focus)) focus.setSelectionRange(...selection);
    }
    if (edit.morphologyTimer) {
      clearTimeout(edit.morphologyTimer);
      edit.morphologyTimer = 0;
      editor.refreshMorphology();
    }
    shell.scrollPageTo(edit.scrollTop);
  }

  function entrySaveFailed(edit: Edit, result: Failure) {
    restoreEntryFocus(edit);
    if (result.kind === "rejected") {
      showApiErrorToast(result.error, "saveFailed");
    } else {
      showToast(editSwitchMessage());
      console.error(result.error);
      // The list reloads for the user to check, and this draft keeps its
      // selection. A matching lemma does not confirm the write.
    }
  }

  function finishEntrySave(edit: Edit, savedEntry: EntryDetail | null, navigating: boolean) {
    const host = partialEditHost;
    const restoreFocus = !navigating && (document.activeElement === document.body || edit.form.contains(document.activeElement));
    closeEditor();
    if (savedEntry && !navigating) shell.setSelectedEntryId(savedEntry.id);
    shell.keepSelectedEntry();
    shell.refreshAfterEntryChange();
    // Rendering reorders the sections, which would drop focus set before it.
    if (restoreFocus) void focusClosedPartialEditHost(host);
    const { initial } = edit.session;
    if (savedEntry && !navigating && (!initial.id || initial.lemma !== savedEntry.lemma)) {
      shell.scheduleEntryCardScroll(savedEntry.id, true);
    }
    showToast(t(savedEntry ? "savedEntry" : "noChangesToSave"));
  }

  async function deleteSelectedEntry() {
    await deleteEntryById(shell.selectedEntry());
  }

  async function deleteEntryById(entry: Destination | null) {
    const dictionary = shell.activeDictionaryInstance();
    if (!dictionary || !entry?.id || currentEdit?.session.saving || removingEdit) return false;
    const pending = removals.get(dictionary) ?? new Set<string>();
    if (pending.has(entry.id)) return false;
    removals.set(dictionary, pending);
    const confirmed = await appConfirm(`${t("deleteConfirmEntry")} “${entry.lemma}”?`, { danger: true });
    if (disposed || !confirmed || currentEdit?.session.saving || shell.activeDictionaryInstance() !== dictionary) return false;

    const edit = currentEdit;
    pending.add(entry.id);
    // Register the operation before inert can synchronously blur the controls.
    const result = Promise.resolve().then(() => finishDeletion(dictionary, entry.id, edit));
    if (edit?.entry?.id === entry.id) {
      removingEdit = { edit, pending: result, leaving: false };
      lockEntryForm(edit, false);
    }
    try {
      return await result;
    } finally {
      pending.delete(entry.id);
      if (edit && removingEdit?.edit === edit) {
        releaseDeletionLock(edit);
        if (!disposed && edit === currentEdit && shell.activeView() === "editor") restoreEntryFocus(edit);
      }
    }
  }

  function releaseDeletionLock(edit: Edit) {
    removingEdit = null;
    unlockEntryForm(edit);
  }

  async function finishDeletion(dictionary: DictionaryInstance, id: string, edit: Edit | null) {
    const selected = shell.selectedEntryId();
    const ticket = shell.scrollTicket();
    const replacement = selected === id ? shell.adjacentLoadedEntryId(id) : selected;
    const record = shell.beginEntryDeletion(dictionary);
    const result = await shell.removeEntry(dictionary, id);
    if (result.kind === "retired") return false;
    if (result.kind === "refused") {
      if (!disposed && shell.activeDictionaryInstance() === dictionary) showApiErrorToast(result.error, "saveFailed");
      return false;
    }
    if (result.kind === "unconfirmed") {
      shell.recoverEntries(dictionary, true);
      if (!disposed && shell.activeDictionaryInstance() === dictionary) showToast(t("entryDeletionUnconfirmed"));
      return false;
    }
    const detail = shell.activeDictionaryInstance() === dictionary && shell.selectedEntry();
    await record(result.change, detail && detail.id !== id ? [detail] : []);
    if (!disposed) shell.notifyEntryDeleted(dictionary, id);
    if (disposed || shell.activeDictionaryInstance() !== dictionary) return false;

    // Reconcile the list even if another edit opened. Only the original
    // selection and editor can authorize closing or scrolling.
    const visible = shell.activeView() === "editor";
    const sameContext = visible && currentEdit === edit && shell.selectedEntryId() === selected;
    if (shell.selectedEntryId() === id && (!currentEdit || currentEdit === edit)) {
      shell.setSelectedEntryId(sameContext ? replacement : "");
      closeEditor();
    }
    if (currentEdit?.returnEntryId === id) currentEdit.returnEntryId = "";
    if (visible) {
      shell.refreshAfterEntryChange();
      if (sameContext && selected === id && replacement && ticket === shell.scrollTicket()) shell.scheduleEntryCardScroll(replacement);
    }
    showToast(t(result.kind === "deleted" ? "deletedEntry" : "entryDeletionAbsent"));
    return result.kind === "deleted";
  }

  function entryEditFormAt(target: EventTarget | null) {
    return target instanceof Node && currentEdit?.form.contains(target) ? currentEdit.form : null;
  }

  // Back to the detail, without a draft or a partial form; the caller re-renders and moves focus.
  function closeEditor() {
    if (currentEdit?.morphologyTimer) clearTimeout(currentEdit.morphologyTimer);
    if (removingEdit) releaseDeletionLock(removingEdit.edit);
    currentEdit?.session.close();
    editor.close();
    partialEditHost = null;
    currentEdit = null;
  }

  // Only the open editor receives summaries. It owns the input and can
  // fill in cards without resetting the rest of the draft.
  function relationLoaded(entry: EntryDetail) {
    const relations = shell.relationState(entry.id);
    if (editingFullEntry()) renderDerivedEntries(relations);
    else renderEntryRelationSections(entry, relations);
    editor.addSummaries(sourceSummaries(relations));
  }

  // Escape in a partial form asks to cancel it. In the full editor it does too, also when focus
  // fell back to the body after a click on empty form space; elsewhere, such as the search box,
  // Escape keeps its own meaning.
  function handleEscape(event: KeyboardEvent) {
    if (!currentEdit || isCompositionKey(event)) return false;
    const onBody = event.target === document.body && (editingFullEntry() || currentEdit.session.saving);
    if (!onBody && !entryEditFormAt(event.target)) return false;
    event.preventDefault();
    requestEditCancel().catch((error) => console.error(error));
    return true;
  }

  // Ctrl/Cmd+S submits the open partial form first, then the full editor.
  function handleSaveShortcut(event: KeyboardEvent) {
    if (!currentEdit) return false;
    event.preventDefault();
    if (!removingEdit && !currentEdit.session.saving && !event.repeat) currentEdit.form.requestSubmit();
    return true;
  }

  return {
    id: "editor",
    init,
    dispose() {
      disposed = true;
      if (editor) closeEditor();
    },
    render(_dictionary, options) {
      shell.renderPartFilter();
      shell.renderEntries();
      if (!options.preserveEditorSurface) {
        renderDetail();
        shell.network.render();
      }
    },
    renderLocale() {
      editor.refreshMorphology();
      shell.renderPartFilter();
      shell.renderEntries();
      renderDetail();
      shell.network.render();
    },
    handleSaveShortcut,
    formIsDirty: entryFormIsDirty,
    hasUnsavedChangesOnExit: entryFormIsDirty,
    commands: {
      refreshDetail: renderDetail,
      waitForDetailFocus,
      relationLoaded,
      closePendingEdits: closePendingEditsForPageSwitch,
      closeEditor,
      mode: () => editingFullEntry() ? "edit" : "display",
      isSaving: () => Boolean(currentEdit?.session.saving),
      editorSurfaceIsOpen,
      beginNewEntry,
      beginEditEntry,
      beginDerivedEntry,
      deleteEntry: deleteEntryById,
      focusLemmaInput: () => editor.focusLemma(),
      editFormAt: entryEditFormAt,
      handleEscape,
      guardEdit, rememberFocus, editSection, filterTag,
      save: saveEntry, cancel: cancelEntryEdit, deleteSelectedEntry,
      refreshPreview: () => scheduleFullEntryMorphologyRefresh(),
      input: scheduleFullEntryMorphologyRefresh, autoIpa: applyAutoIpa,
      insertSymbol: insertSymbolIntoInput, createSource: beginSourceEntry,
    },
  } satisfies PageDescriptor;
}
