#!/usr/bin/env node
import { select } from "../lib/sqlite-select.mts";
import { normalizeEntrySearchSettings } from "../lib/entry-search-model.mts";
import type { DefinitionWrite, EntryDetail, EntryUpdate } from "../lib/api-contract.mts";
import { required, searchHits } from "./test-assertions.mts";
import type { DatabaseSync } from "node:sqlite";
import type { SqliteDictionaryRepository as Repository } from "../lib/sqlite-dictionary-repository.mts";
import assert from "node:assert/strict";
import {
  createTempSqliteRepository, morphologyFormOverride, morphologyTableFixture, requireSqliteRuntime,
} from "./sqlite-check-utils.mts";

const id = "dict-change-set";
const createdAt = "2021-01-02T03:04:05.000Z";
const first = morphologyTableFixture("first", {
  matchRules: [{ all: ["n"], none: [] }], columnLabels: ["left", "right"], sources: [["{}-a", "{}-b"]],
});
const second = morphologyTableFixture("second", {
  matchRules: [{ all: ["v"], none: [] }], sources: [["{}-c"]],
});
function fixture() {
  return {
    id,
    name: "Entry writes",
    morphology: { slots: [{ id: "nouns", tables: [first] }, { id: "verbs", tables: [second] }] },
    corpus: { items: [{ id: "one", content: "One" }, { id: "two", content: "Two" }] },
    tagRegistry: [{ tag: "v", partOfSpeech: true, displayLabel: "verb" }],
    entries: [
      {
        id: "focus", lemma: "root", pronunciation: "a", tags: ["n", "z"], createdAt,
        definitions: [
          { id: "a", meaning: "A", tags: ["a", "b"], examples: [{ itemId: "one" }, { itemId: "two" }] },
          { id: "b", meaning: "B", note: "memo" },
        ],
        etymology: { description: "old", sources: [{ entryId: "", text: "free" }] },
        morphologyMode: "auto" as const,
        morphologyTables: [{
          tableId: first.id, notes: "first note",
          overrides: [morphologyFormOverride(first, 0, 0, "irregular"), morphologyFormOverride(first, 0, 1, "other")],
        }],
      },
      {
        id: "child", lemma: "child", notes: "preserve", definitions: [{ id: "foreign", meaning: "Foreign" }],
        etymology: { sources: [{ entryId: "focus", text: "root" }, { entryId: "", text: "free" }] },
      },
    ],
  };
}

function auditWrites(db: DatabaseSync) {
  db.exec("CREATE TEMP TABLE writes (source TEXT NOT NULL, op TEXT NOT NULL, field TEXT, owner TEXT)");
  for (const table of [
    "entries", "definitions", "definition_tags", "definition_examples", "entry_tags", "entry_sources",
    "entry_morphology_tables", "entry_morphology_cell_overrides", "entry_search_values", "entry_morphology_search_values",
  ]) {
    for (const op of ["UPDATE", "INSERT", "DELETE"]) {
      const row = op === "DELETE" ? "OLD" : "NEW";
      const field = table === "entry_search_values" ? `${row}.field` : "NULL";
      const owner = table === "entries" ? `${row}.id` : `${row}.entry_id`;
      db.exec(`CREATE TEMP TRIGGER audit_${table}_${op} AFTER ${op} ON ${table}
        BEGIN INSERT INTO writes VALUES ('${table}', '${op}', ${field}, ${owner}); END`);
    }
  }
  return {
    clear() { db.exec("DELETE FROM writes"); },
    tables() { return db.prepare("SELECT DISTINCT source FROM writes ORDER BY source").all().map(row => row.source); },
    fields(owner = "focus") {
      return db.prepare("SELECT DISTINCT field FROM writes WHERE owner = ? AND field IS NOT NULL ORDER BY field")
        .all(owner).map(row => row.field);
    },
    count(table: string) { return required(select<{ n: number }>(db, "SELECT COUNT(*) AS n FROM writes WHERE source = ?").get(table)).n; },
  };
}

