// One cache for analytics and the template editor's counts. Each view reads
// just its own widgets. Raw response objects never enter the component tree.
import { readDeadline, request } from "../core/api.ts";
import { isPlainRecord } from "../../lib/plain-record.mts";
import { normalizeEntryFilter } from "../../lib/entry-query-model.mts";
import { phonemeUnits, type IpaSettings } from "../../lib/ipa-model.mts";
import type { DictionaryInstance } from "./entry-writes.ts";
import type { DictionaryWorkspace, ResultSource } from "../../lib/api-contract.mts";

type Dictionary = Pick<DictionaryWorkspace, "id" | "updatedAt" | "settings">;
const requests = {
  overview: [
    { id: "lexicon", type: "lexiconSummary" }, { id: "coverage", type: "coverageBreakdown" },
    { id: "parts", type: "partDistribution" }, { id: "activity", type: "activityPreview", limit: 5 },
  ],
  tags: [
    { id: "parts", type: "partDistribution" }, { id: "partSets", type: "partSetDistribution" },
    { id: "tags", type: "tagFrequency" }, { id: "tagSets", type: "tagSetDistribution" },
  ],
  orthography: [{ id: "orthography", type: "orthographyDistribution" }],
  rootFamilies: [{ id: "families", type: "rootFamilyRanking" }],
  activity: [{ id: "activity", type: "activityDistribution" }],
  ipaDistribution: "ipaDistribution",
  ipaCompare: "ipaAutoCompare",
  morphology: "morphologyAnalysis",
} as const;
export type QueryName = keyof typeof requests;

function record(value: unknown) {
  if (!isPlainRecord(value)) throw new TypeError("Invalid analytics record");
  return value;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError("Invalid analytics list");
  return value;
}
function text(value: unknown) {
  if (typeof value !== "string") throw new TypeError("Invalid analytics text");
  return value;
}
function count(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new TypeError("Invalid analytics count");
  return value;
}
function rows<T>(value: unknown, read: (row: Record<string, unknown>) => T) {
  return list(value).map(item => read(record(item)));
}
function filter(value: unknown) {
  if (value == null) return null;
  const item = record(value);
  if (item.type !== "entryFilter") throw new TypeError("Invalid analytics action");
  return { filter: normalizeEntryFilter(record(item.filter)), resultCount: count(item.resultCount) };
}
export type WidgetFilter = ReturnType<typeof filter>;

