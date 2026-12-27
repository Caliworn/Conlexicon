const { normalizeSourceReferences } = require("./source-reference-model.mts");
const { apiError } = require("./api-error.mts");
const { normalizeMorphology } = require("./morphology-model.mts");
const { createEntryMorphologyValidator, normalizeMorphologyInput } = require("./morphology-validation.mts");
const { searchSettingsQueryOptions } = require("./entry-search-model.mts");
const {
  TAG_COLORS,
  appendTagsToRegistry,
  effectiveEntryTags,
  normalizeTagRegistry,
} = require("./tag-model.mts");
const {
  UI_DENSITIES,
  UI_SKIN_IDS,
  ensureEntityId,
  normalizeCorpus,
  normalizeDictionarySettings,
  normalizeDocs,
  normalizeEntryFields,
  normalizeUiDensity,
  normalizeUiLanguage,
  normalizeUiSkin,
  normalizeUiTheme,
  uid,
} = require("./dictionary-data-model.mts");

const DEFAULT_INDEX = {
  activeDictionaryId: "",
  dictionaryIds: [],
  uiLanguage: "zh",
  uiTheme: "light",
  uiSkin: "classic",
  uiDensity: "auto",
};

function httpError(message, status, code, details) {
  return apiError(message, status, code, details);
}

function normalizeEntry(entry = {}) {
  let sources;
  try {
    sources = normalizeSourceReferences(entry.etymology?.sources ?? []);
  } catch (error) {
    throw apiError(error.message, 400, error.code === "duplicate_source_target" ? error.code : "invalid_source_reference");
  }
  if (entry.id && sources.some((source) => source.entryId === entry.id)) {
    throw apiError("An entry cannot reference itself as a source", 400, "self_source_reference");
  }
  return normalizeEntryFields(entry, sources);
}

function normalizeDictionary(dictionary = {}) {
  const now = new Date().toISOString();
  const entries = Array.isArray(dictionary.entries)
    ? dictionary.entries.map((entry) => normalizeEntry({
      ...entry,
      id: ensureEntityId(entry.id, "entry"),
    }))
    : [];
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

function assertUniqueDictionaryEntityIds(dictionary) {
  // Most IDs are unique. Keep only the type until an ID actually collides.
  const seen = new Map();
  let duplicates = false;
  function record(id, type) {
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
  const details = [];
  for (const [id, types] of seen) {
    if (typeof types === "string") continue;
    details.push({ id, types: [...types] });
    if (details.length === 20) break;
  }
  const message = details.map(({ id, types }) => `${id} (${types.join(", ")})`).join("; ");
  throw httpError(`Duplicate dictionary entity IDs: ${message}`, 409, "duplicate_entity_ids", { duplicates: details });
}

// Settings from HTTP requests and imports: one invalid rule would otherwise
// silently disable every custom search rule. Error codes match the browser
// form check so the frontend can reuse its messages.
function assertValidSearchNormalizationRules(settings) {
  const customRules = settings?.search?.normalization?.customRules;
  const errors = customRules === undefined || Array.isArray(customRules)
    ? searchSettingsQueryOptions(settings?.search).normalizationErrors
    : [{ code: "invalid_rules" }];
  if (errors.length) {
    throw httpError("Invalid search normalization rules", 400, "invalid_search_normalization_rule", { errors });
  }
}

// Separators are not checked: arrays are stored as given, so existing tags may
// contain them and an exported file must import again.
function assertValidTagRegistry(registry = []) {
  const tags = new Set();
  const valid = Array.isArray(registry) && registry.every((row) => {
    const tag = typeof row?.tag === "string" ? row.tag.trim() : "";
    if (!tag || tags.has(tag) || typeof row.partOfSpeech !== "boolean") {
      return false;
    }
    tags.add(tag);
    return (row.displayLabel === undefined || typeof row.displayLabel === "string")
      && (row.color === undefined || row.color === "" || TAG_COLORS.includes(row.color));
  });
  if (!valid) {
    throw httpError("Invalid tag registry", 400, "invalid_tag_registry");
  }
}

// Checks the raw values: normalization would turn a malformed rule list into an
// empty one, and drop invalid registry rows, before the checks could see them.
function normalizeImportedDictionary(dictionary) {
  assertValidSearchNormalizationRules(dictionary.settings);
  assertValidTagRegistry(dictionary.tagRegistry);
  const morphology = normalizeMorphologyInput(dictionary.morphology, { duplicateIdCode: "duplicate_entity_ids" });
  const validateEntryMorphology = createEntryMorphologyValidator(morphology);
  dictionary.entries.forEach(validateEntryMorphology);
  const normalized = normalizeDictionary({ ...dictionary, morphology });
  assertUniqueDictionaryEntityIds(normalized);
  assertValidExampleReferences(normalized);
  return normalized;
}

// Imported examples must point at imported corpus items; a new example with
// text but no item only exists inside the entry editor.
function assertValidExampleReferences(dictionary) {
  const itemIds = new Set();
  for (const item of dictionary.corpus.items) itemIds.add(item.id);
  const examples = [];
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
    throw httpError("Examples reference missing corpus items", 400, "invalid_example_reference", { examples });
  }
}

module.exports = {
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
