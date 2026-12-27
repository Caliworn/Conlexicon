import type { DatabaseSync } from "node:sqlite";
import type { ApiResponse, CorpusItemDetail, CorpusLink } from "./api-contract.mts";
import { apiError } from "./api-error.mts";
import { glossGroupToExpex } from "./gloss-model.mts";
import { CORPUS_ITEM_ORDER_SQL, select } from "./sqlite-select.mts";

type Position = { id: string; groupName: string; position: number };
type ItemRow = Position & {
  name: string; content: string; createdAt: string | null; updatedAt: string | null; linkCount: number;
};
type LinkRow = Omit<CorpusLink, "meaning" | "parts"> & { meaning: string | null };

// Count links through idx_definition_examples_item for the item or window
// being shown. Moving items and checking anchors need only their positions.
const ITEM_COLUMNS = `
  ci.id, ci.name, ci.group_name AS groupName, ci.content, ci.position,
  ci.created_at AS createdAt, ci.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM definition_examples de WHERE de.item_id = ci.id) AS linkCount
`;

function requireItem<T>(row: T | undefined): T {
  if (!row) throw apiError("Corpus item not found", 404, "corpus_item_not_found");
  return row;
}

export function readCorpusPosition(db: DatabaseSync, itemId: string) {
  return select<Position>(db, `
    SELECT id, group_name AS groupName, position FROM corpus_items WHERE id = ?
  `).get(itemId);
}

export function requireCorpusPosition(db: DatabaseSync, itemId: string) {
  return requireItem(readCorpusPosition(db, itemId));
}

export function requireCorpusItemRow(db: DatabaseSync, itemId: string) {
  return requireItem(select<ItemRow>(db, `SELECT ${ITEM_COLUMNS} FROM corpus_items ci WHERE ci.id = ?`).get(itemId));
}

export function corpusItemDto(row: ItemRow): CorpusItemDetail {
  return {
    id: row.id,
    name: row.name,
    group: row.groupName,
    content: row.content,
    linkCount: row.linkCount,
    createdAt: row.createdAt ?? "",
    updatedAt: row.updatedAt ?? "",
  };
}

export function corpusLocation(db: DatabaseSync, row: Position) {
  const { count } = select<{ count: number }>(db, `
    SELECT COUNT(*) AS count FROM corpus_items
    WHERE group_name = ? AND (position < ? OR (position = ? AND id < ?))
  `).get(row.groupName, row.position, row.position, row.id)!;
  return { group: row.groupName, index: count };
}

// Windows of corpus items in list order: named groups by name, then the
// ungrouped items. `group` narrows to one group, '' being ungrouped.
export function readCorpusWindow(
  db: DatabaseSync, normalizedQuery: string, group: string | undefined, offset: number, limit: number,
): ApiResponse<"GET /api/dictionaries/:id/corpus/items"> {
  const clauses: string[] = [];
  const params: string[] = [];
  if (normalizedQuery) {
    clauses.push("instr(ci.normalized_text, ?) > 0");
    params.push(normalizedQuery);
  }
  if (group !== undefined) {
    clauses.push("ci.group_name = ?");
    params.push(group);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const total = select<{ total: number }>(db, `SELECT COUNT(*) AS total FROM corpus_items ci ${where}`).get(...params)!.total;
  const rows = select<ItemRow>(db, `
    SELECT ${ITEM_COLUMNS}
    FROM corpus_items ci ${where}
    ORDER BY ${CORPUS_ITEM_ORDER_SQL}
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  return {
    items: rows.map(corpusItemDto),
    pageInfo: {
      total,
      limit,
      windowOffset: offset,
      hasMore: offset + rows.length < total,
    },
  };
}

export function readCorpusGroups(db: DatabaseSync): ApiResponse<"GET /api/dictionaries/:id/corpus/groups"> {
  return {
    groups: select<{ name: string; count: number }>(db, `
      SELECT group_name AS name, COUNT(*) AS count
      FROM corpus_items
      GROUP BY group_name
      ORDER BY (group_name = '') ASC, group_name ASC
    `).all().map(({ name, count }) => ({ name, count })),
  };
}

// Each link carries its definition's own parts of speech, in registry order.
export function readCorpusLinks(db: DatabaseSync, itemId: string): CorpusLink[] {
  const partsByDefinition = new Map<string, string[]>();
  select<{ definitionId: string; tag: string }>(db, `
    SELECT de.definition_id AS definitionId, tags.tag
    FROM definition_examples de
    JOIN definition_tags tags ON tags.definition_id = de.definition_id
    JOIN tag_registry registry ON registry.tag = tags.tag
    WHERE de.item_id = ? AND registry.part_of_speech = 1
    ORDER BY registry.position ASC
  `).all(itemId).forEach(({ definitionId, tag }) => {
    if (!partsByDefinition.has(definitionId)) {
      partsByDefinition.set(definitionId, []);
    }
    partsByDefinition.get(definitionId)!.push(tag);
  });
  return select<LinkRow>(db, `
    SELECT e.id AS entryId, e.lemma, d.id AS definitionId, d.position AS definitionPosition, d.meaning
    FROM definition_examples de
    JOIN definitions d ON d.id = de.definition_id
    JOIN entries e ON e.id = de.entry_id
    WHERE de.item_id = ?
    ORDER BY e.sort_key ASC, e.id ASC, d.position ASC
  `).all(itemId).map((row) => ({
    ...row,
    meaning: row.meaning ?? "",
    parts: partsByDefinition.get(row.definitionId) || [],
  }));
}

// The whole group as ExPex, read on the server because the page only holds
// the windows near what is shown.
export function readGroupExpex(db: DatabaseSync, group: string): ApiResponse<"GET /api/dictionaries/:id/corpus/expex"> {
  const rows = select<{ id: string; content: string }>(db, `
    SELECT id, content FROM corpus_items WHERE group_name = ? ORDER BY position ASC, id ASC
  `).all(group);
  if (!rows.length) {
    throw apiError("Corpus group not found", 404, "corpus_group_not_found");
  }
  return glossGroupToExpex(rows);
}
