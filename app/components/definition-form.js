// The definition form shared by the full editor and the partial definitions edit: one card per
// definition with its tags and meaning, the optional note and examples, and the example list
// (new examples, corpus search, linking, unlinking, reordering). The editors pass in the list
// element, keep the add and remove entry points and submit the whole form; example changes
// bubble an input event to them. app.js passes in what it needs through init() before anything
// here runs.
import { t } from "../core/i18n.js";
import { escapeHtml, observeAutoHeightTextareas } from "../core/dom.js";
import { api } from "../core/api.ts";
import { GlossView } from "./gloss-view.js";
import * as dictionaryData from "../../lib/dictionary-data-model.mts";

export const DefinitionForm = (() => {
  let shell;

  function init(shellApi) {
    shell = shellApi;
    document.addEventListener("click", (event) => {
      handleDefinitionExampleClick(event);
    });
    // Example lists come and go with the editors, so the sorting listens on the
    // document; a drag that does not start on an example handle is left alone.
    shell.setupListDragSort(document, {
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
  }

  function definitionFormStateFromCard(card) {
    return {
      id: card.dataset.definitionId || dictionaryData.uid("def"),
      meaning: card.querySelector('[data-field="meaning"]')?.value.trim() || "",
      note: card.querySelector('[data-field="note"]')?.value.trim() || "",
      tags: shell.parseTagListText(card.querySelector('[data-field="tags"]').value),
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
        <input data-field="tags" maxlength="180" value="${escapeHtml(shell.serializeTagList(shell.arrangedTags(definition.tags || [])))}" data-i18n-placeholder="tagsLabel" placeholder="${escapeHtml(t("tagsLabel"))}" data-i18n-aria-label="definitionTags" aria-label="${escapeHtml(t("definitionTags"))}">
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
    return Array.isArray(definitions) && definitions.length ? definitions : [dictionaryData.normalizeDefinition()];
  }

  // The full editor's list and the partial edit's list (marked data-partial-definitions) differ
  // only in the action their remove buttons carry; the editors handle that action.
  function removeDefinitionAction(list) {
    return list.dataset.partialDefinitions === "true" ? "remove-partial-definition" : "remove-definition";
  }

  // An empty list still shows one blank definition to fill in.
  function renderDefinitionList(list, definitions = []) {
    list.innerHTML = "";
    definitionEditorItems(definitions).forEach((definition, index) => {
      const card = document.createElement("article");
      card.className = "definition-form-card";
      card.dataset.definitionId = definition.id || dictionaryData.uid("def");
      card.innerHTML = definitionFormCardHtml(definition, index, removeDefinitionAction(list));
      list.append(card);
    });
    observeAutoHeightTextareas(list);
    updateRemoveDefinitionButtons(list);
  }

  // The last definition cannot be removed.
  function updateRemoveDefinitionButtons(list) {
    const cards = list.querySelectorAll(".definition-form-card");
    cards.forEach((card) => {
      card.querySelector(`[data-action="${removeDefinitionAction(list)}"]`).hidden = cards.length <= 1;
    });
  }

  function renderDefinitionFormCardInPlace(card, fieldToShow) {
    const list = card?.parentElement;
    if (!card || !list) {
      return;
    }
    const definition = definitionFormStateFromCard(card);
    if (fieldToShow === "example") {
      definition.showExample = true;
    } else if (fieldToShow === "note") {
      definition.showNote = true;
    }
    const index = [...list.querySelectorAll(".definition-form-card")].indexOf(card);
    card.innerHTML = definitionFormCardHtml(definition, Math.max(0, index), removeDefinitionAction(list));
    observeAutoHeightTextareas(card);
    updateRemoveDefinitionButtons(list);
    card.querySelector(fieldToShow === "example" ? "[data-example-search]" : `[data-field="${fieldToShow}"]`)?.focus();
  }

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

  function linkedExampleRowHtml(example) {
    return `
      <li class="definition-example" data-definition-example data-item-id="${escapeHtml(example.itemId)}" data-example-content="${escapeHtml(example.content || "")}">
        ${definitionExampleHandleHtml()}
        <div class="definition-example-render">${GlossView.exampleHtml(example.content || "", shell.dictionarySettings())}</div>
        <div class="definition-example-actions">
          <button class="secondary-button" data-control-tone="neutral" type="button" data-action="open-example-item" data-i18n="openCorpusItem">${escapeHtml(t("openCorpusItem"))}</button>
          <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-action="unlink-example" data-app-tooltip="always" data-i18n-aria-label="unlinkExample" aria-label="${escapeHtml(t("unlinkExample"))}">
            ${shell.UNLINK_ICON_HTML}
          </button>
        </div>
      </li>
    `;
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
    return String(lemmaField ? lemmaField.value : shell.selectedEntryLemma()).trim();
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
    const dictionary = shell.activeDictionary();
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
      response = await api(`${shell.corpusApiPath(dictionary, "/items")}?${params}`);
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
            <span class="definition-example-result-label">${escapeHtml(shell.corpusItemLabel(item))}</span>
            <small>${escapeHtml(linked ? t("exampleAlreadyLinked") : shell.corpusGroupLabel(item.group))}</small>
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
      shell.openCorpusItem(itemId).catch((error) => console.error(error));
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
      .filter(dictionaryData.definitionHasContent);
  }

  function definitionsInList(list) {
    return definitionsFromFormStates(definitionFormStates(list));
  }

  return {
    init,
    render: renderDefinitionList,
    // Form states keep each definition's ID, order and opened optional fields, for re-rendering.
    states: definitionFormStates,
    // The definitions to save: the form states without the empty ones.
    definitions: definitionsInList,
    showOptionalField: renderDefinitionFormCardInPlace,
  };
})();
