// The page owns controls, focus and scroll. The workspace owns each
// manual edit and applies writes without selecting entries or navigating.
import { aText, formatText, t } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";
import { appConfirm, appEditSwitchPrompt, showToast } from "../core/dialogs.js";
import { appOverlays } from "../core/overlays.ts";
import { closeContextMenu } from "../core/context-menu.js";
import { showApiErrorToast } from "../core/api.ts";
import { DefinitionForm } from "../components/definition-form.js";
import { GlossView } from "../components/gloss-view.js";
import { LexicalNetwork } from "../components/lexical-network.js";
import { MorphologyView } from "../components/morphology-view.js";
import { SourceEditor } from "../components/source-editor.js";
import * as dictionaryData from "../../lib/dictionary-data-model.mts";
import * as tagModel from "../../lib/tag-model.mts";

export default (() => {
  let shell;
  const dom = {};
  // The full form is reused, even when reopening the same entry. Each opening
  // owns its save and at most one continuation that can leave the editor.
  let currentEdit = null;
  let partialEditHost = null;

  function init(shellApi) {
    shell = shellApi;
    Object.assign(dom, {
      entryForm: document.querySelector("#entryForm"),
      entryDisplay: document.querySelector("#entryDisplay"),
      detailPanel: document.querySelector("#entryDetailPanel"),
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
          if (currentEdit?.session.saving && currentEdit.form.contains(event.target)) {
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
      if (section !== partialEditHost || !currentEdit?.session.saving) openPartialEdit(section.dataset.editSection);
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

  // Discarding an unconfirmed save drops the list query. Staying on this page
  // only redraws the selection, so the query has to start again here. Another
  // page or filter passes resumeList: false. The next full render starts it.
  async function closePendingEditsForPageSwitch({ resumeList = true } = {}) {
    const edit = currentEdit;
    if (!edit) return true;
    try {
      const left = await edit.session.leave();
      if (left && resumeList && edit.session.unconfirmed) shell.renderEntries();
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

    // A write under a partial edit drops the relations, even if the detail is
    // still valid. Keep the sections on screen until the edit closes.
    const relations = shell.relationState(entry.id);
    if (!currentEdit || relations.status !== "idle") {
      renderEntryRelationSections(entry, showEmptySections, relations);
    }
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
    const ordered = shell.dictionarySettings().entrySectionOrder.map((section) => sections[section]);
    // Moving a section clears the undo history of a partial edit inside it.
    if (ordered.some((section, index) => section.nextElementSibling !== (ordered[index + 1] ?? null))) {
      dom.entryDisplay.append(...ordered);
    }
  }

  function sourceSummaries(relationState) {
    return relationState.status === "success"
      ? relationState.relation.sources.map((source) => source.matchedEntry).filter(Boolean) : [];
  }

  function renderEntryRelationSections(entry, showEmptySections, relationState) {
    renderEtymology(entry, showEmptySections, relationState);
    renderDerivedEntries(relationState);
  }

  function renderEtymology(entry, showEmptySections, relationState) {
    const sources = entry.etymology?.sources || [];
    const description = entry.etymology?.description || "";
    dom.displayEtymologySection.hidden = !sources.length && !description && !showEmptySections;
    dom.displayEtymology.innerHTML = "";

    if (sources.length) {
      const sourceRow = document.createElement("div");
      sourceRow.className = "source-row";
      const resolvedSources = relationState.status === "success"
        ? relationState.relation.sources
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
    dom.displayDerivedSection.hidden = !derived.length;
    renderDerivedEntryList(dom.displayDerived, derived, shell.activeDictionary(), { interactive: true });
    // Relations can arrive after the main view render; reconcile replaced cards too.
    shell.syncGlassSurfaces();
  }

  function renderFullEditDerivedEntries(relationState) {
    const derived = relationState.status === "success" ? relationState.relation.derivedEntries : [];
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

  // Only opening an edit fills its controls. An unrelated render or a
  // refreshed detail must not replace the live values and undo history.
  function startFullEdit(opening, options) {
    startEdit(dom.entryForm, { ...opening, section: "full", read: fullEntryFields }, options);
    shell.finishStaleContentUpdate("detail");
    dom.entryDisplay.hidden = true;
    dom.entryForm.hidden = false;
    const formEntry = currentEdit.session.initial;
    const isEditing = Boolean(formEntry.id);

    dom.entryMode.textContent = isEditing ? t("edit") : t("new");
    dom.entryFormTitle.textContent = isEditing ? formEntry.lemma : t("entry");
    dom.deleteEntryButton.hidden = !isEditing;
    dom.lemmaInput.value = formEntry.lemma || "";
    dom.pronunciationInput.value = formEntry.pronunciation || "";
    dom.tagsInput.value = shell.serializeTagList(shell.arrangedTags(formEntry.tags));
    dom.notesInput.value = formEntry.notes || "";
    const relations = shell.relationState(formEntry.id);
    SourceEditor.setReferences(dom.sourceEntryInput, formEntry, options?.sourceSummaries ?? sourceSummaries(relations));
    dom.etymologyDescriptionInput.value = formEntry.etymology?.description || "";
    DefinitionForm.render(dom.definitionFormList, formEntry.definitions);
    MorphologyView.createEditor(dom.entryMorphologyControls, formEntry, fullEntryFormMorphologyPreview);
    renderFullEditDerivedEntries(relations);
    applyFullEntrySectionOrder();
    renderIpaKeyboard(shell.activeDictionary());
    shell.refreshAfterEntryChange();
    dom.lemmaInput.focus();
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
    if (!editingFullEntry() || dom.entryMorphologyControls.contains(event.target)) {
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
      const input = body.querySelector('[data-field="sources"]');
      SourceEditor.setReferences(input, entry, sourceSummaries(shell.relationState(entry.id)));
      SourceEditor.bind(input);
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

    startEdit(form, { section, entry, read: () => partialEntryFields(section) });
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
      return { definitions: collectPartialDefinitions() };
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
    partialEditHost.querySelector(".inline-partial-edit-form").remove();
    partialEditHost.querySelector(".partial-edit-status")?.remove();
    partialEditHost.classList.remove("partial-editing");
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
      // Let the user check the list while keeping this draft and its
      // selection. A matching lemma does not confirm the write.
      shell.renderEntries();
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
    const record = shell.beginEntryChange(dictionary);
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
    currentEdit?.session.close();
    if (partialEditHost) removePartialEdit();
    currentEdit = null;
  }

  // Only the open editor receives summaries. It owns the input and can
  // fill in cards without resetting the rest of the draft.
  function relationLoaded(entry) {
    const relations = shell.relationState(entry.id);
    if (editingFullEntry()) {
      renderFullEditDerivedEntries(relations);
      SourceEditor.addSummaries(dom.sourceEntryInput, sourceSummaries(relations));
      return;
    }
    renderEntryRelationSections(entry, shell.dictionarySettings().showEmptyEntrySections, relations);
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

  function refreshFormLocale() {
    if (!editingFullEntry()) return;
    const entryIsExisting = Boolean(currentEdit.session.initial.id);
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
      refreshFormLocale,
    },
  };
})();
