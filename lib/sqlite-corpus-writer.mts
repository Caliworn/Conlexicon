import type { DatabaseSync } from "node:sqlite";
import type { CorpusText } from "./api-contract.mts";
import type { CorpusItem, DictionarySettings } from "./dictionary-data-model.mts";
import { searchSettingsQueryOptions, type SearchQueryOptions } from "./entry-search-model.mts";
import { glossSearchText } from "./gloss-model.mts";
import { select } from "./sqlite-select.mts";

type Normalize = SearchQueryOptions["normalizeText"];

// The corpus index includes the title and group, while examples use only
// the plain gloss. Both apply the same dictionary normalization rules.
export function corpusItemNormalizedText(
  item: CorpusText, normalize: Normalize, gloss = glossSearchText(item.content),
) {
  return normalize([item.name, item.group, gloss].filter(Boolean).join("\n"));
}

export function nextCorpusPosition(db: DatabaseSync, group: string) {
  return select<{ position: number }>(db, `
    SELECT COALESCE(MAX(position) + 1, 0) AS position FROM corpus_items WHERE group_name = ?
  `).get(group)!.position;
}

// Every write takes the group's highest position plus one (or, after an
// anchor, shifts the rows behind it by one), so positions within a group
// never repeat; moves rely on that to shift rows by one without collisions.
export function corpusItemWriter(db: DatabaseSync, normalizeSearchText: Normalize) {
  const insert = db.prepare(`
    INSERT INTO corpus_items(id, name, content, group_name, position, normalized_text, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  return (item: CorpusItem, position = nextCorpusPosition(db, item.group)) => insert.run(
    item.id,
    item.name,
    item.content,
    item.group,
    position,
    corpusItemNormalizedText(item, normalizeSearchText),
    item.createdAt,
    item.updatedAt,
  );
}

export function rebuildCorpusSearchText(db: DatabaseSync, settings: DictionarySettings) {
  const normalize = searchSettingsQueryOptions(settings.search).normalizeText;
  const update = db.prepare("UPDATE corpus_items SET normalized_text = ? WHERE id = ?");
  const items = select<CorpusText & { id: string }>(db, `
    SELECT id, name, group_name AS "group", content FROM corpus_items
  `).all();
  for (const item of items) update.run(corpusItemNormalizedText(item, normalize), item.id);
}

// Search hits locate examples by their index in the current definition,
// not the stored position, which may have gaps after unlinking. Start from
// the item index, then count predecessors within each linked definition.
const EXAMPLE_LOCATOR = `
  link.entry_id, 'examples', 'definitionExample', link.definition_id,
  (SELECT COUNT(*) FROM definition_examples previous
   WHERE previous.definition_id = link.definition_id AND previous.position < link.position),
  'example'
`;
const EXAMPLE_KEY = "entry_id, field, source_type, source_id, source_position, value_type";

function updateLinkedExamples(db: DatabaseSync, itemId: string, text: string, normalize: Normalize) {
  if (!text) {
    db.prepare(`
      DELETE FROM entry_search_values WHERE (${EXAMPLE_KEY}) IN (
        SELECT ${EXAMPLE_LOCATOR} FROM definition_examples link WHERE link.item_id = ?
      )
    `).run(itemId);
    return;
  }
  db.prepare(`
    INSERT INTO entry_search_values(${EXAMPLE_KEY}, raw_value, normalized_value)
    SELECT ${EXAMPLE_LOCATOR}, ?, ? FROM definition_examples link WHERE link.item_id = ?
    ON CONFLICT(${EXAMPLE_KEY}) DO UPDATE SET
      raw_value = excluded.raw_value, normalized_value = excluded.normalized_value
    WHERE raw_value <> excluded.raw_value OR normalized_value <> excluded.normalized_value
  `).run(text, normalize(text), itemId);
}

// Called in the same transaction as the dictionary timestamp update.
export function updateCorpusItem(
  db: DatabaseSync, existing: { groupName: string; position: number; content: string }, item: CorpusItem, normalize: Normalize,
) {
  const gloss = glossSearchText(item.content);
  const position = item.group === existing.groupName ? existing.position : nextCorpusPosition(db, item.group);
  db.prepare(`
    UPDATE corpus_items
    SET name = ?, content = ?, group_name = ?, position = ?, normalized_text = ?, updated_at = ?
    WHERE id = ?
  `).run(
    item.name, item.content, item.group, position,
    corpusItemNormalizedText(item, normalize, gloss), item.updatedAt, item.id,
  );
  if (item.content !== existing.content) updateLinkedExamples(db, item.id, gloss, normalize);
}
