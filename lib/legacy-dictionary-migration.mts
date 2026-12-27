import * as crypto from "node:crypto";
import { apiError } from "./api-error.mts";
import { isPlainRecord } from "./plain-record.mts";
import { isImportDictionary, selectImportDictionary } from "./dictionary-conversion-input.mts";
import {
  invalidEntryField, invalidIpaField, invalidIpaMappingField, invalidTextField, invalidTextList,
} from "./dictionary-write-input.mts";
import { splitSymbolList } from "./ipa-model.mts";
import { normalizeStructuralKey, normalizeText } from "./search-normalization-model.mts";
import { normalizeGlossLineBreaks } from "./gloss-model.mts";
import { normalizeTagList } from "./tag-model.mts";
import type { ConvertedDictionary, ConvertedEntry } from "./dictionary-model.mts";
import type {
  EntryMorphologyTable, MorphologyMode, MorphologyShape, MorphologySlot,
} from "./morphology-model.mts";

type Row = Record<string, unknown>;
interface MigrationReport {
  warnings: string[];
  repairs: string[];
}
interface MigrationOptions {
  regenerateId?: boolean;
}

// Sources and morphology are validated against the rest of the dictionary
// after the formats have been reconciled. Keep their unverified fields raw.
interface LegacyEntry extends ConvertedEntry {
  tags?: string[];
  definitions?: (Row & {
    tags?: string[];
    examples?: unknown[];
    meaning?: string;
    note?: string;
    example?: string;
    notes?: string;
  })[];
  partOfSpeech?: string;
  meaning?: string;
  example?: string;
  roots?: string;
  variant?: string;
  etymology?: {
    description?: string;
    sourceText?: string;
    source?: string;
    sourceEntryId?: string;
    sources?: unknown[];
  };
  morphology?: unknown;
  morphologyGroups?: unknown;
}

interface TemplateGroup extends Row {
  id: string;
  tables: (Row & { id: string; rowCount: number; columnCount: number })[];
  matchTags: string[];
}
interface LegacyMorphology {
  morphology: { functions: unknown; slots: MorphologySlot[] };
  templateGroups: TemplateGroup[];
  tablesByGroup: Map<string, MorphologyShape[]>;
  tableIdByGroup: Map<string, string>;
}
type OverrideMap = Record<string, Record<string, string>>;
interface GroupOverlay {
  templateGroupId: string;
  title: string;
  notes: string;
  overrides: OverrideMap;
  createdAt: string;
  updatedAt: string;
}

