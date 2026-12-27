import { reactive } from "vue";
import { settingsFields } from "../app/core/setting-fields.ts";
import { DEFAULT_ENTRY_SECTION_ORDER, DEFAULT_TOOL_NAV_ORDER } from "../lib/dictionary-data-model.mts";
import { isPlainRecord } from "../lib/plain-record.mts";

export function createSettingsDraft() {
  let sequence = 0;
  function rule(value?: unknown, key = ++sequence) {
    const data = isPlainRecord(value) ? value : {};
    return {
      key, initial: data,
      canonical: typeof data.canonical === "string" ? data.canonical : "",
      variants: Array.isArray(data.variants) ? data.variants.join("\n") : "",
    };
  }
  const fields = reactive(settingsFields({}));
  const rules = reactive<ReturnType<typeof rule>[]>([]);
  function open(source: unknown, keepRuleKeys = false) {
    Object.assign(fields, settingsFields(source));
    const saved = fields.search.normalization.customRules;
    const rows = saved.map((value, index) => rule(value, keepRuleKeys ? rules[index].key : undefined));
    rules.splice(0, rules.length, ...rows);
  }
  function snapshot() {
    const customRules = rules.map(row => ({
      ...row.initial,
      canonical: row.canonical === row.initial.canonical ? row.canonical : row.canonical.trim(),
      variants: Array.isArray(row.initial.variants) && row.variants === row.initial.variants.join("\n")
        ? row.initial.variants : row.variants.split(/\r?\n/).map(s => s.trim()).filter(Boolean),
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