function projections(db: DatabaseSync) {
  return {
    fields: db.prepare(`SELECT * FROM entry_search_values
      ORDER BY entry_id, field, source_type, source_id, source_position, value_type`).all(),
    forms: db.prepare(`SELECT * FROM entry_morphology_search_values
      ORDER BY entry_id, position, template_table_id, row_id, column_id`).all(),
  };
}

async function checkEdits(repository: Repository, reference: Repository) {
  await repository.importDictionarySnapshot(fixture());
  const db = repository.openDictionaryDatabase(id);
  const audit = auditWrites(db);
  const focus = async () => required(await repository.getEntry(id, "focus"));
  // Construct the intended full snapshot independently of the incremental writes.
  // Import refreshes bound sources, fills linked example text and rebuilds both indexes.
  async function edit(label: string, apply: (entry: EntryDetail) => void) {
    const expected = await repository.exportDictionary(id);
    const next = await focus();
    apply(next);
    audit.clear();
    const result = await repository.saveEntry(id, next, { requireExisting: true });
    expected.updatedAt = result.updatedAt;
    expected.entries[0] = { ...next, createdAt, updatedAt: result.updatedAt };
    await reference.importDictionarySnapshot(expected);
    assert.deepEqual(result.entry, await reference.getEntry(id, "focus"), label + " response");
    assert.deepEqual(await repository.exportDictionary(id), await reference.exportDictionary(id), label + " snapshot");
    assert.deepEqual(projections(db), projections(reference.openDictionaryDatabase(id)), label + " search rows");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), [], label + " constraints");
  }

  await edit("pronunciation", entry => { entry.pronunciation = "b"; });
  assert.deepEqual(audit.tables(), ["entries", "entry_search_values"]);
  assert.deepEqual(audit.fields(), ["pronunciation"]);
  await edit("preserve creation time", entry => { entry.createdAt = "2029-01-01"; });
  await edit("only timestamp", entry => { Reflect.deleteProperty(entry, "createdAt"); });
  assert.deepEqual(audit.tables(), ["entries"]);
  await edit("same tags", entry => { entry.tags.reverse(); entry.definitions[0].tags.reverse(); });
  assert.deepEqual(audit.tables(), ["entries"]);
  await edit("meaning", entry => { entry.definitions[0].meaning = "new"; });
  assert.equal(audit.count("definitions"), 1);
  assert.deepEqual(audit.fields(), ["definitions"]);
  assert.equal(audit.count("definition_examples"), 0);
  await edit("swap", entry => { entry.definitions.reverse(); });
  assert.equal(audit.count("definitions"), 2);
  assert.equal(audit.count("definition_examples"), 0);
  await edit("move links", entry => { entry.definitions[1].examples.reverse(); });
  assert.deepEqual(audit.fields(), ["examples"]);
  await edit("stale example text", entry => { entry.definitions[1].examples[0].content = "stale"; });
  assert.deepEqual(audit.tables(), ["entries"]);
  await edit("extra definition", entry => {
    const definitions: DefinitionWrite[] = entry.definitions;
    definitions.push({ id: "extra", meaning: "", tags: ["v"], examples: [{ itemId: "two" }] });
  });
  assert.ok(audit.count("entry_morphology_search_values") > 0);
  await edit("tag changes assignment", entry => { entry.definitions[2].tags = ["n"]; });
  assert.ok(audit.count("entry_morphology_search_values") > 0);
  await edit("extra non-matching tag", entry => { entry.tags.push("new"); });
  assert.equal(audit.count("entry_morphology_search_values"), 0);
  await edit("remove linked definition", entry => { entry.definitions.splice(1, 1); });
  await edit("bind", entry => { entry.etymology.sources.push({ entryId: "child", text: "stale" }); });
  await edit("remove binding", entry => { entry.etymology.sources = []; });
  await edit("rename", entry => { entry.lemma = "renamed"; });
  assert.deepEqual(audit.fields("child"), ["etymology"]);
  await edit("reverse override order", entry => { entry.morphologyTables[0].overrides.reverse(); });
  assert.equal(audit.count("entry_morphology_cell_overrides"), 0);
  assert.equal(audit.count("entry_morphology_search_values"), 0);
  await edit("table note", entry => { entry.morphologyTables[0].notes = "different"; });
  assert.deepEqual(audit.fields(), ["notes"]);
  assert.equal(audit.count("entry_morphology_search_values"), 0);
  await edit("override spelling", entry => {
    const override = entry.morphologyTables[0].overrides[0];
    assert.equal(override.kind, "form");
    override.value = "changed";
  });
  assert.ok(audit.count("entry_morphology_search_values") > 0);
  // Removing a template can leave gaps in the stored positions. Appending
  // a table must restore the requested order, independent of the table IDs.
  db.prepare("UPDATE entry_morphology_tables SET position = 3 WHERE entry_id = 'focus'").run();
  await edit("manual", entry => {
    entry.morphologyMode = "manual";
    entry.morphologyTables.push({ tableId: second.id, notes: "", overrides: [] });
  });
  await edit("swap tables", entry => { entry.morphologyTables.reverse(); });
  await edit("back to automatic", entry => { entry.morphologyMode = "auto"; });

  async function rejectChange(apply: (entry: EntryDetail) => void, reason: RegExp) {
    const before = await repository.exportDictionary(id);
    const indexes = projections(db);
    const entry = await focus();
    apply(entry);
    await assert.rejects(repository.saveEntry(id, entry, { requireExisting: true }), reason);
    assert.deepEqual(await repository.exportDictionary(id), before);
    assert.deepEqual(projections(db), indexes);
  }
  await rejectChange(entry => { entry.definitions[0].id = "foreign"; }, /UNIQUE constraint/);
  await rejectChange(entry => { entry.definitions[1].id = entry.definitions[0].id; }, /UNIQUE constraint/);
  db.exec(`CREATE TEMP TRIGGER fail_forms BEFORE INSERT ON entry_morphology_search_values
    BEGIN SELECT RAISE(ABORT, 'failed form'); END`);
  try {
    await rejectChange(entry => {
      entry.lemma = "no";
      const definition: DefinitionWrite = entry.definitions[0];
      required(definition.examples).push({ content: "rollback" });
      entry.tags.push("rollback");
    }, /failed form/);
  } finally {
    db.exec("DROP TRIGGER fail_forms");
  }
  audit.clear();
  const patch = await repository.patchEntries(id, [
    { id: "focus", patch: { pronunciation: "intermediate" } },
    { id: "focus", patch: { pronunciation: "final" } },
  ]);
  assert.equal(patch.entries.length, 1);
  assert.equal(patch.entries[0].pronunciation, "final");
  assert.equal(audit.count("entries"), 1);
  assert.deepEqual(audit.tables(), ["entries", "entry_search_values"]);
  assert.deepEqual(audit.fields(), ["pronunciation"]);

  await repository.patchEntries(id, [{ id: "focus", patch: { tags: ["v"] } }], {
    settings: { search: normalizeEntrySearchSettings({ normalization: { caseFolding: true } }) },
  });
  await reference.importDictionarySnapshot(await repository.exportDictionary(id));
  assert.deepEqual(projections(db), projections(reference.openDictionaryDatabase(id)), "patch with full rebuild");

  audit.clear();
  const requireDictionary = repository.requireDictionary;
  let checks = 0;
  repository.requireDictionary = function (...args) {
    checks++;
    return requireDictionary.apply(this, args);
  };
  try {
    const batch = await repository.batchUpdateEntries(id, { operation: "generateIpa", mode: "all" });
    assert.equal(batch.targetCount, 2);
    assert.equal(checks, 1, "do not re-open the dictionary asynchronously after computing pronunciations");
  } finally {
    repository.requireDictionary = requireDictionary;
  }
  assert.deepEqual(audit.tables(), ["entries", "entry_search_values"]);
  const snapshot = await repository.exportDictionary(id);
  await reference.importDictionarySnapshot(snapshot);
  assert.deepEqual(projections(db), projections(reference.openDictionaryDatabase(id)), "batch matches full rebuild");

  const edited = await focus();
  const extra: DefinitionWrite = required(edited.definitions.find(definition => definition.id === "extra"));
  extra.tags = [];
  extra.examples = [{ itemId: "one" }];
  await repository.saveEntry(id, edited, { requireExisting: true });
  await repository.unlinkCorpusItem(id, "one", "extra");
  // An unrelated patch must not delete an empty row left by unlinking.
  audit.clear();
  await repository.patchEntries(id, [{ id: "focus", patch: { pronunciation: "retained" } }]);
  assert.ok((await focus()).definitions.some(definition => definition.id === "extra"));
  assert.equal(audit.count("definitions"), 0);
  await repository.saveEntry(id, await focus(), { requireExisting: true });
  assert.ok(!(await focus()).definitions.some(definition => definition.id === "extra"), "a complete save removes empty definitions");
}

