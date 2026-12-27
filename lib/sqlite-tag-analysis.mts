import type { DatabaseSync } from "node:sqlite";
import type { AnalysisTasks } from "./analysis-query-model.mts";
import { displayTag, tagRank, type TagRegistryEntry } from "./tag-model.mts";
import { select, sqlPlaceholders } from "./sqlite-select.mts";
import { canonicalTags, configuredPartValues, definitionOnlyTagRowsSql, effectiveTagRowsSql } from "./sqlite-tags.mts";

type Registry = readonly TagRegistryEntry[];
type PartCounts = { withPart: number; multiPartEntryCount: number };

// Calls `collect(tags)` once per entry with at least one effective tag
// (restricted to `tags` when given), tags sorted by binary value. Entry tags
// stream from the table; the few definition-only tags are merged in from memory.
function forEachEntryEffectiveTagSet(
  db: DatabaseSync, collect: (tags: string[]) => void, tags?: string[],
) {
  const condition = tags ? `tag IN (${sqlPlaceholders(tags)})` : "";
  const tagParams = tags || [];
  const definitionOnlyTags = new Map<string, string[]>();
  select<{ entry_id: string; tag: string }>(db, definitionOnlyTagRowsSql(condition)).all(...tagParams).forEach((row) => {
    if (!definitionOnlyTags.has(row.entry_id)) {
      definitionOnlyTags.set(row.entry_id, []);
    }
    definitionOnlyTags.get(row.entry_id)!.push(row.tag);
  });
  const collectEntry = (entryId: string, entryTags: string[]) => {
    const extraTags = definitionOnlyTags.get(entryId);
    if (!extraTags) {
      collect(entryTags);
      return;
    }
    definitionOnlyTags.delete(entryId);
    collect(canonicalTags([...entryTags, ...extraTags]));
  };
  const rows = select<{ entryId: string; tag: string }>(db, `
    SELECT entry_id AS entryId, tag
    FROM entry_tags
    ${condition ? `WHERE ${condition}` : ""}
    ORDER BY entry_id ASC, tag ASC
  `).iterate(...tagParams);
  let currentEntryId: string | undefined;
  let currentTags: string[] = [];
  for (const row of rows) {
    if (currentEntryId !== row.entryId) {
      if (currentEntryId !== undefined) {
        collectEntry(currentEntryId, currentTags);
      }
      currentEntryId = row.entryId;
      currentTags = [];
    }
    currentTags.push(row.tag);
  }
  if (currentEntryId !== undefined) {
    collectEntry(currentEntryId, currentTags);
  }
  definitionOnlyTags.forEach((entryTags) => collect(canonicalTags(entryTags)));
}

// For the overview SQLite can count grouped entries without materializing the
// individual combinations. The detailed analysis collects these totals as it goes.
function partCounts(db: DatabaseSync, partValues: string[]): PartCounts {
  if (!partValues.length) return { withPart: 0, multiPartEntryCount: 0 };
  return select<PartCounts>(db, `
    SELECT COUNT(*) AS withPart, COUNT(*) FILTER (WHERE partCount >= 2) AS multiPartEntryCount
    FROM (
      SELECT entry_id, COUNT(*) AS partCount
      FROM (${effectiveTagRowsSql(`tag IN (${sqlPlaceholders(partValues)})`)})
      GROUP BY entry_id
    )
  `).get(...partValues, ...partValues)!;
}

// Restricting to parts happens before combinations are counted. A single
// part still contributes to coverage, but has no combination row.
function groupedTags(db: DatabaseSync, registry: Registry, partValues?: string[]) {
  const groups = new Map<string, { tags: string[]; entryCount: number }>();
  let tagged = 0;
  let multiple = 0;
  if (!partValues || partValues.length) {
    forEachEntryEffectiveTagSet(db, tags => {
      tagged += 1;
      if (tags.length > 1) multiple += 1;
      else if (partValues) return;
      const key = JSON.stringify(tags);
      const existing = groups.get(key);
      if (existing) existing.entryCount += 1;
      else groups.set(key, { tags, entryCount: 1 });
    }, partValues);
  }
  const rows = [...groups.values()];
  for (const { tags } of rows) {
    tags.sort((left, right) => tagRank(left, registry) - tagRank(right, registry));
  }
  return { rows, tagged, multiple };
}

function partSetsFromDatabase(db: DatabaseSync, registry: Registry, partValues: string[]) {
  const groups = groupedTags(db, registry, partValues);
  const rows = groups.rows.map(({ tags: parts, entryCount }) => ({
    parts, entryCount, displayText: parts.map(part => displayTag(part, registry)).join(" + "),
  })).sort((left, right) => (
    right.entryCount - left.entryCount || left.displayText.localeCompare(right.displayText, "zh-CN")
  )).map(({ parts, entryCount }) => ({ parts, entryCount }));
  return { withPart: groups.tagged, multiPartEntryCount: groups.multiple, rows };
}

function tagSetsFromDatabase(db: DatabaseSync, registry: Registry, entryCount: number): AnalysisTasks["tagSetStats"] {
  const { rows, tagged, multiple } = groupedTags(db, registry);
  rows.sort((left, right) => (
    right.entryCount - left.entryCount || JSON.stringify(left.tags).localeCompare(JSON.stringify(right.tags), "zh-CN")
  ));
  return {
    tagSetCount: rows.length, taggedEntryCount: tagged, untaggedEntryCount: entryCount - tagged,
    multiTagEntryCount: multiple, rows,
  };
}

export function readTagAnalysis(
  db: DatabaseSync, tasks: readonly (keyof AnalysisTasks)[], registry: Registry,
  loadCounts: (completeSets?: AnalysisTasks["tagSetStats"]["rows"]) => ReadonlyMap<string, number>,
): Partial<AnalysisTasks> {
  const result: Partial<AnalysisTasks> = {};
  const partValues = configuredPartValues(registry);
  const entryCount = tasks.includes("partStats") || tasks.includes("tagSetStats")
    ? select<{ total: number }>(db, "SELECT COUNT(*) AS total FROM entries").get()!.total : 0;
  const sets = tasks.includes("partSetStats") ? partSetsFromDatabase(db, registry, partValues) : undefined;
  if (sets) {
    result.partSetStats = {
      partSetCount: sets.rows.length, multiPartEntryCount: sets.multiPartEntryCount, rows: sets.rows,
    };
  }
  if (tasks.includes("tagSetStats")) {
    result.tagSetStats = tagSetsFromDatabase(db, registry, entryCount);
  }
  const usage = () => loadCounts(result.tagSetStats?.rows);
  if (tasks.includes("partStats")) {
    const { withPart, multiPartEntryCount } = sets ?? partCounts(db, partValues);
    const counts = usage();
    result.partStats = {
      parts: partValues.map(part => ({ part, displayLabel: displayTag(part, registry), entryCount: counts.get(part) ?? 0 })),
      noPartOfSpeechCount: entryCount - withPart,
      multiPartEntryCount,
    };
  }
  if (tasks.includes("tagStats")) {
    const counts = usage();
    result.tagStats = {
      tags: registry.flatMap(({ tag, partOfSpeech }) => {
        const used = counts.get(tag);
        return !partOfSpeech && used ? [{ tag, displayLabel: displayTag(tag, registry), entryCount: used }] : [];
      }),
    };
  }
  return result;
}
