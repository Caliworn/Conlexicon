import type { DictionaryIndex } from "../lib/dictionary-model.mts";
import { record, required } from "./test-assertions.mts";
import type { SqliteDictionaryRepository as Repository } from "../lib/sqlite-dictionary-repository.mts";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createTempSqliteRepository, requireSqliteRuntime } from "./sqlite-check-utils.mts";

function dictionary(id: string, name = id) {
  return { id, name, entries: [{ id: `entry-${id}`, lemma: name }] };
}

async function assertMissing(filePath: string) {
  await assert.rejects(fs.access(filePath), { code: "ENOENT" });
}

function assertFulfilled(result: PromiseSettledResult<unknown>) {
  const reason: unknown = result.status === "rejected" ? result.reason : undefined;
  assert.equal(result.status, "fulfilled", reason instanceof Error ? reason : undefined);
}

async function checkConcurrentChanges(repository: Repository) {
  // Start without an index to exercise concurrent default-index initialization too.
  const created = await Promise.all(Array.from({ length: 20 }, (_, i) => (
    repository.createDictionary(dictionary(`dict-concurrent-${i}`))
  )));
  const ids = created.map((item) => item.id);
  assert.deepEqual(new Set((await repository.readIndex()).dictionaryIds), new Set(ids));

  await Promise.all([
    repository.createDictionary(dictionary("dict-interleaved-new")),
    repository.deleteDictionary(ids[0]),
    repository.activateDictionary(ids[1]),
    repository.updatePreferences({ uiLanguage: "en" }),
    repository.updatePreferences({ uiTheme: "dark" }),
    repository.updatePreferences({ uiSkin: "layered-glass" }),
  ]);
  const index = await repository.readIndex();
  assert.deepEqual(new Set(index.dictionaryIds), new Set([...ids.slice(1), "dict-interleaved-new"]));
  assert.ok([ids[1], "dict-interleaved-new"].includes(index.activeDictionaryId), "The last concurrent create or activation selects the active dictionary");
  assert.equal(index.uiLanguage, "en");
  assert.equal(index.uiTheme, "dark");
  assert.equal(index.uiSkin, "layered-glass");
  await assertMissing(repository.dictionaryPath(ids[0]));
  await repository.activateDictionary(ids[1]);
  assert.equal((await repository.readIndex()).activeDictionaryId, ids[1]);

  const competing = await Promise.allSettled([
    repository.createDictionary(dictionary("dict-same-id", "winner one")),
    repository.createDictionary(dictionary("dict-same-id", "winner two")),
  ]);
  const successful = competing.filter((result) => result.status === "fulfilled");
  const rejected = competing.filter((result) => result.status === "rejected");
  assert.equal(successful.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(record(rejected[0].reason).status, 409);
  assert.equal(record(rejected[0].reason).code, "dictionary_id_exists");
  assert.equal((await repository.readIndex()).dictionaryIds.filter((id) => id === "dict-same-id").length, 1);
  assert.equal((await repository.getDictionarySnapshot("dict-same-id")).name, successful[0].value.name);

  const competingImports = await Promise.allSettled([
    repository.importDictionary(dictionary("dict-same-import", "import one")),
    repository.importDictionary(dictionary("dict-same-import", "import two")),
  ]);
  assert.equal(competingImports.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(record(required(competingImports.find((result) => result.status === "rejected")).reason).code, "dictionary_id_exists");
}

async function checkImportTargetIdentity(repository: Repository) {
  const lower = await repository.importDictionary(dictionary("dict-casing"));
  repository.closeDictionary(lower.id);
  const original = repository.dictionaryPath(lower.id);
  const alternate = "dict-Casing";
  // A case-insensitive filesystem resolves the second spelling to the first
  // file. On a case-sensitive filesystem simulate a renamed SQLite copy.
  if (!await repository.dictionaryFileExists(alternate)) {
    await fs.copyFile(original, repository.dictionaryPath(alternate));
  }
  const empty = "dict-empty-file";
  await fs.writeFile(repository.dictionaryPath(empty), "", { flag: "wx" });
  const ambiguous = "dict-two-owners";
  await repository.initializeDictionaryDatabase(ambiguous);
  repository.openDictionaryDatabase(ambiguous).exec("INSERT INTO dictionary_meta (id, name) VALUES ('dict-other', 'other')");
  repository.closeDictionary(ambiguous);

  const index = await fs.readFile(repository.indexPath, "utf8");
  for (const id of [alternate, empty, ambiguous]) {
    const target = repository.dictionaryPath(id);
    const before = await fs.readFile(target);
    for (const overwrite of [false, true]) {
      await assert.rejects(repository.importDictionary(dictionary(id, "replacement"), { overwrite }), {
        status: 409, code: "dictionary_file_conflict",
      });
      assert.equal(await fs.readFile(repository.indexPath, "utf8"), index);
      assert.deepEqual(await fs.readFile(target), before, "a rejected import must not initialize or replace the file");
    }
  }
  assert.deepEqual(await repository.getDictionarySnapshot(lower.id), lower);
  await repository.importDictionary(dictionary(lower.id, "same owner"), { overwrite: true });
  assert.equal((await repository.getDictionarySnapshot(lower.id)).name, "same owner");
  const copy = await repository.importDictionary(dictionary(alternate, "new copy"), { overwrite: true, regenerateId: true });
  assert.notEqual(copy.id, lower.id);
  assert.notEqual(copy.id, alternate);
  assert.equal((await repository.getDictionarySnapshot(copy.id)).name, "new copy");
}

async function checkPruningWithConcurrentChanges(repository: Repository) {
  await repository.updateIndex((index) => ({ ...index, dictionaryIds: [...index.dictionaryIds, "dict-missing"] }));
  const results = await Promise.allSettled([
    repository.readState(),
    repository.createDictionary(dictionary("dict-added-during-pruning")),
    repository.updatePreferences({ uiTheme: "light" }),
  ]);
  results.forEach(assertFulfilled);
  const state = await repository.readState();
  assert.ok(state.dictionaries.some((item) => item.id === "dict-added-during-pruning"));
  assert.equal(state.activeDictionaryId, "dict-added-during-pruning");
  assert.equal(state.uiTheme, "light");
  const index = await repository.readIndex();
  assert.ok(index.dictionaryIds.includes("dict-added-during-pruning"));
  assert.equal(index.dictionaryIds.includes("dict-missing"), false, "Listing must prune missing dictionaries without losing concurrent additions");
}

async function checkAtomicWriteFailure(repository: Repository) {
  const writeIndexFile = repository.writeIndexFile;
  const before = await fs.readFile(repository.indexPath, "utf8");
  const existingId = (await repository.readIndex()).activeDictionaryId;
  const original = await repository.getDictionarySnapshot(existingId);
  const failure = new Error("injected failure before index rename");
  repository.writeIndexFile = async function failBeforeRename(index) {
    const handle = await fs.open(`${this.indexPath}.tmp`, "w");
    try {
      await handle.writeFile(JSON.stringify(index));
      await handle.sync();
    } finally {
      await handle.close();
    }
    throw failure;
  };
  try {
    await assert.rejects(repository.updatePreferences({ uiLanguage: "zh" }), (error) => error === failure);
    assert.deepEqual(JSON.parse(await fs.readFile(repository.indexPath, "utf8")), JSON.parse(before));
    await assert.rejects(repository.createDictionary(dictionary("dict-index-failed")), (error) => error === failure);
    await assertMissing(repository.dictionaryPath("dict-index-failed"));
    await assert.rejects(repository.importDictionary(dictionary(existingId, "must not replace data"), { overwrite: true }), (error) => error === failure);
    assert.deepEqual(await repository.getDictionarySnapshot(existingId), original);
    assert.equal(await fs.readFile(repository.indexPath, "utf8"), before);
  } finally {
    repository.writeIndexFile = writeIndexFile;
  }
  // A rejected lock task must neither poison the queue nor leave the temp file unusable.
  await repository.updatePreferences({ uiLanguage: "zh" });
  assert.equal((await repository.readIndex()).uiLanguage, "zh");
}

async function checkReadersDuringWrites(repository: Repository) {
  const stableId = (await repository.readIndex()).activeDictionaryId;
  const beforeIds = (await repository.readIndex()).dictionaryIds;
  const deletedIds = beforeIds.filter((id) => id !== stableId).slice(0, 10);
  const addedIds: string[] = [];
  const operations: Promise<unknown>[] = [];
  for (let i = 0; i < 200; i += 1) {
    operations.push(
      repository.readIndex(),
      repository.requireDictionary(stableId),
      repository.readState(),
      repository.hasDictionary(stableId),
      repository.exportDictionary(stableId),
      repository.updatePreferences({ uiTheme: i % 2 ? "dark" : "light" }),
    );
    if (i < deletedIds.length) {
      const addedId = `dict-read-write-${i}`;
      addedIds.push(addedId);
      operations.push(
        repository.createDictionary(dictionary(addedId)),
        repository.deleteDictionary(deletedIds[i]),
      );
    }
  }
  const results = await Promise.allSettled(operations);
  results.forEach(assertFulfilled);
  const index = await repository.readIndex();
  assert.equal(index.uiTheme, "dark");
  assert.deepEqual(new Set(index.dictionaryIds), new Set([
    ...beforeIds.filter((id) => !deletedIds.includes(id)),
    ...addedIds,
  ]));
}

async function checkDatabaseFailures(repository: Repository) {
  const writeDictionary = repository.writeDictionaryToDatabase;
  const failure = new Error("injected dictionary write failure");
  const before = await repository.readIndex();
  repository.writeDictionaryToDatabase = () => { throw failure; };
  try {
    await assert.rejects(repository.createDictionary(dictionary("dict-write-failed")), (error) => error === failure);
    assert.deepEqual(await repository.readIndex(), before);
    await assertMissing(repository.dictionaryPath("dict-write-failed"));
  } finally {
    repository.writeDictionaryToDatabase = writeDictionary;
  }

  const original = await repository.createDictionary(dictionary("dict-overwrite", "original data"));
  await repository.activateDictionary(before.activeDictionaryId);
  const previousIndex = await repository.readIndex();
  repository.writeDictionaryToDatabase = () => { throw failure; };
  try {
    await assert.rejects(repository.importDictionary(dictionary(original.id, "replacement"), { overwrite: true }), (error) => error === failure);
    assert.deepEqual(await repository.readIndex(), previousIndex);
    assert.deepEqual(await repository.getDictionarySnapshot(original.id), original);
  } finally {
    repository.writeDictionaryToDatabase = writeDictionary;
  }

  // Also fail inside the real transaction after it has deleted the old contents.
  const db = repository.openDictionaryDatabase(original.id);
  db.exec("CREATE TEMP TRIGGER reject_overwrite BEFORE INSERT ON dictionary_meta BEGIN SELECT RAISE(ABORT, 'injected transaction failure'); END;");
  try {
    await assert.rejects(repository.importDictionary(dictionary(original.id, "replacement"), { overwrite: true }), /injected transaction failure/);
    assert.deepEqual(await repository.readIndex(), previousIndex);
    assert.deepEqual(await repository.getDictionarySnapshot(original.id), original);
  } finally {
    db.exec("DROP TRIGGER reject_overwrite;");
  }

  const applySchema = repository.applySchema;
  repository.applySchema = () => { throw failure; };
  try {
    await assert.rejects(repository.createDictionary(dictionary("dict-open-failed")), (error) => error === failure);
    assert.deepEqual(await repository.readIndex(), previousIndex);
    await assertMissing(repository.dictionaryPath("dict-open-failed"));
  } finally {
    repository.applySchema = applySchema;
  }
}

async function checkCompensationFailure(repository: Repository) {
  const writeDictionary = repository.writeDictionaryToDatabase;
  const writeIndexFile = repository.writeIndexFile;
  const before = await repository.readIndex();
  const writeFailure = new Error("injected write failure");
  const restoreFailure = new Error("injected restoration failure");
  let writes = 0;
  repository.writeDictionaryToDatabase = () => { throw writeFailure; };
  repository.writeIndexFile = function failRestoration(index) {
    writes += 1;
    if (writes === 2) {
      throw restoreFailure;
    }
    return writeIndexFile.call(this, index);
  };
  try {
    await assert.rejects(repository.createDictionary(dictionary("dict-compensation-failed")), (error) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [writeFailure, restoreFailure]);
      return true;
    });
    await assertMissing(repository.dictionaryPath("dict-compensation-failed"));
  } finally {
    repository.writeDictionaryToDatabase = writeDictionary;
    repository.writeIndexFile = writeIndexFile;
  }
  const state = await repository.readState();
  assert.deepEqual(state.dictionaries.map((item) => item.id), before.dictionaryIds);
  await repository.updatePreferences({ uiTheme: "dark" });
  assert.equal((await repository.readIndex()).uiTheme, "dark");
}

