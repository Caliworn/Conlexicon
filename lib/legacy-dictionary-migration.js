const crypto = require("node:crypto");
const { apiError } = require("./api-error.mts");
const { isPlainRecord } = require("./plain-record.mts");
const { isImportDictionary, selectImportDictionary } = require("./dictionary-conversion-input.mts");
const { invalidEntryField, invalidIpaField, invalidIpaMappingField, invalidTextField, invalidTextList } = require("./dictionary-write-input.mts");
const { splitSymbolList } = require("./ipa-model.mts");
const { normalizeStructuralKey, normalizeText } = require("./search-normalization-model.mts");
const { normalizeGlossLineBreaks } = require("./gloss-model.mts");
const { normalizeTagList } = require("./tag-model.mts");

function httpError(message, status, code, details) {
  return apiError(message, status, code, details);
}

function splitSourceText(value) {
  return String(value || "")
    .split(/[,，、]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeLegacyEditSwitchAction(currentValue, legacyValue) {
  if (["save", "discard", "prompt"].includes(currentValue)) {
    return currentValue;
  }
  return legacyValue ? "save" : "discard";
}

function hasStressOutput(value) {
  return /[ˈˌ']/.test(String(value || ""));
}

function splitQueryList(value) {
  return String(value || "")
    .split(/[,，、\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function deterministicUuid(value) {
  const hex = crypto.createHash("sha256").update(String(value || "")).digest("hex").slice(0, 32);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${((Number.parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0")}${hex.slice(18, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

function morphologyTemplateGroupId(table = {}, position = 0) {
  return String(table.id || `morph-${deterministicUuid(`template-group:${position}`)}`);
}

function morphologyTemplateTableId(groupId, position = 0) {
  return `mtable-${deterministicUuid(`${groupId}:${position}`)}`;
}

function legacyMorphologyCellSourceText(cell = {}) {
  if (cell && typeof cell === "object" && !Array.isArray(cell)) {
    return String(cell.sourceText ?? cell.value ?? "");
  }
  return String(cell || "");
}

function legacyMorphologyTemplateCellMap(table = {}, rows = 1, columns = 1) {
  return Object.fromEntries(Object.entries(table.cells || {}).flatMap(([key, cell]) => {
    if (!/^(0|[1-9]\d*),(0|[1-9]\d*)$/.test(key)) return [];
    const [row, column] = key.split(",").map(Number);
    const sourceText = legacyMorphologyCellSourceText(cell);
    return row < rows && column < columns && sourceText.trim() ? [[key, { sourceText }]] : [];
  }));
}

// Old files declare lengths instead of listing the axis objects. Bound the
// expansion before allocating any labels or IDs, across all groups together.
const LEGACY_AXIS_LIMIT = 4096;
const LEGACY_AXIS_TOTAL = 65536;

function legacyAxisLength(value, tableId, axis) {
  const count = Math.max(1, Number.parseInt(value, 10) || 2);
  if (!Number.isSafeInteger(count) || count > LEGACY_AXIS_LIMIT) {
    throw httpError("Invalid legacy morphology dimensions", 400, "invalid_morphology_shape", {
      tableId, axis, reason: "legacy_axis_limit", limit: LEGACY_AXIS_LIMIT,
    });
  }
  return count;
}

function legacyTablesToTemplateGroups(morphology = {}, report) {
  const legacyTables = Array.isArray(morphology.tables) ? morphology.tables : [];
  if (legacyTables.length && report) {
    report.repairs.push("legacy morphology.tables migrated to morphology.templateGroups");
  }
  return legacyTables.map((table, index) => {
    if (!table || typeof table !== "object" || Array.isArray(table)) {
      throw httpError("Invalid legacy morphology table", 400, "invalid_morphology_payload");
    }
    const id = morphologyTemplateGroupId(table, index);
    return {
      id,
      position: index,
      name: String(table.name || `Morphology Table ${index + 1}`),
      matchTags: splitQueryList(Array.isArray(table.matchTags) ? table.matchTags.join(",") : table.matchTags || ""),
      notes: String(table.notes || table.note || ""),
      tables: [{
        ...table, id: morphologyTemplateTableId(id, 0), title: String(table.title || table.name || "Morphology Table"),
      }],
      createdAt: String(table.createdAt || table.created_at || ""),
      updatedAt: String(table.updatedAt || table.updated_at || ""),
    };
  });
}

function firstTemplateTableIdByGroup(groups = []) {
  return new Map(groups.map((group) => [group.id, group.tables?.[0]?.id]).filter(([, tableId]) => tableId));
}

function normalizeMorphologyOverrideRows(overrides = {}, templateGroupId = "", tableIdByGroup = new Map()) {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    return [];
  }
  const rows = [];
  const defaultTableId = tableIdByGroup.get(templateGroupId) || templateGroupId || "auto";
  Object.entries(overrides).forEach(([key, value]) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      Object.entries(value).forEach(([cellKey, cellValue]) => {
        const match = String(cellKey).match(/^(\d+),(\d+)$/);
        const text = String(cellValue || "").trim();
        if (match && text) {
          rows.push({ tableId: key, rowIndex: Number(match[1]), columnIndex: Number(match[2]), value: text });
        }
      });
      return;
    }
    const match = String(key).match(/^(\d+),(\d+)$/);
    const text = String(value || "").trim();
    if (match && text) {
      rows.push({ tableId: defaultTableId, rowIndex: Number(match[1]), columnIndex: Number(match[2]), value: text });
    }
  });
  return rows;
}

function normalizeEntryMorphologyGroup(entry = {}, instance = {}, tableIdByGroup = new Map()) {
  const fallbackMorphology = entry.morphology || {};
  const source = instance && typeof instance === "object" && !Array.isArray(instance)
    ? instance
    : {};
  const templateGroupId = String(source.templateGroupId || source.tableId || source.table_id || fallbackMorphology.templateGroupId || fallbackMorphology.tableId || "auto");
  const overrides = source.overrides && typeof source.overrides === "object" && !Array.isArray(source.overrides)
    ? source.overrides
    : fallbackMorphology.overrides || {};
  return {
    templateGroupId,
    title: String(source.title || ""),
    notes: String(source.notes || source.note || ""),
    overrides: normalizeMorphologyOverrideRows(overrides, templateGroupId, tableIdByGroup),
    createdAt: String(source.createdAt || source.created_at || entry.createdAt || ""),
    updatedAt: String(source.updatedAt || source.updated_at || entry.updatedAt || ""),
  };
}

function legacyEntryMorphologyGroups(entry = {}, tableIdByGroup = new Map(), report) {
  const legacyMorphology = entry.morphology || {};
  if ((legacyMorphology.tableId || Object.keys(legacyMorphology.overrides || {}).length) && report) {
    report.repairs.push("legacy entry.morphology migrated to entry.morphologyGroups");
  }
  return [legacyMorphology]
    .map((instance) => normalizeEntryMorphologyGroup(entry, instance, tableIdByGroup))
    .filter((group) => group.templateGroupId !== "auto" || group.title || group.notes || group.overrides.length);
}

function isCanonicalMorphologyMode(value) {
  return ["auto", "manual"].includes(value);
}

function isActualTemplateGroupId(value) {
  const id = String(value || "").trim();
  return Boolean(id) && id !== "auto" && id !== "none";
}

function templateGroupIdForLegacySelection(value, tableIdByGroup = new Map()) {
  const selection = String(value || "").trim();
  if (tableIdByGroup.has(selection)) {
    return selection;
  }
  return [...tableIdByGroup.entries()].find(([, tableId]) => tableId === selection)?.[0] || "";
}

function legacyOverridesToCanonicalMap(overrides = {}, templateGroupId = "", tableIdByGroup = new Map()) {
  const result = Object.create(null);
  normalizeMorphologyOverrideRows(overrides, templateGroupId, tableIdByGroup).forEach((override) => {
    const tableId = ["auto", templateGroupId].includes(override.tableId)
      ? tableIdByGroup.get(templateGroupId)
      : override.tableId;
    if (!tableId) {
      return;
    }
    if (!result[tableId]) {
      result[tableId] = Object.create(null);
    }
    result[tableId][`${override.rowIndex},${override.columnIndex}`] = override.value;
  });
  return result;
}

function findLegacyAutomaticTemplateGroupId(entry = {}, templateGroups = []) {
  const tags = new Set((entry.tags || []).map((tag) => String(tag || "").trim()));
  return templateGroups.find((group) => (group.matchTags || []).some((tag) => tags.has(String(tag || "").trim())))?.id || "";
}

function canonicalizeLegacyEntryMorphology(entry = {}, templateGroups = [], tableIdByGroup = new Map(), report) {
  const sourceGroups = Array.isArray(entry.morphologyGroups) ? entry.morphologyGroups : [];
  if (sourceGroups.some((group) => group && Object.hasOwn(group, "id"))) {
    report.repairs.push("legacy entry morphology group IDs removed");
  }
  const existingMode = isCanonicalMorphologyMode(entry.morphologyMode) ? entry.morphologyMode : "";
  const legacySelection = String(entry.morphology?.tableId || "").trim();
  const explicitGroups = sourceGroups.filter((group) => isActualTemplateGroupId(group?.templateGroupId));
  const legacyAutoGroup = sourceGroups.find((group) => group?.templateGroupId === "auto");
  const hasLegacyNone = sourceGroups.some((group) => group?.templateGroupId === "none") || legacySelection === "none";

  if (entry.morphologyMode === "none" || (!existingMode && hasLegacyNone)) {
    report.repairs.push("legacy morphology none migrated to empty manual morphology");
    return { morphologyMode: "manual", morphologyGroups: [] };
  }

  // Current auto-mode groups are overlays keyed by real template group IDs.
  // Preserve them verbatim through JSON import instead of treating them as
  // legacy manual selection data or falling through to the old auto shape.
  if (existingMode === "auto") {
    return {
      morphologyMode: "auto",
      morphologyGroups: explicitGroups.map((group, position) => ({
        templateGroupId: String(group.templateGroupId),
        title: String(group.title || ""),
        notes: String(group.notes || group.note || ""),
        overrides: legacyOverridesToCanonicalMap(group.overrides, group.templateGroupId, tableIdByGroup),
        createdAt: String(group.createdAt || group.created_at || entry.createdAt || ""),
        updatedAt: String(group.updatedAt || group.updated_at || entry.updatedAt || ""),
      })),
    };
  }

  if (existingMode === "manual" || (!existingMode && explicitGroups.length)) {
    return {
      morphologyMode: "manual",
      morphologyGroups: explicitGroups.map((group, position) => ({
        templateGroupId: String(group.templateGroupId),
        title: String(group.title || ""),
        notes: String(group.notes || group.note || ""),
        overrides: legacyOverridesToCanonicalMap(group.overrides, group.templateGroupId, tableIdByGroup),
        createdAt: String(group.createdAt || group.created_at || entry.createdAt || ""),
        updatedAt: String(group.updatedAt || group.updated_at || entry.updatedAt || ""),
      })),
    };
  }

  const explicitSelection = templateGroupIdForLegacySelection(legacySelection, tableIdByGroup);
  if (!existingMode && explicitSelection) {
    return {
      morphologyMode: "manual",
      morphologyGroups: [{
        templateGroupId: explicitSelection,
        title: "",
        notes: "",
        overrides: legacyOverridesToCanonicalMap(entry.morphology?.overrides, explicitSelection, tableIdByGroup),
        createdAt: String(entry.createdAt || ""),
        updatedAt: String(entry.updatedAt || ""),
      }],
    };
  }

  const automaticTemplateGroupId = findLegacyAutomaticTemplateGroupId(entry, templateGroups);
  const overlaySource = legacyAutoGroup || entry.morphology || {};
  const overrides = automaticTemplateGroupId
    ? legacyOverridesToCanonicalMap(overlaySource.overrides, automaticTemplateGroupId, tableIdByGroup)
    : {};
  const overlay = automaticTemplateGroupId && (
    String(overlaySource.title || "").trim()
    || String(overlaySource.notes || overlaySource.note || "").trim()
    || Object.keys(overrides).length
  ) ? [{
    templateGroupId: automaticTemplateGroupId,
    title: String(overlaySource.title || ""),
    notes: String(overlaySource.notes || overlaySource.note || ""),
    overrides,
    createdAt: String(overlaySource.createdAt || overlaySource.created_at || entry.createdAt || ""),
    updatedAt: String(overlaySource.updatedAt || overlaySource.updated_at || entry.updatedAt || ""),
  }] : [];
  if (!existingMode && (legacySelection === "auto" || legacyAutoGroup)) {
    report.repairs.push("legacy automatic morphology migrated to morphologyMode auto");
  }
  return { morphologyMode: "auto", morphologyGroups: overlay };
}

function invalidImport(field) {
  return httpError(`Invalid import payload at ${field}`, 400, "invalid_import_payload");
}

function importRecords(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalidImport(field);
  const invalid = value.findIndex((item) => !isPlainRecord(item));
  if (invalid !== -1) throw invalidImport(`${field}[${invalid}]`);
  return value;
}

function checkTextFields(record, names, path) {
  const field = invalidTextField(record, names);
  if (field) throw invalidImport(`${path}.${field}`);
}

function migrateLegacyDictionaryPayload(payload, options = {}) {
  return migrateLegacyDictionary(selectImportDictionary(payload), options);
}

function migrateLegacyDictionary(dictionary, { regenerateId = false } = {}) {
  if (!isImportDictionary(dictionary)) {
    throw httpError("Invalid import payload", 400, "invalid_import_payload");
  }
  if (dictionary.dictionaries !== undefined) throw invalidImport("dictionaries");
  const invalidField = invalidTextField(dictionary, ["name", "language", "description", "createdAt", "updatedAt"]);
  if (invalidField) throw invalidImport(invalidField);
  if (dictionary.docs !== undefined) {
    if (!isPlainRecord(dictionary.docs)) throw invalidImport("docs");
    checkTextFields(dictionary.docs, ["markdown"], "docs");
  }
  const report = { warnings: [], repairs: [] };
  const migrated = { ...dictionary };
  if (regenerateId) delete migrated.id;
  else if (dictionary.id != null && typeof dictionary.id !== "string") {
    throw apiError("Invalid dictionary id", 400, "invalid_dictionary_id");
  }

  const legacyMorphology = convertLegacyMorphology(migrated.morphology, report);
  if (legacyMorphology) migrated.morphology = legacyMorphology.morphology;
  migrated.entries = importRecords(dictionary.entries, "entries")
    .map((entry, index) => migrateLegacyEntry(entry, report, legacyMorphology, index));
  migrated.settings = migrateLegacySettings(migrated.settings, report);
  migrateLegacyTagSettings(migrated, report);
  migrated.corpus = migrateLegacyCorpus(migrated.corpus, report);
  migrateLegacyExamples(migrated, report);
  const entries = migrated.entries;
  entries.forEach((entry) => { entry.id ||= `entry-${crypto.randomUUID()}`; });
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const byText = new Map();
  entries.forEach((entry) => {
    const key = normalizeText(entry.lemma);
    if (!byText.has(key)) byText.set(key, []);
    byText.get(key).push(entry);
  });
  entries.forEach((entry) => {
    if (!entry.etymology) return;
    entry.etymology.sources = (entry.etymology.sources || []).filter((source) => typeof source !== "string" || source.trim()).map((source) => {
      if (typeof source !== "string") return source;
      const text = source.trim();
      const matches = byId.has(text) ? [byId.get(text)] : byText.get(normalizeText(text)) || [];
      if (matches.length === 1) {
        report.repairs.push(`source reference bound: ${entry.id} -> ${matches[0].id}`);
        return { entryId: matches[0].id, text: matches[0].lemma || text };
      }
      report.warnings.push(`source reference ${matches.length ? "ambiguous" : "unresolved"}: ${entry.id}: ${text}`);
      return { entryId: "", text };
    });
    const sourceTargets = new Set();
    entry.etymology.sources = entry.etymology.sources.filter((source) => {
      // Keep malformed items for normal validation rather than hiding them as duplicates.
      if (!source || Array.isArray(source) || typeof source.entryId !== "string" || typeof source.text !== "string") return true;
      const targetId = source.entryId.trim();
      if (!targetId) return true;
      if (sourceTargets.has(targetId)) {
        report.repairs.push(`duplicate source reference removed: ${entry.id} -> ${targetId}`);
        return false;
      }
      sourceTargets.add(targetId);
      return true;
    });
  });

  return { dictionary: migrated, report };
}

function migrateLegacyEntry(entry, report, legacyMorphology, index) {
  // Check before spreading a row, falling back to entry.meaning, removing
  // empty definitions, or folding legacy values into strings.
  const path = `entries[${index}]`;
  const field = invalidEntryField(entry);
  if (field) throw invalidImport(`${path}.${field}`);
  checkTextFields(entry, ["id", "partOfSpeech", "meaning", "example", "roots", "variant"], path);
  if (entry.etymology) {
    checkTextFields(entry.etymology, ["sourceText", "source", "sourceEntryId"], `${path}.etymology`);
    if (entry.etymology.sources !== undefined && !Array.isArray(entry.etymology.sources)) {
      throw httpError("Source references must be an array", 400, "invalid_source_reference");
    }
  }
  const migrated = { ...entry, etymology: entry.etymology && { ...entry.etymology } };

  if (entry.partOfSpeech) {
    const tags = (entry.tags ?? []).filter(Boolean);
    if (tags[0] !== entry.partOfSpeech) {
      tags.unshift(entry.partOfSpeech);
      migrated.tags = tags;
      report.repairs.push("entry.partOfSpeech migrated to tags");
    }
  }
  delete migrated.partOfSpeech;

  if (!entry.definitions?.length && (entry.meaning || entry.example)) {
    migrated.definitions = [{ meaning: entry.meaning || "", example: entry.example || "", note: "" }];
    report.repairs.push("entry.meaning/example migrated to definitions");
  }
  delete migrated.meaning;
  delete migrated.example;
  if (Array.isArray(migrated.definitions)) {
    let migratedDefinitionNotes = false;
    const definitions = migrated.definitions
      .map((definition, position) => {
        checkTextFields(definition, ["notes", "example"], `${path}.definitions[${position}]`);
        if (definition.notes === undefined) {
          return definition;
        }
        const { notes, ...currentDefinition } = definition;
        migratedDefinitionNotes = true;
        return {
          ...currentDefinition,
          note: definition.note ?? notes,
        };
      })
      // Current-format definitions may carry only tags or examples; legacy ones
      // never have either.
      .filter((definition) => (
        definition.meaning || definition.example || definition.note
        || definition.tags?.length || definition.examples?.length
      ));
    if (migratedDefinitionNotes) {
      report.repairs.push("definition.notes migrated to definition.note");
    }
    if (definitions.length !== migrated.definitions.length) {
      report.repairs.push("empty legacy definitions removed");
    }
    migrated.definitions = definitions;
  }

  const migratedEtymologyDescription = [entry.roots, entry.variant].filter(Boolean).join("\n");
  const sourceText = migrated.etymology?.sourceText || migrated.etymology?.source || "";
  const sourceEntryId = migrated.etymology?.sourceEntryId;
  if (migratedEtymologyDescription || sourceText || sourceEntryId) {
    const etymology = migrated.etymology ?? {};
    if (!etymology.description && migratedEtymologyDescription) {
      etymology.description = migratedEtymologyDescription;
      report.repairs.push("entry.roots/variant migrated to etymology.description");
    }
    if (!etymology.sources?.length) {
      etymology.sources = splitSourceText(sourceText);
      if (etymology.sources.length) {
        report.repairs.push("entry.etymology.source/sourceText migrated to etymology.sources");
      }
    } else {
      etymology.sources = etymology.sources.map((item) => typeof item === "string" ? item.trim() : item);
    }
    if (sourceEntryId && !etymology.sources.some((source) => source === sourceEntryId || source?.entryId === sourceEntryId)) {
      etymology.sources.push(sourceEntryId);
      report.repairs.push("entry.etymology.sourceEntryId migrated to etymology.sources");
    }
    migrated.etymology = etymology;
  }
  delete migrated.roots;
  delete migrated.variant;
  if (migrated.etymology) {
    delete migrated.etymology.sourceText;
    delete migrated.etymology.source;
    delete migrated.etymology.sourceEntryId;
  }

  if (!legacyMorphology || Object.hasOwn(migrated, "morphologyTables")
    || (!Object.hasOwn(migrated, "morphologyGroups") && !Object.hasOwn(migrated, "morphology") && migrated.morphologyMode !== "none")) {
    return migrated;
  }
  const { tableIdByGroup, templateGroups, tablesByGroup } = legacyMorphology;
  if (!Array.isArray(migrated.morphologyGroups) && migrated.morphology && typeof migrated.morphology === "object" && !Array.isArray(migrated.morphology)) {
    const groups = legacyEntryMorphologyGroups(migrated, tableIdByGroup, report);
    if (groups.length) {
      migrated.morphologyGroups = groups.map((group) => ({
        templateGroupId: group.templateGroupId,
        title: group.title,
        notes: group.notes,
        overrides: Object.fromEntries([...Map.groupBy(group.overrides, (override) => override.tableId)]
          .map(([tableId, overrides]) => [tableId, Object.fromEntries(overrides.map((override) => [
            `${override.rowIndex},${override.columnIndex}`, override.value,
          ]))])),
        createdAt: group.createdAt,
        updatedAt: group.updatedAt,
      }));
    }
  }

  const morphologyState = canonicalizeLegacyEntryMorphology(migrated, templateGroups, tableIdByGroup, report);
  migrated.morphologyMode = morphologyState.morphologyMode;
  migrated.morphologyTables = convertLegacyEntryTables(morphologyState.morphologyGroups, tablesByGroup, migrated.id, report);
  delete migrated.morphologyGroups;
  delete migrated.morphology;

  return migrated;
}

function convertLegacyMorphology(morphology = {}, report) {
  if (!morphology || typeof morphology !== "object" || Array.isArray(morphology) || Object.hasOwn(morphology, "slots")) {
    return null;
  }
  if ((Object.hasOwn(morphology, "templateGroups") && !Array.isArray(morphology.templateGroups))
    || (Object.hasOwn(morphology, "tables") && !Array.isArray(morphology.tables))) {
    throw httpError("Invalid legacy morphology templates", 400, "invalid_morphology_payload");
  }
  const sourceGroups = morphology.templateGroups || legacyTablesToTemplateGroups(morphology, report);
  let totalAxisItems = 0;
  const templateGroups = sourceGroups.map((group, groupIndex) => {
    if (!group || typeof group !== "object" || Array.isArray(group)
      || (group.tables !== undefined && !Array.isArray(group.tables))) {
      throw httpError("Invalid legacy morphology group", 400, "invalid_morphology_payload");
    }
    const id = String(group.id || "").trim() || morphologyTemplateGroupId({}, groupIndex);
    const tables = (group.tables || []).map((item, index) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw httpError("Invalid legacy morphology table", 400, "invalid_morphology_payload", { groupId: id });
      }
      const tableId = String(item.id || "").trim() || morphologyTemplateTableId(id, index);
      const rowCount = legacyAxisLength(item.rowCount ?? item.rows, tableId, "rows");
      const columnCount = legacyAxisLength(item.columnCount ?? item.cols, tableId, "columns");
      totalAxisItems += rowCount + columnCount;
      if (totalAxisItems > LEGACY_AXIS_TOTAL) {
        throw httpError("Too many legacy morphology rows and columns", 400, "invalid_morphology_shape", {
          tableId, reason: "legacy_axis_total", limit: LEGACY_AXIS_TOTAL,
        });
      }
      return { ...item, id: tableId, rowCount, columnCount };
    });
    return { ...group, id, tables, matchTags: normalizeTagList(group.matchTags) };
  });
  if (templateGroups.length) report.repairs.push("legacy morphology template groups converted to slots and tables");
  const tablesByGroup = new Map();
  const earlierTags = new Map();
  const slots = templateGroups.flatMap((group, groupIndex) => {
    const groupId = String(group.id || "").trim();
    if (tablesByGroup.has(groupId)) {
      throw httpError("Duplicate legacy morphology group ID", 409, "duplicate_entity_ids", {
        duplicates: [{ id: groupId, types: ["morphologyTemplateGroup"] }],
      });
    }
    const tags = new Map(group.matchTags.map((tag) => [normalizeStructuralKey(tag), tag]));
    const none = [...earlierTags.values()];
    const matchRules = [...tags].filter(([key]) => key && !earlierTags.has(key))
      .map(([, tag]) => ({ all: [tag], none }));
    tags.forEach((tag, key) => {
      if (key && !earlierTags.has(key)) earlierTags.set(key, tag);
    });
    const tables = (group.tables || []).map((table, tableIndex) => {
      const scope = JSON.stringify([groupId, table.id, groupIndex, tableIndex]);
      const axes = (prefix, count, labelAt) => Array.from({ length: count }, (_, index) => ({
        id: `${prefix}-${deterministicUuid(`${scope}:${prefix}:${index}`)}`,
        label: String(labelAt(index) || index + 1),
      }));
      const rows = axes("mrow", table.rowCount, index => table.rowLabels?.[index]);
      const columns = axes("mcol", table.columnCount, index => table.columnLabels?.[index] || table.colLabels?.[index]);
      const convertedCells = legacyMorphologyTemplateCellMap(table, rows.length, columns.length);
      const cells = Object.entries(convertedCells).map(([key, { sourceText }]) => {
        const [row, column] = key.split(",").map(Number);
        return { rowId: rows[row].id, columnId: columns[column].id, kind: "rule", sourceText };
      });
      const title = String(table.title || "");
      const notes = [title && group.name ? `原形态组：${group.name}` : "", tableIndex === 0 ? group.notes : ""]
        .filter(Boolean).join("\n");
      return {
        id: table.id,
        title: title || String(group.name || ""),
        notes,
        matchRules,
        inheritsFrom: null,
        rows,
        columns,
        cells,
        createdAt: String(table.createdAt || table.created_at || ""),
        updatedAt: String(table.updatedAt || table.updated_at || ""),
      };
    });
    if (!tables.length && group.notes) report.warnings.push(`Legacy morphology group ${groupId} has notes but no table`);
    tablesByGroup.set(groupId, tables);
    // An empty group could still win the old match and block every later group.
    return tables.map((table, tableIndex) => ({
      id: `mslot-${deterministicUuid(JSON.stringify([groupId, table.id, groupIndex, tableIndex]))}`,
      name: "",
      tables: [table],
      createdAt: String(group.createdAt || group.created_at || ""),
      updatedAt: String(group.updatedAt || group.updated_at || ""),
    }));
  });
  return {
    morphology: { functions: morphology.functions, slots },
    templateGroups,
    tablesByGroup,
    tableIdByGroup: firstTemplateTableIdByGroup(templateGroups),
  };
}

function convertLegacyEntryTables(groups, tablesByGroup, entryId, report) {
  return groups.flatMap((group) => {
    const tables = tablesByGroup.get(group.templateGroupId.trim());
    if (!tables) {
      throw httpError("Unknown legacy morphology group", 400, "invalid_entry_morphology", { entryId, groupId: group.templateGroupId });
    }
    const overridesByTable = new Map(Object.entries(group.overrides).map(([id, cells]) => [id.trim(), cells]));
    const selected = new Set(tables.map(({ id }) => id));
    // The old model only displayed overrides inside the group's current tables, and
    // shrinking a table did not always clear them, so stray overrides are dropped.
    for (const tableId of overridesByTable.keys()) {
      if (!selected.has(tableId)) {
        report.warnings.push(`Dropped legacy morphology overrides for table ${tableId} outside group ${group.templateGroupId} (entry ${entryId || ""})`);
      }
    }
    if (!tables.length && (group.title.trim() || group.notes.trim())) {
      report.warnings.push(`Legacy morphology group ${group.templateGroupId} has entry notes but no table (entry ${entryId || ""})`);
    }
    return tables.map((table, index) => ({
      tableId: table.id,
      notes: index === 0 ? [group.title.trim() ? `原标题：${group.title}` : "", group.notes].filter(Boolean).join("\n") : "",
      overrides: Object.entries(overridesByTable.get(table.id) || {}).flatMap(([key, value]) => {
        const [row, column] = key.split(",").map(Number);
        const rowId = table.rows[row]?.id;
        const columnId = table.columns[column]?.id;
        if (!rowId || !columnId) {
          report.warnings.push(`Dropped legacy morphology override ${key} outside table ${table.id} (entry ${entryId || ""})`);
          return [];
        }
        return [{ rowId, columnId, kind: "form", value }];
      }),
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    }));
  });
}

const LEGACY_TAG_SETTINGS = ["partOfSpeechTags", "tagSortOrder", "tagDisplayMap", "redHighlightTags"];

function legacyTagList(value) {
  return Array.isArray(value)
    ? [...new Set(value.map((item) => String(item ?? "").trim()).filter(Boolean))]
    : [];
}

function legacyTagDisplayMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return new Map();
  }
  return new Map(Object.entries(value)
    .map(([tag, label]) => [tag.trim(), String(label ?? "").trim()])
    .filter(([tag, label]) => tag && label));
}

// Every tag entries use, at its first occurrence: entry order, an entry's own
// tags before its definitions' tags.
function legacyTagsInUse(entries) {
  return legacyTagList(entries.flatMap((entry) => [
    ...(Array.isArray(entry?.tags) ? entry.tags : []),
    ...(Array.isArray(entry?.definitions)
      ? entry.definitions.flatMap((definition) => (Array.isArray(definition?.tags) ? definition.tags : []))
      : []),
  ]));
}

// One registry out of four lists that each matched tags their own way. The old
// order ignored case, so one item can cover several spellings, which then share
// its place. Values no tag answers to stay as unused rows, not dropped.
function legacyTagRegistry(settings = {}, entries = []) {
  const parts = legacyTagList(settings.partOfSpeechTags);
  const displayLabels = legacyTagDisplayMap(settings.tagDisplayMap);
  const redValues = new Set(legacyTagList(settings.redHighlightTags));
  const inUse = legacyTagsInUse(entries);
  const spellings = new Map();
  [...inUse, ...parts].forEach((tag) => {
    const key = normalizeText(tag);
    if (!spellings.has(key)) spellings.set(key, new Set());
    spellings.get(key).add(tag);
  });
  const ordered = [...new Set(legacyTagList(settings.tagSortOrder)
    .flatMap((item) => [...(spellings.get(normalizeText(item)) || [item])]))];
  const orderRanks = new Map(ordered.map((tag, index) => [tag, index]));
  const partSet = new Set(parts);
  const rankOf = (tag) => orderRanks.get(tag) ?? Number.POSITIVE_INFINITY;
  const rankedParts = parts
    .map((tag, index) => ({ tag, index, rank: rankOf(tag) }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map(({ tag }) => tag);
  const registered = [...new Set([
    ...rankedParts,
    ...ordered.filter((tag) => !partSet.has(tag)),
    ...inUse,
    ...displayLabels.keys(),
  ])];
  const shownTexts = new Set(registered.flatMap((tag) => [tag, displayLabels.get(tag) || tag]));
  const isPart = (tag) => partSet.has(tag);
  return [...registered, ...[...redValues].filter((value) => !shownTexts.has(value))]
    .map((tag) => ({
      tag,
      partOfSpeech: isPart(tag),
      displayLabel: displayLabels.get(tag) || "",
      color: redValues.has(tag) || redValues.has(displayLabels.get(tag)) ? "red" : "",
    }));
}

// Runs after entries are migrated, which may turn a legacy part of speech into a tag.
function migrateLegacyTagSettings(migrated, report) {
  const settings = migrated.settings;
  const hasLegacySettings = settings && typeof settings === "object"
    && LEGACY_TAG_SETTINGS.some((key) => Object.hasOwn(settings, key));
  if (migrated.tagRegistry === undefined) {
    migrated.tagRegistry = legacyTagRegistry(settings || {}, Array.isArray(migrated.entries) ? migrated.entries : []);
    if (hasLegacySettings) {
      report.repairs.push("legacy tag settings migrated to tagRegistry");
    }
  }
  if (hasLegacySettings) {
    migrated.settings = Object.fromEntries(
      Object.entries(settings).filter(([key]) => !LEGACY_TAG_SETTINGS.includes(key)),
    );
  }
}

// The old field had no separators: every character was a vowel. A base letter
// keeps its combining marks, so ə̃ becomes one vowel rather than two. A string
// that does have separators is read as a list, the way the runtime reads it.
function legacyVowelList(value) {
  const symbols = splitSymbolList(value);
  return symbols.length > 1 ? symbols : symbols.join("").match(/\P{M}\p{M}*/gu) || [];
}

function migrateLegacySettings(settings = {}, report) {
  if (!isPlainRecord(settings)) throw invalidImport("settings");
  const { ipa = {} } = settings;
  const field = invalidIpaField(ipa, settings.ipaKeyboard);
  if (field) throw invalidImport(`settings.${field}`);
  const stressField = invalidIpaMappingField(ipa.stressMappings, "stressMappings");
  if (stressField) throw invalidImport(`settings.ipa.${stressField}`);
  const migrated = { ...settings };

  if (Array.isArray(settings.toolNavOrder) && settings.toolNavOrder.includes("morphology")) {
    migrated.toolNavOrder = settings.toolNavOrder.flatMap((item) => (
      item === "morphology"
        ? ["morphology-functions", "morphology-tables"]
        : item
    ));
    report.repairs.push("legacy toolNavOrder morphology migrated to morphology functions and tables");
  }

  if (!migrated.glossStyles && (settings.glossFontFamily || settings.glossFont || settings.glossSmallCaps !== undefined)) {
    const fontFamily = settings.glossFontFamily || settings.glossFont || "serif";
    migrated.glossStyles = {
      gla: { fontFamily },
      glb: { fontFamily },
      glc: { fontFamily },
      ft: { fontFamily, italic: true },
    };
    report.repairs.push("legacy gloss style settings migrated to glossStyles");
  }

  if (migrated.partialEditPageSwitchAction === undefined) {
    const legacy = settings.savePartialEditOnPageSwitch ?? settings.savePartialEditOnSwitch;
    if (legacy !== undefined) {
      migrated.partialEditPageSwitchAction = normalizeLegacyEditSwitchAction(undefined, legacy);
      report.repairs.push("legacy partial edit switch setting migrated");
    }
  }
  if (migrated.fullEditPageSwitchAction === undefined) {
    const legacy = settings.saveFullEditOnPageSwitch ?? settings.saveFullEditOnSwitch;
    if (legacy !== undefined) {
      migrated.fullEditPageSwitchAction = normalizeLegacyEditSwitchAction(undefined, legacy);
      report.repairs.push("legacy full edit switch setting migrated");
    }
  }

  // The subtitle now always shows entry-level parts of speech; only whether the
  // tag row repeats them remains a setting.
  if (migrated.entryListTagsIncludeParts === undefined && settings.entryListPartDisplay !== undefined) {
    migrated.entryListTagsIncludeParts = settings.entryListPartDisplay !== "subtitle";
    report.repairs.push("legacy entryListPartDisplay migrated to entryListTagsIncludeParts");
  }

  if (settings.ipa) {
    const legacyStressMappings = ipa.stressMappings ?? [];
    const combinedMappings = [
      ...(ipa.mappings ?? []),
      ...legacyStressMappings.map((rule) => ({
        ...rule,
        to: hasStressOutput(rule.to) ? rule.to : `ˈ${rule.to || rule.from || ""}`,
      })),
    ];
    const hadRuleIds = combinedMappings.some((rule) => Object.hasOwn(rule, "id"));
    migrated.ipa = {
      ...settings.ipa,
      mappings: combinedMappings.map((rule) => {
        const { id, ...textRule } = rule;
        return textRule;
      }),
    };
    delete migrated.ipa.stressMappings;
    if (typeof settings.ipa.syllable?.vowels === "string") {
      migrated.ipa.syllable = {
        ...settings.ipa.syllable,
        vowels: legacyVowelList(settings.ipa.syllable.vowels),
      };
      report.repairs.push("legacy IPA vowel string migrated to a vowel list");
    }
    if (legacyStressMappings.length) {
      report.repairs.push("legacy IPA stressMappings migrated to ipa.mappings");
    }
    if (hadRuleIds) {
      report.repairs.push("legacy IPA mapping IDs removed");
    }
  }

  [
    "glossSmallCaps",
    "glossFontFamily",
    "glossFont",
    // Gloss rendering shows whatever the content has, so the render
    // patterns and alignment switches of every version are dropped.
    "corpusUnitCardRenderPattern",
    "corpusUnitRenderPattern",
    "corpusUnitCardGlossAlign",
    "corpusUnitGlossAlign",
    "corpusRenderPattern",
    "corpusGlossAlign",
    "entryExampleRenderPattern",
    "entryExampleGlossAlign",
    "savePartialEditOnSwitch",
    "saveFullEditOnSwitch",
    "savePartialEditOnPageSwitch",
    "saveFullEditOnPageSwitch",
    "fuzzySearch",
    "tagFuzzySearch",
    "sourceFuzzyCompletion",
    "entryListPartDisplay",
    "entryListPolysemyDisplay",
    "networkPolysemyDisplay",
  ].forEach((key) => delete migrated[key]);

  return migrated;
}

function corpusCommentLines(label, value) {
  const lines = String(value ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.map((line, index) => (index === 0 ? `% ${label}：${line}` : `% ${line}`));
}

function corpusAttributeCommentLines(attributes) {
  if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) {
    return [];
  }
  return Object.entries(attributes)
    .filter(([key]) => String(key).trim())
    .flatMap(([key, value]) => corpusCommentLines(`属性 ${String(key).trim()}`, value));
}

function corpusTagCommentLines(tags) {
  const list = Array.isArray(tags) ? tags.map((tag) => String(tag || "").trim()).filter(Boolean) : [];
  return list.length ? [`% 标签：${list.join("、")}`] : [];
}

function legacyCorpusUnitContent(unit) {
  const content = String(unit.content ?? unit.text ?? "");
  return normalizeGlossLineBreaks(content);
}

// Blocks, layers and units became corpus items: a block is a group, units keep
// their IDs and order, and what only the old structure could hold (layer and
// speaker names, notes, tags, attributes) becomes % comment lines, so nothing
// is lost. A unit linked from several places keeps its first place.
function migrateLegacyCorpus(corpus = {}, report) {
  if (!isPlainRecord(corpus)) throw invalidImport("corpus");
  const items = [...importRecords(corpus.items, "corpus.items")];
  items.forEach((item, index) => {
    checkTextFields(item, ["id", "name", "group", "content", "createdAt", "updatedAt"], `corpus.items[${index}]`);
  });
  const blocks = importRecords(corpus.blocks, "corpus.blocks");
  const units = importRecords(corpus.units, "corpus.units");
  if (!blocks.length && !units.length) {
    return { items };
  }
  // A repeated link reuses a placement. A repeated ID on two source rows
  // must still reach the dictionary's cross-entity duplicate check.
  const unitPositions = new Map();
  units.forEach((unit, index) => {
    checkTextFields(unit, ["id", "text", "content", "notes", "createdAt", "updatedAt"], `corpus.units[${index}]`);
    const id = unit.id?.trim();
    if (id) unitPositions.set(id, index);
  });
  const placed = new Set();
  const usedGroupNames = new Set(items.map((item) => String(item.group || "").trim()).filter(Boolean));
  const uniqueGroupName = (base) => {
    let name = base;
    for (let suffix = 2; usedGroupNames.has(name); suffix += 1) {
      name = `${base} (${suffix})`;
    }
    usedGroupNames.add(name);
    return name;
  };
  const unitItem = (unit, group, leadingComments = []) => {
    const lines = [
      ...leadingComments,
      ...corpusCommentLines("备注", unit.notes),
      ...corpusTagCommentLines(unit.tags),
      ...corpusAttributeCommentLines(unit.attributes),
    ];
    const content = legacyCorpusUnitContent(unit);
    return {
      id: String(unit.id || "").trim() || `corpus-item-${crypto.randomUUID()}`,
      name: "",
      group,
      content: [...lines, content].filter((line) => line !== "").join("\n"),
      createdAt: unit.createdAt,
      updatedAt: unit.updatedAt,
    };
  };
  const placeUnits = (unitIds, group, ownerComments, path) => {
    const field = invalidTextList(unitIds, "unitIds");
    if (field) throw invalidImport(`${path}.${field}`);
    let pendingComments = ownerComments;
    (unitIds ?? []).forEach((rawId) => {
      const unitId = rawId.trim();
      const position = unitPositions.get(unitId);
      if (position === undefined) {
        report.warnings.push(`corpus link to missing unit dropped: ${unitId}`);
        return;
      }
      if (placed.has(position)) {
        report.warnings.push(`corpus unit linked from several places kept at its first place: ${unitId}`);
        return;
      }
      placed.add(position);
      items.push(unitItem(units[position], group, pendingComments));
      pendingComments = [];
    });
    if (pendingComments.length) {
      items.push({ id: `corpus-item-${crypto.randomUUID()}`, name: "", group, content: pendingComments.join("\n") });
    }
  };
  blocks.forEach((block, blockIndex) => {
    const path = `corpus.blocks[${blockIndex}]`;
    checkTextFields(block, ["title", "name", "notes"], path);
    const title = String(block.title || block.name || "").trim();
    const group = uniqueGroupName(title || `未命名块 ${blockIndex + 1}`);
    placeUnits(block.unitIds, group, [
      ...corpusCommentLines("块备注", block.notes),
      ...corpusTagCommentLines(block.tags),
      ...corpusAttributeCommentLines(block.attributes),
    ], path);
    importRecords(block.layers, `${path}.layers`).forEach((layer, layerIndex) => {
      checkTextFields(layer, ["name", "speaker", "modality", "notes"], `${path}.layers[${layerIndex}]`);
      const heading = [
        String(layer.name || "").trim() || `层 ${layerIndex + 1}`,
        layer.speaker ? `发言人：${String(layer.speaker).trim()}` : "",
        layer.modality ? `模态：${String(layer.modality).trim()}` : "",
      ].filter(Boolean).join(" · ");
      placeUnits(layer.unitIds, group, [
        `% 层：${heading}`,
        ...corpusCommentLines("层备注", layer.notes),
        ...corpusTagCommentLines(layer.tags),
        ...corpusAttributeCommentLines(layer.attributes),
      ], `${path}.layers[${layerIndex}]`);
    });
  });
  units.forEach((unit, index) => {
    if (!placed.has(index)) items.push(unitItem(unit, ""));
  });
  report.repairs.push(`legacy corpus blocks and units migrated to ${items.length} corpus items`);
  return { items };
}

// Definition examples became corpus items linked from the definition. Equal
// texts stay separate items, because the same words can come from different
// contexts.
function migrateLegacyExamples(dictionary, report) {
  let migratedCount = 0;
  dictionary.entries.forEach((entry) => {
    if (!entry.definitions) {
      return;
    }
    entry.definitions = entry.definitions.map((definition) => {
      if (definition.example === undefined) {
        return definition;
      }
      const { example, ...current } = definition;
      const content = normalizeGlossLineBreaks(example).trim();
      if (!content) {
        return current;
      }
      const item = { id: `corpus-item-${crypto.randomUUID()}`, name: "", group: "", content };
      dictionary.corpus.items.push(item);
      migratedCount += 1;
      return {
        ...current,
        examples: [...(current.examples ?? []), { itemId: item.id }],
      };
    });
  });
  if (migratedCount) {
    report.repairs.push(`${migratedCount} definition examples migrated to linked corpus items`);
  }
}

module.exports = {
  migrateLegacyDictionary,
  migrateLegacyDictionaryPayload,
};
