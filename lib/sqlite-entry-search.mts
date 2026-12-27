import type { DatabaseSync } from "node:sqlite";
import type { ListedEntry, SearchSummary } from "./api-contract.mts";
import type { SessionQuery } from "./query-session-cache.mts";
import {
  ENTRY_SEARCH_FIELD_KEYS, STATIC_ENTRY_SEARCH_FIELDS, normalizedTextMatches, type EntrySearchValueRecord,
} from "./entry-search-model.mts";
import type { TagRegistryEntry } from "./tag-model.mts";
import { SQLITE_FUZZY_MATCH_FUNCTION } from "./dictionary-files.mts";
import { queryFuzzyFields, querySearchFields, querySearchText, sqlOrderClause } from "./repository-query.mts";
import type { EntryConditions } from "./sqlite-entry-filter.mts";
import { entryRowsByIds, entrySummariesFromRows } from "./sqlite-entry-reader.mts";
import { chunkArray, select, sqlPlaceholders } from "./sqlite-select.mts";

type MatchRow = { id: string; fieldMask: number };
type ProjectionRow = EntrySearchValueRecord & { entryId: string; normalizedValue: string };
type FormRow = Omit<ProjectionRow, "field" | "sourceType" | "valueType">;
interface MatchOptions {
  structural?: EntryConditions;
  ordered?: boolean;
  candidates?: ReadonlySet<string>;
}

const fieldBits = new Map<string, number>(ENTRY_SEARCH_FIELD_KEYS.map((field, index) => [field, 2 ** index]));
const fieldMaskSql = ENTRY_SEARCH_FIELD_KEYS.map(field => `WHEN '${field}' THEN ${fieldBits.get(field)}`).join(" ");

function projectionMatchSql(query: SessionQuery, structural: EntryConditions) {
  const searchText = querySearchText(query);
  const searchFields = querySearchFields(query);
  const fuzzyFields = queryFuzzyFields(query);
  const staticFields = searchFields.filter((field) => STATIC_ENTRY_SEARCH_FIELDS.has(field));
  const fuzzyStaticFields = staticFields.filter((field) => fuzzyFields.includes(field));
  const strictStaticFields = staticFields.filter((field) => !fuzzyFields.includes(field));
  const hasStructuralFilter = structural.clauses.length > 0;
  const matchQueries: string[] = [];
  const matchParams: string[] = [];

  const staticClauses: string[] = [];
  if (fuzzyStaticFields.length) {
    staticClauses.push(`(
      search_value.field IN (${sqlPlaceholders(fuzzyStaticFields)})
      AND ${SQLITE_FUZZY_MATCH_FUNCTION}(search_value.normalized_value, ?) = 1
    )`);
    matchParams.push(...fuzzyStaticFields, searchText);
  }
  if (strictStaticFields.length) {
    staticClauses.push(`(
      search_value.field IN (${sqlPlaceholders(strictStaticFields)})
      AND instr(search_value.normalized_value, ?) > 0
    )`);
    matchParams.push(...strictStaticFields, searchText);
  }
  if (staticClauses.length) {
    matchQueries.push(`
      SELECT DISTINCT search_value.entry_id AS entry_id, search_value.field AS field
      FROM ${hasStructuralFilter ? "candidates CROSS JOIN " : ""}entry_search_values search_value
      WHERE ${hasStructuralFilter ? "search_value.entry_id = candidates.id AND " : ""}(${staticClauses.join(" OR ")})
    `);
  }

  if (searchFields.includes("morphology")) {
    const morphologyMatch = fuzzyFields.includes("morphology")
      ? `${SQLITE_FUZZY_MATCH_FUNCTION}(morphology_search_value.normalized_value, ?) = 1`
      : "instr(morphology_search_value.normalized_value, ?) > 0";
    matchQueries.push(`
      SELECT DISTINCT morphology_search_value.entry_id AS entry_id, 'morphology' AS field
      FROM ${hasStructuralFilter ? "candidates CROSS JOIN " : ""}entry_morphology_search_values morphology_search_value
      WHERE ${hasStructuralFilter ? "morphology_search_value.entry_id = candidates.id AND " : ""}${morphologyMatch}
    `);
    matchParams.push(searchText);
  }

  const candidateCte = hasStructuralFilter
    ? `candidates AS MATERIALIZED (
      SELECT e.id
      FROM entries e
      WHERE ${structural.clauses.join(" AND ")}
    ),`
    : "";
  return {
    candidateCte,
    matchQueries,
    params: [...(hasStructuralFilter ? structural.params : []), ...matchParams],
  };
}

