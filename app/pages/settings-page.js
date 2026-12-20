// The "Other settings" page: the dictionary's display, search, editing and navigation
// preferences, saved together (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.js";
import { escapeHtml, submitFormFromSaveShortcut } from "../core/dom.js";
import { showToast } from "../core/dialogs.js";
import { api, searchNormalizationValidationMessage, showApiErrorToast } from "../core/api.ts";
import * as dictionaryData from "../../lib/dictionary-data-model.mts";
import * as entrySearchModel from "../../lib/entry-search-model.mts";
import * as searchNormalizationModel from "../../lib/search-normalization-model.mts";

export default (() => {
  let shell;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    Object.assign(dom, {
      glossStyleRows: [...document.querySelectorAll("[data-gloss-style]")],
      searchFieldEnabledInputs: [...document.querySelectorAll("[data-search-enabled]")],
      searchFieldFuzzyInputs: [...document.querySelectorAll("[data-search-fuzzy]")],
      searchNfcInput: document.querySelector("#searchNfcInput"),
      searchCaseFoldingInput: document.querySelector("#searchCaseFoldingInput"),
      sourceFuzzyInput: document.querySelector("#sourceFuzzyInput"),
      searchNormalizationRuleList: document.querySelector("#searchNormalizationRuleList"),
      showEmptyEntrySectionsInput: document.querySelector("#showEmptyEntrySectionsInput"),
      searchHighlightInput: document.querySelector("#searchHighlightInput"),
      savePartialOnSwitchInput: document.querySelector("#savePartialOnSwitchInput"),
      saveFullOnSwitchInput: document.querySelector("#saveFullOnSwitchInput"),
      newEntryButtonActionInput: document.querySelector("#newEntryButtonActionInput"),
      corpusAutoSaveInput: document.querySelector("#corpusAutoSaveInput"),
      docsAutoSaveInput: document.querySelector("#docsAutoSaveInput"),
      allowEmptyPronunciationInput: document.querySelector("#allowEmptyPronunciationInput"),
      allowEmptyTagsInput: document.querySelector("#allowEmptyTagsInput"),
      allowEmptyDefinitionsInput: document.querySelector("#allowEmptyDefinitionsInput"),
      settingsForm: document.querySelector("#settingsForm"),
      toolNavOrderList: document.querySelector("#toolNavOrderList"),
      entrySectionOrderList: document.querySelector("#entrySectionOrderList"),
      toolNavOrderResetButton: document.querySelector("#toolNavOrderResetButton"),
      entrySectionOrderResetButton: document.querySelector("#entrySectionOrderResetButton"),
      addSearchNormalizationRuleButton: document.querySelector("#addSearchNormalizationRuleButton"),
      settingsOpenDictionaryManagerButton: document.querySelector("#settingsOpenDictionaryManagerButton"),
    });
    dom.settingsOpenDictionaryManagerButton.addEventListener("click", () => shell.showView("manager"));
    dom.settingsForm.addEventListener("submit", saveSettings);
    dom.searchFieldEnabledInputs.forEach((input) => {
      input.addEventListener("change", syncEntrySearchSettingsControls);
    });
    dom.addSearchNormalizationRuleButton.addEventListener("click", () => {
      const card = createSearchNormalizationRuleCard();
      dom.searchNormalizationRuleList.append(card);
      card.querySelector("[data-search-rule-canonical]")?.focus();
    });
    dom.searchNormalizationRuleList.addEventListener("click", (event) => {
      if (event.target.closest('[data-action="remove-search-normalization-rule"]')) {
        event.target.closest(".search-normalization-rule-card")?.remove();
      }
    });
    shell.setupListDragSort(dom.toolNavOrderList, { item: ".tool-order-card", onMove: syncToolNavOrderReset });
    shell.setupListDragSort(dom.entrySectionOrderList, { item: ".tool-order-card", onMove: syncEntrySectionOrderReset });
    dom.toolNavOrderResetButton.addEventListener("click", () => renderToolNavOrderEditor());
    dom.entrySectionOrderResetButton.addEventListener("click", () => renderEntrySectionOrderEditor());
  }

  // The sections flow into columns; their heights change with the values and the language.
  function layoutSections() {
    shell.setupMasonryLayout(dom.settingsForm, ".settings-section, .form-actions", 18);
  }

  // The order editors show the page and section names in the current language.
  function relabelOrderCards() {
    dom.toolNavOrderList.querySelectorAll(".tool-order-card[data-view]").forEach((card) => {
      const label = card.querySelector("strong");
      if (label) {
        label.textContent = shell.toolNavLabel(card.dataset.view);
      }
    });
    dom.entrySectionOrderList.querySelectorAll(".tool-order-card[data-entry-section]").forEach((card) => {
      const label = card.querySelector("strong");
      if (label) {
        label.textContent = shell.entrySectionLabel(card.dataset.entrySection);
      }
    });
  }

  function fillGlossStyleForm(styles) {
    const normalized = dictionaryData.normalizeGlossStyles(styles);
    dom.glossStyleRows.forEach((row) => {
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
    dom.glossStyleRows.forEach((row) => {
      const key = row.dataset.glossStyle;
      styles[key] = {
        fontFamily: dictionaryData.normalizeGlossFontFamily(row.querySelector("[data-gloss-style-font]").value),
        fontSize: dictionaryData.normalizeGlossFontSize(row.querySelector("[data-gloss-style-size]").value),
        bold: row.querySelector("[data-gloss-style-bold]").checked,
        italic: row.querySelector("[data-gloss-style-italic]").checked,
      };
    });
    return dictionaryData.normalizeGlossStyles(styles);
  }

  function collectEntrySearchSettingsForm() {
    const fields = Object.fromEntries(entrySearchModel.ENTRY_SEARCH_FIELD_KEYS.map((field) => {
      const enabled = dom.searchFieldEnabledInputs.find((input) => input.dataset.searchEnabled === field);
      const fuzzy = dom.searchFieldFuzzyInputs.find((input) => input.dataset.searchFuzzy === field);
      return [field, {
        enabled: Boolean(enabled?.checked),
        fuzzy: Boolean(fuzzy?.checked),
      }];
    }));
    return entrySearchModel.normalizeEntrySearchSettings({
      fields,
      normalization: {
        unicodeNormalization: dom.searchNfcInput.checked ? "nfc" : "none",
        caseFolding: dom.searchCaseFoldingInput.checked,
        customRules: collectSearchNormalizationRules(),
      },
      etymologyAutocomplete: {
        fuzzy: dom.sourceFuzzyInput.checked,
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
    return [...dom.searchNormalizationRuleList.children].map((card) => ({
      canonical: card.querySelector("[data-search-rule-canonical]")?.value.trim() || "",
      variants: String(card.querySelector("[data-search-rule-variants]")?.value || "")
        .split(/\r?\n/)
        .map((value) => value.trim())
        .filter(Boolean),
    }));
  }

  function fillSearchNormalizationRules(rules = []) {
    dom.searchNormalizationRuleList.replaceChildren(
      ...rules.map((rule) => createSearchNormalizationRuleCard(rule)),
    );
  }

  function fillEntrySearchSettingsForm(search) {
    const normalized = entrySearchModel.normalizeEntrySearchSettings(search);
    dom.searchFieldEnabledInputs.forEach((input) => {
      input.checked = normalized.fields[input.dataset.searchEnabled]?.enabled ?? true;
    });
    dom.searchFieldFuzzyInputs.forEach((input) => {
      input.checked = normalized.fields[input.dataset.searchFuzzy]?.fuzzy ?? true;
    });
    dom.searchNfcInput.checked = normalized.normalization.unicodeNormalization === "nfc";
    dom.searchCaseFoldingInput.checked = normalized.normalization.caseFolding;
    fillSearchNormalizationRules(normalized.normalization.customRules);
    dom.sourceFuzzyInput.checked = normalized.etymologyAutocomplete.fuzzy;
    syncEntrySearchSettingsControls();
  }

  function validateSearchNormalizationForm(search) {
    const runtime = searchNormalizationModel.createConfiguredSearchNormalizer(search.normalization);
    const error = runtime.errors[0];
    if (!error) {
      return true;
    }
    showToast(searchNormalizationValidationMessage(error));
    const card = dom.searchNormalizationRuleList.children[error.index];
    card?.querySelector(error.code.includes("canonical")
      ? "[data-search-rule-canonical]"
      : "[data-search-rule-variants]")?.focus();
    return false;
  }

  function syncEntrySearchSettingsControls() {
    dom.searchFieldEnabledInputs.forEach((enabledInput) => {
      const field = enabledInput.dataset.searchEnabled;
      const fuzzyInput = dom.searchFieldFuzzyInputs.find((input) => input.dataset.searchFuzzy === field);
      const row = enabledInput.closest(".search-field-setting");
      if (fuzzyInput) {
        fuzzyInput.disabled = !enabledInput.checked;
      }
      row?.classList.toggle("is-search-disabled", !enabledInput.checked);
    });
  }

  function fillSettingsForm(dictionary) {
    const settings = shell.dictionarySettings(dictionary);
    fillGlossStyleForm(settings.glossStyles);
    dom.showEmptyEntrySectionsInput.checked = settings.showEmptyEntrySections;
    fillEntrySearchSettingsForm(settings.search);
    dom.searchHighlightInput.checked = settings.searchHighlight;
    dom.savePartialOnSwitchInput.value = settings.partialEditPageSwitchAction;
    dom.saveFullOnSwitchInput.value = settings.fullEditPageSwitchAction;
    dom.newEntryButtonActionInput.value = settings.newEntryButtonAction;
    dom.corpusAutoSaveInput.checked = settings.corpusAutoSave;
    dom.docsAutoSaveInput.checked = settings.docsAutoSave;
    dom.allowEmptyPronunciationInput.checked = settings.allowEmptyPronunciation;
    dom.allowEmptyTagsInput.checked = settings.allowEmptyTags;
    dom.allowEmptyDefinitionsInput.checked = settings.allowEmptyDefinitions;
    renderEntrySectionOrderEditor(settings.entrySectionOrder);
    renderToolNavOrderEditor(settings.toolNavOrder);
    layoutSections();
  }

  function renderToolNavOrderEditor(order = dictionaryData.DEFAULT_TOOL_NAV_ORDER) {
    dom.toolNavOrderList.innerHTML = "";
    dictionaryData.normalizeToolNavOrder(order).forEach((view) => {
      const card = document.createElement("article");
      card.className = "tool-order-card";
      card.draggable = true;
      card.tabIndex = 0;
      card.setAttribute("role", "listitem");
      card.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
      card.dataset.view = view;
      card.innerHTML = `
        <span class="tool-order-handle" aria-hidden="true">⋮⋮</span>
        <strong>${escapeHtml(shell.toolNavLabel(view))}</strong>
      `;
      dom.toolNavOrderList.append(card);
    });
    syncToolNavOrderReset();
  }

  function renderEntrySectionOrderEditor(order = dictionaryData.DEFAULT_ENTRY_SECTION_ORDER) {
    dom.entrySectionOrderList.innerHTML = "";
    dictionaryData.normalizeEntrySectionOrder(order).forEach((section) => {
      const card = document.createElement("article");
      card.className = "tool-order-card";
      card.draggable = true;
      card.tabIndex = 0;
      card.setAttribute("role", "listitem");
      card.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
      card.dataset.entrySection = section;
      card.innerHTML = `
        <span class="tool-order-handle" aria-hidden="true">⋮⋮</span>
        <strong>${escapeHtml(shell.entrySectionLabel(section))}</strong>
      `;
      dom.entrySectionOrderList.append(card);
    });
    syncEntrySectionOrderReset();
  }

  function collectToolNavOrder() {
    return dictionaryData.normalizeToolNavOrder([...dom.toolNavOrderList.querySelectorAll(".tool-order-card")]
      .map((card) => card.dataset.view));
  }

  function collectEntrySectionOrder() {
    return dictionaryData.normalizeEntrySectionOrder([...dom.entrySectionOrderList.querySelectorAll(".tool-order-card")]
      .map((card) => card.dataset.entrySection));
  }

  function syncToolNavOrderReset() {
    dom.toolNavOrderResetButton.disabled = String(collectToolNavOrder()) === String(dictionaryData.DEFAULT_TOOL_NAV_ORDER);
  }

  function syncEntrySectionOrderReset() {
    dom.entrySectionOrderResetButton.disabled = String(collectEntrySectionOrder()) === String(dictionaryData.DEFAULT_ENTRY_SECTION_ORDER);
  }

  function settingsFormSnapshot() {
    return {
      glossStyles: collectGlossStyleForm(),
      corpusAutoSave: dom.corpusAutoSaveInput.checked,
      docsAutoSave: dom.docsAutoSaveInput.checked,
      showEmptyEntrySections: dom.showEmptyEntrySectionsInput.checked,
      entrySectionOrder: collectEntrySectionOrder(),
      search: collectEntrySearchSettingsForm(),
      searchHighlight: dom.searchHighlightInput.checked,
      partialEditPageSwitchAction: dictionaryData.normalizeEditPageSwitchAction(dom.savePartialOnSwitchInput.value),
      fullEditPageSwitchAction: dictionaryData.normalizeEditPageSwitchAction(dom.saveFullOnSwitchInput.value),
      newEntryButtonAction: dictionaryData.normalizeNewEntryButtonAction(dom.newEntryButtonActionInput.value),
      allowEmptyPronunciation: dom.allowEmptyPronunciationInput.checked,
      allowEmptyTags: dom.allowEmptyTagsInput.checked,
      allowEmptyDefinitions: dom.allowEmptyDefinitionsInput.checked,
      toolNavOrder: collectToolNavOrder(),
    };
  }

  function savedSettingsSnapshot(dictionary = shell.activeDictionary()) {
    const settings = shell.dictionarySettings(dictionary);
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

  function settingsFormIsDirty() {
    return shell.stableJson(settingsFormSnapshot()) !== shell.stableJson(savedSettingsSnapshot());
  }

  function collectDictionarySettingsFromForm(existing = {}) {
    return {
      ...(existing || {}),
      glossStyles: collectGlossStyleForm(),
      corpusAutoSave: dom.corpusAutoSaveInput.checked,
      docsAutoSave: dom.docsAutoSaveInput.checked,
      showEmptyEntrySections: dom.showEmptyEntrySectionsInput.checked,
      entrySectionOrder: collectEntrySectionOrder(),
      search: collectEntrySearchSettingsForm(),
      searchHighlight: dom.searchHighlightInput.checked,
      partialEditPageSwitchAction: dictionaryData.normalizeEditPageSwitchAction(dom.savePartialOnSwitchInput.value),
      fullEditPageSwitchAction: dictionaryData.normalizeEditPageSwitchAction(dom.saveFullOnSwitchInput.value),
      newEntryButtonAction: dictionaryData.normalizeNewEntryButtonAction(dom.newEntryButtonActionInput.value),
      allowEmptyPronunciation: dom.allowEmptyPronunciationInput.checked,
      allowEmptyTags: dom.allowEmptyTagsInput.checked,
      allowEmptyDefinitions: dom.allowEmptyDefinitionsInput.checked,
      toolNavOrder: collectToolNavOrder(),
    };
  }

  async function saveSettings(event, options = {}) {
    event.preventDefault();
    const dictionary = shell.activeDictionary();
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
      dom.searchFieldEnabledInputs[0]?.focus();
      return false;
    }
    if (!validateSearchNormalizationForm(entrySearchSettings)) {
      return false;
    }

    const settings = collectDictionarySettingsFromForm(dictionary.settings);
    if (!settings.docsAutoSave) {
      shell.cancelScheduledDocsSave();
    }
    if (!settings.corpusAutoSave) {
      shell.cancelScheduledCorpusSave();
    }
    try {
      const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/settings`, {
        method: "PUT",
        body: JSON.stringify(settings),
      });
      shell.applyDictionaryModulePayload(saved);
      shell.resetEntryReadStateAfterSave();
      shell.render();
      if (options.showToast !== false) {
        showToast(t("dictionarySaved"));
      }
    } catch (error) {
      showApiErrorToast(error, "dictionarySaveFailed");
      return false;
    }
    return true;
  }

  return {
    id: "settings",
    init,
    render: (dictionary) => fillSettingsForm(dictionary),
    renderLocale() {
      relabelOrderCards();
      layoutSections();
    },
    formIsDirty: () => Boolean(shell.activeDictionary()) && settingsFormIsDirty(),
    confirmLeave() {
      return this.formIsDirty()
        ? shell.confirmUnsavedChanges(t("unsavedSettingsConfirm"), { save: () => saveSettings({ preventDefault() {} }) })
        : true;
    },
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(dom.settingsForm, event),
  };
})();
