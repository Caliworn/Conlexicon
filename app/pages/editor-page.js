// The entry editor page: the detail of the selected entry, its partial edits and the full
// editor, with their drafts, forms and events. The shell keeps the selection, the list and
// filters, the detail and relation caches, the stale content placeholders, the hover cards, the
// write-back after saving and the root mode navigation; the page reads and changes the
// selection and uses those through init(shell) (docs/APP_SHELL_SPEC.md 5.3).
import { orderSourceReferences } from "../../lib/source-reference-model.mts";
import { aText, formatText, t } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";
import { appConfirm, appEditSwitchPrompt, showToast } from "../core/dialogs.js";
import { closeContextMenu } from "../core/context-menu.js";
import { api, showApiErrorToast } from "../core/api.js";
import { DefinitionForm } from "../components/definition-form.js";
import { GlossView } from "../components/gloss-view.js";
import { LexicalNetwork } from "../components/lexical-network.js";
import { MorphologyView } from "../components/morphology-view.js";
import { SourceEditor } from "../components/source-editor.js";
import * as dictionaryData from "../../lib/dictionary-data-model.mts";
import * as morphologyModel from "../../lib/morphology-model.mts";
import * as tagModel from "../../lib/tag-model.mts";

export default (() => {
  const ENTRY_SAVE_TIMEOUT_MS = 30_000;
  let shell;
  const dom = {};
  // The full form is reused, even when reopening the same entry. Each opening
  // owns its save and at most one continuation that can leave the editor.
  let currentEdit = null;
  let partialEditSection = "";
  let partialEditHost = null;
  let entryDraft = null;
  // Summaries for sources prefilled into an unsaved draft, which has no relation DTO yet.
  const entryDraftSourceSummaries = new WeakMap();
  const sourceCreationContexts = new WeakMap();
  // The entry shown before a new entry was started, for going back to it when the draft is dropped.
  const newEntryReturnIds = new WeakMap();

  function init(shellApi) {
    shell = shellApi;
    Object.assign(dom, {
      entryForm: document.querySelector("#entryForm"),
      entryDisplay: document.querySelector("#entryDisplay"),
      saveStatus: document.querySelector("#entrySaveStatus"),
      sourceEntryInput: document.querySelector("#sourceEntryInput"),
      displayLemma: document.querySelector("#displayLemma"),
      displayPronunciation: document.querySelector("#displayPronunciation"),
      displayPart: document.querySelector("#displayPart"),
      displayTags: document.querySelector("#displayTags"),
      displayDefinitionsSection: document.querySelector("#displayDefinitionsSection"),
      displayDefinitions: document.querySelector("#displayDefinitions"),
      displayEtymologySection: document.querySelector("#displayEtymologySection"),
      displayDerivedSection: document.querySelector("#displayDerivedSection"),
      displayMorphologySection: document.querySelector("#displayMorphologySection"),
      displayEntryNotesSection: document.querySelector("#displayEntryNotesSection"),
      editEntryButton: document.querySelector("#editEntryButton"),
      focusEntryListButton: document.querySelector("#focusEntryListButton"),
      openLexicalNetworkButton: document.querySelector("#openLexicalNetworkButton"),
      displayEntryNotes: document.querySelector("#displayEntryNotes"),
      displayMorphology: document.querySelector("#displayMorphology"),
      displayEtymology: document.querySelector("#displayEtymology"),
      displayDerived: document.querySelector("#displayDerived"),
      fullEditDerivedSection: document.querySelector("#fullEditDerivedSection"),
      fullEditDerived: document.querySelector("#fullEditDerived"),
      entryMode: document.querySelector("#entryMode"),
      entryFormTitle: document.querySelector("#entryFormTitle"),
      deleteEntryButton: document.querySelector("#deleteEntryButton"),
      entryId: document.querySelector("#entryId"),
      lemmaInput: document.querySelector("#lemmaInput"),
      pronunciationInput: document.querySelector("#pronunciationInput"),
      tagsInput: document.querySelector("#tagsInput"),
      notesInput: document.querySelector("#notesInput"),
      etymologyDescriptionInput: document.querySelector("#etymologyDescriptionInput"),
      definitionFormList: document.querySelector("#definitionFormList"),
      entryMorphologyControls: document.querySelector("#entryMorphologyControls"),
      ipaKeyboard: document.querySelector("#ipaKeyboard"),
      addDefinitionButton: document.querySelector("#addDefinitionButton"),
      autoIpaButton: document.querySelector("#autoIpaButton"),
      cancelEditButton: document.querySelector("#cancelEditButton"),
    });

    for (const root of [dom.entryForm, dom.entryDisplay]) {
      root.addEventListener("focusin", (event) => {
        if (currentEdit?.form.contains(event.target)) currentEdit.focus = event.target;
      });
      // inert handles real input. Also guard delegated actions triggered by
      // scripts, including a drop from a drag started before the save.
      for (const type of ["click", "keydown", "dragstart", "drop"]) {
        root.addEventListener(type, (event) => {
          if (currentEdit?.save && currentEdit.form.contains(event.target)) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        }, { capture: true });
      }
    }

    dom.definitionFormList.addEventListener("click", (event) => {
      const optionalButton = event.target.closest('[data-action="add-definition-optional"]');
      if (optionalButton) {
        DefinitionForm.showOptionalField(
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
      DefinitionForm.render(dom.definitionFormList, DefinitionForm.states(dom.definitionFormList));
    });

    dom.entryDisplay.addEventListener("contextmenu", (event) => {
      if (event.target.closest(".inline-partial-edit-form")) {
        return;
      }
      const section = event.target.closest("[data-edit-section]");
      if (!section || editingFullEntry()) {
        return;
      }
      event.preventDefault();
      if (section !== partialEditHost || !currentEdit?.save) openPartialEdit(section.dataset.editSection);
    });

    dom.entryDisplay.addEventListener("click", async (event) => {
      const exampleButton = event.target.closest("[data-open-example-item]");
      if (exampleButton) {
        shell.openCorpusItem(exampleButton.dataset.openExampleItem).catch((error) => console.error(error));
        return;
      }

      const tagTarget = event.target.closest("[data-entry-tag-index]");
      if (tagTarget && dom.entryDisplay.contains(tagTarget)) {
        const entry = shell.selectedEntry();
        if (entry) {
          event.preventDefault();
          event.stopPropagation();
          shell.applyTagFilter(entry, tagTarget.dataset.entryTagValue || "");
        }
        return;
      }

      const cancelButton = event.target.closest('[data-action="cancel-partial-edit"]');
      if (cancelButton) {
        cancelEntryEdit();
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
        const list = partialDefinitionList();
        const definitions = DefinitionForm.states(list);
        definitions.push(dictionaryData.normalizeDefinition());
        DefinitionForm.render(list, definitions);
        return;
      }

      const optionalButton = event.target.closest('[data-action="add-definition-optional"]');
      if (optionalButton) {
        DefinitionForm.showOptionalField(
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
      DefinitionForm.render(partialDefinitionList(), DefinitionForm.states(partialDefinitionList()));
    });

    dom.entryDisplay.addEventListener("submit", saveEntry);

    SourceEditor.bind(dom.sourceEntryInput);

    dom.addDefinitionButton.addEventListener("click", () => {
      const definitions = DefinitionForm.states(dom.definitionFormList);
      definitions.push(dictionaryData.normalizeDefinition());
      DefinitionForm.render(dom.definitionFormList, definitions);
    });

    dom.editEntryButton.addEventListener("click", beginEditEntry);

    dom.autoIpaButton.addEventListener("click", () => applyAutoIpa());
    dom.cancelEditButton.addEventListener("click", cancelEntryEdit);
    dom.deleteEntryButton.addEventListener("click", deleteSelectedEntry);
    dom.entryForm.addEventListener("submit", saveEntry);
    dom.entryForm.addEventListener("input", scheduleFullEntryMorphologyRefresh);
    dom.entryForm.addEventListener("click", (event) => {
      // Adding or removing a definition changes the contexts without an input event.
      if (event.target.closest('[data-action$="definition"]')) scheduleFullEntryMorphologyRefresh(event);
    });
  }

  function startEdit(form) {
    currentEdit = {
      form,
      dictionaryId: shell.activeDictionary().id,
      entry: shell.selectedEntry(),
      focus: null,
      save: null,
      leaving: false,
      unconfirmed: false,
    };
  }

  function editingFullEntry() {
    return currentEdit?.form === dom.entryForm;
  }

  function entryFormIsDirty() {
    if (!currentEdit) return false;
    if (currentEdit.save || currentEdit.unconfirmed) return true;
    return editingFullEntry() ? fullEntryFormIsDirty() : partialEntryFormIsDirty();
  }

  async function closePendingEditsForPageSwitch() {
    const edit = currentEdit;
    if (!edit) return true;
    if (edit.leaving || edit.confirmingRetry) return false;

    edit.leaving = true;
    try {
      // Discard cannot undo a write already sent. Only this caller may
      // continue to its destination when the shared result arrives.
      if (edit.save) return await edit.save;
      const full = editingFullEntry();
      const settings = shell.dictionarySettings();
      let action = "discard";
      if (entryFormIsDirty()) {
        action = full ? settings.fullEditPageSwitchAction : settings.partialEditPageSwitchAction;
        if (edit.unconfirmed || action === "prompt") {
          action = await appEditSwitchPrompt(editSwitchMessage());
        }
      }
      if (edit !== currentEdit) return false;
      if (action === "save") return await saveEntry();
      if (action !== "discard") return false;
      discardEntryEdit();
      return true;
    } catch (error) {
      console.error(error);
      return false;
    } finally {
      edit.leaving = false;
    }
  }

  function editSwitchMessage() {
    if (currentEdit.unconfirmed) return t(currentEdit.entry ? "entrySaveUnconfirmed" : "entryCreationUnconfirmed");
    return t(editingFullEntry() ? "fullEditSwitchPrompt" : "partialEditSwitchPrompt");
  }

  function renderDetail(options = {}) {
    if (currentEdit?.save || currentEdit?.unconfirmed) return;
    const dictionary = shell.activeDictionary();
    const isEditing = editingFullEntry();

    if (!dictionary) {
      shell.finishStaleContentUpdate("detail");
      shell.setEntryDetailHasSettledContent(false);
      dom.entryDisplay.hidden = true;
      dom.entryForm.hidden = true;
      SourceEditor.stopCompletion(dom.sourceEntryInput);
      return;
    }

    if (isEditing) {
      shell.finishStaleContentUpdate("detail");
      dom.entryDisplay.hidden = true;
      dom.entryForm.hidden = false;
      if (!options.preserveEditorForm) {
        fillEntryForm(currentEdit.entry || entryDraft);
      }
      return;
    }

    const detailStateMatchesSelection = shell.selectedEntryDetailState().dictionaryId === dictionary.id
      && shell.selectedEntryDetailState().entryId === shell.selectedEntryId();
    if (
      shell.selectedEntryId()
      && !shell.selectedEntry()
      && !(detailStateMatchesSelection && shell.selectedEntryDetailState().status === "error")
    ) {
      shell.ensureSelectedEntryDetailLoaded();
    }
    const entry = shell.selectedEntry();
    const retainingStaleDetail = Boolean(
      !entry
      && shell.selectedEntryDetailState().dictionaryId === dictionary.id
      && shell.selectedEntryDetailState().entryId === shell.selectedEntryId()
      && shell.selectedEntryDetailState().status === "loading"
      && shell.selectedEntryDetailState().staleEntry
      && shell.staleContentUpdateRetainsContent("detail")
    );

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
        renderDetailStatus(shell.selectedEntryDetailState().status === "error"
          ? aText("无法加载词条详情", "Could not load entry details")
          : aText("加载中", "Loading"));
      }
      return;
    }

    renderEntryDisplay(entry);
    shell.setEntryDetailHasSettledContent(true);
  }

  // A selected entry that is loading or failed to load shows its status alone.
  function renderDetailStatus(title) {
    dom.displayLemma.textContent = title;
    dom.displayPronunciation.textContent = "";
    dom.displayPronunciation.hidden = true;
    dom.displayPart.textContent = "";
    dom.displayPart.hidden = true;
    dom.displayPart.classList.remove("highlight-tag");
    delete dom.displayPart.dataset.entryTagIndex;
    delete dom.displayPart.dataset.entryTagValue;
    dom.displayTags.innerHTML = "";
    dom.displayDefinitionsSection.hidden = true;
    dom.displayDefinitions.innerHTML = "";
    dom.displayEtymologySection.hidden = true;
    dom.displayDerivedSection.hidden = true;
    dom.displayMorphologySection.hidden = true;
    dom.displayEntryNotesSection.hidden = true;
    dom.editEntryButton.hidden = true;
    dom.focusEntryListButton.hidden = true;
    dom.openLexicalNetworkButton.hidden = true;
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
    const text = shell.tagIdentityText(shell.activeTagDisplayIdentity(tag));
    const stateKey = DETAIL_TAG_STATE_TEXT_KEYS[state];
    const label = stateKey ? formatText("tagWithSource", { tag: text, source: t(stateKey) }) : text;
    return `data-entry-tag-index="${index}" data-entry-tag-value="${escapeHtml(tag)}" aria-label="${escapeHtml(label)}"${stateKey
      ? ` data-app-tooltip="always" data-app-tooltip-label="${escapeHtml(t(stateKey))}"`
      : ""}`;
  }

  // Only "from definitions" is a plain source; every other state is a problem
  // the quality check reports as well.
  function detailTagHtml(tag, index, { state = "", highlight = false, fuzzy = false } = {}) {
    const identity = shell.activeTagDisplayIdentity(tag);
    const classes = [
      shell.tagIsPart(tag) ? "part-badge-item" : "outline-chip",
      state ? `tag-state ${state === "definition" ? "tag-state-source" : "tag-state-problem"}` : "",
      shell.tagIsRedHighlighted(tag) ? "highlight-tag" : "",
    ].filter(Boolean).join(" ");
    const label = highlight ? shell.highlightSearchText(identity.label, fuzzy) : escapeHtml(identity.label);
    const rawHtml = identity.rawLabel ? `<small class="tag-identity-raw">${escapeHtml(identity.rawLabel)}</small>` : "";
    return `<span class="${classes}" ${detailTagAttributes(tag, index, state)}><span>${label}</span>${rawHtml}</span>`;
  }

  function definitionTagLayerStates(entry, dictionary = shell.activeDictionary()) {
    return tagModel.definitionTagLayerStates({
      ...entry,
      definitions: (entry.definitions || []).map((definition) => ({
        ...definition,
        tags: shell.arrangedTags(definition.tags || [], dictionary),
      })),
    }, shell.tagRegistry(dictionary));
  }

  // The header shows the effective tags. A tag not only on the entry comes from
  // the definitions, repeats a definition tag, or mixes part-of-speech levels.
  function entryHeaderTagStates(entry, layerStates) {
    const entryTags = new Set(entry.tags || []);
    // A definition-only tag has the same layer state on every definition.
    const definitionTagStates = new Map(layerStates.flatMap((definition) => (
      definition.tags.map(({ tag, state }) => [tag, state])
    )));
    return shell.entryEffectiveTags(entry).map((tag) => ({
      tag,
      state: !definitionTagStates.has(tag)
        ? ""
        : (entryTags.has(tag) ? "repeatsDefinition" : (definitionTagStates.get(tag) || "definition")),
    }));
  }

  function definitionTagsHtml(definitionState) {
    const { fields, fuzzyFields } = shell.entrySearchQueryOptions();
    return definitionState.tags
      .map(({ tag, state }, index) => detailTagHtml(tag, index, {
        state: state === "duplicate" ? "repeatsEntry" : state,
        highlight: fields.has("tags"),
        fuzzy: fuzzyFields.has("tags"),
      }))
      .join("");
  }

  function renderEntryDisplay(entry) {
    const showEmptySections = shell.dictionarySettings().showEmptyEntrySections;
    const layerStates = definitionTagLayerStates(entry);
    const definitionStates = new Map((entry.definitions || []).map((definition, index) => [definition, layerStates[index]]));
    const headerTags = entryHeaderTagStates(entry, layerStates);
    const partTags = headerTags.filter(({ tag }) => shell.tagIsPart(tag));
    const otherTags = headerTags.filter(({ tag }) => !shell.tagIsPart(tag));
    dom.editEntryButton.hidden = false;
    dom.focusEntryListButton.hidden = false;
    dom.openLexicalNetworkButton.hidden = false;
    dom.displayLemma.textContent = entry.lemma;
    dom.displayPronunciation.textContent = entry.pronunciation;
    dom.displayPronunciation.hidden = !entry.pronunciation;
    dom.displayPart.innerHTML = partTags
      .map(({ tag, state }, index) => detailTagHtml(tag, index, { state }))
      .join("");
    dom.displayPart.hidden = !partTags.length;
    dom.displayPart.classList.remove("highlight-tag");
    delete dom.displayPart.dataset.entryTagIndex;
    delete dom.displayPart.dataset.entryTagValue;
    dom.displayTags.innerHTML = otherTags
      .map(({ tag, state }, index) => detailTagHtml(tag, index, { state }))
      .join("");

    dom.displayDefinitions.innerHTML = "";
    const visibleDefinitions = (entry.definitions || []).filter((definition) => (
      definition.meaning || (definition.examples || []).length || definition.note || (definition.tags || []).length
    ));
    dom.displayDefinitionsSection.hidden = !visibleDefinitions.length && !showEmptySections;
    if (!visibleDefinitions.length) {
      dom.displayDefinitions.append(shell.emptyState(t("missingDefinition"), ""));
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
          ${(definition.examples || []).length ? `<div class="example-box">${definition.examples.map((example) => `<div class="example-item"><div class="example-item-content">${GlossView.exampleHtml(example.content, shell.dictionarySettings())}</div><button class="example-open-button" type="button" data-open-example-item="${escapeHtml(example.itemId)}" data-app-tooltip="always" data-i18n-aria-label="openCorpusItem" aria-label="${escapeHtml(t("openCorpusItem"))}"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"></path></svg></button></div>`).join("")}</div>` : ""}
          ${definition.note ? `<p class="definition-note">${escapeHtml(definition.note)}</p>` : ""}
        </div>
      `;
      dom.displayDefinitions.append(item);
    });

    renderEntryRelationSections(entry, showEmptySections);
    renderMorphologyDisplay(entry, showEmptySections);
    dom.displayEntryNotesSection.hidden = !entry.notes && !showEmptySections;
    dom.displayEntryNotes.textContent = entry.notes || "";
    applyEntryDisplaySectionOrder();
  }

  function renderMorphologyDisplay(entry, showEmptySections) {
    const html = MorphologyView.displayHtml(entry, shell.activeDictionary().morphology);
    dom.displayMorphologySection.hidden = !html && !showEmptySections;
    dom.displayMorphology.innerHTML = html
      || (showEmptySections ? `<p class="muted-text">${escapeHtml(aText("没有生效的形态表", "No morphology tables apply"))}</p>` : "");
  }

  function applyEntryDisplaySectionOrder() {
    const sections = {
      definitions: dom.displayDefinitionsSection,
      etymology: dom.displayEtymologySection,
      derived: dom.displayDerivedSection,
      morphology: dom.displayMorphologySection,
      notes: dom.displayEntryNotesSection,
    };
    shell.dictionarySettings().entrySectionOrder
      .forEach((section) => dom.entryDisplay.append(sections[section]));
  }

  function renderEntryRelationSections(entry, showEmptySections = false) {
    const relationState = shell.entryRelationStateForEntry(shell.activeDictionary(), entry);
    renderEtymology(entry, showEmptySections, relationState);
    renderDerivedEntries(entry, relationState);
  }

  function renderEtymology(entry, showEmptySections = false, relationState = { status: "loading", relation: null }) {
    const sources = entry.etymology?.sources || [];
    const description = entry.etymology?.description || "";
    dom.displayEtymologySection.hidden = !sources.length && !description && !showEmptySections;
    dom.displayEtymology.innerHTML = "";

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
          const detail = SourceEditor.homographDetail(summary, boundSources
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
            shell.applyEntrySummaryTooltip(button, summary, accessibleName);
          }
          button.addEventListener("click", () => shell.switchToEntry(sourceRelation.matchedEntryId));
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
      dom.displayEtymology.append(sourceRow);
    }

    if (description) {
      const paragraph = document.createElement("p");
      paragraph.textContent = description;
      dom.displayEtymology.append(paragraph);
    }
  }

  async function beginSourceEntry(owner, sourcePosition) {
    const source = owner.etymology?.sources?.[sourcePosition];
    const lemma = source?.text?.trim();
    if (!lemma || source.entryId) {
      return false;
    }
    const context = {
      dictionaryId: shell.activeDictionary().id,
      ownerEntryId: owner.id,
      sourcePosition,
      expectedUpdatedAt: owner.updatedAt,
      expectedSources: owner.etymology.sources.map((item) => ({ ...item })),
    };
    const started = await beginNewEntry({ lemma });
    if (started) sourceCreationContexts.set(entryDraft, context);
    return started;
  }

  function renderDerivedEntries(entry, relationState = shell.entryRelationStateForEntry(shell.activeDictionary(), entry)) {
    const derived = relationState.status === "success" ? relationState.relation.derivedEntries || [] : [];
    dom.displayDerivedSection.hidden = !derived.length;
    renderDerivedEntryList(dom.displayDerived, derived, shell.activeDictionary(), { interactive: true });
    // Relations can arrive after the main view render; reconcile replaced cards too.
    shell.syncGlassSurfaces();
  }

  function renderFullEditDerivedEntries(entry) {
    const relationState = entry?.id
      ? shell.entryRelationStateForEntry(shell.activeDictionary(), entry)
      : { status: "idle", relation: null };
    const derived = relationState.status === "success" ? relationState.relation.derivedEntries || [] : [];
    dom.fullEditDerivedSection.hidden = !derived.length;
    renderDerivedEntryList(dom.fullEditDerived, derived, shell.activeDictionary(), { interactive: false });
    shell.syncGlassSurfaces();
  }

  function renderDerivedEntryList(container, derived = [], dictionary = shell.activeDictionary(), { interactive = true } = {}) {
    container.innerHTML = "";
    derived.forEach((derivedEntry) => {
      const card = document.createElement(interactive ? "button" : "div");
      if (interactive) {
        card.type = "button";
      }
      card.className = interactive ? "derived-link" : "derived-link derived-readonly";
      const partText = shell.entryPartText(derivedEntry, dictionary);
      card.innerHTML = `
        <strong>${escapeHtml(derivedEntry.lemma)}</strong>
        ${partText ? `<span>${escapeHtml(partText)}</span>` : ""}
      `;
      shell.applyEntrySummaryTooltip(card, derivedEntry, [derivedEntry.lemma, partText].filter(Boolean).join(" "));
      if (interactive) {
        card.addEventListener("click", () => shell.switchToEntry(derivedEntry.id));
      } else {
        card.tabIndex = 0;
      }
      container.append(card);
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

    dom.entryMode.textContent = isEditing ? t("edit") : t("new");
    dom.entryFormTitle.textContent = isEditing ? formEntry.lemma : t("entry");
    dom.deleteEntryButton.hidden = !isEditing;
    dom.entryId.value = formEntry.id || "";
    dom.lemmaInput.value = formEntry.lemma || "";
    dom.pronunciationInput.value = formEntry.pronunciation || "";
    dom.tagsInput.value = shell.serializeTagList(shell.arrangedTags(formEntry.tags));
    dom.notesInput.value = formEntry.notes || "";
    SourceEditor.setReferences(dom.sourceEntryInput, formEntry.etymology?.sources || []);
    dom.etymologyDescriptionInput.value = formEntry.etymology?.description || "";
    DefinitionForm.render(dom.definitionFormList, formEntry.definitions);
    MorphologyView.createEditor(dom.entryMorphologyControls, formEntry, fullEntryFormMorphologyPreview);
    renderFullEditDerivedEntries(formEntry);
    applyFullEntrySectionOrder();
    renderIpaKeyboard(shell.activeDictionary());
  }

  function applyFullEntrySectionOrder() {
    const sections = Object.fromEntries(
      [...dom.entryForm.querySelectorAll("[data-entry-form-section]")]
        .map((section) => [section.dataset.entryFormSection, section]),
    );
    const actions = dom.entryForm.querySelector(".form-actions");
    if (!actions) {
      return;
    }
    shell.dictionarySettings().entrySectionOrder
      .forEach((section) => actions.before(sections[section]));
  }

  function collectDefinitions() {
    return DefinitionForm.definitions(dom.definitionFormList);
  }

  // Tags are a set: reordering them in an input is not an edit.
  function tagSetSnapshot(tags) {
    return shell.normalizeTagList(tags).sort();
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
        .filter(dictionaryData.definitionHasContent),
      etymology: {
        sources: orderSourceReferences(entry.etymology?.sources || []).map((source) => source.entryId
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
    return shell.stableJson(entrySemanticSnapshot(left)) === shell.stableJson(entrySemanticSnapshot(right));
  }

  function fullEntryFormCandidate(existing) {
    const lemma = dom.lemmaInput.value.trim();
    const tags = shell.parseTagListText(dom.tagsInput.value);
    const morphologyState = MorphologyView.editorFor(dom.entryMorphologyControls).collect();
    return {
      ...(existing || {}),
      id: existing?.id || "",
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
    if (!editingFullEntry() || dom.entryMorphologyControls.contains(event.target)) {
      return;
    }
    const edit = currentEdit;
    clearTimeout(edit.morphologyTimer);
    edit.morphologyTimer = setTimeout(() => {
      if (edit !== currentEdit || edit.save) return;
      edit.morphologyTimer = 0;
      MorphologyView.editorFor(dom.entryMorphologyControls)?.refresh();
    }, 200);
  }

  function fullEntryFormIsDirty() {
    if (dom.entryForm.hidden) {
      return false;
    }
    const existing = currentEdit.entry;
    const candidate = fullEntryFormCandidate(existing);
    return existing
      ? !entriesHaveSameSemantics(candidate, existing)
      : !entriesHaveSameSemantics(candidate, shell.createEntryDraft());
  }

  function renderIpaKeyboard(dictionary = shell.activeDictionary()) {
    const symbols = shell.dictionarySettings(dictionary).ipaKeyboard;
    dom.ipaKeyboard.innerHTML = "";
    symbols.forEach((symbol) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ipa-key";
      button.dataset.controlTone = "neutral";
      button.textContent = symbol;
      button.setAttribute("aria-label", formatText("insertSymbol", { symbol }));
      button.addEventListener("click", () => insertPronunciationSymbol(symbol));
      dom.ipaKeyboard.append(button);
    });
  }

  function renderPartialIpaKeyboard(dictionary = shell.activeDictionary()) {
    const keyboard = partialEditBody()?.querySelector(".partial-ipa-keyboard");
    const input = partialEditBody()?.querySelector('[data-field="pronunciation"]');
    if (!keyboard || !input) {
      return;
    }
    keyboard.innerHTML = "";
    shell.dictionarySettings(dictionary).ipaKeyboard.forEach((symbol) => {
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
    insertSymbolIntoInput(symbol, dom.pronunciationInput);
  }

  function insertSymbolIntoInput(symbol, input) {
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

  async function openPartialEdit(section) {
    if (partialEditHost && !(await closePendingEditsForPageSwitch())) {
      return false;
    }
    // Discarding an unconfirmed update invalidates the selected detail.
    if (!shell.selectedEntry()) await shell.ensureSelectedEntryDetailLoaded();
    const entry = shell.selectedEntry();
    if (!entry || currentEdit) {
      return false;
    }

    const host = dom.entryDisplay.querySelector(`[data-edit-section="${section}"]`);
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
          <input data-field="tags" maxlength="180" value="${escapeHtml(shell.serializeTagList(shell.arrangedTags(entry.tags)))}">
          <small class="field-help" data-i18n="tagsHelp">${escapeHtml(t("tagsHelp"))}</small>
        </label>
      `;
      renderPartialIpaKeyboard();
    } else if (section === "definitions") {
      const list = document.createElement("div");
      list.className = "definition-form-list";
      list.dataset.partialDefinitions = "true";
      body.append(list);
      DefinitionForm.render(list, entry.definitions);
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
      SourceEditor.setReferences(body.querySelector('[data-field="sources"]'), entry.etymology?.sources || []);
      SourceEditor.bind(body.querySelector('[data-field="sources"]'));
    } else if (section === "morphology") {
      body.innerHTML = `<div class="entry-morphology-controls partial-morphology-controls"></div>`;
      MorphologyView.createEditor(body.firstElementChild, entry, () => entry);
    } else if (section === "notes") {
      body.innerHTML = `
        <textarea data-field="notes" rows="6" aria-labelledby="${escapeHtml(headingLabel?.id || "")}">${escapeHtml(entry.notes || "")}</textarea>
      `;
    } else {
      removePartialEdit();
      return;
    }

    startEdit(form);
    // Definitions open on the meaning; the tags field before it is secondary.
    (body.querySelector('[data-field="meaning"]') || body.querySelector("input, textarea"))?.focus();
    return true;
  }

  // The partial definitions edit renders into its own list inside the open partial form.
  function partialDefinitionList() {
    return partialEditBody()?.querySelector('[data-partial-definitions="true"]');
  }

  function collectPartialDefinitions() {
    return DefinitionForm.definitions(partialDefinitionList());
  }

  function partialEntryFormCandidate(entry) {
    const body = partialEditBody();
    if (partialEditSection === "basic") {
      return {
        ...entry,
        lemma: body.querySelector('[data-field="lemma"]').value.trim(),
        pronunciation: body.querySelector('[data-field="pronunciation"]').value.trim(),
        tags: shell.parseTagListText(body.querySelector('[data-field="tags"]').value),
      };
    }
    if (partialEditSection === "definitions") {
      return { ...entry, definitions: collectPartialDefinitions() };
    }
    if (partialEditSection === "etymology") {
      return {
        ...entry,
        etymology: {
          sources: SourceEditor.collectReferences(body.querySelector('[data-field="sources"]')),
          description: body.querySelector('[data-field="description"]').value.trim(),
        },
      };
    }
    if (partialEditSection === "notes") {
      return { ...entry, notes: body.querySelector('[data-field="notes"]').value.trim() };
    }
    if (partialEditSection === "morphology") {
      return { ...entry, ...MorphologyView.editorFor(body.querySelector(".partial-morphology-controls")).collect() };
    }
    return { ...entry };
  }

  function partialEntryFormIsDirty() {
    const entry = currentEdit.entry;
    return !entriesHaveSameSemantics(partialEntryFormCandidate(entry), entry);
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
    partialEditHost.querySelector(".inline-partial-edit-form").remove();
    partialEditHost.querySelector(".partial-edit-status")?.remove();
    partialEditHost.classList.remove("partial-editing");
    partialEditHost = null;
    partialEditSection = "";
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

  async function beginNewEntry(draft = null, { sourceSummaries = [] } = {}) {
    if (!shell.activeDictionary()) {
      await shell.showView("manager");
      showToast(t("createDictionaryFirstToast"));
      return false;
    }
    if (!(await closePendingEditsForPageSwitch())) {
      return false;
    }

    const returnEntryId = shell.selectedEntryId();
    shell.setSelectedEntryId("");
    entryDraft = shell.createEntryDraft(draft || {});
    if (returnEntryId) {
      newEntryReturnIds.set(entryDraft, returnEntryId);
    }
    if (sourceSummaries.length) {
      entryDraftSourceSummaries.set(entryDraft, new Map(sourceSummaries.map((summary) => [summary.id, summary])));
    }
    startEdit(dom.entryForm);
    shell.render();
    dom.lemmaInput.focus();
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

  async function beginEditEntry() {
    if (!shell.selectedEntryId()) {
      return false;
    }
    if (!(await closePendingEditsForPageSwitch())) {
      return false;
    }
    if (!shell.selectedEntry()) await shell.ensureSelectedEntryDetailLoaded();
    if (!shell.selectedEntry() || currentEdit) return false;
    startEdit(dom.entryForm);
    shell.render();
    dom.lemmaInput.focus();
    return true;
  }

  // Dropping a new entry goes back to the entry shown before it was started; dropping an edit
  // keeps the entry.
  function discardEntryEdit() {
    const edit = currentEdit;
    const returnEntryId = entryDraft ? newEntryReturnIds.get(entryDraft) : "";
    closeEditor();
    if (returnEntryId) {
      shell.setSelectedEntryId(returnEntryId);
    }
    if (edit.unconfirmed) {
      // Discard only drops the local draft. The write may have reached disk.
      shell.invalidateDictionaryQueryCache(edit.dictionaryId);
      shell.resetEntryReadStateAfterSave();
    }
  }

  function cancelEntryEdit() {
    if (!currentEdit || currentEdit.save) return;
    const host = partialEditHost;
    const refresh = editingFullEntry() || currentEdit.unconfirmed;
    discardEntryEdit();
    if (refresh) shell.render();
    focusClosedPartialEditHost(host);
  }

  // Escape is an explicit cancel, so unsaved changes always ask instead of
  // following the dictionary's page-switch action.
  async function requestEditCancel() {
    const edit = currentEdit;
    const full = editingFullEntry();
    const action = entryFormIsDirty()
      ? await appEditSwitchPrompt(editSwitchMessage())
      : "discard";
    if (edit !== currentEdit || edit.save) return;
    if (action === "discard") {
      cancelEntryEdit();
    } else if (action === "save") {
      if (!(await saveEntry()) || edit.leaving) return;
    } else {
      edit.focus?.focus({ preventScroll: true });
      return;
    }
    if (full) dom.editEntryButton.focus({ preventScroll: true });
  }

  async function confirmCreationRetry(edit) {
    edit.confirmingRetry = true;
    const confirmed = await appConfirm(editSwitchMessage(), { confirmText: t("createEntryAgain") });
    edit.confirmingRetry = false;
    if (edit !== currentEdit) return false;
    if (!confirmed) {
      edit.focus?.focus({ preventScroll: true });
      return false;
    }
    return saveEntry();
  }

  function saveEntry(event) {
    event?.preventDefault();
    const edit = currentEdit;
    if (!edit || (event && event.target !== edit.form)) return false;
    if (edit.save) return edit.save;
    if (edit.confirmingRetry || (event && edit.leaving)) return false;
    // Saving from a leave or Escape prompt was already an explicit choice.
    if (event && edit.unconfirmed && !edit.entry) return confirmCreationRetry(edit);

    const dictionary = shell.activeDictionary();
    const { entry: existing, dictionaryId } = edit;
    const entryId = existing?.id || "";
    if (dictionary?.id !== dictionaryId || shell.selectedEntryId() !== entryId) {
      showToast(t("apiErrorEntryNotFound"));
      return false;
    }

    const full = editingFullEntry();
    const candidate = full ? fullEntryFormCandidate(existing) : partialEntryFormCandidate(existing);
    const { field, message } = shell.entrySaveRequirements(candidate, dictionary, partialEditSection);
    if (message) {
      shell.closeMobileDrawers();
      showToast(message);
      edit.form.querySelector(`[name="${field}"], [data-field="${field}"]`)?.focus();
      return false;
    }
    if (existing && !edit.unconfirmed && entriesHaveSameSemantics(candidate, existing)) {
      return finishEntrySave(edit);
    }

    const sourceContext = entryDraft && sourceCreationContexts.get(entryDraft);
    if (sourceContext && sourceContext.dictionaryId !== dictionaryId) {
      showToast(t("sourceBindingConflict"));
      return false;
    }
    const now = new Date().toISOString();
    const entry = full ? { ...candidate, createdAt: existing?.createdAt || now, updatedAt: now } : candidate;
    const payload = shell.entryApiPayload(entry, { omitId: !entryId });
    const suffix = entryId ? `/${encodeURIComponent(entryId)}` : sourceContext ? "/create-source" : "";
    const path = `/api/dictionaries/${encodeURIComponent(dictionaryId)}/entries${suffix}`;
    const request = {
      method: entryId ? "PUT" : "POST",
      body: JSON.stringify(sourceContext ? { entry: payload, sourceBinding: sourceContext } : payload),
      signal: AbortSignal.timeout(ENTRY_SAVE_TIMEOUT_MS),
    };

    // Publish the result before inert can move focus and run a blur handler.
    edit.save = Promise.resolve().then(() => writeEntry(edit, path, request));
    lockEntryForm(edit);
    return edit.save;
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
    form.inert = true;
    edit.statusTimer = setTimeout(() => { dom.saveStatus.hidden = false; }, 200);
  }

  function unlockEntryForm(edit) {
    clearTimeout(edit.statusTimer);
    closeContextMenu();
    dom.saveStatus.hidden = true;
    edit.form.inert = false;
    edit.form.removeAttribute("aria-busy");
    edit.save = null;
  }

  function restoreEntryFocus(edit) {
    shell.closeMobileDrawers();
    const { focus, selection } = edit;
    if (edit.form.contains(focus)) {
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

  async function writeEntry(edit, path, request) {
    let saved;
    try {
      saved = await api(path, request);
      if (!saved?.entry?.id) throw new Error("Missing entry in save response");
    } catch (error) {
      if (edit !== currentEdit) {
        console.error(error);
        return false;
      }
      unlockEntryForm(edit);
      restoreEntryFocus(edit);
      if (error.status) {
        showApiErrorToast(error, "saveFailed");
      } else {
        // The server might already have committed. Even "save on leave"
        // must ask before issuing another write from this draft.
        edit.unconfirmed = true;
        showToast(editSwitchMessage());
        console.error(error);
        // Let the user check the list while keeping this draft and its
        // selection. A matching lemma does not confirm the write.
        shell.invalidateDictionaryQueryCache(edit.dictionaryId, { preserveSelection: true });
        shell.resetEntryReadStateAfterSave();
        shell.renderEntries();
      }
      return false;
    }

    // Closing the editor on dictionary replacement also ends this edit,
    // including an overwrite that keeps the dictionary and entry IDs.
    if (edit !== currentEdit) {
      shell.invalidateDictionaryQueryCache(edit.dictionaryId, { preserveSelection: true });
      return false;
    }
    unlockEntryForm(edit);
    const savedEntry = shell.applySavedEntryResponse(edit.dictionaryId, saved, { select: !edit.leaving });
    return finishEntrySave(edit, savedEntry);
  }

  function finishEntrySave(edit, savedEntry) {
    const host = partialEditHost;
    const restoreFocus = !edit.leaving && (document.activeElement === document.body || edit.form.contains(document.activeElement));
    closeEditor();
    if (savedEntry) shell.resetEntryReadStateAfterSave();
    shell.render();
    // Rendering reorders the sections, which would drop focus set before it.
    if (restoreFocus) focusClosedPartialEditHost(host);
    if (savedEntry && !edit.leaving && (!edit.entry || edit.entry.lemma !== savedEntry.lemma)) {
      shell.scheduleEntryCardScroll(savedEntry.id, shell.prepareRootModeEntryNavigation(savedEntry.id));
    }
    showToast(t(savedEntry ? "savedEntry" : "noChangesToSave"));
    return true;
  }

  async function deleteSelectedEntry() {
    await deleteEntryById(shell.selectedEntry());
  }

  async function deleteEntryById(entry) {
    const dictionary = shell.activeDictionary();
    if (currentEdit?.save || !dictionary || !entry?.id) {
      return false;
    }

    const confirmed = await appConfirm(`${t("deleteConfirmEntry")} “${entry.lemma}”?`, { danger: true });
    if (!confirmed || currentEdit?.save) {
      return false;
    }

    const deletingSelectedEntry = shell.selectedEntryId() === entry.id;
    const replacementEntryId = deletingSelectedEntry ? shell.adjacentLoadedEntryId(entry.id) : shell.selectedEntryId();
    const preservedSelectedEntry = deletingSelectedEntry ? null : shell.selectedEntry();
    const preserveEditorSurface = !deletingSelectedEntry && editorSurfaceIsOpen();
    try {
      const deleted = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/${encodeURIComponent(entry.id)}`, {
        method: "DELETE",
      });
      shell.applyEntryWriteToDictionary(dictionary.id, deleted);
      if (deletingSelectedEntry) {
        shell.setSelectedEntryId(replacementEntryId);
        closeEditor();
      } else if (preservedSelectedEntry?.id === shell.selectedEntryId()) {
        shell.cacheSavedEntryDetail(dictionary.id, preservedSelectedEntry);
      }
      // A new entry started from the deleted one no longer goes back to it.
      if (entryDraft && newEntryReturnIds.get(entryDraft) === entry.id) {
        newEntryReturnIds.delete(entryDraft);
      }
      shell.resetEntryReadStateAfterSave();
      shell.render({ preserveEditorSurface });
      if (replacementEntryId) {
        shell.scheduleEntryCardScroll(replacementEntryId);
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
    if (currentEdit?.save) unlockEntryForm(currentEdit);
    if (partialEditHost) removePartialEdit();
    currentEdit = null;
    entryDraft = null;
  }

  // The selected entry's relations arrived: the open full editor refreshes its derived entries,
  // the detail its source and derived sections.
  function relationLoaded(entry) {
    if (editingFullEntry()) {
      renderFullEditDerivedEntries(entry);
      return;
    }
    renderEntryRelationSections(entry, shell.dictionarySettings().showEmptyEntrySections);
  }

  // Escape in a partial form asks to cancel it. In the full editor it does too, also when focus
  // fell back to the body after a click on empty form space; elsewhere, such as the search box,
  // Escape keeps its own meaning.
  function handleEscape(event) {
    if (!currentEdit || event.isComposing) return false;
    const onBody = event.target === document.body && (editingFullEntry() || currentEdit.save);
    if (!onBody && !entryEditFormAt(event.target)) return false;
    event.preventDefault();
    if (!currentEdit.save && !currentEdit.leaving) {
      requestEditCancel().catch((error) => console.error(error));
    }
    return true;
  }

  // Ctrl/Cmd+S submits the open partial form first, then the full editor.
  function handleSaveShortcut(event) {
    if (!currentEdit) return false;
    event.preventDefault();
    if (!currentEdit.save && !event.repeat) currentEdit.form.requestSubmit();
    return true;
  }

  function refreshFormLocale() {
    const entryIsExisting = Boolean(dom.entryId.value);
    dom.entryMode.textContent = entryIsExisting ? t("edit") : t("new");
    if (!entryIsExisting) {
      dom.entryFormTitle.textContent = t("entry");
    }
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
      shell.renderPartFilterLocale();
      shell.renderEntries({ allowQueryStart: false });
      renderDetail({ preserveEditorForm: true });
      LexicalNetwork.render();
    },
    handleSaveShortcut,
    formIsDirty: entryFormIsDirty,
    commands: {
      refreshDetail: renderDetail,
      relationLoaded,
      closePendingEdits: closePendingEditsForPageSwitch,
      closeEditor,
      mode: () => editingFullEntry() ? "edit" : "display",
      isSaving: () => Boolean(currentEdit?.save),
      editorSurfaceIsOpen,
      beginNewEntry,
      beginEditEntry,
      beginDerivedEntry,
      deleteEntry: deleteEntryById,
      focusLemmaInput: () => dom.lemmaInput.focus(),
      fullEditEntryId: () => dom.entryId.value,
      draftSourceSummaries: () => entryDraftSourceSummaries.get(entryDraft),
      editFormAt: entryEditFormAt,
      handleEscape,
      refreshFormLocale,
    },
  };
})();
