import * as tagModel from "./tag-model.mts";
import * as morphologyModel from "./morphology-model.mts";
import * as searchNormalization from "./search-normalization-model.mts";
import * as glossModel from "./gloss-model.mts";
import { isPlainRecord } from "./plain-record.mts";
import type { MorphologyEntry, MorphologyOverride, MorphologySource } from "./morphology-model.mts";
import type { ConfiguredSearchOptions, CustomSearchRuleError, TextWithMap } from "./search-normalization-model.mts";
import type { TagRegistryEntry } from "./tag-model.mts";

export type EntrySearchField =
  | "lemma"
  | "pronunciation"
  | "tags"
  | "definitions"
  | "examples"
  | "notes"
  | "etymology"
  | "morphology";

// The entry fields the search reads: a saved entry or an editor draft.
export interface SearchableDefinition {
  id: string;
  tags?: readonly string[];
  meaning?: string;
  note?: string;
  examples?: readonly { content?: unknown }[];
}

export interface SearchableEntry extends MorphologyEntry {
  id?: string;
  pronunciation?: string;
  definitions?: readonly SearchableDefinition[];
  notes?: string;
  morphologyTables?: readonly { tableId: string; notes?: string; overrides: readonly MorphologyOverride[] }[];
  etymology?: { description?: string; sources?: readonly { text: string; entryId: string }[] };
}

export interface SearchDictionary {
  tagRegistry?: readonly TagRegistryEntry[];
  morphology?: MorphologySource;
}

export interface EntrySearchFieldConfig {
  enabled: boolean;
  fuzzy: boolean;
}

export interface EntrySearchSettings {
  fields: Record<EntrySearchField, EntrySearchFieldConfig>;
  etymologyAutocomplete: { fuzzy: boolean };
  normalization: ConfiguredSearchOptions;
}

export interface SearchQueryOptions {
  fields: Set<string>;
  fuzzyFields: Set<string>;
  normalization: ConfiguredSearchOptions;
  normalizationErrors: CustomSearchRuleError[];
  normalizeText: (value: unknown) => string;
  normalizeTextWithMap: (value: unknown) => TextWithMap;
}

// Each searchable value with where it came from (docs/API_CONTRACT.md, search projection).
export interface EntrySearchValueRecord {
  field: EntrySearchField;
  value: string;
  sourceType: string;
  sourceId: string;
  sourcePosition: number;
  valueType: string;
}

interface SearchValueLocator {
  sourceType?: string;
  sourceId?: string;
  sourcePosition?: number;
  valueType?: string;
}

// Fields may come as a set, a list or comma-separated text.
export interface EntrySearchOptions {
  fields?: ReadonlySet<string> | string | readonly string[];
  searchFields?: string | readonly string[];
  normalizeText?: (value: unknown) => string;
  fuzzyFields?: ReadonlySet<string> | string | readonly string[];
}

interface TextMatchOptions {
  normalizeText?: (value: unknown) => string;
  fuzzy?: unknown;
}

const ENTRY_SEARCH_FIELD_KEYS: EntrySearchField[] = [
  "lemma",
  "pronunciation",
  "tags",
  "definitions",
  "examples",
  "notes",
  "etymology",
  "morphology",
];
const ENTRY_SEARCH_FIELDS: ReadonlySet<string> = new Set(ENTRY_SEARCH_FIELD_KEYS);
const STATIC_ENTRY_SEARCH_FIELD_KEYS = ENTRY_SEARCH_FIELD_KEYS.filter((field) => field !== "morphology");
const STATIC_ENTRY_SEARCH_FIELDS: ReadonlySet<string> = new Set(STATIC_ENTRY_SEARCH_FIELD_KEYS);