async function checkDeleteIndexFailure(repository: Repository) {
  await repository.createDictionary(dictionary("dict-delete-failed"));
  const writeIndexFile = repository.writeIndexFile;
  const failure = new Error("injected delete registration failure");
  repository.writeIndexFile = () => { throw failure; };
  try {
    await assert.rejects(repository.deleteDictionary("dict-delete-failed"), (error) => error === failure);
    await assertMissing(repository.dictionaryPath("dict-delete-failed"));
    assert.ok((await repository.readIndex()).dictionaryIds.includes("dict-delete-failed"));
  } finally {
    repository.writeIndexFile = writeIndexFile;
  }
  const state = await repository.readState();
  assert.equal(state.dictionaries.some((item) => item.id === "dict-delete-failed"), false);
  assert.equal((await repository.readIndex()).dictionaryIds.includes("dict-delete-failed"), false, "Listing repairs registration after a delete-index failure");
}

async function checkReadFailures(repository: Repository) {
  const valid = await fs.readFile(repository.indexPath, "utf8");
  const index: DictionaryIndex = JSON.parse(valid);
  const id = index.activeDictionaryId;
  assert.ok(id);
  const metadata = repository.dictionaryMetadataFromDatabase;
  const dictionaryPath = repository.dictionaryPath;
  try {
    for (const failure of [
      new Error("metadata read failed"),
      Object.assign(new Error("a different resource is missing"), { code: "ENOENT" }),
    ]) {
      repository.dictionaryMetadataFromDatabase = () => { throw failure; };
      await assert.rejects(repository.readState(), error => error === failure);
      assert.equal(await fs.readFile(repository.indexPath, "utf8"), valid,
        "an existing file must not lose registration on a metadata failure");
    }
    repository.dictionaryMetadataFromDatabase = metadata;
    const denied = Object.assign(new Error("access denied"), { code: "EACCES" });
    repository.dictionaryPath = () => { throw denied; };
    for (const lookup of [() => repository.hasDictionary(id), () => repository.requireDictionary(id), () => repository.readState()]) {
      await assert.rejects(lookup(), error => error === denied);
    }
    assert.equal(await fs.readFile(repository.indexPath, "utf8"), valid);
    repository.dictionaryPath = dictionaryPath;

    // A parseable but invalid index must not become an empty index when
    // listing dictionaries, saving a preference, or creating another one.
    for (const damaged of [
      [], null, { activeDictionaryId: id }, { ...index, dictionaryIds: "invalid" },
      { ...index, dictionaryIds: [id, 1] }, { ...index, activeDictionaryId: [id] },
    ]) {
      const original = JSON.stringify(damaged);
      await fs.writeFile(repository.indexPath, original, "utf8");
      const expected = { status: 500, code: "system_json_parse" };
      await assert.rejects(repository.readState(), expected);
      await assert.rejects(repository.updatePreferences({ uiTheme: "light" }), expected);
      await assert.rejects(repository.createDictionary(dictionary("dict-invalid-index")), expected);
      assert.equal(await fs.readFile(repository.indexPath, "utf8"), original);
      await assertMissing(repository.dictionaryPath("dict-invalid-index"));
    }
  } finally {
    repository.dictionaryMetadataFromDatabase = metadata;
    repository.dictionaryPath = dictionaryPath;
    await fs.writeFile(repository.indexPath, valid, "utf8");
  }
  assert.equal((await repository.readState()).activeDictionaryId, id, "the queue still runs after a failed read");
}

async function main() {
  requireSqliteRuntime("index consistency check");
  const { repository, cleanup } = await createTempSqliteRepository("conlexicon-index-consistency-");
  try {
    await checkConcurrentChanges(repository);
    await checkImportTargetIdentity(repository);
    await checkPruningWithConcurrentChanges(repository);
    await checkAtomicWriteFailure(repository);
    await checkReadersDuringWrites(repository);
    await checkDatabaseFailures(repository);
    await checkCompensationFailure(repository);
    await checkDeleteIndexFailure(repository);
    await checkReadFailures(repository);
  } finally {
    await cleanup();
  }
  console.log("Index concurrency, atomic replacement and failure compensation checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