function splitSourceText(value: string) {
  return String(value || "")
    .split(/[,，、]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function hasStressOutput(value: unknown) {
  return /[ˈˌ']/.test(String(value || ""));
}

function splitQueryList(value: unknown) {
  return String(value || "")
    .split(/[,，、\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function deterministicUuid(value: string) {
  const hex = crypto.createHash("sha256").update(String(value || "")).digest("hex").slice(0, 32);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${((Number.parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0")}${hex.slice(18, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

function morphologyTemplateGroupId(table: Row, position: number) {
  return String(table.id || `morph-${deterministicUuid(`template-group:${position}`)}`);
}

function morphologyTemplateTableId(groupId: string, position: number) {
  return `mtable-${deterministicUuid(`${groupId}:${position}`)}`;
}

function legacyMorphologyCellSourceText(cell: unknown) {
  if (isPlainRecord(cell)) {
    return String(cell.sourceText ?? cell.value ?? "");
  }
  return String(cell || "");
}

function legacyMorphologyTemplateCellMap(table: Row, rows: number, columns: number) {
  return Object.fromEntries(Object.entries(table.cells || {}).flatMap<[string, { sourceText: string }]>(([key, cell]) => {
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

function legacyAxisLength(value: unknown, tableId: string, axis: "rows" | "columns") {
  const count = Math.max(1, Number.parseInt(String(value), 10) || 2);
  if (!Number.isSafeInteger(count) || count > LEGACY_AXIS_LIMIT) {
    throw apiError("Invalid legacy morphology dimensions", 400, "invalid_morphology_shape", {
      tableId, axis, reason: "legacy_axis_limit", limit: LEGACY_AXIS_LIMIT,
    });
  }
  return count;
}

function legacyTablesToTemplateGroups(morphology: Row, report: MigrationReport) {
  const legacyTables: unknown[] = Array.isArray(morphology.tables) ? morphology.tables : [];
  if (legacyTables.length) {
    report.repairs.push("legacy morphology.tables migrated to morphology.templateGroups");
  }
  return legacyTables.map((table, index) => {
    if (!isPlainRecord(table)) {
      throw apiError("Invalid legacy morphology table", 400, "invalid_morphology_payload");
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

function firstTemplateTableIdByGroup(groups: TemplateGroup[]) {
  const ids = new Map<string, string>();
  for (const { id, tables } of groups) {
    if (tables.length) ids.set(id, tables[0].id);
  }
  return ids;
}

// The earliest form was a flat coordinate map. Later files can mix these
// coordinates with nested table maps. Preserve order when a cell occurs twice.
function groupOverrides(
  overrides: unknown, defaultTableId: string | undefined, resolveTableId: (id: string) => string | undefined,
): OverrideMap {
  const result: OverrideMap = Object.create(null);
  if (!isPlainRecord(overrides)) return result;
  function put(tableId: string | undefined, key: string, value: unknown) {
    const match = key.match(/^(\d+),(\d+)$/);
    const text = String(value || "").trim();
    if (tableId === undefined || !match || !text) return;
    const cells = result[tableId] ??= Object.create(null);
    cells[`${Number(match[1])},${Number(match[2])}`] = text;
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (isPlainRecord(value)) {
      const tableId = resolveTableId(key);
      for (const [coordinate, cell] of Object.entries(value)) put(tableId, coordinate, cell);
    } else {
      put(defaultTableId, key, value);
    }
  }
  return result;
}

function legacyEntryMorphologyGroup(
  entry: LegacyEntry, source: Row, tableIdByGroup: Map<string, string>, report: MigrationReport,
): GroupOverlay | undefined {
  if (source.tableId || Object.keys(source.overrides || {}).length) {
    report.repairs.push("legacy entry.morphology migrated to entry.morphologyGroups");
  }
  const templateGroupId = String(source.templateGroupId || source.tableId || source.table_id || "auto");
  const title = String(source.title || "");
  const notes = String(source.notes || source.note || "");
  const defaultTableId = tableIdByGroup.get(templateGroupId) || templateGroupId || "auto";
  const overrides = groupOverrides(source.overrides, defaultTableId, id => id);
  if (templateGroupId === "auto" && !title && !notes && !Object.keys(overrides).length) return;
  return {
    templateGroupId, title, notes, overrides,
    createdAt: String(source.createdAt || source.created_at || entry.createdAt || ""),
    updatedAt: String(source.updatedAt || source.updated_at || entry.updatedAt || ""),
  };
}

function isCanonicalMorphologyMode(value: unknown): value is MorphologyMode {
  return value === "auto" || value === "manual";
}

function isActualTemplateGroupId(value: unknown) {
  const id = String(value || "").trim();
  return Boolean(id) && id !== "auto" && id !== "none";
}

function templateGroupIdForLegacySelection(value: string, tableIdByGroup: Map<string, string>) {
  const selection = String(value || "").trim();
  if (tableIdByGroup.has(selection)) {
    return selection;
  }
  return [...tableIdByGroup.entries()].find(([, tableId]) => tableId === selection)?.[0] || "";
}

function legacyOverridesToCanonicalMap(
  overrides: unknown, templateGroupId: unknown, tableIdByGroup: Map<string, string>,
) {
  // Legacy selection text is printable, but only a matching string key can
  // select a default table. A numeric key must not acquire another group's forms.
  const firstTableId = typeof templateGroupId === "string" ? tableIdByGroup.get(templateGroupId) : undefined;
  const resolveTableId = (id: string) => id === "auto" || id === templateGroupId ? firstTableId : id || undefined;
  return groupOverrides(overrides, firstTableId, resolveTableId);
}

function findLegacyAutomaticTemplateGroupId(entry: LegacyEntry, templateGroups: TemplateGroup[]) {
  const tags = new Set((entry.tags || []).map((tag) => String(tag || "").trim()));
  return templateGroups.find(group => group.matchTags.some(tag => tags.has(tag.trim())))?.id || "";
}

function canonicalizeLegacyEntryMorphology(
  entry: LegacyEntry, templateGroups: TemplateGroup[], tableIdByGroup: Map<string, string>, report: MigrationReport,
): { morphologyMode: MorphologyMode; morphologyGroups: GroupOverlay[] } {
  const old = isPlainRecord(entry.morphology) ? entry.morphology : {};
  const sourceGroups: Row[] = Array.isArray(entry.morphologyGroups) ? entry.morphologyGroups.filter(isPlainRecord) : [];
  if (sourceGroups.some(group => Object.hasOwn(group, "id"))) {
    report.repairs.push("legacy entry morphology group IDs removed");
  }
  const existingMode = isCanonicalMorphologyMode(entry.morphologyMode) ? entry.morphologyMode : "";
  const legacySelection = String(old.tableId || "").trim();
  const explicitGroups = sourceGroups.filter(group => isActualTemplateGroupId(group.templateGroupId));
  const legacyAutoGroup = sourceGroups.find(group => group.templateGroupId === "auto");
  const hasLegacyNone = sourceGroups.some(group => group.templateGroupId === "none") || legacySelection === "none";

  if (entry.morphologyMode === "none" || (!existingMode && hasLegacyNone)) {
    report.repairs.push("legacy morphology none migrated to empty manual morphology");
    return { morphologyMode: "manual", morphologyGroups: [] };
  }

  // Current auto-mode groups are overlays keyed by real template group IDs.
  // Preserve them verbatim through JSON import instead of treating them as
  // legacy manual selection data or falling through to the old auto shape.
  if (existingMode || explicitGroups.length) {
    return {
      morphologyMode: existingMode || "manual",
      morphologyGroups: explicitGroups.map((group) => ({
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
  if (explicitSelection) {
    return {
      morphologyMode: "manual",
      morphologyGroups: [{
        templateGroupId: explicitSelection,
        title: "",
        notes: "",
        overrides: legacyOverridesToCanonicalMap(old.overrides, explicitSelection, tableIdByGroup),
        createdAt: String(entry.createdAt || ""),
        updatedAt: String(entry.updatedAt || ""),
      }],
    };
  }

  const automaticTemplateGroupId = findLegacyAutomaticTemplateGroupId(entry, templateGroups);
  const overlaySource = legacyAutoGroup || old;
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
  if (legacySelection === "auto" || legacyAutoGroup) {
    report.repairs.push("legacy automatic morphology migrated to morphologyMode auto");
  }
  return { morphologyMode: "auto", morphologyGroups: overlay };
}

function invalidImport(field: string) {
  return apiError(`Invalid import payload at ${field}`, 400, "invalid_import_payload");
}

function importRecords(value: unknown, field: string): Row[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalidImport(field);
  const items: unknown[] = value;
  if (items.every(isPlainRecord)) return items;
  throw invalidImport(`${field}[${items.findIndex(item => !isPlainRecord(item))}]`);
}

function checkTextFields<K extends string>(
  record: Row, names: readonly K[], path: string,
): asserts record is Row & Partial<Record<K, string>> {
  const field = invalidTextField(record, names);
  if (field) throw invalidImport(path ? `${path}.${field}` : field);
}

export function migrateLegacyDictionaryPayload(payload: unknown, options: MigrationOptions = {}) {
  return migrateLegacyDictionary(selectImportDictionary(payload), options);
}

function importHeader(dictionary: unknown, regenerateId: boolean) {
  if (!isImportDictionary(dictionary)) {
    throw apiError("Invalid import payload", 400, "invalid_import_payload");
  }
  if (dictionary.dictionaries !== undefined) throw invalidImport("dictionaries");
  checkTextFields(dictionary, ["name", "language", "description", "createdAt", "updatedAt"], "");
  if (dictionary.docs !== undefined) {
    if (!isPlainRecord(dictionary.docs)) throw invalidImport("docs");
    checkTextFields(dictionary.docs, ["markdown"], "docs");
  }
  const migrated = { ...dictionary };
  if (regenerateId) delete migrated.id;
  else if (dictionary.id != null && typeof dictionary.id !== "string") {
    throw apiError("Invalid dictionary id", 400, "invalid_dictionary_id");
  }
  return migrated;
}

export function migrateLegacyDictionary(
  dictionary: unknown, { regenerateId = false }: MigrationOptions = {},
): { dictionary: ConvertedDictionary; report: MigrationReport } {
  const migrated = importHeader(dictionary, regenerateId);
  const report: MigrationReport = { warnings: [], repairs: [] };
  const legacyMorphology = convertLegacyMorphology(migrated.morphology, report);
  if (legacyMorphology) migrated.morphology = legacyMorphology.morphology;
  const entries = importRecords(migrated.entries, "entries")
    .map((entry, index) => migrateLegacyEntry(entry, report, legacyMorphology, index));
  const settings = migrateLegacySettings(migrated.settings, report);
  const converted = Object.assign(migrated, { entries, settings });
  migrateLegacyTagSettings(converted, report);
  const corpus = migrateLegacyCorpus(migrated.corpus, report);
  converted.corpus = corpus;
  migrateLegacyExamples(entries, corpus.items, report);
  bindLegacySources(entries, report);
  return { dictionary: converted, report };
}

function bindLegacySources(entries: LegacyEntry[], report: MigrationReport) {
  const byId = new Map<string, LegacyEntry>();
  const byText = new Map<string, LegacyEntry[]>();
  entries.forEach((entry) => {
    entry.id ||= `entry-${crypto.randomUUID()}`;
    byId.set(entry.id, entry);
    const key = normalizeText(entry.lemma);
    const matches = byText.get(key);
    if (matches) matches.push(entry);
    else byText.set(key, [entry]);
  });
  entries.forEach((entry) => {
    if (!entry.etymology) return;
    entry.etymology.sources = (entry.etymology.sources || []).filter((source) => typeof source !== "string" || source.trim()).map((source) => {
      if (typeof source !== "string") return source;
      const text = source.trim();
      const target = byId.get(text);
      const matches = target ? [target] : byText.get(normalizeText(text)) || [];
      if (matches.length === 1) {
        report.repairs.push(`source reference bound: ${entry.id} -> ${matches[0].id}`);
        return { entryId: matches[0].id, text: matches[0].lemma || text };
      }
      report.warnings.push(`source reference ${matches.length ? "ambiguous" : "unresolved"}: ${entry.id}: ${text}`);
      return { entryId: "", text };
    });
    const sourceTargets = new Set<string>();
    entry.etymology.sources = entry.etymology.sources.filter((source) => {
      // Keep malformed items for normal validation rather than hiding them as duplicates.
      if (!isPlainRecord(source) || typeof source.entryId !== "string" || typeof source.text !== "string") return true;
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
}

function checkLegacyEntry(entry: Row, path: string): asserts entry is Row & LegacyEntry {
  // Check before spreading a row, falling back to entry.meaning, removing
  // empty definitions, or folding legacy values into strings.
  const field = invalidEntryField(entry);
  if (field) throw invalidImport(`${path}.${field}`);
  checkTextFields(entry, ["id", "partOfSpeech", "meaning", "example", "roots", "variant"], path);
  if (isPlainRecord(entry.etymology)) {
    checkTextFields(entry.etymology, ["sourceText", "source", "sourceEntryId"], `${path}.etymology`);
    if (entry.etymology.sources !== undefined && !Array.isArray(entry.etymology.sources)) {
      throw apiError("Source references must be an array", 400, "invalid_source_reference");
    }
  }
  if (Array.isArray(entry.definitions)) {
    // invalidEntryField already checked each record and its current fields.
    entry.definitions.forEach((definition, position) => {
      checkTextFields(definition, ["notes", "example"], `${path}.definitions[${position}]`);
    });
  }
}

function migrateLegacyEntry(
  entry: Row, report: MigrationReport, legacyMorphology: LegacyMorphology | null, index: number,
): LegacyEntry {
  const path = `entries[${index}]`;
  checkLegacyEntry(entry, path);
  const migrated: LegacyEntry = { ...entry, etymology: entry.etymology && { ...entry.etymology } };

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
  if (migrated.definitions) {
    let migratedDefinitionNotes = false;
    const definitions = migrated.definitions
      .map((definition) => {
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
    if (sourceEntryId && !etymology.sources.some(source => source === sourceEntryId
      || (isPlainRecord(source) && source.entryId === sourceEntryId))) {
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
  if (!Array.isArray(migrated.morphologyGroups) && isPlainRecord(migrated.morphology)) {
    const group = legacyEntryMorphologyGroup(migrated, migrated.morphology, tableIdByGroup, report);
    if (group) migrated.morphologyGroups = [group];
  }

  const morphologyState = canonicalizeLegacyEntryMorphology(migrated, templateGroups, tableIdByGroup, report);
  migrated.morphologyMode = morphologyState.morphologyMode;
  migrated.morphologyTables = convertLegacyEntryTables(morphologyState.morphologyGroups, tablesByGroup, migrated.id, report);
  delete migrated.morphologyGroups;
  delete migrated.morphology;

  return migrated;
}

function axisLabel(labels: unknown, index: number): unknown {
  if (typeof labels === "string" || Array.isArray(labels)) return labels[index];
  return isPlainRecord(labels) ? labels[index] : undefined;
}

function convertLegacyMorphology(morphology: unknown = {}, report: MigrationReport): LegacyMorphology | null {
  if (!isPlainRecord(morphology) || Object.hasOwn(morphology, "slots")) {
    return null;
  }
  if ((Object.hasOwn(morphology, "templateGroups") && !Array.isArray(morphology.templateGroups))
    || (Object.hasOwn(morphology, "tables") && !Array.isArray(morphology.tables))) {
    throw apiError("Invalid legacy morphology templates", 400, "invalid_morphology_payload");
  }
  const sourceGroups: unknown[] = Array.isArray(morphology.templateGroups)
    ? morphology.templateGroups : legacyTablesToTemplateGroups(morphology, report);
  let totalAxisItems = 0;
  const templateGroups: TemplateGroup[] = sourceGroups.map((group, groupIndex) => {
    if (!isPlainRecord(group) || (group.tables !== undefined && !Array.isArray(group.tables))) {
      throw apiError("Invalid legacy morphology group", 400, "invalid_morphology_payload");
    }
    const id = String(group.id || "").trim() || morphologyTemplateGroupId({}, groupIndex);
    const sourceTables: unknown[] = group.tables || [];
    const tables = sourceTables.map((item, index) => {
      if (!isPlainRecord(item)) {
        throw apiError("Invalid legacy morphology table", 400, "invalid_morphology_payload", { groupId: id });
      }
      const tableId = String(item.id || "").trim() || morphologyTemplateTableId(id, index);
      const rowCount = legacyAxisLength(item.rowCount ?? item.rows, tableId, "rows");
      const columnCount = legacyAxisLength(item.columnCount ?? item.cols, tableId, "columns");
      totalAxisItems += rowCount + columnCount;
      if (totalAxisItems > LEGACY_AXIS_TOTAL) {
        throw apiError("Too many legacy morphology rows and columns", 400, "invalid_morphology_shape", {
          tableId, reason: "legacy_axis_total", limit: LEGACY_AXIS_TOTAL,
        });
      }
      return { ...item, id: tableId, rowCount, columnCount };
    });
    return { ...group, id, tables, matchTags: normalizeTagList(group.matchTags) };
  });
  if (templateGroups.length) report.repairs.push("legacy morphology template groups converted to slots and tables");
  const tablesByGroup = new Map<string, MorphologyShape[]>();
  const earlierTags = new Map<string, string>();
  const slots = templateGroups.flatMap((group, groupIndex) => {
    const groupId = String(group.id || "").trim();
    if (tablesByGroup.has(groupId)) {
      throw apiError("Duplicate legacy morphology group ID", 409, "duplicate_entity_ids", {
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
    const tables: MorphologyShape[] = group.tables.map((table, tableIndex) => {
      const scope = JSON.stringify([groupId, table.id, groupIndex, tableIndex]);
      const axes = (prefix: string, count: number, labelAt: (index: number) => unknown) => Array.from({ length: count }, (_, index) => ({
        id: `${prefix}-${deterministicUuid(`${scope}:${prefix}:${index}`)}`,
        label: String(labelAt(index) || index + 1),
      }));
      const rows = axes("mrow", table.rowCount, index => axisLabel(table.rowLabels, index));
      const columns = axes("mcol", table.columnCount, index => axisLabel(table.columnLabels, index) || axisLabel(table.colLabels, index));
      const convertedCells = legacyMorphologyTemplateCellMap(table, rows.length, columns.length);
      const cells = Object.entries(convertedCells).map(([key, { sourceText }]) => {
        const [row, column] = key.split(",").map(Number);
        return { rowId: rows[row].id, columnId: columns[column].id, kind: "rule" as const, sourceText };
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

function convertLegacyEntryTables(
  groups: GroupOverlay[], tablesByGroup: Map<string, MorphologyShape[]>,
  entryId: string | undefined, report: MigrationReport,
): EntryMorphologyTable[] {
  return groups.flatMap((group) => {
    const tables = tablesByGroup.get(group.templateGroupId.trim());
    if (!tables) {
      throw apiError("Unknown legacy morphology group", 400, "invalid_entry_morphology", { entryId, groupId: group.templateGroupId });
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
        return [{ rowId, columnId, kind: "form" as const, value }];
      }),
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    }));
  });
}

const LEGACY_TAG_SETTINGS = ["partOfSpeechTags", "tagSortOrder", "tagDisplayMap", "redHighlightTags"];

function legacyTagList(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.map((item) => String(item ?? "").trim()).filter(Boolean))]
    : [];
}

function legacyTagDisplayMap(value: unknown): Map<string, string> {
  if (!isPlainRecord(value)) {
    return new Map();
  }
  return new Map(Object.entries(value)
    .map(([tag, label]) => [tag.trim(), String(label ?? "").trim()] as const)
    .filter(([tag, label]) => tag && label));
}

// Every tag entries use, at its first occurrence: entry order, an entry's own
// tags before its definitions' tags.
function legacyTagsInUse(entries: LegacyEntry[]) {
  return legacyTagList(entries.flatMap(entry => [
    ...(entry.tags ?? []),
    ...(entry.definitions ?? []).flatMap(definition => definition.tags ?? []),
  ]));
}

// One registry out of four lists that each matched tags their own way. The old
// order ignored case, so one item can cover several spellings, which then share
// its place. Values no tag answers to stay as unused rows, not dropped.
function legacyTagRegistry(settings: Row, entries: LegacyEntry[]) {
  const parts = legacyTagList(settings.partOfSpeechTags);
  const displayLabels = legacyTagDisplayMap(settings.tagDisplayMap);
  const redValues = new Set(legacyTagList(settings.redHighlightTags));
  const inUse = legacyTagsInUse(entries);
  const spellings = new Map<string, Set<string>>();
  [...inUse, ...parts].forEach((tag) => {
    const key = normalizeText(tag);
    const variants = spellings.get(key);
    if (variants) variants.add(tag);
    else spellings.set(key, new Set([tag]));
  });
  const ordered = [...new Set(legacyTagList(settings.tagSortOrder)
    .flatMap((item) => [...(spellings.get(normalizeText(item)) || [item])]))];
  const orderRanks = new Map(ordered.map((tag, index) => [tag, index]));
  const partSet = new Set(parts);
  const rankOf = (tag: string) => orderRanks.get(tag) ?? Number.POSITIVE_INFINITY;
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
  return [...registered, ...[...redValues].filter((value) => !shownTexts.has(value))]
    .map((tag) => ({
      tag,
      partOfSpeech: partSet.has(tag),
      displayLabel: displayLabels.get(tag) || "",
      color: redValues.has(tag) || redValues.has(displayLabels.get(tag) ?? "") ? "red" : "",
    }));
}

// Runs after entries are migrated, which may turn a legacy part of speech into a tag.
function migrateLegacyTagSettings(
  migrated: Row & { settings: Row; entries: LegacyEntry[] }, report: MigrationReport,
) {
  const { settings, entries } = migrated;
  const hasLegacySettings = LEGACY_TAG_SETTINGS.some((key) => Object.hasOwn(settings, key));
  if (migrated.tagRegistry === undefined) {
    migrated.tagRegistry = legacyTagRegistry(settings, entries);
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
function legacyVowelList(value: string) {
  const symbols = splitSymbolList(value);
  return symbols.length > 1 ? symbols : symbols.join("").match(/\P{M}\p{M}*/gu) || [];
}

type LegacyMapping = Row & { from?: string; to?: string };
type LegacyIpa = Row & { mappings?: LegacyMapping[]; stressMappings?: LegacyMapping[]; syllable?: Row };

function checkLegacyIpa(ipa: unknown, keyboard: unknown): asserts ipa is LegacyIpa {
  const field = invalidIpaField(ipa, keyboard);
  if (field) throw invalidImport(`settings.${field}`);
  if (isPlainRecord(ipa)) {
    const stressField = invalidIpaMappingField(ipa.stressMappings, "stressMappings");
    if (stressField) throw invalidImport(`settings.ipa.${stressField}`);
  }
}

function migrateLegacySettings(settings: unknown = {}, report: MigrationReport) {
  if (!isPlainRecord(settings)) throw invalidImport("settings");
  const { ipa = {} } = settings;
  checkLegacyIpa(ipa, settings.ipaKeyboard);
  const migrated: Row = { ...settings };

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
      migrated.partialEditPageSwitchAction = legacy ? "save" : "discard";
      report.repairs.push("legacy partial edit switch setting migrated");
    }
  }
  if (migrated.fullEditPageSwitchAction === undefined) {
    const legacy = settings.saveFullEditOnPageSwitch ?? settings.saveFullEditOnSwitch;
    if (legacy !== undefined) {
      migrated.fullEditPageSwitchAction = legacy ? "save" : "discard";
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
    const combinedMappings: LegacyMapping[] = [
      ...(ipa.mappings ?? []),
      ...legacyStressMappings.map((rule) => ({
        ...rule,
        to: hasStressOutput(rule.to) ? rule.to : `ˈ${rule.to || rule.from || ""}`,
      })),
    ];
    const hadRuleIds = combinedMappings.some((rule) => Object.hasOwn(rule, "id"));
    const migratedIpa: LegacyIpa = {
      ...ipa,
      mappings: combinedMappings.map((rule) => {
        const { id: _id, ...textRule } = rule;
        return textRule;
      }),
    };
    delete migratedIpa.stressMappings;
    migrated.ipa = migratedIpa;
    if (typeof ipa.syllable?.vowels === "string") {
      migratedIpa.syllable = {
        ...ipa.syllable,
        vowels: legacyVowelList(ipa.syllable.vowels),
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

function corpusCommentLines(label: string, value: unknown) {
  const lines = String(value ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.map((line, index) => (index === 0 ? `% ${label}：${line}` : `% ${line}`));
}

function corpusAttributeCommentLines(attributes: unknown) {
  if (!isPlainRecord(attributes)) {
    return [];
  }
  return Object.entries(attributes)
    .filter(([key]) => String(key).trim())
    .flatMap(([key, value]) => corpusCommentLines(`属性 ${String(key).trim()}`, value));
}

function corpusTagCommentLines(tags: unknown) {
  const list = Array.isArray(tags) ? tags.map((tag) => String(tag || "").trim()).filter(Boolean) : [];
  return list.length ? [`% 标签：${list.join("、")}`] : [];
}

function legacyCorpusUnitContent(unit: Row) {
  const content = String(unit.content ?? unit.text ?? "");
  return normalizeGlossLineBreaks(content);
}

// Blocks, layers and units became corpus items: a block is a group, units keep
// their IDs and order, and what only the old structure could hold (layer and
// speaker names, notes, tags, attributes) becomes % comment lines, so nothing
// is lost. A unit linked from several places keeps its first place.
function migrateLegacyCorpus(corpus: unknown = {}, report: MigrationReport) {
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
  const unitPositions = new Map<string, number>();
  units.forEach((unit, index) => {
    checkTextFields(unit, ["id", "text", "content", "notes", "createdAt", "updatedAt"], `corpus.units[${index}]`);
    const id = unit.id?.trim();
    if (id) unitPositions.set(id, index);
  });
  const placed = new Set<number>();
  const usedGroupNames = new Set(items.map((item) => String(item.group || "").trim()).filter(Boolean));
  const uniqueGroupName = (base: string) => {
    let name = base;
    for (let suffix = 2; usedGroupNames.has(name); suffix += 1) {
      name = `${base} (${suffix})`;
    }
    usedGroupNames.add(name);
    return name;
  };
  const unitItem = (unit: Row, group: string, leadingComments: string[] = []) => {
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
  const placeUnits = (unitIds: unknown, group: string, ownerComments: string[], path: string) => {
    const field = invalidTextList(unitIds, "unitIds");
    if (field) throw invalidImport(`${path}.${field}`);
    let pendingComments = ownerComments;
    const links: string[] = Array.isArray(unitIds) ? unitIds : [];
    links.forEach((rawId) => {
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
function migrateLegacyExamples(entries: LegacyEntry[], items: Row[], report: MigrationReport) {
  let migratedCount = 0;
  entries.forEach((entry) => {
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
      items.push(item);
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
