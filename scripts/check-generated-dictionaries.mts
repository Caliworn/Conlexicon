import { record } from "./test-assertions.mts";
import type { DictionarySnapshot } from "../lib/dictionary-model.mts";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { generatedDataTarget } from "./data-directories.mts";
import { assertBuildTarget } from "./directory-guards.mts";
import { normalizeDictionary } from "../lib/dictionary-model.mts";
import { importDictionaryFromJsonPayload } from "../lib/dictionary-conversion-service.mts";
import { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";
import { requireSqliteRuntime } from "./sqlite-check-utils.mts";
import { buildDictionary, generateStressDictionary } from "./generate-stress-dictionary.mts";
import { buildMorphologyTestDictionary, writeMorphologyTestData } from "./generate-morphology-test-dictionary.mts";

function checkSources(dictionary: DictionarySnapshot) {
  // Current fixtures must be valid before any legacy JSON conversion can repair them.
  normalizeDictionary(dictionary);
  const byId = new Map(dictionary.entries.map((entry) => [entry.id, entry]));
  let linked = 0;
  let unbound = 0;
  for (const entry of dictionary.entries) {
    const seen = new Set<string>();
    for (const source of entry.etymology.sources) {
      assert.equal(typeof source.entryId, "string");
      assert.equal(typeof source.text, "string");
      if (!source.entryId) { unbound += 1; continue; }
      assert.notEqual(source.entryId, entry.id);
      assert.ok(!seen.has(source.entryId), "generated targets are unique per entry");
      seen.add(source.entryId);
      assert.equal(byId.get(source.entryId)?.lemma, source.text, "generated reference resolves to its intended target");
      linked += 1;
    }
  }
  return { linked, unbound };
}

async function checkGeneratedTargets(tempRoot: string) {
  // All protected paths here are synthetic, including the project root.
  const project = path.join(tempRoot, "fixture");
  const protectedDirectory = path.join(project, "data");
  const alias = path.join(tempRoot, "alias");
  await fs.mkdir(protectedDirectory, { recursive: true });
  await fs.symlink(protectedDirectory, alias, process.platform === "win32" ? "junction" : "dir");
  try {
    for (const target of [protectedDirectory, path.join(protectedDirectory, "..draft"), alias, path.join(alias, "new", "test")]) {
      await assert.rejects(generatedDataTarget(project, target), /project's real data directory/);
    }
    for (const output of [protectedDirectory, project, alias, path.join(alias, "dist", "server")]) {
      await assert.rejects(assertBuildTarget(output, protectedDirectory), /separate from the dictionary/);
    }
    const sibling = path.join(project, "data-new");
    await assertBuildTarget(sibling, protectedDirectory);
    assert.equal(await generatedDataTarget(project, sibling), sibling);
    assert.deepEqual(await fs.readdir(protectedDirectory), []);
  } finally {
    await fs.unlink(alias);
  }

  const initialized = path.join(tempRoot, "initialized");
  await fs.mkdir(initialized);
  const generate = () => generateStressDictionary({ dataDir: initialized, entryCount: 1 });
  const index = path.join(initialized, "index.json");
  for (const [ids, error] of [["invalid", /Invalid dictionary index/], [["dict-existing"], /already contains registered/]] as const) {
    const source = JSON.stringify({ dictionaryIds: ids });
    await fs.writeFile(index, source);
    await assert.rejects(generate(), error);
    await assert.rejects(writeMorphologyTestData(initialized), /empty or not exist/);
    assert.deepEqual(await fs.readdir(initialized), ["index.json"]);
    assert.equal(await fs.readFile(index, "utf8"), source);
  }
  await fs.writeFile(index, JSON.stringify({ dictionaryIds: [], uiLanguage: "en" }));
  await generate();
  assert.equal(record(JSON.parse(await fs.readFile(index, "utf8"))).uiLanguage, "en");
  await assert.rejects(generate(), /already contains/);
}

async function main() {
  requireSqliteRuntime("generated dictionary checks");
  const stress = buildDictionary(256);
  assert.deepEqual(buildDictionary(256), stress, "stress generation remains deterministic");
  const counts = checkSources(stress);
  assert.ok(counts.linked > 0 && counts.unbound > 0, "exercise linked and unrecorded sources");
  const legacy = buildMorphologyTestDictionary();
  assert.deepEqual(buildMorphologyTestDictionary(), legacy, "morphology generation remains deterministic");
  assert.ok(checkSources(importDictionaryFromJsonPayload(legacy).dictionary).linked > 0);
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-generated-"));
  let repository: SqliteDictionaryRepository | undefined;
  try {
    await checkGeneratedTargets(tempRoot);
    const result = await generateStressDictionary({ dataDir: path.join(tempRoot, "stress"), entryCount: 256 });
    repository = new SqliteDictionaryRepository({ dataDir: result.dataDir });
    const stored = await repository.getDictionarySnapshot(result.dictionary.id);
    assert.equal(stored.entries.length, 256);
    for (const entry of stress.entries) {
      const saved = stored.entries.find((item) => item.id === entry.id);
      assert.ok(saved);
      assert.deepEqual(saved.etymology.sources, entry.etymology.sources);
    }
    const derived = stress.entries.find((entry) => entry.etymology.sources.some((source) => source.entryId));
    assert.ok(derived);
    const relations = await repository.getEntryRelations(stress.id, derived.id);
    assert.deepEqual(relations.sources.map((source) => source.matchedEntryId), derived.etymology.sources.map((source) => source.entryId));

    const morphology = await writeMorphologyTestData(path.join(tempRoot, "morphology-json"));
    const json: unknown = JSON.parse(await fs.readFile(path.join(morphology.dataDir, "dictionaries", `${morphology.dictionary.id}.json`), "utf8"));
    const converted = importDictionaryFromJsonPayload(json).dictionary;
    checkSources(converted);
    await repository.importDictionarySnapshot(converted);
    const sourceEntry = converted.entries.find((entry) => entry.etymology.sources.length);
    assert.ok(sourceEntry);
    const roundTrip = await repository.getEntry(converted.id, sourceEntry.id);
    assert.ok(roundTrip);
    assert.deepEqual(roundTrip.etymology.sources, sourceEntry.etymology.sources);
    console.log("Generated dictionary current-source format, deterministic output and SQLite round-trip checks passed.");
  } finally {
    repository?.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
