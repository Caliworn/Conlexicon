import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { EntryDetail, SavedDefinition } from "./api-contract.mts";
import type { Entry } from "./dictionary-data-model.mts";
import type { Definition } from "./definition-model.mts";
import type { EntryMorphologyTable } from "./morphology-model.mts";
import { sameOverrides, sameStrings } from "./entry-write-plan.mts";
import { normalizeSearchText } from "./search-normalization-model.mts";

type Target = { position: number } | { previous: EntryDetail };

// One writer per transaction. Keep prepared statements for the duration of a
// batch, without preparing writes for untouched fields or retaining connections.
export function createEntryRowWriter(db: DatabaseSync) {
  const statements = new Map<string, StatementSync>();
  function statement(sql: string) {
    let current = statements.get(sql);
    if (!current) {
      current = db.prepare(sql);
      statements.set(sql, current);
    }
    return current;
  }

  function writeMain(entry: Entry, target: Target) {
    if ("position" in target) {
      statement(`INSERT INTO entries(
        id, position, lemma, pronunciation, notes, etymology_description, morphology_mode, created_at, updated_at, sort_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        entry.id, target.position, entry.lemma, entry.pronunciation, entry.notes, entry.etymology.description,
        entry.morphologyMode, entry.createdAt, entry.updatedAt, normalizeSearchText(entry.lemma),
      );
      return;
    }
    const { previous } = target;
    const columns = ["updated_at = ?"];
    const values = [entry.updatedAt];
    const change = (column: string, value: string) => {
      columns.push(`${column} = ?`);
      values.push(value);
    };
    if (previous.lemma !== entry.lemma) {
      change("lemma", entry.lemma);
      change("sort_key", normalizeSearchText(entry.lemma));
    }
    if (previous.pronunciation !== entry.pronunciation) change("pronunciation", entry.pronunciation);
    if (previous.notes !== entry.notes) change("notes", entry.notes);
    if (previous.etymology.description !== entry.etymology.description) change("etymology_description", entry.etymology.description);
    if (previous.morphologyMode !== entry.morphologyMode) change("morphology_mode", entry.morphologyMode);
    statement(`UPDATE entries SET ${columns.join(", ")} WHERE id = ?`).run(...values, entry.id);
  }

  function writeDefinitionLinks(entryId: string, next: Definition, old?: SavedDefinition) {
    if (!old || !sameStrings(old.tags, next.tags)) {
      if (old?.tags.length) statement("DELETE FROM definition_tags WHERE definition_id = ? AND entry_id = ?").run(next.id, entryId);
      for (const tag of next.tags) {
        statement("INSERT INTO definition_tags(definition_id, entry_id, tag) VALUES (?, ?, ?)").run(next.id, entryId, tag);
      }
    }
    if (old && old.examples.length === next.examples.length
      && old.examples.every((example, i) => example.itemId === next.examples[i].itemId)) return;
    if (old?.examples.length) {
      statement("DELETE FROM definition_examples WHERE definition_id = ? AND entry_id = ?").run(next.id, entryId);
    }
    next.examples.forEach((example, i) => {
      // Imports have checked every link against the corpus. On an entry
      // save, resolveDefinitionExamples has created items for new examples.
      statement(`INSERT INTO definition_examples(definition_id, entry_id, position, item_id)
        VALUES (?, ?, ?, ?)`).run(next.id, entryId, i, example.itemId!);
    });
  }

  function writeDefinitions(entry: Entry, previous?: EntryDetail) {
    const remaining = new Map(previous?.definitions.map((row, position) => [row.id, { row, position }]));
    entry.definitions.forEach((definition, position) => {
      const old = remaining.get(definition.id);
      if (!old) {
        // A second use of an ID in this request, or an ID owned by another
        // entry, must hit the primary key and roll back all earlier changes.
        statement(`INSERT INTO definitions(id, entry_id, position, meaning, notes, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(
          definition.id, entry.id, position, definition.meaning, definition.note, entry.updatedAt,
        );
      } else {
        remaining.delete(definition.id);
        if (old.position !== position || old.row.meaning !== definition.meaning || old.row.note !== definition.note) {
          statement(`UPDATE definitions SET position = ?, meaning = ?, notes = ?, updated_at = ?
            WHERE id = ? AND entry_id = ?`).run(
            position, definition.meaning, definition.note, entry.updatedAt, definition.id, entry.id,
          );
        }
      }
      writeDefinitionLinks(entry.id, definition, old?.row);
    });
    for (const id of remaining.keys()) {
      statement("DELETE FROM definitions WHERE id = ? AND entry_id = ?").run(id, entry.id);
    }
  }

  function writeSources(entry: Entry, previous?: EntryDetail) {
    const sources = entry.etymology.sources;
    const old = previous?.etymology.sources;
    if (old && old.length === sources.length
      && old.every((source, i) => source.entryId === sources[i].entryId && source.text === sources[i].text)) return;
    if (old?.length) statement("DELETE FROM entry_sources WHERE entry_id = ?").run(entry.id);
    sources.forEach((source, position) => {
      statement(`INSERT INTO entry_sources(entry_id, position, source_text, target_entry_id)
        VALUES (?, ?, ?, ?)`).run(entry.id, position, source.text, source.entryId || null);
    });
  }

  function writeOverrides(entryId: string, table: EntryMorphologyTable) {
    for (const cell of table.overrides) {
      statement(`INSERT INTO entry_morphology_cell_overrides(entry_id, template_table_id, row_id, column_id, kind, value)
        VALUES (?, ?, ?, ?, ?, ?)`).run(
        entryId, table.tableId, cell.rowId, cell.columnId, cell.kind, cell.kind === "form" ? cell.value : null,
      );
    }
  }

  function writeTables(entry: Entry, previous?: EntryDetail) {
    const remaining = new Map(previous?.morphologyTables.map(row => [row.tableId, row]));
    // Removing a template can leave gaps in persisted positions. Reindex all
    // kept rows together on a list change, and leave positions alone otherwise.
    const reindex = previous && (previous.morphologyTables.length !== entry.morphologyTables.length
      || previous.morphologyTables.some((row, i) => row.tableId !== entry.morphologyTables[i].tableId));
    entry.morphologyTables.forEach((table, position) => {
      const old = remaining.get(table.tableId);
      if (!old) {
        statement(`INSERT INTO entry_morphology_tables(entry_id, template_table_id, position, notes, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(
          entry.id, table.tableId, position, table.notes, table.createdAt || entry.createdAt, table.updatedAt || entry.updatedAt,
        );
        writeOverrides(entry.id, table);
        return;
      }
      remaining.delete(table.tableId);
      const changed = !sameOverrides(old.overrides, table.overrides);
      if (reindex) {
        statement(`UPDATE entry_morphology_tables SET position = ?
          WHERE entry_id = ? AND template_table_id = ? AND position <> ?`).run(position, entry.id, table.tableId, position);
      }
      if (changed || old.notes !== table.notes) {
        statement(`UPDATE entry_morphology_tables SET notes = ?, updated_at = ?
          WHERE entry_id = ? AND template_table_id = ?`).run(
          table.notes, table.updatedAt || entry.updatedAt, entry.id, table.tableId,
        );
      }
      if (changed) {
        statement("DELETE FROM entry_morphology_cell_overrides WHERE entry_id = ? AND template_table_id = ?")
          .run(entry.id, table.tableId);
        writeOverrides(entry.id, table);
      }
    });
    for (const id of remaining.keys()) {
      statement("DELETE FROM entry_morphology_tables WHERE entry_id = ? AND template_table_id = ?").run(entry.id, id);
    }
  }

  return function writeEntryRows(entry: Entry, target: Target) {
    const old = "previous" in target ? target.previous : undefined;
    writeMain(entry, target);
    if (old?.definitions !== entry.definitions) writeDefinitions(entry, old);
    if (!old || !sameStrings(old.tags, entry.tags)) {
      if (old?.tags.length) statement("DELETE FROM entry_tags WHERE entry_id = ?").run(entry.id);
      for (const tag of entry.tags) {
        statement("INSERT INTO entry_tags(entry_id, tag) VALUES (?, ?)").run(entry.id, tag);
      }
    }
    writeSources(entry, old);
    if (old?.morphologyTables !== entry.morphologyTables) writeTables(entry, old);
  };
}
