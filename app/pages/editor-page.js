// The page owns controls, focus and scroll. The workspace owns each
// manual edit and applies writes without selecting entries or navigating.
import { aText, t } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";
import { appConfirm, appEditSwitchPrompt, showToast } from "../core/dialogs.js";
import { appOverlays } from "../core/overlays.ts";
import { closeContextMenu } from "../core/context-menu.js";
import { showApiErrorToast } from "../core/api.ts";
import { LexicalNetwork } from "../components/lexical-network.js";
import { MorphologyView } from "../components/morphology-view.js";
import { SourceEditor } from "../components/source-editor.js";

export default (() => {
  let shell;
  let editor;
  const dom = {};
  // The full form is reused, even when reopening the same entry. Each opening
  // owns its save and at most one continuation that can leave the editor.
  let currentEdit = null;
  let partialEditHost = null;

  function init(shellApi) {
    shell = shellApi;
    editor = shell.editor;
    Object.assign(dom, {
      entryForm: document.querySelector("#entryForm"),
      entryDisplay: document.querySelector("#entryDisplay"),
      detailPanel: document.querySelector("#entryDetailPanel"),
      saveStatus: document.querySelector("#entrySaveStatus"),
      sourceEntryInput: document.querySelector("#sourceEntryInput"),
      editEntryButton: document.querySelector("#editEntryButton"),
      lemmaInput: document.querySelector("#lemmaInput"),
      pronunciationInput: document.querySelector("#pronunciationInput"),
      tagsInput: document.querySelector("#tagsInput"),
      notesInput: document.querySelector("#notesInput"),
      etymologyDescriptionInput: document.querySelector("#etymologyDescriptionInput"),
      entryMorphologyControls: document.querySelector("#entryMorphologyControls"),
    });

    SourceEditor.bind(dom.sourceEntryInput);
  }

  function rememberFocus(event) {
    if (currentEdit?.form.contains(event.target)) currentEdit.focus = event.target;
  }

  // Also guard synthetic actions and a drop from before the form went inert.
  function guardEdit(event) {
    if (currentEdit?.session.saving && currentEdit.form.contains(event.target)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  function editSection(event) {
    if (event.target.closest(".inline-partial-edit-form")) return;
    const section = event.target.closest("[data-edit-section]");
    if (!section || editingFullEntry()) return;
    event.preventDefault();
    if (section !== partialEditHost || !currentEdit?.session.saving) openPartialEdit(section.dataset.editSection);
  }

  function filterTag(tag) {
    const entry = shell.selectedEntry();
    if (entry) return shell.applyTagFilter(entry, tag);
  }

  function startEdit(form, opening, { returnEntryId = "" } = {}) {
    const edit = {
      form,
      focus: null,
      returnEntryId,
    };
    edit.session = shell.openEntryEdit(opening, {
      invalid: (missing) => {
        shell.closeMobileDrawers();
        showToast(shell.requirementMessage(missing));
        const { field } = missing[0];
        form.querySelector(`[name="${field}"], [data-field="${field}"]`)?.focus();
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
    currentEdit = edit;
  }

  function editingFullEntry() {
    return currentEdit?.form === dom.entryForm;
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
    const { unconfirmed, retryRisk } = currentEdit.session;
    if (retryRisk) return t(retryRisk === "entry" ? "entryCreationUnconfirmed" : "entryExamplesUnconfirmed");
    if (unconfirmed) return t("entrySaveUnconfirmed");
    return t(editingFullEntry() ? "fullEditSwitchPrompt" : "partialEditSwitchPrompt");
  }

  function renderDetail() {
    if (editingFullEntry() || currentEdit?.session.saving || currentEdit?.session.unconfirmed) return;
    const dictionary = shell.activeDictionary();

    if (!dictionary) {
      shell.finishStaleContentUpdate("detail");
      shell.setEntryDetailHasSettledContent(false);
      dom.entryDisplay.hidden = true;
      dom.entryForm.hidden = true;
      SourceEditor.stopCompletion(dom.sourceEntryInput);
      return;
    }

    const status = shell.detailStatus();
    // Quick entry can invalidate the detail under a partial edit. Until the edit
    // closes and reads it again, redraw the entry the edit started from.
    const entry = shell.selectedEntry() || currentEdit?.session.initial;
    const retainingStaleDetail = status === "loading" && shell.staleContentUpdateRetainsContent("detail");

    dom.entryForm.hidden = true;
    // Re-entering the editor refills the form, which resets the controller.
    SourceEditor.stopCompletion(dom.sourceEntryInput);
    if (retainingStaleDetail) {
      dom.entryDisplay.hidden = false;
      return;
    }

    // With nothing selected the panel stays empty; the list explains why.
    dom.entryDisplay.hidden = !entry && !shell.selectedEntryId();

    if (!entry) {
      shell.setEntryDetailHasSettledContent(false);
      if (shell.selectedEntryId()) {
        renderDetailStatus(status === "error"
          ? aText("无法加载词条详情", "Could not load entry details")
          : aText("加载中", "Loading"));
      }
      return;
    }

    renderEntryDisplay(entry);
    shell.setEntryDetailHasSettledContent(true);
  }

  // A selected entry that is loading or failed to load shows its status alone.
  function renderDetailStatus(status) {
    Object.assign(editor, { entry: null, status, tags: [], parts: [], visible: [], sources: [], derived: [], morphology: "" });
  }

  function renderEntryDisplay(entry) {
    const { showEmptyEntrySections: showEmptySections, entrySectionOrder } = shell.dictionarySettings();
    Object.assign(editor, editor.describeEntry(entry, shell), { order: entrySectionOrder, showEmpty: showEmptySections });
    // A write under a partial edit drops the relations, even if the detail is
    // still valid. Keep the sections on screen until the edit closes.
    const relations = shell.relationState(entry.id);
    if (!currentEdit || relations.status !== "idle") {
      renderEntryRelationSections(entry, relations);
    }
    const html = MorphologyView.displayHtml(entry, shell.activeDictionary().morphology);
    editor.morphology = html || (showEmptySections
      ? `<p class="muted-text">${escapeHtml(aText("没有生效的形态表", "No morphology tables apply"))}</p>` : "");
  }

  function sourceSummaries(relationState) {
    return relationState.status === "success"
      ? relationState.relation.sources.map((source) => source.matchedEntry).filter(Boolean) : [];
  }

  function renderEntryRelationSections(entry, relationState) {
    editor.resolved = relationState.status === "success";
    editor.sources = editor.sourceLinks(entry, editor.resolved ? relationState.relation : undefined, shell);
    renderDerivedEntries(relationState);
  }

  async function beginSourceEntry(owner, sourcePosition) {
    const source = owner.etymology?.sources?.[sourcePosition];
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

  function renderDerivedEntries(relationState) {
    const derived = relationState.status === "success" ? relationState.relation.derivedEntries : [];
    editor.derived = editor.derivedLinks(derived, shell);
    shell.afterUpdate(shell.syncGlassSurfaces);
  }

  function openDefinitions(entry) {
    editor.open(entry.definitions, (tags) => shell.serializeTagList(shell.arrangedTags(tags)));
  }

  // Only opening an edit fills its controls. An unrelated render or a
  // refreshed detail must not replace the live values and undo history.
  function startFullEdit(opening, options) {
    startEdit(dom.entryForm, { ...opening, section: "full", read: fullEntryFields }, options);
    shell.finishStaleContentUpdate("detail");
    dom.entryDisplay.hidden = true;
    dom.entryForm.hidden = false;
    const formEntry = currentEdit.session.initial;
    editor.full = formEntry;
    editor.order = shell.dictionarySettings().entrySectionOrder;
    dom.lemmaInput.value = formEntry.lemma || "";
    dom.pronunciationInput.value = formEntry.pronunciation || "";
    dom.tagsInput.value = shell.serializeTagList(shell.arrangedTags(formEntry.tags));
    dom.notesInput.value = formEntry.notes || "";
    const relations = shell.relationState(formEntry.id);
    SourceEditor.setReferences(dom.sourceEntryInput, formEntry, options?.sourceSummaries ?? sourceSummaries(relations));
    dom.etymologyDescriptionInput.value = formEntry.etymology?.description || "";
    openDefinitions(formEntry);
    MorphologyView.createEditor(dom.entryMorphologyControls, formEntry, fullEntryFormMorphologyPreview);
    renderDerivedEntries(relations);
    renderIpaKeyboard(shell.activeDictionary());
    shell.refreshAfterEntryChange();
    dom.lemmaInput.focus();
  }

  function collectDefinitions() {
    return editor.collect(shell.parseTagListText);
  }

  function fullEntryFields() {
    const lemma = dom.lemmaInput.value.trim();
    const tags = shell.parseTagListText(dom.tagsInput.value);
    const morphologyState = MorphologyView.editorFor(dom.entryMorphologyControls).collect();
    return {
      lemma,
      pronunciation: dom.pronunciationInput.value.trim(),
      tags,
      definitions: collectDefinitions(),
      etymology: {
        sources: SourceEditor.collectReferences(dom.sourceEntryInput),
        description: dom.etymologyDescriptionInput.value.trim(),
      },
      ...morphologyState,
      notes: dom.notesInput.value.trim(),
    };
  }

  // What the morphology editor matches and generates from while the full edit is open.
  function fullEntryFormMorphologyPreview() {
    return {
      lemma: dom.lemmaInput.value.trim(),
      tags: shell.parseTagListText(dom.tagsInput.value),
      definitions: collectDefinitions(),
    };
  }

  // Lemma, tags and definitions change which tables apply and what they generate.
  function scheduleFullEntryMorphologyRefresh(event) {
    if (!editingFullEntry() || (event && dom.entryMorphologyControls.contains(event.target))) {
      return;
    }
    const edit = currentEdit;
    clearTimeout(edit.morphologyTimer);
    edit.morphologyTimer = setTimeout(() => {
      if (edit !== currentEdit || edit.session.saving) return;
      edit.morphologyTimer = 0;
      MorphologyView.editorFor(dom.entryMorphologyControls)?.refresh();
    }, 200);
  }

  function renderIpaKeyboard(dictionary = shell.activeDictionary()) {
    editor.symbols = shell.dictionarySettings(dictionary).ipaKeyboard;
  }

  function insertSymbolIntoInput(symbol, input = dom.pronunciationInput) {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.value = `${input.value.slice(0, start)}${symbol}${input.value.slice(end)}`;
    const nextCursor = start + symbol.length;
    input.focus();
    input.setSelectionRange(nextCursor, nextCursor);
  }

  function applyAutoIpa(targetInput = dom.pronunciationInput, lemmaInput = dom.lemmaInput) {
    const lemma = lemmaInput.value.trim();
    if (!lemma) {
      showToast(t("ipaNeedsLemma"));
      return;
    }
    targetInput.value = shell.generateIpaFromLemma(lemma);
    showToast(t("ipaGenerated"));
  }

  async function entryToEdit() {
    const dictionary = shell.activeDictionaryInstance();
    const id = shell.selectedEntryId();
    if (!dictionary || !id || !(await closePendingEditsForPageSwitch())) return null;
    // Discarding an unconfirmed update invalidates the selected detail.
    const result = await shell.loadSelectedDetail();
    if (dictionary !== shell.activeDictionaryInstance() || id !== shell.selectedEntryId()) return null;
    return result?.status === "success" && result.entry === shell.selectedEntry() ? result.entry : null;
  }

  async function openPartialEdit(section) {
    const entry = await entryToEdit();
    if (!entry || currentEdit) return false;

    const host = dom.entryDisplay.querySelector(`[data-edit-section="${section}"]`);
    if (!host) {
      return;
    }

    const owner = shell.activeDictionaryInstance();
    const partial = { section, entry, key: Symbol(), tags: shell.serializeTagList(shell.arrangedTags(entry.tags)) };
    if (section === "definitions") openDefinitions(entry);
    if (section === "basic") renderIpaKeyboard();
    editor.partial = partial;
    await shell.afterUpdate();
    if (editor.partial !== partial) return false;
    const form = host.querySelector(".inline-partial-edit-form");
    if (currentEdit || !form || owner !== shell.activeDictionaryInstance() || shell.activeView() !== "editor"
      || entry !== shell.selectedEntry()) {
      editor.partial = null;
      return false;
    }
    partialEditHost = host;
    const body = partialEditBody();
    if (section === "etymology") {
      const input = body.querySelector('[data-field="sources"]');
      SourceEditor.setReferences(input, entry, sourceSummaries(shell.relationState(entry.id)));
      SourceEditor.bind(input);
    } else if (section === "morphology") {
      MorphologyView.createEditor(body.firstElementChild, entry, () => entry);
    }
    startEdit(form, { section, entry, read: () => partialEntryFields(section) });
    // Definitions open on the meaning; the tags field before it is secondary.
    (body.querySelector('[data-field="meaning"]') || body.querySelector("input, textarea"))?.focus();
    return true;
  }

  function partialEntryFields(section) {
    const body = partialEditBody();
    if (section === "basic") {
      return {
        lemma: body.querySelector('[data-field="lemma"]').value.trim(),
        pronunciation: body.querySelector('[data-field="pronunciation"]').value.trim(),
        tags: shell.parseTagListText(body.querySelector('[data-field="tags"]').value),
      };
    }
    if (section === "definitions") {
      return { definitions: collectDefinitions() };
    }
    if (section === "etymology") {
      return {
        etymology: {
          sources: SourceEditor.collectReferences(body.querySelector('[data-field="sources"]')),
          description: body.querySelector('[data-field="description"]').value.trim(),
        },
      };
    }
    if (section === "notes") {
      return { notes: body.querySelector('[data-field="notes"]').value.trim() };
    }
    return MorphologyView.editorFor(body.querySelector(".partial-morphology-controls")).collect();
  }

  function partialEditBody() {
    return partialEditHost?.querySelector(".partial-edit-body") || null;
  }

  // Whether a full or partial edit is open. Renders that only change the list keep it in place
  // (preserveEditorSurface), and an automatic selection leaves it alone.
  function editorSurfaceIsOpen() {
    return Boolean(currentEdit);
  }

  function removePartialEdit() {
    const partialSourceInput = partialEditHost.querySelector("#partialSourceEntryInput");
    if (partialSourceInput) SourceEditor.resetCompletion(partialSourceInput);
    editor.partial = null;
    partialEditHost = null;
  }

  // Closing the network passes its pending read. Leaving a partial edit
  // after quick entry may still need to reload the invalidated detail.
  async function waitForDetailFocus(pending) {
    if (!pending) {
      const loading = shell.detailStatus() === "loading";
      pending = shell.loadSelectedDetail();
      if (!loading) renderDetail();
    }
    // The trigger or section may be hidden or inert until the read settles.
    if (!appOverlays.top()) dom.detailPanel.focus({ preventScroll: true });
    const result = await pending;
    if (result?.status !== "success" || result.entry !== shell.selectedEntry()
      || shell.activeView() !== "editor" || currentEdit
      || document.activeElement !== dom.detailPanel || appOverlays.top()) return null;
    return result.entry;
  }

  // Keep keyboard users at the section they just edited instead of the body.
  async function focusClosedPartialEditHost(host) {
    if (!host) return;
    const entry = shell.selectedEntry() || await waitForDetailFocus();
    if (!entry || !host.isConnected || host.hidden) return;
    host.tabIndex = -1;
    host.addEventListener("blur", () => host.removeAttribute("tabindex"), { once: true });
    host.focus({ preventScroll: true });
  }

  async function beginNewEntry(readDraft = () => ({}), { sourceSummaries = [], sourceBinding } = {}) {
    const dictionary = shell.activeDictionaryInstance();
    if (!dictionary) {
      await shell.showView("manager");
      showToast(t("createDictionaryFirstToast"));
      return false;
    }
    if (!(await closePendingEditsForPageSwitch()) || currentEdit || dictionary !== shell.activeDictionaryInstance()) {
      return false;
    }

    // Quick entry stays editable while the previous form is saving.
    const draft = readDraft();
    const returnEntryId = shell.selectedEntryId();
    shell.setSelectedEntryId("");
    startFullEdit({ draft, sourceBinding }, { returnEntryId, sourceSummaries });
    return true;
  }

  async function beginDerivedEntry(sourceEntry) {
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
    if (!entry || currentEdit) return false;
    startFullEdit({ entry });
    return true;
  }

  // Dropping a new entry goes back to the entry shown before it was started; dropping an edit
  // keeps the entry.
  function discardEntryEdit(edit, navigating) {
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
    currentEdit?.session.cancel();
  }

  async function requestEditCancel() {
    const full = editingFullEntry();
    if (await currentEdit.session.leave("escape") && full) dom.editEntryButton.focus({ preventScroll: true });
  }

  function saveEntry(event) {
    event.preventDefault();
    if (event.target === currentEdit?.form) currentEdit.session.submit().catch((error) => console.error(error));
  }

  function lockEntryForm(edit) {
    const { form, focus } = edit;
    // A cell menu is mounted on the body, outside the inert subtree.
    closeContextMenu();
    edit.scrollTop = shell.pageScrollTop();
    edit.selection = focus?.selectionStart != null
      ? [focus.selectionStart, focus.selectionEnd, focus.selectionDirection]
      : null;
    form.setAttribute("aria-busy", "true");
    edit.statusTimer = setTimeout(() => { dom.saveStatus.hidden = false; }, 200);
    form.inert = true;
  }

  function unlockEntryForm(edit) {
    clearTimeout(edit.statusTimer);
    closeContextMenu();
    dom.saveStatus.hidden = true;
    edit.form.inert = false;
    edit.form.removeAttribute("aria-busy");
  }

  function restoreEntryFocus(edit) {
    shell.closeMobileDrawers();
    const { focus, selection } = edit;
    // A modal opened during the write owns the next keystroke.
    if (!appOverlays.top()?.trapFocus && edit.form.contains(focus)) {
      focus.focus({ preventScroll: true });
      if (selection) focus.setSelectionRange(...selection);
    }
    if (edit.morphologyTimer) {
      clearTimeout(edit.morphologyTimer);
      edit.morphologyTimer = 0;
      MorphologyView.editorFor(dom.entryMorphologyControls)?.refresh();
    }
    shell.scrollPageTo(edit.scrollTop);
  }

  function entrySaveFailed(edit, result) {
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

  function finishEntrySave(edit, savedEntry, navigating) {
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
      shell.scheduleEntryCardScroll(savedEntry.id, shell.prepareRootModeEntryNavigation(savedEntry.id));
    }
    showToast(t(savedEntry ? "savedEntry" : "noChangesToSave"));
  }

  async function deleteSelectedEntry() {
    await deleteEntryById(shell.selectedEntry());
  }

  async function deleteEntryById(entry) {
    const dictionary = shell.activeDictionaryInstance();
    if (currentEdit?.session.saving || !dictionary || !entry?.id) {
      return false;
    }

    const confirmed = await appConfirm(`${t("deleteConfirmEntry")} “${entry.lemma}”?`, { danger: true });
    if (!confirmed || currentEdit?.session.saving || shell.activeDictionaryInstance() !== dictionary) {
      return false;
    }

    const edit = currentEdit;
    const selected = shell.selectedEntryId();
    const replacement = selected === entry.id ? shell.adjacentLoadedEntryId(entry.id) : selected;
    const record = shell.beginEntryDeletion(dictionary);
    try {
      const deleted = await shell.deleteEntry(dictionary.id, entry.id);
      const detail = shell.activeDictionaryInstance() === dictionary && shell.selectedEntry();
      await record(deleted, detail && detail.id !== entry.id ? [detail] : []);
      if (shell.activeDictionaryInstance() !== dictionary) return true;

      // Reconcile the list even if another edit opened. Only the original
      // selection and editor can authorize closing or scrolling.
      const visible = shell.activeView() === "editor";
      const sameContext = visible && currentEdit === edit && shell.selectedEntryId() === selected;
      if (shell.selectedEntryId() === entry.id && (!currentEdit || currentEdit === edit)) {
        shell.setSelectedEntryId(sameContext ? replacement : "");
        closeEditor();
      }
      // A new entry started from the deleted one no longer goes back to it.
      if (currentEdit?.returnEntryId === entry.id) currentEdit.returnEntryId = "";
      if (visible) {
        shell.refreshAfterEntryChange();
        if (sameContext && replacement) shell.scheduleEntryCardScroll(replacement);
      } else {
        shell.notifyEntryDeleted(entry.id);
      }
      showToast(t("deletedEntry"));
      return true;
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
      return false;
    }
  }

  function entryEditFormAt(target) {
    return currentEdit?.form.contains(target) ? currentEdit.form : null;
  }

  // Back to the detail, without a draft or a partial form; the caller re-renders and moves focus.
  function closeEditor() {
    if (currentEdit?.morphologyTimer) clearTimeout(currentEdit.morphologyTimer);
    currentEdit?.session.close();
    editor.definitions.splice(0);
    editor.full = null;
    if (partialEditHost) removePartialEdit();
    currentEdit = null;
  }

  // Only the open editor receives summaries. It owns the input and can
  // fill in cards without resetting the rest of the draft.
  function relationLoaded(entry) {
    const relations = shell.relationState(entry.id);
    if (editingFullEntry()) {
      renderDerivedEntries(relations);
      SourceEditor.addSummaries(dom.sourceEntryInput, sourceSummaries(relations));
      return;
    }
    renderEntryRelationSections(entry, relations);
    const input = partialEditHost?.querySelector("#partialSourceEntryInput");
    if (input) SourceEditor.addSummaries(input, sourceSummaries(relations));
  }

  // Escape in a partial form asks to cancel it. In the full editor it does too, also when focus
  // fell back to the body after a click on empty form space; elsewhere, such as the search box,
  // Escape keeps its own meaning.
  function handleEscape(event) {
    if (!currentEdit || event.isComposing) return false;
    const onBody = event.target === document.body && (editingFullEntry() || currentEdit.session.saving);
    if (!onBody && !entryEditFormAt(event.target)) return false;
    event.preventDefault();
    requestEditCancel().catch((error) => console.error(error));
    return true;
  }

  // Ctrl/Cmd+S submits the open partial form first, then the full editor.
  function handleSaveShortcut(event) {
    if (!currentEdit) return false;
    event.preventDefault();
    if (!currentEdit.session.saving && !event.repeat) currentEdit.form.requestSubmit();
    return true;
  }

  return {
    id: "editor",
    init,
    render(dictionary, options) {
      shell.renderPartFilter();
      shell.renderEntries();
      if (!options.preserveEditorSurface) {
        renderDetail();
        LexicalNetwork.render();
      }
    },
    renderLocale() {
      shell.renderPartFilter();
      shell.renderEntries();
      renderDetail();
      LexicalNetwork.render();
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
      focusLemmaInput: () => dom.lemmaInput.focus(),
      editFormAt: entryEditFormAt,
      handleEscape,
      guardEdit, rememberFocus, editSection, filterTag,
      save: saveEntry, cancel: cancelEntryEdit, deleteSelectedEntry,
      refreshPreview: () => scheduleFullEntryMorphologyRefresh(),
      input: scheduleFullEntryMorphologyRefresh, autoIpa: applyAutoIpa,
      insertSymbol: insertSymbolIntoInput, createSource: beginSourceEntry,
    },
  };
})();
