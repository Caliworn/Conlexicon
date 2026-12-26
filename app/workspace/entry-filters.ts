// The filter on the entry list: its variants, which one applies, and which of
// them have any entries. Selecting an entry in the results belongs to navigation.
import type { DictionaryIndexRow, FeatureSummary, QualitySummary } from "../../lib/api-contract.mts";
import { ENTRY_FILTER_FACTS_MAX, serializeEntryFilter, type EntryFilter, type EntrySearchQuery } from "../../lib/entry-query-model.mts";
import { readFilterFacts, type ResultFilter, type StructureFilter } from "./entry-query-api.ts";

type Dictionary = Pick<DictionaryIndexRow, "id" | "updatedAt">;
// Only the view reads the title. It is worded again after a language switch.
export type FilterTitle = { key: string; labelKey?: string; valueKey?: string } & (
  | { valueType: "tagList"; values: string[] }
  | { valueType: "tag"; value: string }
  | { valueType?: undefined; value?: string }
);
interface Titled { titleDescriptor: Readonly<FilterTitle> }

export interface StructureVariant extends StructureFilter, Titled {
  // The fields to search in, when the filter came with its own.
  searchScope: Pick<EntrySearchQuery, "fields" | "fuzzyFields"> | null;
  initialSearchText: string;
  // Known in advance when the report counted the entries.
  available?: boolean;
}
export interface ResultVariant extends ResultFilter, Titled { resultCount: number }
export type FilterVariant = StructureVariant | ResultVariant;

interface Environment {
  dictionary(): Dictionary | null;
  // A variant turned out to have entries, or none.
  changed(): void;
}
// Facts of one dictionary version. Dropping the record also drops what its
// pending requests will bring.
interface Facts { version: string; known: Map<string, boolean>; pending: Set<string> }

const OVERRIDE_COUNTS = { any: "entryCount", active: "activeEntryCount", inactive: "inactiveEntryCount" } as const;
const DISTRIBUTIONS = { unit: "units", initial: "initials", final: "finals", syllableCount: "syllableCounts" } as const;

// Unique affected entries, including members of global issues.
export function qualitySelectorEntryCount(summary: QualitySummary, group: string, value: string): number {
  if (group === "all") return summary.affectedEntryCount;
  const rows = group === "severity" ? summary.severities : summary.modules;
  return rows.find((row) => row.key === value)!.entryCount;
}

// A bucket or table that no longer exists has no entries.
function countEntries(summary: FeatureSummary | QualitySummary, { category, value, scope }: ResultFilter): number {
  if ("affectedEntryCount" in summary) return qualitySelectorEntryCount(summary, category, value);
  if ("views" in summary) return summary.views.find((row) => row.key === category)!.entryCount;
  if ("distributions" in summary) {
    const rows = summary.distributions[DISTRIBUTIONS[category as keyof typeof DISTRIBUTIONS]];
    return rows.find((row) => String(row.value) === value)?.entryCount ?? 0;
  }
  if (category === "assignment") {
    return summary.assignment[value === "assigned" ? "assignedEntryCount" : "unassignedEntryCount"];
  }
  if (category === "mode") return summary.modes.find((row) => row.mode === value)!.entryCount;
  if (category === "table") return summary.tables.find((row) => row.tableId === value)?.assignedEntryCount ?? 0;
  if (category === "override") return summary.overrides[OVERRIDE_COUNTS[value as keyof typeof OVERRIDE_COUNTS]];
  const table = summary.overrideTables.find((row) => row.tableId === value);
  return table?.[OVERRIDE_COUNTS[(scope || "any") as keyof typeof OVERRIDE_COUNTS]] ?? 0;
}

