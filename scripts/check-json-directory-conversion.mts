import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { type DictionaryIndex, DEFAULT_INDEX, normalizeDictionary } from "../lib/dictionary-model.mts";
import { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";
import { migrateJsonDataDirectoryToSqlite } from "./migrate-json-data-to-sqlite.mts";
import { requireSqliteRuntime } from "./sqlite-check-utils.mts";

async function readSourceSnapshot(dataDir: string, dictionaryIds: readonly string[]) {
  const dictionaries: Record<string, string> = {};
  const snapshot = {
    index: await fs.readFile(path.join(dataDir, "index.json"), "utf8"),
    dictionaries,
  };
  for (const id of dictionaryIds) {
    snapshot.dictionaries[id] = await fs.readFile(path.join(dataDir, "dictionaries", `${id}.json`), "utf8");
  }
  return snapshot;
}

async function writeJson(filePath: string, value: unknown) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function checkMixedDirectory(tempRoot: string) {
  const sourceDataDir = path.join(tempRoot, "mixed-source");
  const targetDataDir = path.join(tempRoot, "mixed-target");
  const dictionaries = [
    { id: "dict-bad-sense", entries: [{ lemma: "bad", definitions: [null] }] },
    { id: "dict-old", entries: [{ lemma: "old", meaning: "legacy", example: "old sentence" }] },
    { id: "dict-bad-ipa", settings: { ipa: { stressMappings: [{ from: "a", to: {} }] } } },
    { id: "dict-bad-table", morphology: { tables: [{ rowCount: 1, columnCount: 4097 }] } },
    { id: "dict-bad-docs", docs: { markdown: ["lost"] } },
    { id: "dict-empty", entries: [], settings: { ipa: { mappings: [] } } },
  ];
  const dictionaryIds = dictionaries.map(({ id }) => id);
  for (const dictionary of dictionaries) {
    await writeJson(path.join(sourceDataDir, "dictionaries", `${dictionary.id}.json`), dictionary);
  }
  await writeJson(path.join(sourceDataDir, "index.json"), { activeDictionaryId: dictionaryIds[0], dictionaryIds });
  const before = await readSourceSnapshot(sourceDataDir, dictionaryIds);
  const report = await migrateJsonDataDirectoryToSqlite({ sourceDataDir, targetDataDir });
  assert.deepEqual(await readSourceSnapshot(sourceDataDir, dictionaryIds), before);
  assert.equal(report.migratedCount, 2);
  assert.equal(report.failedCount, 4);
  assert.deepEqual(report.dictionaries.map((item) => item.error?.code || item.status),
    ["invalid_import_payload", "migrated", "invalid_import_payload", "invalid_morphology_shape", "invalid_import_payload", "migrated"]);
  function failureMessage(index: number) {
    const { error } = report.dictionaries[index];
    assert.ok(error);
    return error.message;
  }
  assert.match(failureMessage(4), /docs\.markdown/);
  assert.match(failureMessage(0), /entries\[0\]\.definitions\[0\]/);
  assert.match(failureMessage(2), /settings\.ipa\.stressMappings\[0\]\.to/);
  const repository = new SqliteDictionaryRepository({ dataDir: targetDataDir });
  try {
    const state = await repository.readState();
    assert.deepEqual(state.dictionaries.map(({ id }) => id), ["dict-old", "dict-empty"]);
    assert.equal(state.activeDictionaryId, "dict-old");
    const old = await repository.getDictionarySnapshot("dict-old");
    assert.equal(old.entries[0].definitions[0].meaning, "legacy");
    assert.equal(old.entries[0].definitions[0].examples[0].itemId, old.corpus.items[0].id);
    assert.equal(old.corpus.items[0].content, "old sentence");
  } finally {
    repository.close();
  }
}

async function checkResolvedIds(tempRoot: string) {
  const sourceDataDir = path.join(tempRoot, "names-source");
  const targetDataDir = path.join(tempRoot, "names-target");
  const files: [string, unknown][] = [
    ["dict-first", { id: "dict-shared", name: "First", docs: { markdown: "Keep it" } }],
    ["dict-second", { id: "dict-shared", name: "Conflicting" }],
    ["dict-spaces", { id: "  dict-trimmed ", name: "Trimmed" }],
    ["dict-active", { name: "Generated" }],
    ["dict-last", { id: "dict-active", name: "Unrelated" }],
  ];
  const dictionaryIds = files.map(([id]) => id);
  for (const [file, document] of files) {
    await writeJson(path.join(sourceDataDir, "dictionaries", file + ".json"), document);
  }
  await writeJson(path.join(sourceDataDir, "index.json"), { activeDictionaryId: "dict-active", dictionaryIds });
  const before = await readSourceSnapshot(sourceDataDir, dictionaryIds);
  const report = await migrateJsonDataDirectoryToSqlite({ sourceDataDir, targetDataDir });
  assert.deepEqual(await readSourceSnapshot(sourceDataDir, dictionaryIds), before);
  assert.equal(report.migratedCount, 4);
  assert.equal(report.failedCount, 1);
  assert.equal(report.dictionaries[1].error?.code, "dictionary_id_exists");
  assert.equal(report.dictionaries[1].id, "dict-second", "identify the source file to fix");
  const generated = report.dictionaries[3].id;
  assert.match(generated, /^dict-/);
  assert.notEqual(generated, "dict-active");
  const saved = ["dict-shared", "dict-trimmed", generated, "dict-active"];
  assert.deepEqual(report.dictionaries.filter(row => row.status === "migrated").map(row => row.id), saved);
  assert.equal(report.targetActiveDictionaryId, generated);
  const repository = new SqliteDictionaryRepository({ dataDir: targetDataDir });
  try {
    const state = await repository.readState();
    assert.deepEqual(state.dictionaries.map(row => row.id), saved);
    assert.equal(state.activeDictionaryId, generated);
    assert.deepEqual(state.dictionaries.map(row => row.name), ["First", "Trimmed", "Generated", "Unrelated"]);
    assert.equal((await repository.getDictionarySnapshot("dict-shared")).docs.markdown, "Keep it");
  } finally {
    repository.close();
  }
}

async function checkSourceIndex(tempRoot: string) {
  const sourceDataDir = path.join(tempRoot, "index-source");
  const original = { id: "dict-valid", name: "Original" };
  await writeJson(path.join(sourceDataDir, "dictionaries", "dict-valid.json"), original);
  const index = path.join(sourceDataDir, "index.json");
  for (const [label, raw] of [["missing"], ["malformed", { dictionaryIds: "dict-valid" }], ["truncated", "{"]]) {
    if (typeof raw === "string") await fs.writeFile(index, raw);
    else if (raw) await writeJson(index, raw);
    const targetDataDir = path.join(tempRoot, label + "-index-target");
    await assert.rejects(migrateJsonDataDirectoryToSqlite({ sourceDataDir, targetDataDir }), /index\.json/);
    await assert.rejects(fs.access(path.join(targetDataDir, "index.json")), { code: "ENOENT" });
  }
  // An array is not a filename. Coercion would let it import the valid file first.
  await writeJson(index, { dictionaryIds: [["dict-valid"], "dict-valid"], activeDictionaryId: "dict-valid" });
  const result = await migrateJsonDataDirectoryToSqlite({
    sourceDataDir, targetDataDir: path.join(tempRoot, "index-target"),
  });
  assert.equal(result.dictionaries[0].error?.code, "invalid_dictionary_id");
  assert.equal(result.dictionaries[0].id, "dictionaryIds[0]");
  assert.equal(result.dictionaries[1].status, "migrated");
  assert.equal(result.targetActiveDictionaryId, original.id);
}

async function checkDirectoryIsolation(tempRoot: string) {
  const source = path.join(tempRoot, "protected-source");
  const alias = path.join(tempRoot, "legacy-path");
  await writeJson(path.join(source, "index.json"), { dictionaryIds: [] });
  await fs.symlink(source, alias, process.platform === "win32" ? "junction" : "dir");
  try {
    const migrate = (sourceDataDir: string, targetDataDir: string) => migrateJsonDataDirectoryToSqlite({ sourceDataDir, targetDataDir });
    await assert.rejects(migrate(source, path.join(alias, "new", "nested")), /nested/);
    await assert.rejects(migrate(alias, path.join(source, "..draft")), /nested/);
    await assert.rejects(migrate(alias, source), /different from source/);
    assert.deepEqual(await fs.readdir(source), ["index.json"]);
    const sibling = path.join(tempRoot, "protected-source-sibling");
    assert.equal((await migrate(alias, sibling)).failedCount, 0);
    assert.deepEqual(await fs.readdir(source), ["index.json"]);
  } finally {
    await fs.unlink(alias);
  }
}

async function main() {
  requireSqliteRuntime("JSON directory conversion check");

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-json-directory-conversion-"));
  const sourceDataDir = path.join(tempRoot, "source-data");
  const targetDataDir = path.join(tempRoot, "target-data");
  const targetRepository = new SqliteDictionaryRepository({ dataDir: targetDataDir });

  try {
    await checkDirectoryIsolation(tempRoot);
    const first = normalizeDictionary({
      id: "dict-migration-first",
      name: "Migration First",
      language: "one",
      entries: [{ lemma: "root", tags: ["n"], definitions: [{ meaning: "root meaning" }] }],
    });
    const second = normalizeDictionary({
      id: "dict-migration-second",
      name: "Migration Second",
      language: "two",
      entries: [{ lemma: "leaf", tags: ["v"], etymology: { sources: [{ entryId: "", text: "root" }] } }],
    });
    await writeJson(path.join(sourceDataDir, "dictionaries", `${first.id}.json`), first);
    await writeJson(path.join(sourceDataDir, "dictionaries", `${second.id}.json`), second);
    await writeJson(path.join(sourceDataDir, "index.json"), {
      ...DEFAULT_INDEX,
      activeDictionaryId: first.id,
      dictionaryIds: [first.id, second.id],
      uiLanguage: "en",
      uiTheme: "dark",
      uiSkin: "layered-glass",
      uiDensity: "compact",
    });

    const before = await readSourceSnapshot(sourceDataDir, [first.id, second.id]);
    const report = await migrateJsonDataDirectoryToSqlite({ sourceDataDir, targetDataDir });
    const after = await readSourceSnapshot(sourceDataDir, [first.id, second.id]);

    assert.deepEqual(after, before, "directory conversion must not modify source JSON data");
    assert.equal(report.migratedCount, 2);
    assert.equal(report.failedCount, 0);
    assert.equal(report.targetActiveDictionaryId, first.id);
    assert.deepEqual(report.dictionaries.map((item) => item.status), ["migrated", "migrated"]);

    const state = await targetRepository.readState();
    assert.equal(state.activeDictionaryId, first.id);
    assert.equal(state.uiLanguage, "en");
    assert.equal(state.uiTheme, "dark");
    assert.equal(state.uiSkin, "layered-glass");
    assert.equal(state.uiDensity, "compact");
    assert.deepEqual(state.dictionaries.map((dictionary) => dictionary.id), [first.id, second.id]);
    assert.deepEqual(state.dictionaries.map((dictionary) => dictionary.summary.entryCount), [1, 1]);

    const firstSnapshot = await targetRepository.getDictionarySnapshot(first.id);
    const secondSnapshot = await targetRepository.getDictionarySnapshot(second.id);
    assert.equal(firstSnapshot.name, "Migration First");
    assert.equal(firstSnapshot.entries[0].lemma, "root");
    assert.equal(secondSnapshot.name, "Migration Second");
    assert.deepEqual(secondSnapshot.entries[0].etymology.sources, [{ entryId: "", text: "root" }]);

    for (const [label, preferences] of [
      ["missing-preferences", {}],
      ["invalid-preferences", { uiLanguage: "unsupported", uiTheme: "unsupported", uiSkin: "unsupported", uiDensity: "bad" }],
    ] as const) {
      const source = path.join(tempRoot, `${label}-source`);
      const target = path.join(tempRoot, `${label}-target`);
      await writeJson(path.join(source, "index.json"), { activeDictionaryId: "", dictionaryIds: [], ...preferences });
      await migrateJsonDataDirectoryToSqlite({ sourceDataDir: source, targetDataDir: target });
      const index: DictionaryIndex = JSON.parse(await fs.readFile(path.join(target, "index.json"), "utf8"));
      assert.deepEqual(
        { uiLanguage: index.uiLanguage, uiTheme: index.uiTheme, uiSkin: index.uiSkin, uiDensity: index.uiDensity },
        { uiLanguage: "zh", uiTheme: "light", uiSkin: "classic", uiDensity: "auto" },
        "Directory migration must persist canonical preference values, not rely on normalization when reading",
      );
    }

    await checkMixedDirectory(tempRoot);
    await checkResolvedIds(tempRoot);
    await checkSourceIndex(tempRoot);
    console.log("JSON directory conversion check passed.");
  } finally {
    targetRepository.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
