// Check raw JSON before normalization can drop a row or turn an object into
// text. The HTTP routes use the error code for the whole request. Import
// reports also need the position of the first invalid field in a large file.
import { isPlainRecord } from "./plain-record.mts";

type Row = Record<string, unknown>;

export function invalidTextField(row: Row, fields: readonly string[]): string | undefined {
  return fields.find((field) => row[field] !== undefined && typeof row[field] !== "string");
}

function invalidTextList(value: unknown, key: string): string | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value)) return key;
  const index = value.findIndex((item) => typeof item !== "string");
  if (index >= 0) return `${key}[${index}]`;
}

function invalidRowField(value: unknown, key: string, check: (row: Row) => string | undefined): string | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value)) return key;
  for (const [index, row] of value.entries()) {
    if (!isPlainRecord(row)) return `${key}[${index}]`;
    const field = check(row);
    if (field) return `${key}[${index}].${field}`;
  }
}

function invalidExampleField(example: Row): string | undefined {
  // A malformed link must never turn into a new corpus item via its display text.
  if (example.itemId !== undefined) {
    if (typeof example.itemId !== "string" || !example.itemId.trim()) return "itemId";
    return invalidTextField(example, ["content"]);
  }
  if (typeof example.content !== "string" || !example.content.trim()) return "content";
}

function invalidDefinitionField(definition: Row): string | undefined {
  return invalidTextField(definition, ["id", "meaning", "note"])
    ?? invalidTextList(definition.tags, "tags")
    ?? invalidRowField(definition.examples, "examples", invalidExampleField);
}

// Source references and morphology have their own validators and error codes.
export function invalidEntryField(entry: Row): string | undefined {
  const field = invalidTextField(entry, ["lemma", "pronunciation", "notes", "createdAt", "updatedAt"])
    ?? invalidTextList(entry.tags, "tags")
    ?? invalidRowField(entry.definitions, "definitions", invalidDefinitionField);
  if (field || entry.etymology === undefined) return field;
  if (!isPlainRecord(entry.etymology)) return "etymology";
  if (invalidTextField(entry.etymology, ["description"])) return "etymology.description";
}

export function invalidIpaMappingField(value: unknown, key: "mappings" | "stressMappings"): string | undefined {
  return invalidRowField(value, key, (rule) => invalidTextField(rule, ["from", "to", "before", "after"]));
}

function invalidSymbolList(value: unknown, key: string): string | undefined {
  return typeof value === "string" ? undefined : invalidTextList(value, key);
}

function validStress(value: unknown): boolean {
  return Number.isInteger(value)
    || (typeof value === "string" && /^[+-]?\d+$/.test(value.trim()) && Number.isInteger(Number(value)));
}

export function invalidIpaField(ipa: unknown, keyboard: unknown): string | undefined {
  if (!isPlainRecord(ipa)) return "ipa";
  const mapping = invalidIpaMappingField(ipa.mappings, "mappings");
  if (mapping) return `ipa.${mapping}`;
  const { syllable } = ipa;
  if (syllable !== undefined) {
    if (!isPlainRecord(syllable)) return "ipa.syllable";
    if (invalidTextField(syllable, ["separator"])) return "ipa.syllable.separator";
    for (const key of ["vowels", "onsetClusters", "codaClusters", "complexPhonemes"]) {
      const field = invalidSymbolList(syllable[key], key);
      if (field) return `ipa.syllable.${field}`;
    }
  }
  if (ipa.defaultStress !== undefined && !validStress(ipa.defaultStress)) return "ipa.defaultStress";
  if (ipa.unstressMonosyllables !== undefined && typeof ipa.unstressMonosyllables !== "boolean") {
    return "ipa.unstressMonosyllables";
  }
  return invalidSymbolList(keyboard, "ipaKeyboard");
}