export function entrySearchSummary(query: SessionQuery, rows: readonly MatchRow[]): SearchSummary {
  const fuzzyFields = new Set(queryFuzzyFields(query));
  return {
    matchedEntryCount: rows.length,
    fields: querySearchFields(query).map(field => {
      const bit = fieldBits.get(field)!;
      return {
        field,
        matching: fuzzyFields.has(field) ? "fuzzy" : "strict",
        entryCount: rows.reduce((count, row) => count + ((row.fieldMask & bit) ? 1 : 0), 0),
      };
    }),
  };
}

export function entrySearchProjectionMatches(
  db: DatabaseSync, query: SessionQuery, { structural = { clauses: [], params: [] }, ordered = true, candidates }: MatchOptions = {},
) {
  const match = projectionMatchSql(query, structural);
  if (!match.matchQueries.length) return { orderedIds: [], searchSummary: entrySearchSummary(query, []) };

  // Each branch is distinct by (entry_id, field). Static fields never
  // include morphology, so the two branches cannot contribute the same bit.
  const resultSql = !ordered
    ? "SELECT entry_id AS id, field_mask AS fieldMask FROM matched_entries ORDER BY entry_id ASC"
    : `SELECT matched_entries.entry_id AS id, matched_entries.field_mask AS fieldMask
      FROM matched_entries
      JOIN entries e ON e.id = matched_entries.entry_id
      ORDER BY ${sqlOrderClause(query.sort)}`;
  const matches = select<MatchRow>(db, `
    WITH ${match.candidateCte} matched_values AS (
      ${match.matchQueries.join(" UNION ALL ")}
    ), matched_entries AS (
      SELECT entry_id,
        SUM(CASE field ${fieldMaskSql} ELSE 0 END) AS field_mask
      FROM matched_values
      GROUP BY entry_id
    )
    ${resultSql}
  `).all(...match.params);
  // GROUP BY entry_id already gives one row per entry. Analysis counts
  // fields only within its candidate set, not in the whole dictionary.
  const rows = candidates ? matches.filter(row => candidates.has(row.id)) : matches;
  return { orderedIds: rows.map(row => row.id), searchSummary: entrySearchSummary(query, rows) };
}

function searchHits(db: DatabaseSync, entryIds: readonly string[], query: SessionQuery) {
  const text = querySearchText(query);
  const fuzzyFields = new Set(queryFuzzyFields(query));
  const hitsByEntry = new Map<string, EntrySearchValueRecord[]>();
  const collect = (row: ProjectionRow) => {
    if (!normalizedTextMatches(row.normalizedValue, text, fuzzyFields.has(row.field))) return;
    let hits = hitsByEntry.get(row.entryId);
    if (!hits) {
      hits = [];
      hitsByEntry.set(row.entryId, hits);
    }
    const { field, value, sourceType, sourceId, sourcePosition, valueType } = row;
    hits.push({ field, value, sourceType, sourceId, sourcePosition, valueType });
  };

  const searchFields = querySearchFields(query);
  const fields = searchFields.filter(field => STATIC_ENTRY_SEARCH_FIELDS.has(field));
  for (const entryIdChunk of chunkArray([...new Set(entryIds)], 5000)) {
    if (fields.length) {
      const values = select<ProjectionRow>(db, `
        SELECT entry_id AS entryId, field, source_type AS sourceType, source_id AS sourceId,
          source_position AS sourcePosition, value_type AS valueType,
          raw_value AS value, normalized_value AS normalizedValue
        FROM entry_search_values
        WHERE entry_id IN (${sqlPlaceholders(entryIdChunk)})
          AND field IN (${sqlPlaceholders(fields)})
        ORDER BY entry_id ASC, field ASC, source_position ASC, value_type ASC
      `);
      for (const row of values.iterate(...entryIdChunk, ...fields)) collect(row);
    }
    if (searchFields.includes("morphology")) {
      const forms = select<FormRow>(db, `
        SELECT entry_id AS entryId, position AS sourcePosition,
          template_table_id AS sourceId, raw_value AS value,
          normalized_value AS normalizedValue
        FROM entry_morphology_search_values
        WHERE entry_id IN (${sqlPlaceholders(entryIdChunk)})
        ORDER BY entry_id ASC, position ASC
      `);
      for (const row of forms.iterate(...entryIdChunk)) {
        collect({ ...row, field: "morphology", sourceType: "morphology", valueType: "generated" });
      }
    }
  }
  return hitsByEntry;
}

export function entryResultSummaries(
  db: DatabaseSync, entryIds: readonly string[], query: SessionQuery, dictionary: { tagRegistry: readonly TagRegistryEntry[] },
): ListedEntry[] {
  const rows = entryRowsByIds(db, entryIds);
  const summaries = entrySummariesFromRows(db, rows, dictionary);
  if (!querySearchText(query)) return summaries;
  const hitsByEntry = searchHits(db, rows.map(row => row.id), query);
  return summaries.map(entry => ({ ...entry, searchHits: hitsByEntry.get(entry.id) ?? [] }));
}
