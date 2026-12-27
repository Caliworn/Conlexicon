import type { DatabaseSync } from "node:sqlite";
import type { ApiRequest, CorpusMove, CorpusText, EntryDetail } from "./api-contract.mts";
import { apiError } from "./api-error.mts";
import { normalizeCorpusItem, type CorpusItem, type DictionarySettings, type Entry } from "./dictionary-data-model.mts";
import { searchSettingsQueryOptions, type SearchQueryOptions } from "./entry-search-model.mts";
import { glossSearchText } from "./gloss-model.mts";
import { corpusLocation, readCorpusPosition, requireCorpusPosition } from "./sqlite-corpus-reader.mts";
import { chunkArray, select, sqlPlaceholders } from "./sqlite-select.mts";

type Normalize = SearchQueryOptions["normalizeText"];

// The corpus index includes the title and group, while examples use only
// the plain gloss. Both apply the same dictionary normalization rules.
function corpusItemNormalizedText(
  item: CorpusText, normalize: Normalize, gloss = glossSearchText(item.content),
) {
  return normalize([item.name, item.group, gloss].filter(Boolean).join("\n"));
}

function nextCorpusPosition(db: DatabaseSync, group: string) {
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

export function rebuildCorpusSearchText(db: DatabaseSync, settings: Partial<DictionarySettings>) {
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

// An anchor in the same group places the item right after it; an anchor that
// was deleted or sits in another group (the draft's group may have changed
// before its first save) leaves the item at the end of its group.
export function insertCorpusItem(db: DatabaseSync, item: CorpusItem, afterItemId: string, normalize: Normalize) {
  const anchor = afterItemId ? readCorpusPosition(db, afterItemId) : undefined;
  let position;
  if (anchor?.groupName === item.group) {
    db.prepare("UPDATE corpus_items SET position = position + 1 WHERE group_name = ? AND position > ?")
      .run(anchor.groupName, anchor.position);
    position = anchor.position + 1;
  }
  corpusItemWriter(db, normalize)(item, position);
}

// Moves an item before or after another item of its group. Only the rows it
// passes shift by one, so moving to a neighbour writes two rows. The item's
// own updatedAt stays: its content did not change.
export function moveCorpusItem(db: DatabaseSync, itemId: string, { beforeItemId, afterItemId }: CorpusMove) {
  const item = requireCorpusPosition(db, itemId);
  const targetId = beforeItemId ?? afterItemId!;
  const invalidMove = (reason: string) => apiError("Invalid corpus move", 400, "invalid_corpus_move", { reason });
  if (targetId === itemId) {
    throw invalidMove("same_item");
  }
  const target = readCorpusPosition(db, targetId);
  if (!target) {
    throw invalidMove("target_not_found");
  }
  if (target.groupName !== item.groupName) {
    throw invalidMove("different_group");
  }
  const neighbour = (position: number, later: boolean) => select<{ id: string; position: number }>(db, `
    SELECT id, position FROM corpus_items
    WHERE group_name = ? AND position ${later ? ">" : "<"} ?
    ORDER BY position ${later ? "ASC" : "DESC"}
    LIMIT 1
  `).get(item.groupName, position);
  const p = item.position;
  // Moving later, the item ends up right after `last`; moving earlier,
  // right before `first`. Either may turn out to be the item itself.
  const last = target.position > p
    ? (beforeItemId !== undefined ? neighbour(target.position, false) : target)
    : null;
  const first = target.position < p
    ? (afterItemId !== undefined ? neighbour(target.position, true) : target)
    : null;
  const setPosition = db.prepare("UPDATE corpus_items SET position = ? WHERE id = ?");
  if (last && last.id !== itemId) {
    db.prepare("UPDATE corpus_items SET position = position - 1 WHERE group_name = ? AND position > ? AND position <= ?")
      .run(item.groupName, p, last.position);
    setPosition.run(last.position, itemId);
  } else if (first && first.id !== itemId) {
    db.prepare("UPDATE corpus_items SET position = position + 1 WHERE group_name = ? AND position >= ? AND position < ?")
      .run(item.groupName, first.position, p);
    setPosition.run(first.position, itemId);
  }
  const position = last?.position ?? first?.position ?? item.position;
  return corpusLocation(db, { ...item, position });
}

// Renames a group, or merges it into an existing one (the empty name being
// the ungrouped items) behind that group's last item, in its own order.
// `merge` is what the user confirmed; if the target's state changed since,
// nothing is written and the conflict reports the current state.
export function renameCorpusGroup(
  db: DatabaseSync, { from, to, merge }: ApiRequest<"POST /api/dictionaries/:id/corpus/groups/rename">["body"],
  now: string, readNormalizer: () => Normalize,
) {
  const size = select<{ count: number }>(db, "SELECT COUNT(*) AS count FROM corpus_items WHERE group_name = ?");
  const count = (name: string) => size.get(name)!.count;
  if (!count(from)) {
    throw apiError("Corpus group not found", 404, "corpus_group_not_found");
  }
  const targetCount = count(to);
  if ((targetCount > 0) !== merge) {
    throw apiError("Corpus group rename target changed", 409, "corpus_group_rename_conflict", {
      merge: targetCount > 0,
      count: targetCount,
    });
  }
  const rows = select<Pick<CorpusItem, "id" | "name" | "content">>(db, `
    SELECT id, name, content FROM corpus_items WHERE group_name = ? ORDER BY position ASC, id ASC
  `).all(from);
  const base = targetCount ? nextCorpusPosition(db, to) : null;
  const normalizeSearchText = readNormalizer();
  const update = db.prepare(`
    UPDATE corpus_items
    SET group_name = ?, position = COALESCE(?, position), normalized_text = ?, updated_at = ?
    WHERE id = ?
  `);
  rows.forEach((row, index) => {
    update.run(
      to,
      base === null ? null : base + index,
      corpusItemNormalizedText({ name: row.name, group: to, content: row.content }, normalizeSearchText),
      now,
      row.id,
    );
  });
  return { group: { name: to, count: count(to) }, movedCount: rows.length };
}

export function unlinkDefinitionExample(db: DatabaseSync, itemId: string, definitionId: string) {
  requireCorpusPosition(db, itemId);
  const link = select<{ entryId: string }>(db, `
    SELECT entry_id AS entryId FROM definition_examples WHERE item_id = ? AND definition_id = ?
  `).get(itemId, definitionId);
  if (!link) throw apiError("Corpus link not found", 404, "corpus_link_not_found");
  db.prepare("DELETE FROM definition_examples WHERE item_id = ? AND definition_id = ?").run(itemId, definitionId);
  return link.entryId;
}

// Saved examples must point at existing items; new examples written in the
// entry editor become ungrouped items inside the entry save.
export function resolveDefinitionExamples(
  db: DatabaseSync, entry: Entry, now: string, settings: Partial<DictionarySettings>,
): asserts entry is EntryDetail {
  const referencedIds = new Set<string>();
  for (const definition of entry.definitions) {
    for (const { itemId } of definition.examples) {
      if (itemId) referencedIds.add(itemId);
    }
  }
  const contents = new Map<string, string>();
  for (const chunk of chunkArray([...referencedIds])) {
    const values = select<{ id: string; content: string }>(db, `
      SELECT id, content FROM corpus_items WHERE id IN (${sqlPlaceholders(chunk)})
    `);
    for (const row of values.iterate(...chunk)) contents.set(row.id, row.content);
  }
  const missingIds = [...referencedIds].filter((itemId) => !contents.has(itemId));
  if (missingIds.length) {
    throw apiError("Examples reference missing corpus items", 400, "corpus_item_not_found", { itemIds: missingIds });
  }
  let insertItem: ReturnType<typeof corpusItemWriter> | undefined;
  entry.definitions.forEach((definition) => {
    definition.examples = definition.examples.map((example) => {
      if (example.itemId) {
        return { itemId: example.itemId, content: contents.get(example.itemId)! };
      }
      insertItem ||= corpusItemWriter(db, searchSettingsQueryOptions(settings.search).normalizeText);
      const item = normalizeCorpusItem({ content: example.content, createdAt: now, updatedAt: now });
      insertItem(item);
      return { itemId: item.id, content: item.content };
    });
  });
}