function splitSearchFieldList(value: unknown): string[] {
  return String(value || "")
    .split(/[,，、\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeSearchFields(value: unknown): Set<string> {
  const source: unknown[] = Array.isArray(value) ? value : splitSearchFieldList(value);
  const fields = source
    .map((field) => String(field || "").trim().toLowerCase())
    .filter((field) => ENTRY_SEARCH_FIELDS.has(field));
  return fields.length ? new Set(fields) : new Set<string>(ENTRY_SEARCH_FIELD_KEYS);
}

function normalizeEntrySearchSettings(value: unknown = {}): EntrySearchSettings {
  const source = isPlainRecord(value) ? value : {};
  const sourceFields = isPlainRecord(source.fields)
    ? source.fields
    : {};
  // Object.fromEntries() over the field list has exactly those keys.
  const fields = Object.fromEntries(ENTRY_SEARCH_FIELD_KEYS.map((field) => {
    const configured = sourceFields[field];
    const raw = isPlainRecord(configured)
      ? configured
      : {};
    return [field, {
      enabled: raw.enabled === undefined ? true : Boolean(raw.enabled),
      fuzzy: raw.fuzzy === undefined ? true : Boolean(raw.fuzzy),
    }];
  })) as Record<EntrySearchField, EntrySearchFieldConfig>;
  const sourceAutocomplete = isPlainRecord(source.etymologyAutocomplete)
    ? source.etymologyAutocomplete
    : {};
  return {
    fields,
    etymologyAutocomplete: {
      fuzzy: sourceAutocomplete.fuzzy === undefined ? true : Boolean(sourceAutocomplete.fuzzy),
    },
    normalization: searchNormalization.normalizeConfiguredSearchOptions(source.normalization),
  };
}

function searchSettingsQueryOptions(value: unknown = {}): SearchQueryOptions {
  const settings = normalizeEntrySearchSettings(value);
  const fields = new Set<string>();
  const fuzzyFields = new Set<string>();
  ENTRY_SEARCH_FIELD_KEYS.forEach((field) => {
    const config = settings.fields[field];
    if (!config.enabled) {
      return;
    }
    fields.add(field);
    if (config.fuzzy) {
      fuzzyFields.add(field);
    }
  });
  const normalizer = searchNormalization.createConfiguredSearchNormalizer(settings.normalization);
  return {
    fields,
    fuzzyFields,
    normalization: normalizer.config,
    normalizationErrors: normalizer.errors,
    normalizeText: normalizer.normalize,
    normalizeTextWithMap: normalizer.normalizeWithMap,
  };
}

function searchSettingsHaveEnabledField(value: unknown = {}): boolean {
  return Object.values(normalizeEntrySearchSettings(value).fields)
    .some((field) => field.enabled);
}

function normalizeFuzzyFields(value: unknown): Set<string> {
  const source: unknown[] = Array.isArray(value) ? value : splitSearchFieldList(value);
  const fields = source
    .map((field) => String(field || "").trim().toLowerCase())
    .filter((field) => ENTRY_SEARCH_FIELDS.has(field));
  return new Set(fields);
}

function optionEnabled(value: unknown): boolean {
  return value === true || value === "true" || value === "1" || value === 1;
}

function entrySearchValueRecords(
  entry: SearchableEntry,
  dictionary: SearchDictionary = {},
  options: EntrySearchOptions = {},
): EntrySearchValueRecord[] {
  const fields = options.fields instanceof Set
    ? options.fields
    : normalizeSearchFields(options.fields || options.searchFields);
  const tags = Array.isArray(entry.tags) ? entry.tags : [];
  const records: EntrySearchValueRecord[] = [];
  const addRecord = (field: EntrySearchField, value: unknown, locator: SearchValueLocator = {}) => {
    const text = String(value || "");
    if (!fields.has(field) || !text) {
      return;
    }
    records.push({
      field,
      value: text,
      sourceType: String(locator.sourceType || "entry"),
      sourceId: String(locator.sourceId || ""),
      sourcePosition: Math.max(0, Number.parseInt(String(locator.sourcePosition), 10) || 0),
      valueType: String(locator.valueType || field),
    });
  };

  if (fields.has("lemma")) {
    addRecord("lemma", entry.lemma, { sourceId: entry.id, valueType: "lemma" });
  }
  if (fields.has("pronunciation")) {
    addRecord("pronunciation", entry.pronunciation, { sourceId: entry.id, valueType: "pronunciation" });
  }
  if (fields.has("tags")) {
    const addTagRecords = (tag: string, locator: SearchValueLocator) => {
      addRecord("tags", tag, { ...locator, valueType: "raw" });
      const display = tagModel.displayTag(tag, dictionary.tagRegistry);
      if (display !== tag) {
        addRecord("tags", display, { ...locator, valueType: "display" });
      }
    };
    tags.forEach((tag, position) => {
      addTagRecords(tag, { sourceType: "tag", sourcePosition: position });
    });
    (entry.definitions || []).forEach((definition) => {
      (definition.tags || []).forEach((tag, position) => {
        addTagRecords(tag, { sourceType: "definitionTag", sourceId: definition.id, sourcePosition: position });
      });
    });
  }
  (entry.definitions || []).forEach((definition, position) => {
    const locator = { sourceType: "definition", sourceId: definition.id, sourcePosition: position };
    addRecord("definitions", definition.meaning, { ...locator, valueType: "meaning" });
    addRecord("notes", definition.note, { ...locator, valueType: "note" });
    (definition.examples || []).forEach((example, examplePosition) => {
      addRecord("examples", glossModel.glossSearchText(example.content), {
        sourceType: "definitionExample",
        sourceId: definition.id,
        sourcePosition: examplePosition,
        valueType: "example",
      });
    });
  });
  addRecord("notes", entry.notes, { sourceId: entry.id, valueType: "note" });
  (entry.morphologyTables || []).forEach((table, position) => {
    addRecord("notes", table.notes, {
      sourceType: "morphologyTable",
      sourceId: table.tableId,
      sourcePosition: position,
      valueType: "note",
    });
  });
  addRecord("etymology", entry.etymology?.description, { sourceId: entry.id, valueType: "description" });
  (entry.etymology?.sources || []).forEach((source, position) => {
    addRecord("etymology", source.text, { sourceType: "etymologySource", sourceId: source.entryId, sourcePosition: position, valueType: "source" });
  });
  if (fields.has("morphology")) {
    morphologyModel.morphologySearchValueRecords(entry, dictionary).forEach((record) => {
      addRecord("morphology", record.value, {
        sourceType: "morphology",
        sourceId: record.tableId,
        sourcePosition: record.sourcePosition,
        valueType: "generated",
      });
    });
  }

  return records;
}

function entrySearchFieldValues(
  entry: SearchableEntry,
  dictionary: SearchDictionary = {},
  options: EntrySearchOptions = {},
): Record<EntrySearchField, string[]> {
  // Object.fromEntries() over the field list has exactly those keys.
  const values = Object.fromEntries(ENTRY_SEARCH_FIELD_KEYS.map((field): [string, string[]] => [field, []])) as Record<EntrySearchField, string[]>;
  entrySearchValueRecords(entry, dictionary, options).forEach((record) => {
    values[record.field].push(record.value);
  });
  return values;
}

function fuzzyScoreNormalized(text: string, needle: string): number {
  if (!needle) {
    return 0;
  }
  if (text.includes(needle)) {
    return 100 + needle.length;
  }

  let score = 0;
  let lastIndex = -1;
  for (const char of needle) {
    const index = text.indexOf(char, lastIndex + 1);
    if (index < 0) {
      return 0;
    }
    score += index === lastIndex + 1 ? 6 : 2;
    lastIndex = index;
  }
  return score - Math.max(0, text.length - needle.length) * 0.02;
}

function requireSearchNormalizer(options: TextMatchOptions = {}): (value: unknown) => string {
  if (typeof options.normalizeText !== "function") {
    throw new TypeError("Search normalizeText option is required");
  }
  return options.normalizeText;
}

function fuzzyScore(value: unknown, query: unknown, options: TextMatchOptions = {}): number {
  const normalize = requireSearchNormalizer(options);
  return fuzzyScoreNormalized(normalize(value), normalize(query));
}

function normalizedTextMatches(normalizedText: string, normalizedQuery: string, fuzzy: unknown = false): boolean {
  if (!normalizedQuery) {
    return true;
  }
  if (normalizedText.includes(normalizedQuery)) {
    return true;
  }
  return optionEnabled(fuzzy) && fuzzyScoreNormalized(normalizedText, normalizedQuery) > 0;
}

// One collator instead of per-call localeCompare(…, "zh-CN"): same order,
// without resolving the locale again for every tie in large candidate sets.
const lemmaCollator = new Intl.Collator("zh-CN");

// Source autocomplete tiers: exact, prefix, contains, then other fuzzy
// matches. Tiers compare as tuples so scores never cross tier boundaries;
// rows the shared matcher would reject have no tier and are dropped.
function lemmaCandidateKey(normalizedLemma: string, normalizedQuery: string, fuzzy: unknown): [number, number, number] | null {
  const lengthGap = Math.abs(normalizedLemma.length - normalizedQuery.length);
  if (normalizedLemma === normalizedQuery) {
    return [0, 0, 0];
  }
  if (normalizedLemma.startsWith(normalizedQuery)) {
    return [1, lengthGap, 0];
  }
  const index = normalizedLemma.indexOf(normalizedQuery);
  if (index >= 0) {
    return [2, index, lengthGap];
  }
  if (!optionEnabled(fuzzy)) {
    return null;
  }
  const score = fuzzyScoreNormalized(normalizedLemma, normalizedQuery);
  return score > 0 ? [3, -score, 0] : null;
}

function rankLemmaCandidates<Row extends { normalizedLemma: string; lemma: string; entryId: string }>(
  rows: readonly Row[] = [],
  normalizedQuery = "",
  options: { fuzzy?: unknown } = {},
): Row[] {
  if (!normalizedQuery) {
    return [];
  }
  const ranked: { row: Row; key: [number, number, number] }[] = [];
  rows.forEach((row) => {
    const key = lemmaCandidateKey(row.normalizedLemma, normalizedQuery, options.fuzzy);
    if (key) {
      ranked.push({ row, key });
    }
  });
  ranked.sort((left, right) => {
    for (let index = 0; index < left.key.length; index += 1) {
      if (left.key[index] !== right.key[index]) {
        return left.key[index] - right.key[index];
      }
    }
    return lemmaCollator.compare(left.row.lemma, right.row.lemma)
      || (left.row.entryId < right.row.entryId ? -1 : left.row.entryId > right.row.entryId ? 1 : 0);
  });
  return ranked.map(({ row }) => row);
}

function textMatches(text: unknown, query: unknown, options: TextMatchOptions = {}): boolean {
  const normalize = requireSearchNormalizer(options);
  const normalizedText = normalize(text);
  const normalizedQuery = normalize(query);
  return normalizedTextMatches(normalizedText, normalizedQuery, options.fuzzy);
}

function entryMatchesSearchText(
  entry: SearchableEntry,
  dictionary: SearchDictionary = {},
  query: unknown = "",
  options: EntrySearchOptions = {},
): boolean {
  const normalize = requireSearchNormalizer(options);
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) {
    return true;
  }
  const fieldValues = entrySearchFieldValues(entry, dictionary, options);
  const fuzzyFields = options.fuzzyFields instanceof Set
    ? options.fuzzyFields
    : normalizeFuzzyFields(options.fuzzyFields);
  return ENTRY_SEARCH_FIELD_KEYS.some((field) => {
    const values = fieldValues[field];
    if (!values.length) {
      return false;
    }
    return values.some((value) => textMatches(value, query, {
      normalizeText: normalize,
      fuzzy: fuzzyFields.has(field),
    }));
  });
}

export {
  ENTRY_SEARCH_FIELD_KEYS,
  ENTRY_SEARCH_FIELDS,
  STATIC_ENTRY_SEARCH_FIELD_KEYS,
  STATIC_ENTRY_SEARCH_FIELDS,
  entryMatchesSearchText,
  entrySearchFieldValues,
  entrySearchValueRecords,
  fuzzyScore,
  fuzzyScoreNormalized,
  normalizedTextMatches,
  normalizeFuzzyFields,
  normalizeEntrySearchSettings,
  normalizeSearchFields,
  rankLemmaCandidates,
  searchSettingsQueryOptions,
  searchSettingsHaveEnabledField,
  splitSearchFieldList,
  textMatches,
};
