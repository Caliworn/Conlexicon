import { normalizeSourceReferences } from "./source-reference-model.mts";
import { apiError } from "./api-error.mts";
import { normalizeMorphology, type Morphology, type MorphologyInput } from "./morphology-model.mts";
import {
  createEntryMorphologyValidator, normalizeMorphologyInput, type EntryMorphologyValidator,
} from "./morphology-validation.mts";
import { searchSettingsQueryOptions } from "./entry-search-model.mts";
import { isPlainRecord } from "./plain-record.mts";
import {
  TAG_COLORS, appendTagsToRegistry, effectiveEntryTags, normalizeTagRegistry, type TagRegistryEntry,
} from "./tag-model.mts";
import {
  UI_DENSITIES, UI_SKIN_IDS, ensureEntityId, normalizeCorpus, normalizeDictionarySettings, normalizeDocs,
  normalizeEntryFields, normalizeUiDensity, normalizeUiLanguage, normalizeUiSkin, normalizeUiTheme, uid,
  type CorpusItem, type DictionarySettings, type Entry, type EntryInput,
} from "./dictionary-data-model.mts";
import type { DictionaryFields, EntryDetail, Preferences, SavedDefinition } from "./api-contract.mts";

export interface DictionaryIndex extends Preferences {
  activeDictionaryId: string;
  dictionaryIds: string[];
}

export interface DictionarySnapshot extends DictionaryFields {
  id: string;
  settings: DictionarySettings;
  tagRegistry: TagRegistryEntry[];
  docs: { markdown: string };
  corpus: { items: CorpusItem[] };
  morphology: Morphology;
  createdAt: string;
  updatedAt: string;
  entries: Entry[];
}

// The portable form carries each example's text once in corpus.items.
// Settings and docs can be incomplete in a dictionary from an older release.
type ExportDefinition = Omit<SavedDefinition, "examples"> & { examples: { itemId: string }[] };
type ExportEntry = Omit<EntryDetail, "definitions"> & { definitions: ExportDefinition[] };
type ExportCorpusItem = Omit<CorpusItem, "createdAt" | "updatedAt"> & { createdAt: string | null; updatedAt: string | null };
export interface DictionaryExport extends Omit<DictionarySnapshot, "entries" | "corpus" | "settings" | "docs"> {
  settings: Partial<DictionarySettings>;
  docs: Partial<DictionarySnapshot["docs"]>;
  corpus: { items: ExportCorpusItem[] };
  entries: ExportEntry[];
}

type EntryFields = EntryInput & { etymology?: { description?: string; sources?: unknown } | null };
export interface DictionaryInput extends Partial<DictionaryFields> {
  id?: string | null;
  createdAt?: string;
  updatedAt?: string;
  settings?: unknown;
  tagRegistry?: unknown;
  docs?: unknown;
  corpus?: unknown;
  morphology?: MorphologyInput;
  entries?: readonly EntryFields[];
}

// The conversion step has checked text and list shapes. Template cells and
// overrides still need the complete dictionary to validate their coordinates.
export type ConvertedEntry = Omit<EntryFields, "morphologyTables"> & { morphologyTables?: unknown };
export interface ConvertedDictionary extends Omit<DictionaryInput, "morphology" | "entries"> {
  morphology?: unknown;
  entries: readonly ConvertedEntry[];
}

type EntityType = "entry" | "definition" | "corpusItem" | "morphologySlot"
  | "morphologyTemplateTable" | "morphologyRow" | "morphologyColumn";

const DEFAULT_INDEX: DictionaryIndex = {
  activeDictionaryId: "",
  dictionaryIds: [],
  uiLanguage: "zh",
  uiTheme: "light",
  uiSkin: "classic",
  uiDensity: "auto",
};

function normalizeEntry(entry: EntryFields) {
  let sources;
  try {
    sources = normalizeSourceReferences(entry.etymology?.sources ?? []);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    const duplicate = "code" in error && error.code === "duplicate_source_target";
    throw apiError(error.message, 400, duplicate ? "duplicate_source_target" : "invalid_source_reference");
  }
  if (entry.id && sources.some((source) => source.entryId === entry.id)) {
    throw apiError("An entry cannot reference itself as a source", 400, "self_source_reference");
  }
  return normalizeEntryFields(entry, sources);
}

function normalizeDictionary(dictionary: DictionaryInput = {}): DictionarySnapshot {
  const now = new Date().toISOString();
  const inputs: readonly EntryFields[] = Array.isArray(dictionary.entries) ? dictionary.entries : [];
  const entries = inputs.map(entry => normalizeEntry({ ...entry, id: ensureEntityId(entry.id, "entry") }));
  return {
    id: dictionary.id || uid("dict"),
    name: dictionary.name || "未命名词典",
    language: dictionary.language || "",
    description: dictionary.description || "",
    settings: normalizeDictionarySettings(dictionary.settings),
    tagRegistry: appendTagsToRegistry(
      normalizeTagRegistry(dictionary.tagRegistry),
      entries.flatMap((entry) => effectiveEntryTags(entry)),
    ),
    docs: normalizeDocs(dictionary.docs),
    corpus: normalizeCorpus(dictionary.corpus),
    morphology: normalizeMorphology(dictionary.morphology, { ensureEntityId }),
    createdAt: dictionary.createdAt || now,
    updatedAt: dictionary.updatedAt || now,
    entries,
  };
}

