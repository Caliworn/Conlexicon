import type { DatabaseSync } from "node:sqlite";
import type { CountRange, EntryFilter, EntryQuery, EntryQuerySort } from "./entry-query-model.mts";
import type { OverviewKey } from "./entry-overview-model.mts";
import { SQLITE_ORTHOGRAPHY_MATCH_FUNCTION } from "./dictionary-files.mts";
import { sqlOrderClause } from "./repository-query.mts";
import { ENTRY_SUMMARY_COLUMNS, type EntrySummaryRow } from "./sqlite-entry-reader.mts";
import { activityDaySql, chunkArray, hasTextSql, select, sqlPlaceholders } from "./sqlite-select.mts";
import { configuredPartValues, definitionOnlyTagRowsSql, effectiveTagRowsSql } from "./sqlite-tags.mts";
import type { TagRegistryEntry } from "./tag-model.mts";

type Registry = readonly TagRegistryEntry[];
export interface EntryConditions {
  clauses: string[];
  params: (number | string)[];
}

const NO_PART_FILTER_VALUE = "__conlexicon_no_part__";

export function entryQueryWhereClauses(registry: Registry, filter: EntryFilter): EntryConditions {
  const clauses: string[] = [];
  const params: (number | string)[] = [];

  // Tag conditions read the entry's effective tags: entry tags and definition
  // tags. Each helper pushes its parameters as it builds its SQL, so clauses
  // must be built in the order they are pushed.
  const hasAnyTagSql = (tags: string[]) => {
    params.push(...tags, ...tags);
    return `e.id IN (
      SELECT entry_id FROM entry_tags WHERE tag IN (${sqlPlaceholders(tags)})
      UNION ALL
      SELECT entry_id FROM definition_tags WHERE tag IN (${sqlPlaceholders(tags)})
    )`;
  };
  const hasAllTagsSql = (tags: string[]) => {
    params.push(...tags, ...tags, tags.length);
    return `e.id IN (
      SELECT entry_id
      FROM (${effectiveTagRowsSql(`tag IN (${sqlPlaceholders(tags)})`)})
      GROUP BY entry_id
      HAVING COUNT(*) = ?
    )`;
  };
  // `operator` is "IN" (has none of `tags`) or "NOT IN" (has nothing but `tags`).
  const hasNoTagSql = (operator: "IN" | "NOT IN", tags: string[]) => {
    params.push(...tags, ...tags);
    return ["entry_tags", "definition_tags"].map((table) => `NOT EXISTS (
      SELECT 1 FROM ${table} scoped
      WHERE scoped.entry_id = e.id
        AND scoped.tag ${operator} (${sqlPlaceholders(tags)})
    )`).join(" AND ");
  };
  const countSql = (tags?: string[]) => {
    const scope = tags ? ` AND tag IN (${sqlPlaceholders(tags)})` : "";
    params.push(...(tags || []), ...(tags || []));
    return `((SELECT COUNT(*) FROM entry_tags WHERE entry_id = e.id${scope})
      + (SELECT COUNT(*) FROM (${definitionOnlyTagRowsSql(`entry_id = e.id${scope}`)})))`;
  };
  const rangeSql = (sql: string, range: CountRange) => {
    if (range.max !== null) {
      params.push(range.min, range.max);
      return `${sql} BETWEEN ? AND ?`;
    }
    params.push(range.min);
    return `${sql} >= ?`;
  };
  const configuredParts = configuredPartValues(registry);

  if (filter.part) {
    if (filter.part === NO_PART_FILTER_VALUE) {
      if (configuredParts.length) {
        clauses.push(`NOT (${hasAnyTagSql(configuredParts)})`);
      }
    } else if (!configuredParts.includes(filter.part)) {
      clauses.push("0 = 1");
    } else {
      clauses.push(hasAnyTagSql([filter.part]));
    }
  }

  if (filter.partCount) {
    clauses.push(configuredParts.length
      ? rangeSql(countSql(configuredParts), filter.partCount)
      : rangeSql("0", filter.partCount));
  }

  if (filter.partSet.length) {
    if (filter.partSet.some((part) => !configuredParts.includes(part))) {
      clauses.push("0 = 1");
    } else {
      clauses.push(hasAllTagsSql(filter.partSet));
      const otherParts = configuredParts.filter((part) => !filter.partSet.includes(part));
      if (otherParts.length) {
        clauses.push(hasNoTagSql("IN", otherParts));
      }
    }
  }

  if (filter.tags.values.length) {
    const tags = filter.tags.values;
    if (filter.tags.mode === "all" || filter.tags.mode === "exact") {
      clauses.push(hasAllTagsSql(tags));
      if (filter.tags.mode === "exact") {
        clauses.push(hasNoTagSql("NOT IN", tags));
      }
    } else {
      clauses.push(hasAnyTagSql(tags));
    }
  }

  const presenceSql: Record<EntryFilter["presence"][number]["field"], string> = {
    definition: `EXISTS (
      SELECT 1 FROM definitions presence_definitions
      WHERE presence_definitions.entry_id = e.id
        AND ${hasTextSql("presence_definitions.meaning")}
    )`,
    example: `EXISTS (
      SELECT 1 FROM definition_examples presence_examples
      WHERE presence_examples.entry_id = e.id
    )`,
    entryNote: hasTextSql("e.notes"),
    source: `EXISTS (
      SELECT 1 FROM entry_sources presence_sources
      WHERE presence_sources.entry_id = e.id
    )`,
    derivedEntries: `EXISTS (
      SELECT 1 FROM entry_sources presence_derived
      WHERE presence_derived.target_entry_id = e.id
    )`,
    ipa: hasTextSql("e.pronunciation"),
    tag: `(EXISTS (
      SELECT 1 FROM entry_tags presence_tags
      WHERE presence_tags.entry_id = e.id
    ) OR EXISTS (
      SELECT 1 FROM definition_tags presence_definition_tags
      WHERE presence_definition_tags.entry_id = e.id
    ))`,
  };
  filter.presence.forEach(({ field, present }) => {
    const condition = presenceSql[field];
    clauses.push(present ? condition : `NOT (${condition})`);
  });

  if (filter.sourceCount) {
    const sourceCount = "(SELECT COUNT(*) FROM entry_sources source_count WHERE source_count.entry_id = e.id)";
    clauses.push(rangeSql(sourceCount, filter.sourceCount));
  }

  if (filter.tagCount) {
    clauses.push(rangeSql(countSql(), filter.tagCount));
  }

  filter.activityDays.forEach(({ field, day }) => {
    const column = field === "created" ? "e.created_at" : "e.updated_at";
    // An ISO offset can move the timestamp into either adjacent day.
    // Keep the index range for those three dates, except when the upper
    // bound would exceed SQLite's last representable year.
    if (day < "9999-12-30") {
      clauses.push(`${column} >= DATE(?, '-1 day') AND ${column} < DATE(?, '+2 days')`);
      params.push(day, day);
    }
    clauses.push(`${activityDaySql(column)} = ?`);
    params.push(day);
  });

  if (filter.orthography) {
    clauses.push(`${SQLITE_ORTHOGRAPHY_MATCH_FUNCTION}(e.lemma, ?, ?) = 1`);
    params.push(filter.orthography.category, filter.orthography.value);
  }

  return { clauses, params };
}

