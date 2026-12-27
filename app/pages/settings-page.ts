// The "Other settings" page: the dictionary's display, search, editing and navigation
// preferences, saved together (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.ts";
import type { ConfigForm } from "../core/config-form.ts";
import type { Dictionary, PageDescriptor } from "../core/page-registry.ts";
import type { ConfigBindings, FormSession } from "../workspace/config-bindings.ts";
import { showToast } from "../core/dialogs.ts";
import { searchNormalizationValidationMessage } from "../core/api.ts";
import * as entrySearchModel from "../../lib/entry-search-model.mts";
import * as searchNormalizationModel from "../../lib/search-normalization-model.mts";

import type { SettingsFields } from "../core/setting-fields.ts";
import type { prepareSettingsSave } from "../workspace/config-api.ts";

interface Shell {
  activeDictionary(): Dictionary | null;
  bindModuleForm: ConfigBindings["bindModuleForm"];
  controls: ConfigForm;
  dictionarySettings(dictionary: Dictionary | null): Dictionary["settings"];
  stableJson(value: unknown): string;
  draft: {
    snapshot(): SettingsFields;
    saved(settings: Dictionary["settings"]): SettingsFields;
    open(settings: Dictionary["settings"], keepRuleKeys?: boolean): void;
  };
  prepareSave: typeof prepareSettingsSave;
  cancelScheduledDocsSave(): void;
  cancelScheduledCorpusSave(): void;
  renderToolNav(): void;
}

export default function createSettingsPage() {
  let shell: Shell;
  let config: FormSession;

  function init(shellApi: Shell) {
    shell = shellApi;
    config = shell.bindModuleForm(shell.controls, {
      module: "settings",
      promptKey: "unsavedSettingsConfirm",
      dirty: settingsFormIsDirty,
      prepare: prepareSettings,
      fill(dictionary, source) {
        if (!dictionary.settings.docsAutoSave) shell.cancelScheduledDocsSave();
        if (!dictionary.settings.corpusAutoSave) shell.cancelScheduledCorpusSave();
        shell.renderToolNav();
        shell.draft.open(shell.dictionarySettings(dictionary), source === "saved");
      },
    });
  }

  function validateSearchNormalizationForm(search: SettingsFields["search"]) {
    const runtime = searchNormalizationModel.createConfiguredSearchNormalizer(search.normalization);
    const error = runtime.errors[0];
    if (!error) {
      return true;
    }
    showToast(searchNormalizationValidationMessage(error));
    shell.controls.focus(error.code.includes("canonical")
      ? "[data-search-rule-canonical]" : "[data-search-rule-variants]", error.index);
    return false;
  }

  function fillSettingsForm(dictionary: Dictionary | null) {
    shell.draft.open(shell.dictionarySettings(dictionary));
  }

  function settingsFormIsDirty(snapshot = shell.draft.snapshot()) {
    const saved = shell.draft.saved(shell.dictionarySettings(shell.activeDictionary()));
    return shell.stableJson(snapshot) !== shell.stableJson(saved);
  }

  function prepareSettings(signal: AbortSignal, unconfirmed: boolean) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return "invalid";
    }

    const snapshot = shell.draft.snapshot();
    if (!unconfirmed && !settingsFormIsDirty(snapshot)) return "unchanged";
    if (!entrySearchModel.searchSettingsHaveEnabledField(snapshot.search)) {
      showToast(t("searchFieldRequired"));
      shell.controls.focus("[data-search-enabled]");
      return "invalid";
    }
    if (!validateSearchNormalizationForm(snapshot.search)) return "invalid";
    return shell.prepareSave(dictionary.id, snapshot, signal);
  }

  return {
    id: "settings",
    init,
    dispose() { config?.dispose(); },
    commands: { submit: () => config.submitForm() },
    render: (dictionary) => fillSettingsForm(dictionary),
    formIsDirty: () => config.dirty(),
    confirmLeave: () => config.leave(),
    hasUnsavedChangesOnExit: () => config.protectExit(),
    handleSaveShortcut: event => shell.controls.shortcut(event),
  } satisfies PageDescriptor;
}
