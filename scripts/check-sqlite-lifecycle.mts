import type { SqliteDictionaryRepository as Repository } from "../lib/sqlite-dictionary-repository.mts";
import assert from "node:assert/strict";

import { normalizeDictionary } from "../lib/dictionary-model.mts";
import { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";
import { writeTransaction } from "../lib/sqlite-transaction.mts";
import {
  createTempSqliteRepository,
  requireSqliteRuntime,
} from "./sqlite-check-utils.mts";

async function checkRolledBackWrite(repository: Repository, id: string) {
  const db = repository.openDictionaryDatabase(id);
  const before = await repository.exportDictionary(id);
  const generation = repository.querySessionGeneration(id);
  // A failure in the timestamp write comes after replacing the docs module.
  // Some SQLite errors also end the transaction before control returns to JS.
  db.exec(`CREATE TEMP TRIGGER reject_update BEFORE UPDATE ON dictionary_meta
    BEGIN SELECT RAISE(ROLLBACK, 'metadata write rolled back'); END`);
  try {
    await assert.rejects(() => repository.saveDocs(id, { markdown: "will be rolled back" }), /metadata write rolled back/);
  } finally {
    db.exec("DROP TRIGGER reject_update");
  }
  assert.equal(db.isTransaction, false);
  assert.deepEqual(await repository.exportDictionary(id), before);

  // A deferred source constraint fails at COMMIT, after the write callback
  // has returned. The connection must still be usable for the next save.
  let inserted = false;
  assert.throws(() => writeTransaction(db, () => {
    db.prepare(`INSERT INTO entry_sources(entry_id, position, source_text, target_entry_id)
      VALUES ('entry-first-root', 0, 'missing', 'absent')`).run();
    inserted = true;
  }), /FOREIGN KEY constraint failed/);
  assert.equal(inserted, true);
  assert.equal(db.isTransaction, false);
  assert.deepEqual(await repository.exportDictionary(id), before);
  assert.equal(repository.querySessionGeneration(id), generation);
  const same = await repository.saveMorphology(id, before.morphology);
  assert.equal(same.updatedAt, before.updatedAt);
  assert.equal(db.isTransaction, false);
  assert.equal(repository.querySessionGeneration(id), generation, "an unchanged template keeps existing cursors");
}

async function runSqliteLifecycleCheck() {
  requireSqliteRuntime("lifecycle check");

  const { repository, dataDir, cleanup } = await createTempSqliteRepository("conlexicon-sqlite-lifecycle-");
  try {
    await repository.ensureDataStore();
    assert.deepEqual(await repository.readIndex(), {
      activeDictionaryId: "",
      dictionaryIds: [],
      uiLanguage: "zh",
      uiTheme: "light",
      uiSkin: "classic",
      uiDensity: "auto",
    });

    const first = await repository.createDictionary(normalizeDictionary({
      id: "dict-sqlite-first",
      name: "First",
      language: "one",
      entries: [
        { id: "entry-first-root", lemma: "first-root" },
        {
          id: "entry-first-unresolved",
          lemma: "first-unresolved",
          etymology: { sources: [{ entryId: "", text: "missing-root" }] },
        },
      ],
    }));
    const second = await repository.createDictionary(normalizeDictionary({
      id: "dict-sqlite-second",
      name: "Second",
      language: "two",
      entries: [
        { id: "entry-second-root-a", lemma: "second-root-a" },
        { id: "entry-second-root-b", lemma: "second-root-b" },
        {
          id: "entry-second-derived",
          lemma: "second-derived",
          etymology: { sources: [{ entryId: "entry-second-root-a", text: "root" }] },
        },
      ],
    }));

    await checkRolledBackWrite(repository, first.id);

    let topologyBuilds = 0;
    const buildRootTopology = repository.rootTopologyFromDatabase.bind(repository);
    repository.rootTopologyFromDatabase = (...args) => {
      topologyBuilds += 1;
      return buildRootTopology(...args);
    };
    let state = await repository.readState();
    assert.equal(topologyBuilds, 0, "readState should not build root topologies for dictionary summaries");
    assert.equal(state.activeDictionaryId, second.id);
    assert.deepEqual(state.dictionaries.map((dictionary) => dictionary.id), [first.id, second.id]);
    assert.equal(state.dictionaries.every((dictionary) => !Object.hasOwn(dictionary, "entries")), true);
    assert.deepEqual(state.dictionaries.map((dictionary) => dictionary.summary), [
      { entryCount: 2, rootCount: 1 },
      { entryCount: 3, rootCount: 2 },
    ]);

    await repository.activateDictionary(first.id);
    state = await repository.readState();
    assert.equal(topologyBuilds, 0, "activating another dictionary should not build its topology for summaries");
    assert.equal(state.activeDictionaryId, first.id);
    assert.deepEqual(state.dictionaries.map((dictionary) => dictionary.summary), [
      { entryCount: 2, rootCount: 1 },
      { entryCount: 3, rootCount: 2 },
    ]);
    assert.equal((await repository.exportDictionary()).id, first.id);
    const firstRootGroups = await repository.queryRootGroups(first.id, { limit: 10 });
    assert.equal(firstRootGroups.pageInfo.total, 2);
    assert.equal(
      state.dictionaries[0].summary.rootCount,
      1,
      "an unresolved derived fallback group must not count as a semantic root",
    );
    assert.deepEqual(await repository.listDictionaries(), state.dictionaries);
    assert.equal(topologyBuilds, 1, "listing dictionaries should not build additional root topologies");
    assert.equal((await repository.getDictionarySnapshot(second.id)).name, "Second");

    const preferences = await repository.updatePreferences({
      uiLanguage: "en",
      uiTheme: "dark",
      uiSkin: "layered-glass",
    });
    assert.deepEqual(preferences, {
      uiLanguage: "en",
      uiTheme: "dark",
      uiSkin: "layered-glass",
      uiDensity: "auto",
    });
    state = await repository.readState();
    assert.equal(state.uiLanguage, "en");
    assert.equal(state.uiTheme, "dark");
    assert.equal(state.uiSkin, "layered-glass");

    await repository.deleteDictionary(first.id);
    state = await repository.readState();
    assert.equal(state.activeDictionaryId, second.id);
    assert.deepEqual(state.dictionaries.map((dictionary) => dictionary.id), [second.id]);
    await assert.rejects(
      () => repository.activateDictionary(first.id),
      { status: 404, code: "dictionary_not_found" },
    );
    await assert.rejects(
      () => repository.initializeDictionaryDatabase("bad id"),
      { status: 400, code: "invalid_dictionary_id" },
    );

    // A closed repository relinquishes its data directory. When reused, it
    // must read the state left by a subsequent owner, even at generation zero.
    const assignment = { slots: [{ id: "slot", tables: [
      { id: "table", matchRules: [{ all: ["fresh"], none: [] }] },
    ] }] };
    async function readFacts() {
      const { facts } = await repository.getEntryFilterFacts(second.id, {
        filters: [{ id: "tagged", filter: { tags: { values: ["fresh"], mode: "any" } } }],
      });
      const { tags } = await repository.getTagRegistry(second.id);
      const { changedEntryCount } = await repository.previewMorphologyAssignment(second.id, assignment);
      return [facts.tagged.available, tags.find(row => row.tag === "fresh")?.entryCount, changedEntryCount];
    }
    repository.close();
    assert.deepEqual(await readFacts(), [false, undefined, 0]);
    repository.close();
    const writer = new SqliteDictionaryRepository({ dataDir });
    try {
      await writer.saveEntry(second.id, { id: "added", lemma: "added", tags: ["fresh"] }, { createOnly: true });
    } finally {
      writer.close();
    }
    assert.deepEqual(await readFacts(), [true, 1, 1]);
  } finally {
    await cleanup();
  }
}

async function main() {
  await runSqliteLifecycleCheck();
  console.log("SQLite lifecycle checks passed.");
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}

export {
  runSqliteLifecycleCheck,
};
