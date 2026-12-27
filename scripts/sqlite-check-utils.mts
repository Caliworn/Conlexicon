import type { DatabaseSync } from "node:sqlite";
import type {
  MorphologyFormCell, MorphologyMatchRule, MorphologyShape, MorphologyTemplateCell,
} from "../lib/morphology-model.mts";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { normalizeDictionary } from "../lib/dictionary-model.mts";
import { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";

async function createTempSqliteRepository(prefix = "conlexicon-sqlite-check-") {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const repository = new SqliteDictionaryRepository({ dataDir });
  return {
    dataDir,
    repository,
    async cleanup() {
      repository.close();
      await fs.rm(dataDir, { recursive: true, force: true });
    },
  };
}

// Observe the SQL that actually reaches SQLite, across all repository helpers.
// Restore the connection's original method in the caller's finally block.
function observePreparedSql(db: DatabaseSync, observe: (sql: string) => void) {
  const prepare = db.prepare;
  db.prepare = function (sql) {
    observe(sql);
    return prepare.call(this, sql);
  };
  return () => { db.prepare = prepare; };
}

function requireSqliteRuntime(scope = "SQLite check") {
  if (!SqliteDictionaryRepository.isRuntimeAvailable()) {
    throw new Error(`SQLite runtime unavailable; ${scope} cannot run.`);
  }
}

interface TableOptions {
  title?: string;
  matchRules?: MorphologyMatchRule[];
  rowLabels?: string[];
  columnLabels?: string[];
  sources?: string[][];
}

function morphologyTableFixture(id: string, {
  title = "",
  matchRules = [],
  rowLabels = [""],
  columnLabels = [""],
  sources = [],
}: TableOptions = {}) {
  const rows = rowLabels.map((label, index) => ({ id: `mrow-${id}-${index + 1}`, label }));
  const columns = columnLabels.map((label, index) => ({ id: `mcol-${id}-${index + 1}`, label }));
  const cells: MorphologyTemplateCell[] = sources.flatMap((row, rowIndex) => row.flatMap((sourceText, columnIndex) => (
    sourceText ? [{ rowId: rows[rowIndex].id, columnId: columns[columnIndex].id, kind: "rule" as const, sourceText }] : []
  )));
  return { id, title, matchRules, inheritsFrom: null, rows, columns, cells };
}

function morphologyFormOverride(
  table: Pick<MorphologyShape, "rows" | "columns">, row: number, column: number, value: string,
): MorphologyFormCell {
  return { rowId: table.rows[row].id, columnId: table.columns[column].id, kind: "form", value };
}

function sampleSqliteDictionary() {
  const table = morphologyTableFixture("mtable-roundtrip", {
    title: "Nouns", matchRules: [{ all: ["n"], none: [] }], rowLabels: ["", ""], columnLabels: ["", ""],
  });
  return normalizeDictionary({
    id: "dict-sqlite-roundtrip",
    name: "SQLite Roundtrip",
    language: "test-lang",
    description: "roundtrip check",
    tagRegistry: [
      { tag: "n", partOfSpeech: true, displayLabel: "noun" },
      { tag: "v", partOfSpeech: true },
    ],
    docs: { markdown: "# Notes" },
    corpus: { items: [{ id: "corpus-item-roundtrip", content: "root example" }] },
    morphology: {
      slots: [{
        id: "mslot-roundtrip",
        name: "Nouns",
        tables: [table],
      }],
    },
    entries: [
      {
        id: "entry-root",
        lemma: "root",
        pronunciation: "/root/",
        tags: ["n", "root-tag"],
        definitions: [{ id: "def-root", meaning: "root meaning", examples: [{ itemId: "corpus-item-roundtrip" }], note: "root note" }],
        notes: "entry note",
        morphologyMode: "manual",
        morphologyTables: [{
          tableId: table.id,
          notes: "Irregular plural retained for this entry.",
          overrides: [morphologyFormOverride(table, 0, 0, "root-form")],
        }],
      },
      {
        id: "entry-derived",
        lemma: "derived",
        tags: ["v"],
        definitions: [{ id: "def-derived", meaning: "derived meaning" }],
        etymology: { sources: [{ entryId: "entry-root", text: "root" }], description: "derived from root" },
      },
    ],
  });
}

export {
  createTempSqliteRepository,
  morphologyFormOverride,
  morphologyTableFixture,
  observePreparedSql,
  requireSqliteRuntime,
  sampleSqliteDictionary,
};
