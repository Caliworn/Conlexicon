import type { EntryDetail } from "./api-contract.mts";
import {
  entrySearchValueRecords, STATIC_ENTRY_SEARCH_FIELDS,
  type EntrySearchField, type EntrySearchValueRecord, type SearchDictionary,
} from "./entry-search-model.mts";
import {
  morphologyCellKey, type MorphologyOverride, type MorphologyResolver,
} from "./morphology-model.mts";

export function sameStrings(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

// The editor can send the same overrides in a different order than SQLite.
// Coordinates are unique: the entry validator and the database enforce this.
export function sameOverrides(a: readonly MorphologyOverride[], b: readonly MorphologyOverride[]) {
  if (a.length !== b.length) return false;
  if (!a.length) return true;
  const cells = new Map(a.map(cell => [morphologyCellKey(cell.rowId, cell.columnId), cell]));
  return b.every(cell => {
    const old = cells.get(morphologyCellKey(cell.rowId, cell.columnId));
    if (cell.kind === "absent") return old?.kind === "absent";
    return old?.kind === "form" && old.value === cell.value;
  });
}

// With the template set fixed, morphologySearchValueRecords depends on the
// lemma, ordered selected tables and overrides belonging to those tables.
// The same matcher handles definition tags, manual order and dormant overlays.
export function entryFormsChanged(
  previous: EntryDetail, next: EntryDetail, getMatcher: () => Pick<MorphologyResolver, "entryTableIds">,
) {
  if (previous.lemma !== next.lemma) return true;
  if (previous.tags === next.tags && previous.definitions === next.definitions
    && previous.morphologyTables === next.morphologyTables && previous.morphologyMode === next.morphologyMode) return false;
  const matcher = getMatcher();
  const ids = matcher.entryTableIds(next);
  if (!sameStrings(ids, matcher.entryTableIds(previous))) return true;
  if (!ids.length || (!previous.morphologyTables.length && !next.morphologyTables.length)) return false;
  const before = new Map(previous.morphologyTables.map(table => [table.tableId, table.overrides]));
  const after = new Map(next.morphologyTables.map(table => [table.tableId, table.overrides]));
  return ids.some(id => !sameOverrides(before.get(id) ?? [], after.get(id) ?? []));
}

function searchFields(entry: EntryDetail, dictionary: SearchDictionary) {
  const groups = new Map<EntrySearchField, EntrySearchValueRecord[]>();
  for (const record of entrySearchValueRecords(entry, dictionary, { fields: STATIC_ENTRY_SEARCH_FIELDS })) {
    const group = groups.get(record.field);
    if (group) group.push(record);
    else groups.set(record.field, [record]);
  }
  return groups;
}

function sameRecords(previous: EntrySearchValueRecord[], next: EntrySearchValueRecord[]) {
  return previous.length === next.length && previous.every((row, i) => (
    row.value === next[i].value && row.sourceType === next[i].sourceType && row.sourceId === next[i].sourceId
    && row.sourcePosition === next[i].sourcePosition && row.valueType === next[i].valueType
  ));
}

// Compare locators as well as text. Moving an unchanged definition can move
// the search hit without changing the displayed word.
export function changedSearchFields(previous: EntryDetail, next: EntryDetail, dictionary: SearchDictionary) {
  const before = searchFields(previous, dictionary);
  const after = searchFields(next, dictionary);
  const changes = [];
  for (const field of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(field) ?? [];
    const records = after.get(field) ?? [];
    if (!sameRecords(old, records)) changes.push({ field, clear: old.length > 0, records });
  }
  return changes;
}