function whereSql(registry: Registry, filter: EntryFilter) {
  const { clauses, params } = entryQueryWhereClauses(registry, filter);
  return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
}

export function filteredEntryRows(db: DatabaseSync, registry: Registry, query: EntryQuery, knownTotal?: number) {
  const { where, params } = whereSql(registry, query.filter);
  const total = knownTotal ?? select<{ total: number }>(db, `
    SELECT COUNT(*) AS total FROM entries e ${where}
  `).get(...params)!.total;
  const rows = select<EntrySummaryRow>(db, `
    SELECT ${ENTRY_SUMMARY_COLUMNS} FROM entries e ${where}
    ORDER BY ${sqlOrderClause(query.sort)}
    LIMIT ? OFFSET ?
  `).all(...params, query.page.limit, query.page.offset);
  return { rows, total };
}

export function filterAvailable(db: DatabaseSync, registry: Registry, filter: EntryFilter) {
  const { where, params } = whereSql(registry, filter);
  return Boolean(select<{ available: number }>(db, `
    SELECT EXISTS(SELECT 1 FROM entries e ${where} LIMIT 1) AS available
  `).get(...params)!.available);
}

export function entrySqlQueryLocation(db: DatabaseSync, registry: Registry, query: EntryQuery, entryId: string) {
  const { where, params } = whereSql(registry, query.filter);
  const row = select<{ total: number; resultIndex: number | null }>(db, `
    WITH ranked AS (
      SELECT e.id,
        ROW_NUMBER() OVER (ORDER BY ${sqlOrderClause(query.sort)}) - 1 AS result_index
      FROM entries e
      ${where}
    )
    SELECT COUNT(*) AS total,
      MAX(CASE WHEN id = ? THEN result_index END) AS resultIndex
    FROM ranked
  `).get(...params, entryId)!;
  return { total: row.total, resultIndex: row.resultIndex ?? -1 };
}

function overviewColumn(sort: EntryQuerySort) {
  if (sort.startsWith("lemma")) return "sort_key AS sortKey";
  return sort.startsWith("updated") ? "updated_at AS timestamp" : "created_at AS timestamp";
}

export function filteredOverviewRows(db: DatabaseSync, registry: Registry, query: EntryQuery) {
  const { where, params } = whereSql(registry, query.filter);
  return select<OverviewKey>(db, `
    SELECT e.${overviewColumn(query.sort)}
    FROM entries e ${where} ORDER BY ${sqlOrderClause(query.sort)}
  `).all(...params);
}

// The search session already owns the ordering. Only load the keys for its hits.
export function searchOverviewRows(db: DatabaseSync, sort: EntryQuerySort, orderedIds: readonly string[]) {
  const byId = new Map<string, OverviewKey>();
  for (const ids of chunkArray(orderedIds, 5000)) {
    const keys = select<OverviewKey & { id: string }>(db, `
      SELECT id, ${overviewColumn(sort)} FROM entries WHERE id IN (${sqlPlaceholders(ids)})
    `);
    for (const row of keys.iterate(...ids)) byId.set(row.id, row);
  }
  return orderedIds.map(id => byId.get(id)!);
}
