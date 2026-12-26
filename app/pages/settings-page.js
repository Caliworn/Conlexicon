// The "Other settings" page: the dictionary's display, search, editing and navigation
// preferences, saved together (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.js";
import { submitFormFromSaveShortcut } from "../core/dom.js";
import { showToast } from "../core/dialogs.js";
import { searchNormalizationValidationMessage } from "../core/api.ts";
import * as entrySearchModel from "../../lib/entry-search-model.mts";
import * as searchNormalizationModel from "../../lib/search-normalization-model.mts";

export default (() => {
  let shell;
  let config;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    dom.settingsForm = document.querySelector("#settingsForm");
    dom.searchNormalizationRuleList = document.querySelector("#searchNormalizationRuleList");
    config = shell.bindModuleForm(dom.settingsForm, {
      module: "settings",
      promptKey: "unsavedSettingsConfirm",
      dirty: settingsFormIsDirty,
      prepare: prepareSettings,
      fill(dictionary) {
        if (!dictionary.settings.docsAutoSave) shell.cancelScheduledDocsSave();
        if (!dictionary.settings.corpusAutoSave) shell.cancelScheduledCorpusSave();
        shell.renderToolNav();
        fillSettingsForm(dictionary);
      },
    });
    shell.setupListDragSort(document.querySelector("#toolNavOrderList"), {
      item: ".tool-order-card", reorder: shell.draft.tools.reorder,
    });
    shell.setupListDragSort(document.querySelector("#entrySectionOrderList"), {
      item: ".tool-order-card", reorder: shell.draft.sections.reorder,
    });
  }

  // The sections flow into columns; their heights change with the values and the language.
  function layoutSections() {
    shell.setupMasonryLayout(dom.settingsForm, ".settings-section, .form-actions", 18);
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

  function fillSettingsForm(dictionary) {
    shell.draft.open(shell.dictionarySettings(dictionary));
    shell.afterUpdate(layoutSections);
  }

  function settingsFormIsDirty(snapshot = shell.draft.snapshot()) {
    const saved = shell.draft.saved(shell.dictionarySettings(shell.activeDictionary()));
    return shell.stableJson(snapshot) !== shell.stableJson(saved);
  }

  function prepareSettings(signal, unconfirmed) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return "invalid";
    }

    const snapshot = shell.draft.snapshot();
    if (!unconfirmed && !settingsFormIsDirty(snapshot)) return "unchanged";
    if (!entrySearchModel.searchSettingsHaveEnabledField(snapshot.search)) {
      showToast(t("searchFieldRequired"));
      dom.settingsForm.querySelector("[data-search-enabled]")?.focus();
      return "invalid";
    }
    if (!validateSearchNormalizationForm(snapshot.search)) return "invalid";
    return shell.prepareSave(dictionary.id, { ...dictionary.settings, ...snapshot }, signal);
  }

  return {
    id: "settings",
    init,
    render: (dictionary) => fillSettingsForm(dictionary),
    renderLocale() {
      shell.afterUpdate(layoutSections);
    },
    formIsDirty: () => config.dirty(),
    confirmLeave: () => config.leave(),
    hasUnsavedChangesOnExit: () => config.protectExit(),
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(dom.settingsForm, event),
  };
})();
