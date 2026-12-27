import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { DictionaryIndexRow } from "./api-contract.mts";
import { apiError } from "./api-error.mts";

// node:sqlite exposes a record of SQL values without the selected aliases.
// Declare the columns at each SELECT, including nullable columns from LEFT JOIN.
// Keep .get() optional. COUNT and other single-row aggregates are the exception.
interface Rows<Row> {
  get(...params: SQLInputValue[]): Row | undefined;
  all(...params: SQLInputValue[]): Row[];
  iterate(...params: SQLInputValue[]): IterableIterator<Row>;
}

export function select<Row extends { [K in keyof Row]: SQLOutputValue }>(
  db: DatabaseSync, sql: string,
): Rows<Row> {
  return db.prepare(sql) as unknown as Rows<Row>;
}

// SQLite's one-argument TRIM only removes ASCII spaces. Use the same
// whitespace as String.trim() for both coverage and its entry filters.
const TRIM_CHARS = "char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)";
export const hasTextSql = (column: string) => `TRIM(COALESCE(${column}, ''), ${TRIM_CHARS}) <> ''`;
export const activityDaySql = (column: string) => `STRFTIME('%Y-%m-%d', ${column})`;
export const CORPUS_ITEM_ORDER_SQL = "(ci.group_name = '') ASC, ci.group_name ASC, ci.position ASC, ci.id ASC";

export const SQL_BATCH_SIZE = 500;

export function chunkArray<T>(items: readonly T[], size = SQL_BATCH_SIZE) {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

export function sqlPlaceholders(values: readonly unknown[]) {
  return values.map(() => "?").join(", ");
}

interface MetadataRow {
  id: string;
  name: string;
  language: string | null;
  description: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export function dictionaryMetadata(db: DatabaseSync, id: string): Omit<DictionaryIndexRow, "summary"> {
  const row = select<MetadataRow>(db, `
    SELECT id, name, language, description, created_at AS createdAt, updated_at AS updatedAt
    FROM dictionary_meta
    WHERE id = ?
  `).get(id);
  if (!row) throw apiError("Dictionary not found", 404, "dictionary_not_found");
  return {
    id: row.id,
    name: row.name,
    language: row.language || "",
    description: row.description || "",
    createdAt: row.createdAt || "",
    updatedAt: row.updatedAt || "",
  };
}