function partCounts(raw: unknown) {
  const part = record(raw);
  return {
    partTypeCount: count(part.partTypeCount), noPartOfSpeechCount: count(part.noPartOfSpeechCount),
    multiPartEntryCount: count(part.multiPartEntryCount), noPartAction: filter(part.noPartAction),
    multiPartAction: filter(part.multiPartAction),
    rows: rows(part.rows, row => ({ tag: text(row.part), count: count(row.entryCount), action: filter(row.action) })),
  };
}
function activity(raw: unknown) {
  const widget = record(raw);
  const days = (items: unknown) => rows(items, row => ({ day: text(row.day), count: count(row.entryCount), action: filter(row.action) }));
  return { created: days(widget.created), updated: days(widget.updated) };
}
function overview(widgets: Record<string, unknown>) {
  const lexicon = record(widgets.lexicon);
  const coverage = record(widgets.coverage);
  return {
    entryCount: count(lexicon.entryCount), roots: count(lexicon.rootEntryCount), derived: count(lexicon.derivedEntryCount),
    multiple: count(lexicon.multiSourceEntryCount), isolated: count(lexicon.isolatedRootEntryCount),
    rootAction: filter(lexicon.rootAction), derivedAction: filter(lexicon.derivedAction),
    multiAction: filter(lexicon.multiSourceAction), isolatedAction: filter(lexicon.isolatedRootAction),
    coverageTotal: count(coverage.entryTotal),
    coverage: rows(coverage.rows, row => {
      if (typeof row.ratio !== "number" || !Number.isFinite(row.ratio)) throw new TypeError("Invalid coverage");
      return {
        field: text(row.field), count: count(row.coveredEntryCount), ratio: row.ratio,
        items: row.itemCount == null ? undefined : count(row.itemCount),
        action: filter(row.action), missing: filter(row.missingAction),
      };
    }),
    parts: partCounts(widgets.parts), activity: activity(widgets.activity),
  };
}
function tagData(widgets: Record<string, unknown>) {
  const tags = record(widgets.tags);
  const parts = record(widgets.partSets);
  const sets = record(widgets.tagSets);
  const combinations = (raw: unknown, key: "tags" | "parts") => rows(raw, row => ({
    tags: list(row[key]).map(text), count: count(row.entryCount), action: filter(row.action),
  }));
  return {
    parts: partCounts(widgets.parts), partSets: combinations(parts.rows, "parts"), partSetCount: count(parts.partSetCount),
    tags: rows(tags.rows, row => ({ tag: text(row.tag), count: count(row.entryCount), action: filter(row.action) })),
    tagSets: combinations(sets.rows, "tags"), tagSetCount: count(sets.tagSetCount),
    tagged: count(sets.taggedEntryCount), taggedAction: filter(sets.taggedAction),
    untagged: count(sets.untaggedEntryCount), untaggedAction: filter(sets.untaggedAction),
    multi: count(sets.multiTagEntryCount), multiAction: filter(sets.multiTagAction),
  };
}

function buckets(raw: unknown) {
  return rows(raw, row => ({
    value: typeof row.value === "number" ? String(row.value) : text(row.value), count: count(row.entryCount),
    occurrences: row.occurrenceCount == null ? 0 : count(row.occurrenceCount), action: filter(row.action),
  }));
}
function morphology(data: Record<string, unknown>) {
  const assignment = record(data.assignment);
  const overrides = record(data.overrides);
  const counts = (item: Record<string, unknown>) => ({
    count: count(item.entryCount), active: count(item.activeEntryCount), inactive: count(item.inactiveEntryCount),
  });
  return {
    total: count(data.inputEntryCount), assigned: count(assignment.assignedEntryCount), unassigned: count(assignment.unassignedEntryCount),
    modes: rows(data.modes, row => ({ mode: text(row.mode), count: count(row.entryCount) })),
    tables: rows(data.tables, row => ({
      tableId: text(row.tableId), title: text(row.title), assignedEntryCount: count(row.assignedEntryCount),
    })),
    overrides: {
      ...counts(overrides), storedCells: count(overrides.storedCellCount), activeCells: count(overrides.activeCellCount),
      inactiveCells: count(overrides.inactiveCellCount),
      top: rows(overrides.topEntries, row => ({ id: text(row.entryId), lemma: text(row.lemma), count: count(row.storedCellCount) })),
    },
    overrideTables: rows(data.overrideTables, row => ({ tableId: text(row.tableId), title: text(row.title), ...counts(row) })),
  };
}

