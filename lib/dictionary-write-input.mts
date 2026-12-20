// Check the original JSON before normalization can discard rows or turn
// nested objects into text. Missing fields still get their model defaults.
import { isPlainRecord } from "./plain-record.mts";

function optionalText(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function optionalList(value: unknown, accepts: (item: unknown) => boolean): boolean {
  return value === undefined || (Array.isArray(value) && value.every(accepts));
}

function textList(value: unknown): boolean {
  return optionalList(value, (item) => typeof item === "string");
}

function validExample(value: unknown): boolean {
  if (!isPlainRecord(value) || !optionalText(value.content)) return false;
  // A malformed link must never turn into a new corpus item via its display text.
  if (value.itemId !== undefined) {
    return typeof value.itemId === "string" && value.itemId.trim() !== "";
  }
  return typeof value.content === "string" && value.content.trim() !== "";
}

function validDefinition(value: unknown): boolean {
  return isPlainRecord(value)
    && optionalText(value.id)
    && optionalText(value.meaning)
    && optionalText(value.note)
    && textList(value.tags)
    && optionalList(value.examples, validExample);
}

// Source references and morphology have their own validators and error codes.
export function validEntryFields(entry: Record<string, unknown>): boolean {
  const etymology = entry.etymology;
  return optionalText(entry.lemma)
    && optionalText(entry.pronunciation)
    && optionalText(entry.notes)
    && optionalText(entry.createdAt)
    && optionalText(entry.updatedAt)
    && textList(entry.tags)
    && optionalList(entry.definitions, validDefinition)
    && (etymology === undefined || (isPlainRecord(etymology) && optionalText(etymology.description)));
}

function validMapping(value: unknown): boolean {
  return isPlainRecord(value)
    && optionalText(value.from)
    && optionalText(value.to)
    && optionalText(value.before)
    && optionalText(value.after);
}

function symbolList(value: unknown): boolean {
  return typeof value === "string" || textList(value);
}

function validSyllable(value: unknown): boolean {
  return isPlainRecord(value)
    && optionalText(value.separator)
    && symbolList(value.vowels)
    && symbolList(value.onsetClusters)
    && symbolList(value.codaClusters)
    && symbolList(value.complexPhonemes);
}

function validStress(value: unknown): boolean {
  return Number.isInteger(value)
    || (typeof value === "string" && /^[+-]?\d+$/.test(value.trim()) && Number.isInteger(Number(value)));
}

export function validIpaSettings(ipa: unknown, keyboard: unknown): boolean {
  return isPlainRecord(ipa)
    && optionalList(ipa.mappings, validMapping)
    && (ipa.syllable === undefined || validSyllable(ipa.syllable))
    && (ipa.defaultStress === undefined || validStress(ipa.defaultStress))
    && (ipa.unstressMonosyllables === undefined || typeof ipa.unstressMonosyllables === "boolean")
    && symbolList(keyboard);
}
