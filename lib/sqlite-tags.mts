import type { DatabaseSync } from "node:sqlite";
import type { TagUsageRow } from "./api-contract.mts";
import type { DictionarySettings } from "./dictionary-data-model.mts";
import { searchSettingsQueryOptions } from "./entry-search-model.mts";
import { tagRegistryWithAmbiguity, type TagRegistryEntry } from "./tag-model.mts";
import { select } from "./sqlite-select.mts";

type RegistryRow = Omit<TagRegistryEntry, "partOfSpeech"> & { partOfSpeech: number };
type TagCount = { tag: string; entryCount: number };

// Definition tags that the entry itself does not carry, once per entry.
export function definitionOnlyTagRowsSql(condition = "") {
  return `
    SELECT DISTINCT entry_id, tag
    FROM definition_tags definition_only
    WHERE NOT EXISTS (
      SELECT 1 FROM entry_tags own
      WHERE own.entry_id = definition_only.entry_id AND own.tag = definition_only.tag
    )${condition ? ` AND ${condition}` : ""}
  `;
}
// An entry's effective tags as a set: its own tags plus its definitions' tags.
// The two branches are disjoint and entry tags are unique per entry, so every
// (entry_id, tag) row appears once without UNION de-duplication. SQL only
// answers set membership and counts. `condition` filters both branches alike, so it may
// reference only `entry_id` and `tag`, and its parameters are bound twice.
export function effectiveTagRowsSql(condition = "") {
  return `
    SELECT entry_id, tag FROM entry_tags${condition ? ` WHERE ${condition}` : ""}
    UNION ALL
    ${definitionOnlyTagRowsSql(condition)}
  `;
}

// Same order as SQLite's BINARY collation, which compares UTF-8 bytes.
function compareBinary(left: string, right: string) {
  return Buffer.compare(Buffer.from(left), Buffer.from(right));
}

// The server keeps tag lists in canonical order, which reads return from SQL.
// It has no meaning of its own: display order comes from the tag registry.
export function canonicalTags(tags: readonly string[]) {
  return [...tags].sort(compareBinary);
}

export function readTagRegistry(db: DatabaseSync): TagRegistryEntry[] {
  return select<RegistryRow>(db, `
    SELECT tag, part_of_speech AS partOfSpeech, display_label AS displayLabel, color
    FROM tag_registry
    ORDER BY part_of_speech DESC, position ASC
  `).all().map((row) => ({ ...row, partOfSpeech: Boolean(row.partOfSpeech) }));
}

// Replaces the whole table with `registry`. The UNIQUE position constraint is
// checked row by row, so every row first moves to a temporary negative position.
export function writeTagRegistry(db: DatabaseSync, registry: readonly TagRegistryEntry[]) {
  const kept = new Set(registry.map((row) => row.tag));
  const remove = db.prepare("DELETE FROM tag_registry WHERE tag = ?");
  select<{ tag: string }>(db, "SELECT tag FROM tag_registry").all()
    .filter((row) => !kept.has(row.tag))
    .forEach((row) => remove.run(row.tag));
  db.prepare("UPDATE tag_registry SET position = -position - 1").run();
  const upsert = db.prepare(`
    INSERT INTO tag_registry(tag, part_of_speech, position, display_label, color)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(tag) DO UPDATE SET
      part_of_speech = excluded.part_of_speech,
      position = excluded.position,
      display_label = excluded.display_label,
      color = excluded.color
  `);
  const zoneSizes = [0, 0];
  registry.forEach((row) => {
    const zone = row.partOfSpeech ? 1 : 0;
    upsert.run(row.tag, zone, zoneSizes[zone], row.displayLabel, row.color);
    zoneSizes[zone] += 1;
  });
}

// New tags join the end of the general zone, in the order given. Returns how
// many were new.
export function registerTags(db: DatabaseSync, tags: readonly string[]) {
  const register = db.prepare(`
    INSERT INTO tag_registry(tag, part_of_speech, position, display_label, color)
    SELECT ?, 0, COALESCE(MAX(position) + 1, 0), '', ''
    FROM tag_registry
    WHERE part_of_speech = 0
    ON CONFLICT(tag) DO NOTHING
  `);
  return tags.reduce((count, tag) => count + Number(register.run(tag).changes), 0);
}

export function tagEntryCount(db: DatabaseSync, tag: string) {
  return select<{ entryCount: number }>(db, `
    SELECT COUNT(*) AS entryCount
    FROM (
      SELECT entry_id FROM entry_tags WHERE tag = ?
      UNION
      SELECT entry_id FROM definition_tags WHERE tag = ?
    )
  `).get(tag, tag)!.entryCount;
}

// Display values share their locator with the tag's raw value, which is how
// they are found: their own `raw_value` is the display text.
export function rewriteTagDisplaySearchValues(
  db: DatabaseSync, dictionary: { settings: Partial<DictionarySettings> }, tag: string, displayLabel: string,
) {
  db.prepare(`
    DELETE FROM entry_search_values
    WHERE field = 'tags' AND value_type = 'display'
      AND (entry_id, source_type, source_id, source_position) IN (
        SELECT entry_id, source_type, source_id, source_position
        FROM entry_search_values
        WHERE field = 'tags' AND value_type = 'raw' AND raw_value = ?
      )
  `).run(tag);
  if (!displayLabel) {
    return;
  }
  const normalizedLabel = searchSettingsQueryOptions(dictionary.settings?.search).normalizeText(displayLabel);
  db.prepare(`
    INSERT INTO entry_search_values(
      entry_id, field, source_type, source_id, source_position, value_type, raw_value, normalized_value
    )
    SELECT entry_id, field, source_type, source_id, source_position, 'display', ?, ?
    FROM entry_search_values
    WHERE field = 'tags' AND value_type = 'raw' AND raw_value = ?
  `).run(displayLabel, normalizedLabel, tag);
}

export function readTagEntryCounts(
  db: DatabaseSync, completeSets?: readonly { tags: string[]; entryCount: number }[],
) {
  // Before any widget limit is applied, the combinations partition the tagged
  // entries. Reuse those counts if the analysis already needed the full sets.
  if (completeSets) {
    const counts = new Map<string, number>();
    for (const { tags, entryCount } of completeSets) {
      for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + entryCount);
    }
    return counts;
  }
  // Entry tags count through their covering index; definition-only rows add to them.
  const entryCountsByTag = new Map(select<TagCount>(db, `
    SELECT tag, COUNT(DISTINCT entry_id) AS entryCount
    FROM entry_tags
    GROUP BY tag
  `).all().map((row) => [row.tag, row.entryCount]));
  select<TagCount>(db, `
    SELECT tag, COUNT(*) AS entryCount
    FROM (${definitionOnlyTagRowsSql()})
    GROUP BY tag
  `).all().forEach((row) => {
    entryCountsByTag.set(row.tag, (entryCountsByTag.get(row.tag) || 0) + row.entryCount);
  });
  return entryCountsByTag;
}

export function tagRegistryRowsWithCounts(
  registry: readonly TagRegistryEntry[], counts: ReadonlyMap<string, number>,
): TagUsageRow[] {
  return tagRegistryWithAmbiguity(registry).map(row => ({ ...row, entryCount: counts.get(row.tag) ?? 0 }));
}

export function configuredPartValues(registry: readonly TagRegistryEntry[]) {
  return registry.filter(row => row.partOfSpeech).map(row => row.tag);
}
