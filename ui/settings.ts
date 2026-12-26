import { reactive } from "vue";
import { normalizeDictionarySettings, DEFAULT_ENTRY_SECTION_ORDER, DEFAULT_TOOL_NAV_ORDER } from "../lib/dictionary-data-model.mts";
import { isPlainRecord } from "../lib/plain-record.mts";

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

export function createSettingsDraft() {
  let sequence = 0;
  function rule(value?: unknown) {
    const data = isPlainRecord(value) ? value : {};
    return {
      key: ++sequence,
      canonical: typeof data.canonical === "string" ? data.canonical : "",
      variants: Array.isArray(data.variants) ? data.variants.join("\n") : "",
    };
  }
  const fields = reactive(settingsFields({}));
  const rules = reactive<ReturnType<typeof rule>[]>([]);
  function open(source: unknown) {
    Object.assign(fields, settingsFields(source));
    rules.splice(0, rules.length, ...fields.search.normalization.customRules.map(rule));
  }
  function snapshot() {
    const customRules = rules.map(row => ({
      canonical: row.canonical.trim(), variants: row.variants.split(/\r?\n/).map(s => s.trim()).filter(Boolean),
    }));
    return settingsFields({
      ...fields,
      search: { ...fields.search, normalization: { ...fields.search.normalization, customRules } },
    });
  }
  function order(key: "toolNavOrder" | "entrySectionOrder", defaults: readonly string[]) {
    return {
      get items() { return fields[key]; },
      get isDefault() { return String(defaults) === String(fields[key]); },
      reset() { fields[key] = [...defaults]; },
      reorder(from: number, to: number) {
        const [item] = fields[key].splice(from, 1);
        fields[key].splice(to, 0, item);
      },
    };
  }
  return {
    fields, rules, open, snapshot, saved: settingsFields, add: () => rules.push(rule()),
    tools: order("toolNavOrder", DEFAULT_TOOL_NAV_ORDER),
    sections: order("entrySectionOrder", DEFAULT_ENTRY_SECTION_ORDER),
  };
}