async function checkLinkedCorpusWrites(repository: Repository, reference: Repository) {
  const snapshot = {
    ...fixture(), id: "dict-linked-writes", settings: { search: { normalization: { caseFolding: true } } },
  };
  const { id } = snapshot;
  const entries: EntryUpdate[] = snapshot.entries;
  required(entries[0].definitions)[1].examples = [{ itemId: "two" }, { itemId: "one" }];
  required(entries[1].definitions)[0].examples = [{ itemId: "two" }];
  await repository.importDictionarySnapshot(snapshot);
  const db = repository.openDictionaryDatabase(id);
  const audit = auditWrites(db);

  async function change(content: string, writes: number) {
    const before = required(await repository.getEntry(id, "focus")).updatedAt;
    audit.clear();
    const result = await repository.saveCorpusItem(id, "two", { content });
    assert.equal(result.item.linkCount, 3);
    assert.equal(required(await repository.getEntry(id, "focus")).updatedAt, before, "the link itself is unchanged");
    assert.equal(audit.count("entry_search_values"), writes, "only the three linked example values can change");
    assert.deepEqual(audit.tables(), writes ? ["entry_search_values"] : []);
    if (writes) assert.deepEqual(audit.fields(), ["examples"]);
    await reference.importDictionarySnapshot(await repository.exportDictionary(id));
    assert.deepEqual(projections(db), projections(reference.openDictionaryDatabase(id)), "linked examples match a fresh import");
  }

  await change("Mixed Case", 3);
  await change(String.raw`Mixed \textbf{Case}`, 0);
  await change("", 3);
  await change("back", 3);
  // Positions in definition_examples can have a gap after unlinking. The
  // public example position always refers to the current zero-based list.
  await repository.unlinkCorpusItem(id, "one", "a");
  await change("After removal", 3);
  const result = await repository.queryEntries(id, { q: "AFTER", fields: "examples" });
  const hits = result.items.flatMap(row => searchHits(row).map(hit => [hit.sourceId, hit.sourcePosition])).sort();
  assert.deepEqual(hits, [["a", 0], ["b", 0], ["foreign", 0]]);

  const before = await repository.exportDictionary(id);
  const beforeValues = projections(db);
  const generation = repository.querySessionGeneration(id);
  db.exec(`CREATE TEMP TRIGGER fail_example BEFORE UPDATE ON entry_search_values
    WHEN NEW.field = 'examples' AND NEW.source_id = 'b'
    BEGIN SELECT RAISE(ABORT, 'failed example'); END`);
  try {
    await assert.rejects(() => repository.saveCorpusItem(id, "two", { content: "failed edit" }), /failed example/);
  } finally {
    db.exec("DROP TRIGGER fail_example");
  }
  assert.deepEqual(await repository.exportDictionary(id), before);
  assert.deepEqual(projections(db), beforeValues);
  assert.equal(repository.querySessionGeneration(id), generation);
}

async function main() {
  requireSqliteRuntime("incremental entry writes");
  const actual = await createTempSqliteRepository("conlexicon-save-actual-");
  try {
    const reference = await createTempSqliteRepository("conlexicon-save-reference-");
    try {
      await checkEdits(actual.repository, reference.repository);
      await checkLinkedCorpusWrites(actual.repository, reference.repository);
    } finally {
      await reference.cleanup();
    }
  } finally {
    await actual.cleanup();
  }
  console.log("Entry write scope, stored detail, full search projections, constraints and rollback checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
