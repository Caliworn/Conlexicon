import { computed, reactive } from "vue";
import {
  type IpaRule, type IpaSettings, ipaPipelinePreview, normalizeClusterList, normalizeIpaKeyboard,
  normalizeIpaRule, normalizeIpaSettings, splitSymbolList,
} from "../lib/ipa-model.mts";
import { submittedText } from "./native.ts";

export const ruleFields = [
  ["from", "ruleFrom"], ["to", "ruleTo"], ["before", "ruleBefore"], ["after", "ruleAfter"],
] as const;

export function createIpaDraft() {
  let sequence = 0;
  function mapping(rule: IpaRule = normalizeIpaRule(), key = ++sequence) {
    return { ...rule, key, initial: rule };
  }
  const fields = reactive({
    vowels: "", separator: "", onsetClusters: "", codaClusters: "", complexPhonemes: "",
    stress: "", unstress: false, keyboard: "", mappings: [] as ReturnType<typeof mapping>[],
    example: "", expanded: false,
  });
  const initial = reactive({ separator: "", keyboard: [] as string[] });
  // An imported space can itself be a rule or a condition. Decide once
  // which rows will be sent so the receipt reuses precisely their keys.
  const submitted = computed(() => fields.mappings.map(row => ({
    key: row.key,
    rule: {
      from: submittedText(row.initial.from, row.from), to: submittedText(row.initial.to, row.to),
      before: submittedText(row.initial.before, row.before), after: submittedText(row.initial.after, row.after),
    },
  })).filter(({ rule }) => ruleFields.some(([field]) => rule[field])));

  function open({ ipa, ipaKeyboard }: { ipa: IpaSettings; ipaKeyboard: string[] }, keepRuleKeys = false) {
    const { syllable } = ipa;
    const previous = keepRuleKeys ? submitted.value : null;
    initial.separator = syllable.separator;
    initial.keyboard = ipaKeyboard;
    Object.assign(fields, {
      mappings: ipa.mappings.map((row, index) => mapping(row, previous?.[index].key)),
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
    mappings: submitted.value.map(item => item.rule),
    syllable: {
      vowels: fields.vowels, separator: submittedText(initial.separator, fields.separator) || ".",
      onsetClusters: normalizeClusterList(fields.onsetClusters),
      codaClusters: normalizeClusterList(fields.codaClusters),
      complexPhonemes: normalizeClusterList(fields.complexPhonemes),
    },
    defaultStress: parseStress(fields.stress.trim()) ?? -2,
    unstressMonosyllables: fields.unstress,
  }));
  function snapshot() {
    const ipaKeyboard = fields.keyboard === initial.keyboard.join(" ")
      ? [...initial.keyboard] : normalizeIpaKeyboard(fields.keyboard);
    return { ...settings.value, defaultStress: fields.stress.trim(), ipaKeyboard };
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
