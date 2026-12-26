import { normalizeDictionarySettings } from "../../lib/dictionary-data-model.mts";

// Only the settings form's own fields participate in dirty checks and PUT.
// A later write from Tags or IPA is merged into the current dictionary by the caller.
export function settingsFields(source: unknown) {
  const {
    glossStyles, corpusAutoSave, docsAutoSave, showEmptyEntrySections, entrySectionOrder, search,
    searchHighlight, partialEditPageSwitchAction, fullEditPageSwitchAction, newEntryButtonAction,
    allowEmptyPronunciation, allowEmptyTags, allowEmptyDefinitions, toolNavOrder,
  } = normalizeDictionarySettings(source);
  return {
    glossStyles, corpusAutoSave, docsAutoSave, showEmptyEntrySections, entrySectionOrder, search,
    searchHighlight, partialEditPageSwitchAction, fullEditPageSwitchAction, newEntryButtonAction,
    allowEmptyPronunciation, allowEmptyTags, allowEmptyDefinitions, toolNavOrder,
  };
}

export type SettingsFields = ReturnType<typeof settingsFields>;