export function createEntryFilters(env: Environment, api = { readFilterFacts }) {
  let active: { variants: FilterVariant[]; index: number } | null = null;
  const lifetime = new AbortController();
  const facts = new Map<string, Facts>();

  function factsOf({ id, updatedAt }: Dictionary): Facts {
    let record = facts.get(id);
    if (record?.version !== updatedAt) {
      record = { version: updatedAt, known: new Map(), pending: new Set() };
      facts.set(id, record);
    }
    return record;
  }

  function isEmpty(variant: FilterVariant) {
    if (!("filter" in variant)) return variant.resultCount === 0;
    const dictionary = env.dictionary();
    return dictionary !== null && factsOf(dictionary).known.get(serializeEntryFilter(variant.filter)) === false;
  }

  function current(): Readonly<FilterVariant> | null {
    return active && active.variants[active.index];
  }

  // Applies the first variant that may have entries.
  function open(variants: readonly FilterVariant[]) {
    const dictionary = env.dictionary();
    if (!dictionary) return;
    const { known } = factsOf(dictionary);
    for (const variant of variants) {
      if ("filter" in variant && variant.available !== undefined) known.set(serializeEntryFilter(variant.filter), variant.available);
    }
    // Later answers update the counts, which the report's action keeps.
    active = { variants: variants.map((variant) => ({ ...variant })), index: 0 };
    active.index = Math.max(0, active.variants.findIndex((variant) => !isEmpty(variant)));
  }

  function clear() {
    active = null;
  }

  function nextIndex() {
    if (!active) return -1;
    const { variants, index } = active;
    for (let step = 1; step < variants.length; step += 1) {
      const next = (index + step) % variants.length;
      if (!isEmpty(variants[next])) return next;
    }
    return -1;
  }

  // Moves on to the next variant that may have entries.
  function cycle(): boolean {
    const next = nextIndex();
    if (!active || next < 0) return false;
    active.index = next;
    return true;
  }

  // Asks which of the variants have entries. A failed request leaves them
  // unknown, and the next call asks again.
  function loadFacts() {
    const dictionary = env.dictionary();
    if (lifetime.signal.aborted || !dictionary || !active) return;
    const record = factsOf(dictionary);
    const missing = new Map<string, EntryFilter>();
    for (const variant of active.variants) {
      if (!("filter" in variant)) continue;
      const key = serializeEntryFilter(variant.filter);
      if (!record.known.has(key) && !record.pending.has(key)) missing.set(key, variant.filter);
    }
    const targets = [...missing];
    for (let start = 0; start < targets.length; start += ENTRY_FILTER_FACTS_MAX) {
      void loadBatch(dictionary.id, record, targets.slice(start, start + ENTRY_FILTER_FACTS_MAX));
    }
  }

  async function loadBatch(id: string, record: Facts, targets: [key: string, filter: EntryFilter][]) {
    targets.forEach(([key]) => record.pending.add(key));
    let available: boolean[];
    try {
      available = await api.readFilterFacts(id, targets.map(([, filter]) => filter), lifetime.signal);
    } catch (error) {
      if (!lifetime.signal.aborted) console.error(error);
      return;
    } finally {
      targets.forEach(([key]) => record.pending.delete(key));
    }
    targets.forEach(([key], index) => record.known.set(key, available[index]));
    if (active && facts.get(id) === record && env.dictionary()?.id === id) env.changed();
  }

  /* A list query answers the same question for its own filter. Call this when
     the request starts: what comes back describes the version it was sent for.
     A search that finds nothing leaves open whether the filter has entries. */
  function totalRecorder(filter: StructureFilter, searching: boolean) {
    const dictionary = env.dictionary();
    const known = dictionary && factsOf(dictionary).known;
    return (total: number) => {
      if (total > 0 || !searching) known?.set(serializeEntryFilter(filter.filter), total > 0);
    };
  }

  // Every answer to a query by analysis or quality result counts all variants.
  function recordCounts(summary: FeatureSummary | QualitySummary) {
    for (const variant of active?.variants ?? []) {
      if ("resultSource" in variant) variant.resultCount = countEntries(summary, variant);
    }
  }

  return {
    dispose() {
      active = null;
      facts.clear();
      lifetime.abort();
    },
    current, open, clear, cycle, loadFacts, totalRecorder, recordCounts,
    index: () => active?.index ?? -1,
    canCycle: () => nextIndex() >= 0,
    invalidateDictionary(id: string) { facts.delete(id); },
  };
}

export type EntryFilters = ReturnType<typeof createEntryFilters>;
