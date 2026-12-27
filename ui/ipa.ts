import { computed, reactive } from "vue";
import {
  type IpaRule, type IpaSettings, ipaPipelinePreview, normalizeClusterList, normalizeIpaKeyboard,
  normalizeIpaRule, normalizeIpaSettings, splitSymbolList,
} from "../lib/ipa-model.mts";

export const ruleFields = [
  ["from", "ruleFrom"], ["to", "ruleTo"], ["before", "ruleBefore"], ["after", "ruleAfter"],
] as const;

export function createIpaDraft() {
  let sequence = 0;
  function mapping(rule: IpaRule = normalizeIpaRule(), key = ++sequence) {
    return { ...rule, key };
  }
  const fields = reactive({
    vowels: "", separator: "", onsetClusters: "", codaClusters: "", complexPhonemes: "",
    stress: "", unstress: false, keyboard: "", mappings: [] as ReturnType<typeof mapping>[],
    example: "", expanded: false,
  });
  function open({ ipa, ipaKeyboard }: { ipa: IpaSettings; ipaKeyboard: string[] }, keepRuleKeys = false) {
    const { syllable } = ipa;
    // The form is inert until its own ordered receipt is accepted. Blank
    // mappings were omitted on submission, so skip their keys too.
    const submitted = keepRuleKeys
      ? fields.mappings.filter(row => ruleFields.some(([field]) => row[field].trim()))
      : null;
    Object.assign(fields, {
      mappings: ipa.mappings.map((row, index) => mapping(row, submitted?.[index].key)),
      vowels: syllable.vowels.join(" "), separator: syllable.separator,
      onsetClusters: syllable.onsetClusters.join(" "), codaClusters: syllable.codaClusters.join(" "),
      complexPhonemes: syllable.complexPhonemes.join(" "), stress: String(ipa.defaultStress),
      unstress: ipa.unstressMonosyllables, keyboard: ipaKeyboard.join(" "),
    });
  }
  function parseStress(value: string) {
    return /^[+-]?\d+$/.test(value) ? Number.parseInt(value, 10) : null;
  }
  const settings = computed(() => normalizeIpaSettings({
    mappings: fields.mappings.map(row => ({
      from: row.from.trim(), to: row.to.trim(), before: row.before.trim(), after: row.after.trim(),
    })),
    syllable: {
      vowels: fields.vowels, separator: fields.separator.trim() || ".",
      onsetClusters: normalizeClusterList(fields.onsetClusters),
      codaClusters: normalizeClusterList(fields.codaClusters),
      complexPhonemes: normalizeClusterList(fields.complexPhonemes),
    },
    defaultStress: parseStress(fields.stress.trim()) ?? -2,
    unstressMonosyllables: fields.unstress,
  }));
  function snapshot() {
    return { ...settings.value, defaultStress: fields.stress.trim(), ipaKeyboard: normalizeIpaKeyboard(fields.keyboard) };
  }
  const preview = computed(() => ipaPipelinePreview(fields.example, settings.value));
  function reorder(from: number, to: number) {
    const [item] = fields.mappings.splice(from, 1);
    fields.mappings.splice(to, 0, item);
  }
  function normalize(field: "vowels" | "onsetClusters" | "codaClusters" | "complexPhonemes", event: FocusEvent) {
    // An inert form can blur on submit. Don't change a snapshot while it's being acknowledged.
    if (event.target instanceof HTMLElement && !event.target.closest("[inert]")) {
      fields[field] = splitSymbolList(fields[field]).join(" ");
    }
  }
  return { fields, open, parseStress, snapshot, preview, reorder, normalize, add: () => fields.mappings.push(mapping()) };
}