function decode(name: QueryName, response: Record<string, unknown>) {
  switch (name) {
    case "overview": return { kind: name, data: overview(record(response.widgets)) } as const;
    case "tags": return { kind: name, data: tagData(record(response.widgets)) } as const;
    case "activity": return { kind: name, data: activity(record(response.widgets).activity) } as const;
    case "rootFamilies": {
      const families = record(record(response.widgets).families);
      return { kind: name, data: rows(families.rows, row => ({
        id: text(row.rootId), lemma: text(row.lemma), count: count(row.derivedEntryCount),
      })) } as const;
    }
    case "orthography": {
      const words = record(record(response.widgets).orthography);
      return { kind: name, data: {
        lengths: buckets(words.wordLengths), initials: buckets(words.initials),
        characters: buckets(words.characters), bigrams: buckets(words.bigrams),
      } } as const;
    }
    default: {
      const source: ResultSource = { type: requests[name], version: 1, options: {} };
      const actual = record(response.source);
      if (actual.type !== source.type || actual.version !== 1) throw new TypeError("Unexpected analytics source");
      const summary = record(response.summary);
      if (name === "morphology") return { kind: name, source, summary: morphology(summary) } as const;
      if (name === "ipaCompare") {
        const totals = (items: unknown) => new Map(rows(items, row => [text(row.key), count(row.entryCount)] as const));
        return { kind: name, source, data: { views: totals(summary.views), outcomes: totals(summary.outcomes) } } as const;
      }
      const table = record(summary.distributions);
      return { kind: name, source, data: {
        dictionaryCount: count(summary.dictionaryEntryCount), ipaCount: count(summary.ipaEntryCount),
        units: buckets(table.units), initials: buckets(table.initials), finals: buckets(table.finals), syllableCounts: buckets(table.syllableCounts),
      } } as const;
    }
  }
}

export type AnalysisResult = ReturnType<typeof decode>;
export type AnalysisRead = {
  owner: DictionaryInstance;
  key: string;
  status: "loading" | "ready" | "error";
  response: AnalysisResult | null;
};

interface Environment {
  owner(): DictionaryInstance | undefined;
  loaded(owner: DictionaryInstance): boolean;
  ipa(dictionary: Dictionary): IpaSettings;
  changed(name: QueryName): void;
}

export function createAnalysisQueries(env: Environment, send = request) {
  const records = new Map<QueryName, AnalysisRead & { controller: AbortController }>();
  function keyOf(name: QueryName, dictionary: Dictionary) {
    const version = [dictionary.id, dictionary.updatedAt];
    if (name === "ipaCompare") return JSON.stringify([...version, env.ipa(dictionary)]);
    if (name === "ipaDistribution") {
      const { syllable } = env.ipa(dictionary);
      return JSON.stringify([...version, phonemeUnits(syllable), syllable.separator]);
    }
    return JSON.stringify(version);
  }
  function state(name: QueryName, dictionary: Dictionary) {
    const stored = records.get(name);
    const key = keyOf(name, dictionary);
    if (stored && stored.owner === env.owner() && stored.key === key) return stored;
    return { status: "idle", key, response: null } as const;
  }
  async function load(name: QueryName, dictionary: Dictionary, { force = false } = {}) {
    const owner = env.owner();
    if (!owner || owner.id !== dictionary.id) return;
    const previous = state(name, dictionary);
    if (!force && previous.status !== "idle") return;
    records.get(name)?.controller.abort();
    const current: AnalysisRead & { controller: AbortController } = {
      owner, key: previous.key, status: "loading", response: null, controller: new AbortController(),
    };
    records.set(name, current);
    const ownsRead = () => records.get(name) === current && env.loaded(owner);
    const input = requests[name];
    try {
      const params = { id: owner.id };
      const signal = readDeadline(current.controller.signal);
      const raw = typeof input === "string"
        ? await send("POST /api/dictionaries/:id/analysis/features/query", {
          params, signal, body: { source: { type: input, version: 1, options: {} }, responseMode: "summary" },
        })
        : await send("POST /api/dictionaries/:id/analysis/query", { params, signal, body: { widgets: input } });
      if (!ownsRead()) return;
      const data = record(raw);
      if (data.dictionaryId !== owner.id) throw new Error("Unrelated analytics response");
      current.response = decode(name, data);
      current.status = "ready";
    } catch (error) {
      if (!ownsRead()) return;
      current.status = "error";
      console.error(error);
    }
    if (env.owner() === owner) env.changed(name);
  }
  return {
    state, load,
    forget(id?: string) {
      for (const [name, value] of records) {
        if (id && value.owner.id !== id) continue;
        records.delete(name);
        value.controller.abort();
      }
    },
  };
}