function assertUniqueDictionaryEntityIds(dictionary: DictionarySnapshot) {
  // Most IDs are unique. Keep only the type until an ID actually collides.
  const seen = new Map<string, EntityType | Set<EntityType>>();
  let duplicates = false;
  function record(id: string, type: EntityType) {
    const first = seen.get(id);
    if (first === undefined) seen.set(id, type);
    else if (typeof first === "string") {
      seen.set(id, new Set([first, type]));
      duplicates = true;
    } else first.add(type);
  }
  for (const entry of dictionary.entries) {
    record(entry.id, "entry");
    for (const definition of entry.definitions) record(definition.id, "definition");
  }
  for (const slot of dictionary.morphology.slots) {
    record(slot.id, "morphologySlot");
    for (const table of slot.tables) {
      record(table.id, "morphologyTemplateTable");
      table.rows?.forEach(row => record(row.id, "morphologyRow"));
      table.columns?.forEach(column => record(column.id, "morphologyColumn"));
    }
  }
  for (const item of dictionary.corpus.items) record(item.id, "corpusItem");
  if (!duplicates) return;

  // Preserve first appearance order even if the second occurrences are reversed.
  const details: { id: string; types: EntityType[] }[] = [];
  for (const [id, types] of seen) {
    if (typeof types === "string") continue;
    details.push({ id, types: [...types] });
    if (details.length === 20) break;
  }
  const message = details.map(({ id, types }) => `${id} (${types.join(", ")})`).join("; ");
  throw apiError(`Duplicate dictionary entity IDs: ${message}`, 409, "duplicate_entity_ids", { duplicates: details });
}

// Settings from HTTP requests and imports: one invalid rule would otherwise
// silently disable every custom search rule. Error codes match the browser
// form check so the frontend can reuse its messages.
function assertValidSearchNormalizationRules(settings: unknown) {
  const search = isPlainRecord(settings) ? settings.search : undefined;
  const normalization = isPlainRecord(search) ? search.normalization : undefined;
  const customRules = isPlainRecord(normalization) ? normalization.customRules : undefined;
  const errors = customRules === undefined || Array.isArray(customRules)
    ? searchSettingsQueryOptions(search).normalizationErrors
    : [{ code: "invalid_rules" }];
  if (errors.length) {
    throw apiError("Invalid search normalization rules", 400, "invalid_search_normalization_rule", { errors });
  }
}

// Separators are not checked: arrays are stored as given, so existing tags may
// contain them and an exported file must import again.
function assertValidTagRegistry(registry: unknown = []) {
  const tags = new Set<string>();
  const valid = Array.isArray(registry) && registry.every((row: unknown) => {
    if (!isPlainRecord(row)) return false;
    const tag = typeof row.tag === "string" ? row.tag.trim() : "";
    if (!tag || tags.has(tag) || typeof row.partOfSpeech !== "boolean") {
      return false;
    }
    tags.add(tag);
    return (row.displayLabel === undefined || typeof row.displayLabel === "string")
      && (row.color === undefined || row.color === "" || (typeof row.color === "string" && TAG_COLORS.includes(row.color)));
  });
  if (!valid) {
    throw apiError("Invalid tag registry", 400, "invalid_tag_registry");
  }
}

function assertEntryTables(
  entries: readonly ConvertedEntry[], morphology: Morphology,
): asserts entries is readonly EntryFields[] {
  const validate: EntryMorphologyValidator = createEntryMorphologyValidator(morphology);
  for (const entry of entries) validate(entry);
}

// Checks the raw values: normalization would turn a malformed rule list into an
// empty one, and drop invalid registry rows, before the checks could see them.
function normalizeImportedDictionary(dictionary: ConvertedDictionary) {
  assertValidSearchNormalizationRules(dictionary.settings);
  assertValidTagRegistry(dictionary.tagRegistry);
  const morphology = normalizeMorphologyInput(dictionary.morphology, { duplicateIdCode: "duplicate_entity_ids" });
  const { entries } = dictionary;
  assertEntryTables(entries, morphology);
  const normalized = normalizeDictionary({ ...dictionary, entries, morphology });
  assertUniqueDictionaryEntityIds(normalized);
  assertValidExampleReferences(normalized);
  return normalized;
}

// Imported examples must point at imported corpus items; a new example with
// text but no item only exists inside the entry editor.
function assertValidExampleReferences(dictionary: DictionarySnapshot) {
  const itemIds = new Set<string>();
  for (const item of dictionary.corpus.items) itemIds.add(item.id);
  const examples: { entryId: string; definitionId: string; itemId: string }[] = [];
  entries: for (const entry of dictionary.entries) {
    for (const definition of entry.definitions) {
      for (const { itemId } of definition.examples) {
        if (itemId && itemIds.has(itemId)) continue;
        examples.push({ entryId: entry.id, definitionId: definition.id, itemId: itemId || "" });
        if (examples.length === 20) break entries;
      }
    }
  }
  if (examples.length) {
    throw apiError("Examples reference missing corpus items", 400, "invalid_example_reference", { examples });
  }
}

export {
  DEFAULT_INDEX,
  UI_DENSITIES,
  UI_SKIN_IDS,
  assertUniqueDictionaryEntityIds,
  assertValidSearchNormalizationRules,
  normalizeDictionary,
  normalizeImportedDictionary,
  normalizeUiDensity,
  normalizeUiLanguage,
  normalizeUiSkin,
  normalizeUiTheme,
};
