import assert from "node:assert/strict";
import type { SqliteDictionaryRepository as Repository } from "../lib/sqlite-dictionary-repository.mts";
import type { createTempSqliteRepository } from "./sqlite-check-utils.mts";
import type { DictionarySnapshot } from "../lib/dictionary-model.mts";
import type { Entry } from "../lib/dictionary-data-model.mts";
import type { AnalysisQuery, FilterAction } from "../lib/analysis-contract.mts";
import { matchesError, record, records, required } from "./test-assertions.mts";
import { callApi } from "./router-contract.mts";

import { assertUniqueDictionaryEntityIds, normalizeDictionary, normalizeImportedDictionary } from "../lib/dictionary-model.mts";
import { createDictionaryConversionService } from "../lib/dictionary-conversion-service.mts";
import { migrateLegacyDictionary } from "../lib/legacy-dictionary-migration.mts";
import * as morphologyModel from "../lib/morphology-model.mts";
import * as ipaModel from "../lib/ipa-model.mts";
import { DEFAULT_TOOL_NAV_ORDER } from "../lib/dictionary-data-model.mts";
import * as tagModel from "../lib/tag-model.mts";
import * as entrySearchModel from "../lib/entry-search-model.mts";
import { compareEntriesInListOrder, rootModeGroups } from "./root-groups-reference.mts";
import { morphologyFormOverride, morphologyTableFixture, observePreparedSql } from "./sqlite-check-utils.mts";
import { parseGloss } from "../lib/gloss-model.mts";

const NO_PART_FILTER_VALUE = "__conlexicon_no_part__";
const CONTRACT_STAGES = {
  lifecycle: 1,
  entryCrud: 2,
  readApi: 3,
  modules: 4,
  all: 99,
};

async function assertRejectStatus(promise: Promise<unknown>, status: number, label: string) {
  try {
    await promise;
  } catch (reason) {
    const error = record(reason);
    assert.equal(error.status, status, label);
    return error;
  }
  assert.fail(`${label}: expected rejection with status ${status}`);
}

// A malformed replacement must leave the previous data intact, including
// the example links and the version used when creating a pending source.
async function checkEntryAndIpaWriteContract(repository: Repository) {
  const { id } = await repository.createDictionary(normalizeDictionary({
    id: "dict-write-contract",
    name: "Entry and IPA writes",
    settings: { ipa: { mappings: [{ from: "a", to: "ɑ" }] }, ipaKeyboard: ["ɑ"] },
    corpus: { items: [{ id: "sentence", content: "Original example" }] },
    entries: [{
      id: "owner",
      createdAt: "2021-06-07T08:09:10.000Z",
      lemma: "original", tags: ["original-tag"],
      definitions: [{ id: "sense", meaning: "Original meaning", examples: [{ itemId: "sentence" }] }],
      etymology: { sources: [{ entryId: "", text: "pending" }] },
    }],
  }));
  const base = `/api/dictionaries/${id}` as const;
  const request = <M extends string, P extends string>(method: M, path: P, body?: unknown) =>
    callApi(repository, method, `${base}${path}`, body);
  const owner = async () => required(await repository.getEntry(id, "owner"));
  const links = () => repository.getCorpusItemLinks(id, "sentence");
  const readBack = async () => ({
    snapshot: await repository.getDictionarySnapshot(id),
    workspace: (await request("GET", "")).body,
    entry: await owner(),
    links: await links(),
  });
  try {
    const before = await readBack();
    assert.equal(before.links.links.length, 1);
    assert.equal(required(before.workspace.settings.ipa).mappings.length, 1);
    const sourceBinding = {
      ownerEntryId: before.entry.id, sourcePosition: 0,
      expectedUpdatedAt: before.entry.updatedAt, expectedSources: before.entry.etymology.sources,
    };
    async function rejects(method: string, path: string, body: unknown, code: string, status = 400) {
      const label = `${method} ${path} ${JSON.stringify(body)}`;
      const error = await assertRejectStatus(request(method, path, body), status, label);
      assert.equal(error.code, code, label);
      assert.deepEqual(await readBack(), before, label);
    }

    const update = { id: "owner", patch: { pronunciation: "must not be committed" } };
    const generation = repository.querySessionGeneration(id);
    for (const tags of [[null], ["first", {}], [false], [1]]) {
      await rejects("PATCH", "/entries", {
        updates: [update, { id: "owner", patch: { tags } }], settings: { allowEmptyLemma: true },
      }, "entry_patch_tags_invalid");
    }
    for (const malformed of [null, [], { id: 1, patch: {} }, { id: " ", patch: {} }, { id: "owner" },
      { id: "owner", patch: null }, { id: "owner", patch: [] }]) {
      await rejects("PATCH", "/entries", { updates: [update, malformed] }, "invalid_entry_updates_payload");
    }
    for (const settings of [false, null, [], "omitted by mistake"]) {
      await rejects("PATCH", "/entries", { updates: [update], settings }, "invalid_entry_updates_payload");
    }
    assert.equal(repository.querySessionGeneration(id), generation, "malformed patches retain the previous query generation");

    const invalidEntry = "invalid_entry_payload";
    for (const fields of [
      { definitions: [null] }, { definitions: {} }, { definitions: null },
      { definitions: [{ meaning: "valid" }, "text"] }, { definitions: [[]] },
      { definitions: [{ id: 1 }] }, { definitions: [{ meaning: {} }] }, { definitions: [{ note: false }] },
      { definitions: [{ tags: ["first", {}] }] }, { definitions: [{ tags: "text" }] },
      { definitions: [{ examples: "text" }] }, { definitions: [{ examples: [null] }] },
      { definitions: [{ examples: [{ content: "new" }, {}] }] },
      { definitions: [{ examples: [{ itemId: " ", content: "must not create a new item" }] }] },
      { definitions: [{ examples: [{ itemId: 123 }] }] }, { definitions: [{ examples: [{ content: [] }] }] },
      { definitions: [{ examples: [{ content: " " }] }] },
      { definitions: [{ examples: [{ itemId: "sentence", content: {} }] }] },
      { lemma: {} }, { pronunciation: [] }, { notes: 42 }, { tags: [null] }, { tags: {} },
      { createdAt: 123 }, { updatedAt: false },
      { etymology: "text" }, { etymology: { description: {} } },
    ]) {
      await rejects("PUT", "/entries/owner", { lemma: "replacement", ...fields }, invalidEntry);
    }
    await rejects("PUT", "/entries/owner", { entry: null }, invalidEntry);
    await rejects("PUT", "/entries/owner", { entry: { definitions: [null] } }, invalidEntry);
    const broken = { lemma: "pending", tags: ["new tag"], definitions: [{ examples: [{ content: {} }] }] };
    await rejects("POST", "/entries", broken, invalidEntry);
    await rejects("POST", "/entries", { entry: broken }, invalidEntry);
    await rejects("POST", "/entries/create-source", { entry: broken, sourceBinding }, invalidEntry);
    await rejects("POST", "/entries", { ...broken, id: "client" }, "entry_id_not_allowed");
    await rejects("POST", "/entries/create-source", { entry: broken }, "invalid_source_binding");
    await rejects("POST", "/entries/create-source", { entry: { id: "" } }, "entry_id_not_allowed");
    // The binding object is required up front. Its fields are checked in the
    // transaction, after the entry and its example links have been validated.
    for (const [entry, code] of [
      [broken, invalidEntry],
      [{ morphologyMode: "invalid" }, "invalid_entry_morphology"],
      [{ etymology: { sources: ["text"] } }, "invalid_source_reference"],
      [{ definitions: [{ examples: [{ itemId: "missing" }] }] }, "corpus_item_not_found"],
    ] as const) await rejects("POST", "/entries/create-source", { entry, sourceBinding: {} }, code);
    for (const changes of [
      { ownerEntryId: 3 }, { expectedUpdatedAt: false }, { sourcePosition: -1 }, { sourcePosition: 0.5 },
      { expectedSources: {} }, { expectedSources: [null] }, { expectedSources: [{ entryId: "", text: 3 }] },
    ]) {
      await rejects("POST", "/entries/create-source", {
        entry: { lemma: "pending", tags: ["rollback"], definitions: [{ examples: [{ content: "rollback" }] }] },
        sourceBinding: { ...sourceBinding, ...changes },
      }, "invalid_source_binding");
    }
    await rejects("PUT", "/entries/owner", { etymology: { sources: ["old text"] } }, "invalid_source_reference");
    await rejects("PUT", "/entries/owner", { etymology: { sources: null } }, "invalid_source_reference");
    await rejects("PUT", "/entries/owner", { morphologyMode: "invalid" }, "invalid_entry_morphology");
    await rejects("PUT", "/entries/owner", {
      definitions: [{ examples: [{ itemId: "missing" }] }],
    }, "corpus_item_not_found");
    await rejects("POST", "/entries/create-source", {
      entry: { lemma: "pending" }, sourceBinding: { ...sourceBinding, expectedUpdatedAt: "stale" },
    }, "source_binding_conflict", 409);

    for (const body of [
      { mappings: [null] }, { mappings: null }, { mappings: "text" }, { ipa: [] },
      { ipa: { mappings: [{ from: "a", to: "a" }, []] }, ipaKeyboard: ["b"] },
      { ipa: null, ipaKeyboard: ["b"] }, { ipa: { mappings: [false] } },
      { mappings: [{ from: {} }] }, { mappings: [{ to: 0 }] },
      { mappings: [{ before: false }] }, { mappings: [{ after: [] }] },
      { syllable: "text" }, { syllable: { vowels: [null] } }, { syllable: { separator: [] } },
      { ipaKeyboard: [{}] }, { ipa: { mappings: [] }, ipaKeyboard: {} },
      { defaultStress: "3x" }, { unstressMonosyllables: "false" },
    ]) {
      await rejects("PUT", "/settings/ipa", body, "invalid_ipa_settings_payload");
    }

    const created = await request("POST", "/entries/create-source", { entry: { lemma: "pending" }, sourceBinding });
    assert.equal(created.statusCode, 201);
    assert.equal((await owner()).etymology.sources[0].entryId, created.body.entry.id);
    const saved = await request("PUT", "/entries/owner", { entry: {
      ...created.body.ownerEntry,
      id: "ignored-body-id",
      createdAt: "2026-01-01T00:00:00.000Z",
      definitions: [
        { meaning: "  ", note: "", examples: [] },
        { tags: [" kept ", "kept"] },
        { examples: [{ itemId: "sentence", content: "ignored" }, { itemId: "sentence" }, { content: " New example " }] },
      ],
    } });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.body.entry.id, "owner", "the PUT path selects the entry even with a different body ID");
    assert.equal(saved.body.entry.createdAt, before.entry.createdAt, "PUT keeps the original creation time");
    const definitions = (await owner()).definitions;
    assert.equal(definitions.length, 2);
    assert.deepEqual(definitions[0].tags, ["kept"]);
    assert.deepEqual(definitions[1].examples.map((example) => example.content), ["Original example", "New example"]);
    await request("PUT", "/entries/owner", { lemma: "cleared", definitions: [] });
    assert.deepEqual((await owner()).definitions, []);
    assert.equal((await owner()).createdAt, before.entry.createdAt, "a missing date must not reset creation time");
    assert.deepEqual((await links()).links, []);

    const ipa = await request("PUT", "/settings/ipa", {
      ipa: { mappings: [{ from: "x", to: "" }], syllable: { vowels: "a i", onsetClusters: ["pl,kl"] }, defaultStress: "+2" },
      ipaKeyboard: "ʃ ŋ",
    });
    assert.deepEqual(ipa.body.settings.ipa.mappings, [{ from: "x", to: "", before: "", after: "" }]);
    assert.deepEqual(ipa.body.settings.ipa.syllable.vowels, ["a", "i"]);
    assert.deepEqual(ipa.body.settings.ipa.syllable.onsetClusters, ["pl", "kl"]);
    assert.equal(ipa.body.settings.ipa.defaultStress, 2);
    const cleared = await request("PUT", "/settings/ipa", { mappings: [] });
    assert.deepEqual(cleared.body.settings.ipa.mappings, []);
    assert.deepEqual(cleared.body.settings.ipaKeyboard, ["ʃ", "ŋ"]);
  } finally {
    await repository.deleteDictionary(id);
  }
}

async function checkImportWriteContract(repository: Repository) {
  const { id } = await repository.createDictionary(normalizeDictionary({
    id: "dict-import-guard",
    name: "Original",
    docs: { markdown: "Original document" },
    settings: { ipa: { mappings: [{ from: "a", to: "ɑ" }] } },
    corpus: { items: [{ id: "sentence", content: "Keep this example" }] },
    entries: [{
      id: "original", lemma: "original",
      definitions: [{ id: "sense", meaning: "Keep this sense", examples: [{ itemId: "sentence" }] }],
    }],
  }));
  const active = await repository.createDictionary(normalizeDictionary({ id: "dict-import-active", name: "Active" }));
  const newId = "dict-import-new";
  const readBack = async () => ({
    state: await repository.readState(),
    dictionary: await repository.getDictionarySnapshot(id),
    links: await repository.getCorpusItemLinks(id, "sentence"),
  });
  const post = (body: unknown, query = "") => callApi(repository, "POST", query ? `/api/import?${query.slice(1)}` : "/api/import", body);
  try {
    const before = await readBack();
    assert.equal(before.state.activeDictionaryId, active.id);
    assert.equal(before.links.links.length, 1);
    async function rejects(payload: object, code = "invalid_import_payload", status = 400) {
      for (const overwrite of [false, true]) {
        const body = { id: overwrite ? id : newId, name: "Invalid", ...payload };
        const label = `import ${JSON.stringify(body)}`;
        const error = await assertRejectStatus(post(body, overwrite ? "?overwrite=true" : ""), status, label);
        assert.equal(error.code, code, label);
        assert.deepEqual(await readBack(), before, label);
      }
    }

    for (const [field, value] of Object.entries({
      name: 3, language: false, description: [], createdAt: {}, updatedAt: 12,
    })) await rejects({ [field]: value });
    for (const docs of ["plain text", null, [], { markdown: 42 }, { markdown: { text: "bad" } }]) {
      await rejects({ docs });
    }
    for (const color of [false, null, 0]) {
      await rejects({ tagRegistry: [{ tag: "sample", partOfSpeech: false, color }] }, "invalid_tag_registry");
    }
    await rejects({ dictionaries: {} });
    await rejects({ dictionaries: [{ id: newId, dictionaries: [{ id, entries: [null] }] }] });
    await rejects({ entries: [null] });
    await rejects({ entries: "text" });
    for (const entry of [
      { definitions: null, meaning: "legacy" },
      { definitions: [null] }, { definitions: [{ meaning: {} }] }, { definitions: [{ tags: [null] }] },
      { definitions: [{ notes: {} }] }, { definitions: [{ example: 3 }] },
      { definitions: [{ meaning: "valid" }, { examples: [null] }] },
      { definitions: [{ examples: [{ itemId: 3 }] }] },
      { definitions: [{ example: "legacy", examples: {} }] },
      { meaning: {} }, { example: [] }, { partOfSpeech: {} }, { roots: {} },
    ]) await rejects({ entries: [entry] });
    for (const ipa of [
      { mappings: [null] }, { mappings: [{ from: "a", to: {} }] }, { mappings: "text" },
      { stressMappings: [null] }, { stressMappings: [{ from: "a", to: {} }] },
      { stressMappings: {} }, { syllable: { vowels: ["a", null] } },
    ]) await rejects({ settings: { ipa } });
    await rejects({ settings: { ipaKeyboard: [{}] } });
    await rejects({ morphology: { tables: [{ rows: 4097, cols: 1 }] } }, "invalid_morphology_shape");
    await rejects({ morphology: { templateGroups: [{ tables: [{ rowCount: 1, columnCount: 4097 }] }] } },
      "invalid_morphology_shape");
    await rejects({ corpus: { items: [null] } });
    await rejects({ corpus: { items: [{ content: {} }] } });
    await rejects({ corpus: { blocks: [{ layers: [null] }] } });
    await rejects({ corpus: { units: [{ text: {} }] } });
    await rejects({ corpus: { blocks: [{ unitIds: "unit" }] } });
    await rejects({ corpus: { blocks: [{ layers: [{ unitIds: [["unit"]] }] }] } });
    for (const unitIds of [[], ["unit"]]) {
      await rejects({ corpus: {
        blocks: [{ unitIds }], units: [{ id: "unit", content: "first" }, { id: " unit ", content: "second" }],
      } }, "duplicate_entity_ids", 409);
    }
    await rejects({ entries: [{ etymology: { sources: [null], source: "legacy" } }] }, "invalid_source_reference");
    await rejects({ entries: [{ etymology: { sources: "text" } }] }, "invalid_source_reference");
    await rejects({ entries: [{ definitions: [{ examples: [{ itemId: "missing" }] }] }] }, "invalid_example_reference");
    await rejects({ entries: [{ definitions: [{ examples: [{ content: "editor draft" }] }] }] }, "invalid_example_reference");
    await rejects({ entries: [{ id: "same" }, { id: "same" }] }, "duplicate_entity_ids", 409);

    // An array must never identify the existing dictionary, even when
    // JavaScript could turn it into the exact same string.
    await rejects({ id: [id] }, "invalid_dictionary_id");
    const recovered = await post({ id: [id], name: "Recovered", docs: { markdown: "Recovered text" } },
      "?regenerateId=true&overwrite=true");
    assert.equal(recovered.statusCode, 200);
    const recoveredId = recovered.body.activeDictionaryId;
    assert.notEqual(recoveredId, id);
    assert.equal((await repository.getDictionarySnapshot(recoveredId)).docs.markdown, "Recovered text");
    assert.deepEqual(await repository.getDictionarySnapshot(id), before.dictionary);
    await repository.deleteDictionary(recoveredId);

    // Only the chosen legacy dictionary is imported. Both generations of
    // example fields can occur in the same definition.
    const legacy = {
      id: newId, name: "Legacy",
      settings: { ipa: { stressMappings: [{ id: "obsolete", from: "a", to: "ɑ" }], syllable: { vowels: "aə̃" } } },
      entries: [
        { id: "root", lemma: "root", meaning: "root sense", example: "first" },
        { id: "leaf", lemma: "leaf", etymology: { sources: ["root"] }, definitions: [
          { notes: "legacy note", examples: [{ itemId: "existing" }], example: "second" },
          { tags: ["standalone"] }, { meaning: "", examples: [] },
        ] },
      ],
      corpus: { items: [{ id: "existing", content: "existing" }] },
    };
    const result = await post({ dictionaries: [{ entries: [null] }, legacy], activeDictionaryId: newId }, "?profile=portable-json");
    assert.equal(result.statusCode, 200);
    const leaf = await repository.getEntry(newId, "leaf");
    assert.ok(leaf);
    assert.equal(leaf.etymology.sources[0].entryId, "root");
    assert.equal(leaf.definitions.length, 2);
    assert.equal(leaf.definitions[0].note, "legacy note");
    assert.deepEqual(leaf.definitions[0].examples.map((item) => item.content), ["existing", "second"]);
    assert.deepEqual(leaf.definitions[1].tags, ["standalone"]);
    const imported = await repository.getDictionarySnapshot(newId);
    assert.equal(required(imported.settings.ipa).mappings[0].to, "ˈɑ");
    assert.deepEqual(required(imported.settings.ipa).syllable.vowels, ["a", "ə̃"]);
    assert.equal(imported.corpus.items.length, 3);
    assert.equal((await post({ id: newId, entries: [], settings: { ipa: { mappings: [] } } }, "?overwrite=true")).statusCode, 200);
    const cleared = await repository.getDictionarySnapshot(newId);
    assert.deepEqual(cleared.entries, []);
    assert.deepEqual(required(cleared.settings.ipa).mappings, []);
    await repository.deleteDictionary(newId);

    const units = [
      { text: "First" }, { id: "", content: "Second" }, { id: "  ", text: "Third" }, { id: "unit", content: "Bound" },
    ];
    const blocks = [{ title: "Known", unitIds: ["", "unit", "unit"] }];
    await post({ id: newId, corpus: { units, blocks } });
    const retained = (await repository.exportDictionary(newId)).corpus.items;
    assert.deepEqual(retained.map(item => [item.content, item.group]), [
      ["Bound", "Known"], ["First", ""], ["Second", ""], ["Third", ""],
    ]);
    assert.equal(retained[0].id, "unit");
    assert.equal(new Set(retained.map(item => item.id)).size, 4);
    await repository.deleteDictionary(newId);

    // Without an active ID, a later ID-less dictionary is not a match.
    const first = { id: newId, name: "First", docs: { markdown: "# First" } };
    const selected = await post({ dictionaries: [first, { name: "Second", entries: [null] }] });
    assert.equal(selected.body.activeDictionaryId, newId);
    assert.equal((await repository.getDictionarySnapshot(newId)).docs.markdown, "# First");
    await repository.deleteDictionary(newId);
  } finally {
    await repository.deleteDictionary(active.id);
    await repository.deleteDictionary(id);
  }
}

async function checkWorkspaceAndEntryBatchContract(repository: Repository) {
  const ipaSettings = { mappings: [{ from: "a", to: "ɑ" }] };
  const dictionary = await repository.createDictionary(normalizeDictionary({
    id: "dict-entry-batch-contract",
    name: "Entry Batch Contract",
    settings: { ipa: ipaSettings },
    docs: { markdown: "# Docs" },
    entries: [
      { id: "entry-batch-missing", lemma: "bata", tags: ["root", "x", "n"] },
      { id: "entry-batch-present", lemma: "taba", pronunciation: "/kept/", tags: ["n", "root"] },
      { id: "entry-batch-spaces", lemma: "bat", pronunciation: "\t\u3000\u00a0", tags: ["n"] },
      { id: "entry-batch-blank", lemma: " \t\u3000\u00a0", tags: ["x"] },
    ],
  }));
  const dictionaryPath = `/api/dictionaries/${encodeURIComponent(dictionary.id)}` as const;

  // The app's workspace read carries every module and the counts, but no entries.
  const workspace = (await callApi(repository, "GET", dictionaryPath)).body;
  assert.equal(Object.hasOwn(workspace, "entries"), false);
  assert.equal(workspace.docs.markdown, "# Docs");
  assert.deepEqual(
    workspace.tagRegistry.map((row) => row.tag),
    ["root", "x", "n"],
    "the workspace carries the registry in rank order",
  );
  assert.ok(workspace.morphology);
  assert.deepEqual(workspace.summary, { entryCount: 4, rootCount: 4 });

  const batch = (body: unknown) => callApi(repository, "POST", `${dictionaryPath}/entries/batch`, body);
  const entry = async (entryId: string) => (await callApi(repository, "GET", `${dictionaryPath}/entries/${entryId}`)).body;

  const before = await repository.exportDictionary(dictionary.id);
  for (const [mode, targetCount] of [["missing", 2], ["all", 3]]) {
    const preview = await batch({ operation: "generateIpa", mode, dryRun: true });
    assert.deepEqual(preview.body, { operation: "generateIpa", targetCount, dryRun: true });
  }
  assert.deepEqual(await repository.exportDictionary(dictionary.id), before, "neither preview writes entries or timestamps");

  let result = await batch({ operation: "generateIpa", mode: "missing" });
  assert.equal(result.body.targetCount, 2);
  assert.ok("summary" in result.body);
  assert.deepEqual(result.body.summary, { entryCount: 4, rootCount: 4 });
  assert.equal((await entry("entry-batch-spaces")).pronunciation, ipaModel.generateIpaFromLemma("bat", ipaSettings));
  assert.equal((await entry("entry-batch-missing")).pronunciation, ipaModel.generateIpaFromLemma("bata", ipaSettings));
  assert.equal((await entry("entry-batch-present")).pronunciation, "/kept/");
  result = await batch({ operation: "generateIpa", mode: "missing" });
  assert.deepEqual(result.body, { operation: "generateIpa", targetCount: 0, dryRun: false });

  result = await batch({ operation: "generateIpa", mode: "all" });
  assert.equal(result.body.targetCount, 3);
  assert.equal((await entry("entry-batch-present")).pronunciation, ipaModel.generateIpaFromLemma("taba", ipaSettings));

  for (const body of [{}, { operation: "generateIpa" }, { operation: "generateIpa", mode: "some" }, { operation: "generateIpa", mode: "all", dryRun: "yes" }]) {
    const error = await assertRejectStatus(batch(body), 400, `invalid batch ${JSON.stringify(body)}`);
    assert.equal(error.code, "invalid_entry_batch_payload");
  }
  await repository.deleteDictionary(dictionary.id);
}

async function checkEntityIdSaveScopeInvariants(repository: Repository) {
  const dictionary = await repository.createDictionary(normalizeDictionary({
    id: "dict-corpus-id-collision-contract",
    name: "Corpus ID Collision Contract",
    entries: [
      {
        id: "entry-corpus-contract",
        lemma: "corpus contract",
        definitions: [{ id: "def-corpus-contract", meaning: "contract" }],
      },
    ],
    corpus: {
      items: [{ id: "corpus-unit-contract", content: "corpus unit" }],
    },
    morphology: {
      slots: [{
        id: "mslot-contract",
        tables: [morphologyTableFixture("mtable-contract", { title: "Contract table" })],
      }],
    },
  }));

  try {
    const entryPath = (entryId: string) => `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/${encodeURIComponent(entryId)}`;
    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries`, {
        id: "client-chosen-entry-id",
        lemma: "client id",
      }),
      400,
      "entry creation rejects client-chosen ids",
    );
    await assertRejectStatus(
      callApi(repository, "PUT", entryPath("corpus-unit-contract"), { lemma: "update-only route" }),
      404,
      "entry PUT updates existing entries only and cannot create client-chosen ids",
    );
    assert.equal(await repository.getEntry(dictionary.id, "corpus-unit-contract"), null);
    const createCollision = await assertRejectStatus(
      repository.saveEntry(dictionary.id, {
        id: "entry-corpus-contract",
        lemma: "must not overwrite",
        definitions: [],
      }, { createOnly: true }),
      409,
      "create-only entry save rejects an existing entry id",
    );
    assert.deepEqual(record(createCollision.details).duplicates, [{ id: "entry-corpus-contract", types: ["entry"] }]);
    assert.equal(required(await repository.getEntry(dictionary.id, "entry-corpus-contract")).lemma, "corpus contract");

    const other = (await repository.saveEntry(dictionary.id, {
      lemma: "other entry",
      definitions: [{ meaning: "own definition" }],
    }, { createOnly: true })).entry;
    await assert.rejects(
      repository.saveEntry(dictionary.id, {
        ...other,
        lemma: "must roll back",
        definitions: [{ id: "def-corpus-contract", meaning: "steals another entry's definition id" }],
      }),
      "definition id owned by another entry fails on the primary key",
    );
    assert.deepEqual(await repository.getEntry(dictionary.id, other.id), other, "failed entry save rolls back as a whole");
    assert.equal(
      required(await repository.getEntry(dictionary.id, "entry-corpus-contract")).definitions[0].meaning,
      "contract",
      "the definition owner is unchanged",
    );

    const createdItem = (await repository.createCorpusItem(dictionary.id, {
      name: "",
      group: "",
      content: "created",
    })).item;
    assert.match(createdItem.id, /^corpus-item-/, "the server generates corpus item IDs");
    const missingExample = await assertRejectStatus(
      repository.saveEntry(dictionary.id, {
        id: "entry-corpus-contract",
        lemma: "corpus contract",
        definitions: [{ id: "def-corpus-contract", meaning: "contract", examples: [{ itemId: "corpus-item-missing" }] }],
      }, { requireExisting: true }),
      400,
      "examples must point at existing corpus items",
    );
    assert.equal(missingExample.code, "corpus_item_not_found");
    const morphologyBefore = (await repository.getDictionarySnapshot(dictionary.id)).morphology;
    const duplicateTables = await assertRejectStatus(
      repository.saveMorphology(dictionary.id, {
        slots: [{
          ...morphologyBefore.slots[0],
          tables: [
            morphologyBefore.slots[0].tables[0],
            { ...morphologyTableFixture("another-table", { title: "Same id" }), id: "mtable-contract" },
          ],
        }],
      }),
      409,
      "morphology save rejects duplicate table ids inside the submission",
    );
    assert.equal(duplicateTables.code, "duplicate_entity_ids_scoped");
    assert.deepEqual((await repository.getDictionarySnapshot(dictionary.id)).morphology, morphologyBefore);
    const unchangedMorphology = await repository.saveMorphology(dictionary.id, dictionary.morphology);
    assert.equal(unchangedMorphology.morphology.slots[0].id, "mslot-contract");
  } finally {
    try {
      await repository.deleteDictionary(dictionary.id);
    } catch (error) {
      if (record(error).status !== 404) {
        throw error;
      }
    }
  }
}

async function checkAnalysisQueryContract(repository: Repository) {
  const dictionary = await repository.createDictionary(normalizeDictionary({
    id: "dict-analysis-query-contract",
    name: "Analysis Query Contract",
    tagRegistry: [
      { tag: "n", partOfSpeech: true, displayLabel: "Noun" },
      { tag: "v", partOfSpeech: true, displayLabel: "Verb" },
    ],
    corpus: { items: [{ id: "corpus-analysis-alpha", content: "alpha example" }] },
    entries: [
      {
        id: "entry-analysis-alpha",
        lemma: "alpha",
        pronunciation: "a",
        tags: ["n", "root"],
        definitions: [{ id: "def-analysis-alpha", meaning: "first", examples: [{ itemId: "corpus-analysis-alpha" }] }],
        notes: "note",
        etymology: { sources: [{ entryId: "entry-analysis-beta", text: "beta" }, { entryId: "entry-analysis-gamma", text: "gamma" }] },
        createdAt: "2026-07-01T08:00:00.000Z",
        updatedAt: "2026-07-01T09:00:00.000Z",
      },
      {
        id: "entry-analysis-beta",
        lemma: "beta",
        tags: ["v"],
        definitions: [{ id: "def-analysis-beta", meaning: "second" }],
        createdAt: "2026-07-02T08:00:00.000Z",
        updatedAt: "2026-07-02T09:00:00.000Z",
      },
      {
        id: "entry-analysis-gamma",
        lemma: "gamma",
        tags: [],
        createdAt: "2026-07-02T10:00:00.000Z",
        updatedAt: "2026-07-03T09:00:00.000Z",
      },
      {
        id: "entry-analysis-delta",
        lemma: "delta",
        tags: ["n"],
        createdAt: "2026-07-03T08:00:00.000Z",
        updatedAt: "2026-07-04T09:00:00.000Z",
      },
    ],
  }));
  try {
    const topologyBuildsBefore = repository.rootTopologyCache.stats().builds;
    const request = {
      widgets: [
        { id: "entries", type: "entryCount" },
        { id: "lexicon", type: "lexiconSummary" },
        { id: "coverage", type: "coverageBreakdown" },
        { id: "orthography", type: "orthographyDistribution" },
        { id: "parts", type: "partDistribution", limit: 8 },
        { id: "tags", type: "tagFrequency" },
        { id: "activity", type: "activityPreview", limit: 2 },
        { id: "activityAll", type: "activityDistribution" },
        { id: "families", type: "rootFamilyRanking" },
      ],
    } as const satisfies AnalysisQuery;
    const result = await callApi(
      repository,
      "POST",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/analysis/query`,
      request,
    );
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.dictionaryId, dictionary.id);
    assert.deepEqual(result.body.diagnostics.computedTasks, [
      "entryStats",
      "orthographyStats",
      "partStats",
      "tagStats",
      "activityStats",
      "rootTopology",
    ]);
    assert.equal(result.body.widgets.entries.value, 4);
    assert.equal(result.body.widgets.lexicon.entryCount, 4);
    assert.equal(result.body.widgets.lexicon.rootEntryCount, 3);
    assert.equal(result.body.widgets.lexicon.derivedEntryCount, 1);
    assert.equal(result.body.widgets.lexicon.multiSourceEntryCount, 1);
    assert.ok(result.body.widgets.lexicon.rootAction);
    assert.equal(result.body.widgets.lexicon.rootAction.resultCount, 3);
    assert.deepEqual(result.body.widgets.lexicon.rootAction.filter, {
      presence: [{ field: "source", present: false }],
    });
    assert.deepEqual(required(result.body.widgets.lexicon.multiSourceAction).filter, { sourceCount: { min: 2 } });
    // beta and gamma are sources of alpha, so only delta is an isolated root.
    assert.equal(result.body.widgets.lexicon.isolatedRootEntryCount, 1);
    const isolatedRootAction = required(result.body.widgets.lexicon.isolatedRootAction);
    assert.equal(isolatedRootAction.resultCount, 1);
    const isolatedRoots = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries?filter=${encodeURIComponent(JSON.stringify(isolatedRootAction.filter))}`,
    );
    assert.deepEqual(isolatedRoots.body.items.map((entry) => entry.id), ["entry-analysis-delta"]);
    const withDerived = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries?filter=${encodeURIComponent(JSON.stringify({ presence: [{ field: "derivedEntries", present: true }] }))}&sort=lemmaAsc`,
    );
    assert.deepEqual(withDerived.body.items.map((entry) => entry.id), ["entry-analysis-beta", "entry-analysis-gamma"]);

    const coverage = Object.fromEntries(result.body.widgets.coverage.rows.map((row) => [row.field, row]));
    assert.equal(result.body.widgets.coverage.entryTotal, 4);
    assert.deepEqual(result.body.widgets.coverage.rows.map((row) => row.field), [
      "definition",
      "example",
      "entryNote",
      "ipa",
    ]);
    assert.equal(coverage.definition.coveredEntryCount, 2);
    assert.equal(coverage.definition.itemCount, 2);
    assert.equal(coverage.example.coveredEntryCount, 1);
    assert.equal(coverage.entryNote.coveredEntryCount, 1);
    assert.equal(coverage.ipa.coveredEntryCount, 1);
    assert.equal(coverage.ipa.missingEntryCount, 3);
    assert.ok(coverage.ipa.action && coverage.ipa.missingAction);
    assert.equal(coverage.ipa.action.resultCount, 1);
    assert.equal(coverage.ipa.missingAction.resultCount, 3);
    assert.deepEqual(coverage.ipa.missingAction.filter, { presence: [{ field: "ipa", present: false }] });

    const orthography = result.body.widgets.orthography;
    assert.equal(orthography.lemmaEntryCount, 4);
    assert.deepEqual(
      orthography.wordLengths.map((row) => [row.value, row.entryCount]),
      [["4", 1], ["5", 3]],
    );
    const letterA = required(orthography.characters.find((row) => row.value === "a"));
    assert.equal(letterA.occurrenceCount, 6);
    assert.equal(letterA.entryCount, 4);
    const taBigram = orthography.bigrams.find((row) => row.value === "ta");
    assert.ok(taBigram?.action);
    assert.equal(taBigram.occurrenceCount, 2);
    assert.equal(taBigram.entryCount, 2);
    assert.deepEqual(taBigram.action.filter, {
      orthography: { category: "bigram", value: "ta" },
    });

    const orthographyFilterResult = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries?filter=${encodeURIComponent(JSON.stringify(taBigram.action.filter))}`,
    );
    assert.equal(orthographyFilterResult.statusCode, 200);
    assert.equal(orthographyFilterResult.body.pageInfo.total, 2);
    assert.deepEqual(orthographyFilterResult.body.items.map((entry) => entry.lemma), ["beta", "delta"]);

    const parts = Object.fromEntries(result.body.widgets.parts.rows.map((row) => [row.part, row]));
    assert.equal(parts.n.entryCount, 2);
    assert.equal(parts.v.entryCount, 1);
    assert.equal(parts[NO_PART_FILTER_VALUE].entryCount, 1);
    assert.deepEqual(required(parts.n.action).filter, { part: "n" });
    assert.equal(result.body.widgets.parts.partTypeCount, 2);
    assert.equal(result.body.widgets.parts.noPartOfSpeechCount, 1);
    assert.deepEqual(required(result.body.widgets.parts.noPartAction).filter, { part: NO_PART_FILTER_VALUE });

    assert.deepEqual(result.body.widgets.tags.rows.map((row) => row.tag), ["root"]);
    assert.equal(result.body.widgets.tags.rows[0].entryCount, 1);
    assert.deepEqual(required(result.body.widgets.tags.rows[0].action).filter, {
      tags: { values: ["root"], mode: "any" },
    });
    assert.equal(result.body.widgets.tags.tagTypeCount, 1);

    assert.deepEqual(result.body.widgets.activity.created.map((row) => row.day), ["2026-07-02", "2026-07-03"]);
    assert.deepEqual(Object.keys(result.body.widgets.activity).sort(), ["created", "type", "updated"]);
    assert.deepEqual(required(result.body.widgets.activity.updated[0].action).filter, {
      activityDays: [{ field: "updated", day: "2026-07-03" }],
    });
    assert.deepEqual(
      result.body.widgets.activityAll.created.map((row) => row.day),
      ["2026-07-01", "2026-07-02", "2026-07-03"],
    );
    assert.deepEqual(
      result.body.widgets.activityAll.updated.map((row) => row.day),
      ["2026-07-01", "2026-07-02", "2026-07-03", "2026-07-04"],
    );
    assert.equal(result.body.widgets.activityAll.type, "activityDistribution");
    assert.equal(result.body.widgets.families.familyCount, 2);
    assert.deepEqual(result.body.widgets.families.rows, [
      {
        rootId: "entry-analysis-beta",
        lemma: "beta",
        derivedEntryCount: 1,
        action: { type: "entry", entryId: "entry-analysis-beta" },
      },
      {
        rootId: "entry-analysis-gamma",
        lemma: "gamma",
        derivedEntryCount: 1,
        action: { type: "entry", entryId: "entry-analysis-gamma" },
      },
    ]);
    assert.equal(Object.hasOwn(result.body.widgets.families.rows[0], "derivedIds"), false);
    assert.equal(repository.rootTopologyCache.stats().builds, topologyBuildsBefore + 1);
    await repository.queryRootGroups(dictionary.id, { limit: 10 });
    assert.equal(
      repository.rootTopologyCache.stats().builds,
      topologyBuildsBefore + 1,
      "analysis and root-group queries should share one stable topology",
    );

    const withoutActions = await callApi(
      repository,
      "POST",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/analysis/query`,
      {
        widgets: [
          { id: "lexicon", type: "lexiconSummary" },
          { id: "coverage", type: "coverageBreakdown" },
          { id: "activity", type: "activityPreview" },
          { id: "families", type: "rootFamilyRanking" },
        ],
        options: { includeActions: false },
      },
    );
    assert.equal(withoutActions.statusCode, 200);
    assert.deepEqual(withoutActions.body.diagnostics.computedTasks, ["entryStats", "activityStats", "rootTopology"]);
    assert.equal(withoutActions.body.widgets.lexicon.rootAction, undefined);
    assert.equal(withoutActions.body.widgets.coverage.rows[0].action, undefined);
    assert.equal(withoutActions.body.widgets.activity.created[0].action, undefined);
    assert.equal(withoutActions.body.widgets.activity.updated[0].action, undefined);
    assert.equal(withoutActions.body.widgets.families.rows[0].action, undefined);

    const firstGeneration = result.body.generation;
    const firstCacheKey = result.body.cacheKey;
    await repository.saveEntry(dictionary.id, {
      ...(await repository.getEntry(dictionary.id, "entry-analysis-beta")),
      notes: "updated note",
    });
    const refreshed = await callApi(
      repository,
      "POST",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/analysis/query`,
      request,
    );
    assert.equal(refreshed.body.generation, firstGeneration + 1);
    assert.notEqual(refreshed.body.cacheKey, firstCacheKey);
    assert.equal(
      required(refreshed.body.widgets.coverage.rows.find((row) => row.field === "entryNote")).coveredEntryCount,
      2,
    );
    assert.equal(
      repository.rootTopologyCache.stats().builds,
      topologyBuildsBefore + 1,
      "non-relation edits should preserve the root-family topology",
    );

    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/analysis/query`, {
        widgets: [{ id: "unsupported", type: "notAWidget" }],
      }),
      400,
      "unsupported analysis widget",
    );
    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/analysis/query`, {
        widgets: [
          { id: "duplicate", type: "entryCount" },
          { id: "duplicate", type: "coverageBreakdown" },
        ],
      }),
      400,
      "duplicate analysis widget id",
    );
    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/analysis/query`, {
        widgets: [{ id: "activity", type: "activityPreview", limit: 51 }],
      }),
      400,
      "invalid analysis widget limit",
    );
    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/analysis/query`, {
        widgets: [{ id: "activity", type: "activityDistribution", limit: 5 }],
      }),
      400,
      "invalid analysis widget limit",
    );
    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/analysis/query`, {
        widgets: [{ id: "families", type: "rootFamilyRanking", limit: 12 }],
      }),
      400,
      "root-family ranking does not accept a limit",
    );
  } finally {
    await repository.deleteDictionary(dictionary.id);
  }
}

async function checkAnalysisFilters(repository: Repository) {
  const links = ["line-a", "line-b", "line-c"].map(itemId => ({ itemId }));
  const blank = (id: string, value: string) => ({ id, lemma: id, pronunciation: value, notes: value,
    definitions: [{ id: "def-" + id, meaning: value, tags: ["keep"] }] });
  const dictionary = await repository.createDictionary({
    id: "dict-report-filters", name: "Report filters",
    corpus: { items: links.map(({ itemId }) => ({ id: itemId, content: itemId })) },
    entries: [
      {
        id: "alpha", lemma: "alpha", pronunciation: "a", notes: "note",
        definitions: [
          { id: "def-a", meaning: "first", examples: links },
          { id: "def-b", meaning: "second", examples: [links[0]] },
        ],
        createdAt: "2026-07-02T00:30:00+02:00", updatedAt: "2026-07-02T02:00:00.000Z",
      },
      {
        ...blank("beta", "   "),
        createdAt: "2026-07-02T02:00:00.000Z", updatedAt: "2026-07-02T23:30:00-03:00",
      },
      {
        ...blank("gamma", "\t\n\u00a0\u3000"),
        createdAt: "2026-07-01T22:15:00-05:00", updatedAt: "2026-07-03T00:30:00+02:00",
      },
    ],
  });
  const { id } = dictionary;
  try {
    const { widgets } = await repository.queryAnalysis(id, { widgets: [
      { id: "coverage", type: "coverageBreakdown" },
      { id: "activity", type: "activityDistribution" },
    ] });
    const checkAction = async (action: FilterAction | undefined, expected: string[]) => {
      assert.ok(action);
      assert.equal(action.resultCount, expected.length, JSON.stringify(action.filter));
      await assertStructuredEntryFilter(repository, id, action.filter, expected);
    };
    assert.equal(widgets.coverage.type, "coverageBreakdown");
    assert.equal(widgets.activity.type, "activityDistribution");
    const byField = Object.fromEntries(widgets.coverage.rows.map(row => [row.field, row]));
    assert.equal(byField.example.itemCount, 4, "count each example link, including a sentence used in two definitions");
    assert.equal(byField.definition.itemCount, 2);
    for (const row of widgets.coverage.rows) {
      assert.equal(row.coveredEntryCount, 1, row.field);
      assert.equal(row.missingEntryCount, 2, row.field);
      await checkAction(row.action, ["alpha"]);
      await checkAction(row.missingAction, ["beta", "gamma"]);
    }
    assert.deepEqual(required(await repository.getEntry(id, "gamma")).definitions[0].tags, ["keep"]);
    const { created, updated } = widgets.activity;
    assert.deepEqual(created.map(row => row.day), ["2026-07-01", "2026-07-02"]);
    assert.deepEqual(updated.map(row => row.day), ["2026-07-02", "2026-07-03"]);
    await checkAction(created[0].action, ["alpha"]);
    await checkAction(created[1].action, ["beta", "gamma"]);
    await checkAction(updated[0].action, ["alpha", "gamma"]);
    await checkAction(updated[1].action, ["beta"]);
  } finally {
    await repository.deleteDictionary(id);
  }
}

async function checkTagSetAnalysisContract(repository: Repository) {
  const dictionary = await repository.createDictionary(normalizeDictionary({
    id: "dict-tag-set-analysis-contract",
    name: "Tag Set Analysis Contract",
    tagRegistry: [
      { tag: "n", partOfSpeech: true, displayLabel: "Noun" },
      { tag: "v", partOfSpeech: true },
      { tag: "topic", partOfSpeech: false, displayLabel: "Shared" },
      { tag: "alias", partOfSpeech: false, displayLabel: "Shared" },
      { tag: "extra", partOfSpeech: false },
    ],
    entries: [
      { id: "tag-set-a", lemma: "a", tags: ["n", "topic"] },
      { id: "tag-set-b", lemma: "b", tags: ["topic", "n"] },
      { id: "tag-set-c", lemma: "c", tags: ["n", "topic", "extra"] },
      { id: "tag-set-d", lemma: "d", tags: ["n", "alias"] },
      { id: "tag-set-e", lemma: "e", tags: ["v"] },
      { id: "tag-set-f", lemma: "f", tags: ["v", "extra"] },
      { id: "tag-set-g", lemma: "g", tags: [] },
    ],
  }));
  try {
    const registry = await repository.getTagRegistry(dictionary.id);
    assert.equal(Number.isSafeInteger(registry.generation), true);
    assert.deepEqual(
      registry.tags.map((row) => [row.tag, row.entryCount, row.partOfSpeech, row.displayAmbiguous]),
      [
        ["n", 4, true, false],
        ["v", 2, true, false],
        ["topic", 3, false, true],
        ["alias", 1, false, true],
        ["extra", 2, false, false],
      ],
    );

    const distributions = await repository.queryAnalysis(dictionary.id, {
      widgets: [
        { id: "parts", type: "partDistribution" },
        { id: "tags", type: "tagFrequency" },
      ],
    });
    assert.deepEqual(distributions.diagnostics.computedTasks, ["partStats", "tagStats"]);
    assert.equal(distributions.widgets.tags.type, "tagFrequency");
    assert.deepEqual(
      Object.keys(distributions.widgets.tags.rows[0]).sort(),
      ["action", "entryCount", "tag"],
      "rows carry raw tags; the app looks up how to show them",
    );

    const response = await repository.queryAnalysis(dictionary.id, {
      widgets: [{ id: "sets", type: "tagSetDistribution" }],
    });
    assert.deepEqual(response.diagnostics.computedTasks, ["tagSetStats"]);
    const widget = response.widgets.sets;
    assert.equal(widget.type, "tagSetDistribution");
    assert.equal(widget.tagSetCount, 5);
    assert.equal(widget.taggedEntryCount, 6);
    assert.equal(widget.untaggedEntryCount, 1);
    assert.equal(widget.multiTagEntryCount, 5);
    assert.equal(widget.rows.length, 5);
    assert.ok(
      widget.rows.some((row) => row.tags.length === 1 && row.tags[0] === "v"),
      "single-tag entries should form a tag set",
    );

    const topicSet = widget.rows.find((row) => (
      [...row.tags].sort().join(",") === "n,topic"
    ));
    assert.ok(topicSet?.action);
    assert.equal(topicSet.entryCount, 2, "tag order should not change set identity");
    assert.deepEqual(topicSet.tags, ["n", "topic"]);
    assert.equal(topicSet.action.resultCount, 2);
    assert.deepEqual(topicSet.action.filter, {
      tags: { values: ["n", "topic"], mode: "exact" },
    });
    assert.ok(
      widget.rows.some((row) => row.tags.includes("alias")),
      "raw tags with the same display label must remain distinct",
    );
    assert.ok(widget.untaggedAction && widget.taggedAction && widget.multiTagAction);
    assert.equal(widget.untaggedAction.resultCount, 1);
    assert.equal(widget.taggedAction.resultCount, 6);
    assert.deepEqual(widget.taggedAction.filter, {
      presence: [{ field: "tag", present: true }],
    });
    assert.deepEqual(widget.untaggedAction.filter, {
      presence: [{ field: "tag", present: false }],
    });
    assert.equal(widget.multiTagAction.resultCount, 5);
    assert.deepEqual(widget.multiTagAction.filter, { tagCount: { min: 2 } });
    const taggedMatches = await repository.queryEntries(dictionary.id, {
      filter: widget.taggedAction.filter,
    });
    assert.equal(taggedMatches.pageInfo.total, 6);
    const untaggedMatches = await repository.queryEntries(dictionary.id, {
      filter: widget.untaggedAction.filter,
    });
    assert.deepEqual(untaggedMatches.items.map((entry) => entry.id), ["tag-set-g"]);
    const multiTagMatches = await repository.queryEntries(dictionary.id, {
      filter: widget.multiTagAction.filter,
    });
    assert.equal(multiTagMatches.pageInfo.total, 5);

    const allMatches = await repository.queryEntries(dictionary.id, {
      filter: { tags: { values: ["n", "topic"], mode: "all" } },
    });
    const exactMatches = await repository.queryEntries(dictionary.id, {
      filter: { tags: { values: ["topic", "n"], mode: "exact" } },
    });
    assert.equal(allMatches.pageInfo.total, 3);
    assert.equal(exactMatches.pageInfo.total, 2, "exact tag sets must exclude supersets");

    const allSingleTagMatches = await repository.queryEntries(dictionary.id, {
      filter: { tags: { values: ["v"], mode: "all" } },
    });
    const exactSingleTagMatches = await repository.queryEntries(dictionary.id, {
      filter: { tags: { values: ["v"], mode: "exact" } },
    });
    assert.equal(allSingleTagMatches.pageInfo.total, 2);
    assert.equal(exactSingleTagMatches.pageInfo.total, 1, "exact single-tag filters must exclude tagged supersets");

    const limited = await repository.queryAnalysis(dictionary.id, {
      widgets: [{ id: "sets", type: "tagSetDistribution", limit: 1 }],
      options: { includeActions: false },
    });
    assert.equal(limited.widgets.sets.type, "tagSetDistribution");
    assert.equal(limited.widgets.sets.tagSetCount, 5);
    assert.equal(limited.widgets.sets.taggedEntryCount, 6);
    assert.equal(limited.widgets.sets.untaggedEntryCount, 1);
    assert.equal(limited.widgets.sets.rows.length, 1);
    assert.equal(limited.widgets.sets.rows[0].action, undefined);
    assert.equal(limited.widgets.sets.taggedAction, undefined);
    assert.equal(limited.widgets.sets.untaggedAction, undefined);
    assert.equal(limited.widgets.sets.multiTagAction, undefined);

    const aliasEntry = await repository.getEntry(dictionary.id, "tag-set-d");
    await repository.saveEntry(dictionary.id, { ...aliasEntry, tags: ["n", "new-tag"] });
    const refreshed = await repository.getTagRegistry(dictionary.id);
    assert.equal(refreshed.generation, registry.generation + 1);
    const refreshedRow = (tag: string) => required(refreshed.tags.find((row) => row.tag === tag));
    assert.equal(refreshedRow("alias").entryCount, 0, "an unused tag stays registered");
    assert.equal(refreshedRow("topic").displayAmbiguous, true, "unused rows still count toward ambiguity");
    assert.equal(refreshedRow("new-tag").entryCount, 1);
  } finally {
    await repository.deleteDictionary(dictionary.id);
  }
}

async function checkEntryFilterFactsContract(repository: Repository) {
  const dictionary = await repository.createDictionary(normalizeDictionary({
    id: "dict-entry-filter-facts-contract",
    name: "Entry Filter Facts Contract",
    tagRegistry: ["n", "v"].map((tag) => ({ tag, partOfSpeech: true })),
    entries: [
      {
        id: "entry-filter-facts-alpha",
        lemma: "alpha",
        pronunciation: "/a/",
        tags: ["n"],
        definitions: [{ id: "def-filter-facts-alpha", meaning: "mirror meaning" }],
      },
      {
        id: "entry-filter-facts-beta",
        lemma: "beta",
        tags: ["v"],
        definitions: [{ id: "def-filter-facts-beta", meaning: "second meaning" }],
      },
    ],
  }));
  let compiledFilterFacts = 0;
  const restore = observePreparedSql(repository.openDictionaryDatabase(dictionary.id), sql => {
    if (/^\s*SELECT\s+EXISTS\s*\(/i.test(sql) && /AS available\b/i.test(sql)) compiledFilterFacts += 1;
  });

  try {
    const result = await callApi(
      repository,
      "POST",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/filter-facts`,
      {
        filters: [
          { id: "has-ipa", filter: { presence: [{ field: "ipa", present: true }] } },
          { id: "no-sources", filter: { presence: [{ field: "source", present: false }] } },
          { id: "missing-tag", filter: { tags: { values: ["missing"], mode: "any" } } },
          { id: "duplicate-a", filter: { presence: [{ field: "ipa", present: true }] } },
          { id: "duplicate-b", filter: { presence: [{ field: "ipa", present: true }] } },
        ],
      },
    );
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.dictionaryId, dictionary.id);
    assert.equal(Number.isSafeInteger(result.body.generation), true);
    assert.deepEqual(result.body.facts, {
      "has-ipa": { available: true },
      "no-sources": { available: true },
      "missing-tag": { available: false },
      "duplicate-a": { available: true },
      "duplicate-b": { available: true },
    });
    assert.equal(compiledFilterFacts, 3, "normalized duplicate filter facts should compile and execute once");
    await callApi(
      repository,
      "POST",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/filter-facts`,
      { filters: [{ id: "cached", filter: { presence: [{ field: "ipa", present: true }] } }] },
    );
    assert.equal(compiledFilterFacts, 3, "filter facts should be reused within the current generation");

    const alpha = await repository.getEntry(dictionary.id, "entry-filter-facts-alpha");
    await repository.saveEntry(dictionary.id, { ...alpha, notes: "updated" });
    const refreshed = await callApi(
      repository,
      "POST",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/filter-facts`,
      { filters: [{ id: "has-ipa", filter: { presence: [{ field: "ipa", present: true }] } }] },
    );
    assert.equal(refreshed.body.generation, result.body.generation + 1);
    assert.equal(refreshed.body.facts["has-ipa"].available, true);
    assert.equal(compiledFilterFacts, 4, "filter facts should be rebuilt after a successful write");

    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/filter-facts`, {
        filters: [
          { id: "duplicate", filter: {} },
          { id: "duplicate", filter: { part: "n" } },
        ],
      }),
      400,
      "duplicate entry filter fact id",
    );
    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/filter-facts`, {
        filters: [{ id: "paged", filter: {}, limit: 1 }],
      }),
      400,
      "entry filter facts paging rejection",
    );
    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/filter-facts`, {
        filters: [{ id: "searched", filter: {}, search: { text: "alpha" } }],
      }),
      400,
      "entry filter facts search rejection",
    );
  } finally {
    restore();
    await repository.deleteDictionary(dictionary.id);
  }
}

type Query = Record<string, string>;

function testNormalize(value: unknown) {
  return String(value || "").trim().toLocaleLowerCase("zh-CN");
}

function testEntryParts(entry: Entry, dictionary: DictionarySnapshot) {
  return tagModel.entryParts(entry, dictionary.tagRegistry);
}

function testEntryMatches(entry: Entry, dictionary: DictionarySnapshot, query: Query = {}) {
  const parts = testEntryParts(entry, dictionary);
  const matchesPart = !query.part
    || (query.part === NO_PART_FILTER_VALUE
      ? !parts.length
      : parts.includes(query.part));
  if (!matchesPart) {
    return false;
  }
  const searchRuntime = entrySearchModel.searchSettingsQueryOptions(dictionary.settings?.search);
  const normalizedQuery = searchRuntime.normalizeText(query.q);
  if (!normalizedQuery) {
    return true;
  }
  return entrySearchModel.entryMatchesSearchText(entry, dictionary, query.q || query.query || "", {
    fields: entrySearchModel.normalizeSearchFields(query.fields || query.searchFields),
    fuzzyFields: entrySearchModel.normalizeFuzzyFields(query.fuzzyFields),
    normalizeText: searchRuntime.normalizeText,
  });
}

// Saved examples reference corpus items; the shared matcher reads their text
// the way entry DTOs carry it.
function entriesWithExampleContents(dictionary: DictionarySnapshot) {
  const contents = new Map((dictionary.corpus?.items || []).map((item) => [item.id, item.content]));
  return (dictionary.entries || []).map((entry) => ({
    ...entry,
    definitions: (entry.definitions || []).map((definition) => ({
      ...definition,
      examples: (definition.examples || []).map((example) => ({ ...example, content: contents.get(required(example.itemId)) || "" })),
    })),
  }));
}

function expectedEntryIds(dictionary: DictionarySnapshot, query: Query = {}) {
  return entriesWithExampleContents(dictionary)
    .filter((entry) => testEntryMatches(entry, dictionary, query))
    .sort(compareEntriesInListOrder(query.sort || "lemmaAsc"))
    .map((entry) => entry.id);
}

function expectedParts(dictionary: DictionarySnapshot) {
  return [...new Set((dictionary.entries || []).flatMap((entry) => testEntryParts(entry, dictionary)).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
}

function queryString(params: Record<string, unknown> = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  });
  return query.toString();
}

async function apiEntryIds(repository: Repository, dictionaryId: string, params: Query = {}) {
  const qs = queryString({ ...params, limit: 100 });
  const apiResult = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(dictionaryId)}/entries?${qs}`);
  assert.equal(apiResult.statusCode, 200);
  assert.equal(apiResult.body.pageInfo.hasMore, false);
  return apiResult.body.items.map((entry) => entry.id);
}

async function assertEntryQueryConsistency(repository: Repository, dictionary: DictionarySnapshot, params: Query = {}) {
  assert.deepEqual(
    await apiEntryIds(repository, dictionary.id, params),
    expectedEntryIds(dictionary, params),
    `entry query consistency: ${JSON.stringify(params)}`,
  );
}

async function assertStructuredEntryFilter(repository: Repository, dictionaryId: string, filter: unknown, expectedIds: string[], params: Query = {}) {
  assert.deepEqual(
    await apiEntryIds(repository, dictionaryId, {
      ...params,
      filter: JSON.stringify(filter),
    }),
    expectedIds,
    `structured entry filter: ${JSON.stringify(filter)}`,
  );
}

function expectedRootGroupSnapshot(dictionary: DictionarySnapshot, query: Query = {}) {
  const searchRuntime = entrySearchModel.searchSettingsQueryOptions(dictionary.settings?.search);
  const normalizedQuery = searchRuntime.normalizeText(query.q || query.query);
  return rootModeGroups(dictionary, {
    query: normalizedQuery,
    compareEntries: compareEntriesInListOrder(query.sort || "lemmaAsc"),
    matchesEntry: (entry) => entrySearchModel.entryMatchesSearchText(entry, dictionary, query.q || query.query || "", {
      fields: entrySearchModel.normalizeSearchFields(query.fields || query.searchFields),
      fuzzyFields: entrySearchModel.normalizeFuzzyFields(query.fuzzyFields),
      normalizeText: searchRuntime.normalizeText,
    }),
  }).map((group) => ({
    rootId: group.root.id,
    derivedIds: group.derived.map((entry) => entry.id),
    matchedDerivedIds: group.matchedDerived.map((entry) => entry.id),
    rootMatches: Boolean(group.rootMatches),
  }));
}

async function assertRootGroupQueryConsistency(repository: Repository, dictionary: DictionarySnapshot, params: Query = {}) {
  const qs = queryString({ ...params, limit: 100 });
  const apiResult = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups?${qs}`);
  assert.equal(apiResult.statusCode, 200);
  assert.equal(apiResult.body.pageInfo.hasMore, false);
  assert.equal(
    apiResult.body.pageInfo.windowMetrics.reduce((total, metric) => total + metric.groupCount, 0),
    apiResult.body.pageInfo.total,
  );
  const actualGroups = [];
  for (const group of apiResult.body.items) {
    const entriesQs = queryString(params);
    const entriesResult = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups/${encodeURIComponent(group.root.id)}/entries?${entriesQs}`,
    );
    assert.equal(entriesResult.statusCode, 200);
    actualGroups.push({
      rootId: group.root.id,
      derivedIds: entriesResult.body.items.map((entry) => entry.id),
      matchedDerivedIds: entriesResult.body.items.filter((entry) => entry.rootGroupMatch).map((entry) => entry.id),
      rootMatches: Boolean(group.rootMatches),
    });
    assert.equal(group.derivedCount, entriesResult.body.items.length);
  }
  assert.deepEqual(
    actualGroups,
    expectedRootGroupSnapshot(dictionary, params),
    `root group query consistency: ${JSON.stringify(params)}`,
  );
}

function checkModelNormalization() {
  assert.deepEqual(tagModel.parseTagListText("n，v、n,adj"), ["n", "v", "adj"]);
  assert.deepEqual(tagModel.normalizeTagList([null, undefined, "", "  ", "null", " proper noun ", "null"]), ["null", "proper noun"]);
  assert.deepEqual(tagModel.normalizeTagList("n,v"), []);
  assert.equal(tagModel.serializeTagList(["n", "v"], "commaSpace"), "n, v");
  assert.equal(tagModel.serializeTagList(["n", "v"], "fullwidthComma"), "n，v");
  assert.equal(tagModel.serializeTagList(["n", "v"], "ideographicComma"), "n、v");
  assert.equal(tagModel.normalizeTagListSeparatorStyle("unknown"), "commaSpace");
  assert.equal(tagModel.normalizeEntryListTagDisplayLimit(99), 10);
  const displayIdentityIndex = tagModel.buildDisplayIdentityIndex([
    { value: "topic", displayLabel: "Shared" },
    { value: "topic", displayLabel: "Shared" },
    { value: "alias", displayLabel: "Shared" },
    { value: "n", displayLabel: "Noun" },
  ]);
  assert.deepEqual([...required(displayIdentityIndex.get("Shared"))], ["topic", "alias"], "repeated raw values count once");
  assert.deepEqual([...required(displayIdentityIndex.get("Noun"))], ["n"]);
  assert.deepEqual(tagModel.displayIdentity("topic", "Shared", true), { label: "Shared", rawLabel: "topic", ambiguous: true });
  assert.deepEqual(tagModel.displayIdentity("n", "Noun", false), { label: "Noun", rawLabel: "", ambiguous: false });
  const normalizedTagLists = normalizeDictionary({
    entries: [{ lemma: "entry", tags: [" n ", null, "n", "null"] }],
    tagRegistry: [
      { tag: " n ", partOfSpeech: false, displayLabel: "n" },
      { tag: "n", partOfSpeech: true },
      { tag: "proper noun", partOfSpeech: true, displayLabel: " Proper ", color: "red" },
    ],
    settings: {
      tagListSeparatorStyle: "ideographicComma",
    },
    morphology: {
      slots: [{ tables: [morphologyTableFixture("table", { matchRules: [{ all: [" n ", "n"], none: [] }] })] }],
    },
  });
  assert.deepEqual(normalizedTagLists.entries[0].tags, ["n", "null"]);
  assert.deepEqual(normalizedTagLists.tagRegistry, [
    { tag: "proper noun", partOfSpeech: true, displayLabel: "Proper", color: "red" },
    { tag: "n", partOfSpeech: false, displayLabel: "", color: "" },
    { tag: "null", partOfSpeech: false, displayLabel: "", color: "" },
  ], "the first row of a tag wins, parts of speech come first, entry tags are registered");
  assert.equal(normalizedTagLists.settings.tagListSeparatorStyle, "ideographicComma");
  assert.deepEqual(normalizedTagLists.morphology.slots[0].tables[0].matchRules, [{ all: ["n"], none: [] }]);
  const registry = [
    { tag: "n", partOfSpeech: true, displayLabel: "noun", color: "" },
    { tag: "v", partOfSpeech: true, displayLabel: "", color: "" },
    { tag: "topic", partOfSpeech: false, displayLabel: "", color: "red" },
  ];
  assert.deepEqual(tagModel.entryParts({ tags: ["topic", "n", "v"] }, registry), ["n", "v"]);
  assert.deepEqual(tagModel.entryParts({ tags: ["topic", "n"] }, []), []);
  assert.equal(tagModel.displayTag("n", registry), "noun");
  assert.equal(tagModel.displayTag("draft", registry), "draft");
  assert.equal(tagModel.tagColor("topic", registry), "red");
  assert.equal(tagModel.tagColor("N", registry), "", "lookups compare characters exactly");
  assert.deepEqual(
    tagModel.arrangeTags(["draft-b", "topic", "v", "draft-a", "n"], registry),
    ["n", "v", "topic", "draft-b", "draft-a"],
    "unregistered tags follow registered ones in input order",
  );
  assert.deepEqual([...entrySearchModel.normalizeSearchFields("lemma,unknown,tags")], ["lemma", "tags"]);
  assert.deepEqual([...entrySearchModel.normalizeFuzzyFields("")], []);
  assert.deepEqual([...entrySearchModel.normalizeFuzzyFields("definitions,tags,unknown")], ["definitions", "tags"]);
  assert.deepEqual(entrySearchModel.normalizeEntrySearchSettings({
    fields: { lemma: { enabled: false, fuzzy: false } },
    etymologyAutocomplete: { fuzzy: false },
  }), {
    fields: {
      lemma: { enabled: false, fuzzy: false },
      pronunciation: { enabled: true, fuzzy: true },
      tags: { enabled: true, fuzzy: true },
      definitions: { enabled: true, fuzzy: true },
      examples: { enabled: true, fuzzy: true },
      notes: { enabled: true, fuzzy: true },
      etymology: { enabled: true, fuzzy: true },
      morphology: { enabled: true, fuzzy: true },
    },
    etymologyAutocomplete: { fuzzy: false },
    normalization: {
      unicodeNormalization: "none",
      caseFolding: false,
      customRules: [],
    },
  });
  assert.equal(entrySearchModel.searchSettingsHaveEnabledField({
    fields: Object.fromEntries(entrySearchModel.ENTRY_SEARCH_FIELD_KEYS.map((field) => [field, { enabled: false }])),
  }), false);
  const configuredSearchOptions = entrySearchModel.searchSettingsQueryOptions({
    fields: {
      lemma: { enabled: true, fuzzy: false },
      definitions: { enabled: true, fuzzy: true },
      morphology: { enabled: false, fuzzy: true },
    },
  });
  assert.deepEqual([...configuredSearchOptions.fields], [
    "lemma",
    "pronunciation",
    "tags",
    "definitions",
    "examples",
    "notes",
    "etymology",
  ]);
  assert.deepEqual([...configuredSearchOptions.fuzzyFields], [
    "pronunciation",
    "tags",
    "definitions",
    "examples",
    "notes",
    "etymology",
  ]);
  assert.throws(
    () => entrySearchModel.textMatches("mirror meaning", "mrmeaning", { fuzzy: true }),
    /Search normalizeText option is required/,
  );
  assert.throws(
    () => entrySearchModel.fuzzyScore("mirror meaning", "mrmeaning"),
    /Search normalizeText option is required/,
  );
  assert.throws(
    () => entrySearchModel.entryMatchesSearchText({ lemma: "mirror" }, {}, "mirror"),
    /Search normalizeText option is required/,
  );
  assert.equal(entrySearchModel.textMatches("mirror meaning", "mrmeaning", {
    fuzzy: true,
    normalizeText: testNormalize,
  }), true);
  assert.equal(entrySearchModel.textMatches("mirror meaning", "mrmeaning", {
    fuzzy: false,
    normalizeText: testNormalize,
  }), false);
  assert.equal(
    entrySearchModel.entryMatchesSearchText(
      { lemma: "acar", definitions: [{ id: "sense", meaning: "root" }] },
      {},
      "root",
      { fields: "definitions", normalizeText: testNormalize },
    ),
    true,
  );
  assert.equal(
    entrySearchModel.entryMatchesSearchText(
      { lemma: "acar", tags: ["n"], definitions: [{ id: "sense", meaning: "mirror meaning" }] },
      { tagRegistry: [{ tag: "n", partOfSpeech: false, displayLabel: "Noun Display", color: "" }] },
      "mrmeaning",
      { fuzzyFields: "definitions", normalizeText: testNormalize },
    ),
    true,
  );
  assert.equal(
    entrySearchModel.entryMatchesSearchText(
      { lemma: "acar", tags: ["n"], definitions: [{ id: "sense", meaning: "mirror meaning" }] },
      { tagRegistry: [{ tag: "n", partOfSpeech: false, displayLabel: "Noun Display", color: "" }] },
      "nd",
      { fuzzyFields: "definitions", normalizeText: testNormalize },
    ),
    false,
  );
  assert.deepEqual(parseGloss("\\gla a b\n\\glb A B\n\\ft test").gloss, {
    preamble: "",
    gla: ["a", "b"],
    glaLayout: { breaks: [], joins: [], nogloss: [] },
    glb: ["A", "B"],
    glc: [],
    ft: "test",
  });
  assert.equal(ipaModel.normalizeIpaSettings({ mappings: [{ from: "a", to: "ˈa" }] }).mappings[0].to, "ˈa");
  assert.deepEqual(ipaModel.normalizeClusterList("t͡ʃ, t, t͡ʃ"), ["t͡ʃ", "t"]);
  assert.equal(
    ipaModel.generateIpaFromLemma("ata", {
      mappings: [
        { from: "a", to: "a" },
        { from: "t", to: "t" },
      ],
      syllable: { vowels: "a", separator: ".", onsetClusters: "t" },
      defaultStress: -2,
      unstressMonosyllables: true,
    }),
    "/ˈa.ta/",
  );
  assert.equal(
    ipaModel.generateIpaFromLemma("a", {
      mappings: [{ from: "a", to: "a" }],
      syllable: { vowels: "a", separator: "." },
      defaultStress: -1,
      unstressMonosyllables: true,
    }),
    "/a/",
  );
  assert.deepEqual(
    ipaModel.tokenizePhonemeUnits("t͡ʃa", ["t͡ʃ"]).map((token) => token.value),
    ["t͡ʃ", "a"],
  );
  assert.deepEqual(
    ipaModel.tokenizePhonemeUnits("ma˨˩˦t͡sa꜌˥", ["t͡s", "˩˦"]).map((token) => token.value),
    ["m", "a", "˨˩˦", "t͡s", "a", "꜌˥"],
    "a run of tone letters is one unit without registration",
  );
  assert.deepEqual(ipaModel.tokenizePhonemeUnits("a𐐀t͡ʃ˨˩", ["t͡ʃ", "t͡"]), [
    { value: "a", start: 0, end: 1 },
    { value: "𐐀", start: 1, end: 3 },
    { value: "t͡ʃ", start: 3, end: 6 },
    { value: "˨˩", start: 6, end: 8 },
  ], "phonemes cover the original UTF-16 offsets and prefer the longest registered cluster");
  assert.deepEqual(ipaModel.normalizeClusterList("t͡s t͡ɕʰ, t͡s、˥˧"), ["t͡ɕʰ", "t͡s", "˥˧"]);
  assert.deepEqual(ipaModel.normalizeClusterList(["t͡s t͡ɕʰ"]), ["t͡ɕʰ", "t͡s"]);
  assert.deepEqual(ipaModel.normalizeVowelList("o, ə̃、ai  o"), ["o", "ə̃", "ai"]);
  assert.deepEqual(ipaModel.normalizeIpaSettings().syllable.vowels, ["a", "e", "i", "o", "u"]);
  assert.deepEqual(ipaModel.normalizeIpaKeyboard(undefined), ["ˈ", "ˌ", "͡"]);
  assert.deepEqual(ipaModel.normalizeIpaKeyboard("ɤ, ͡"), ["ɤ", "͡"]);
  const syllabifiedIpa = (lemma: string, syllable: ipaModel.IpaSyllableInput = {}, defaultStress = 0) => ipaModel.generateIpaFromLemma(lemma, {
    syllable: { vowels: "a i ə ə̃ ai", separator: ".", complexPhonemes: "t͡ɕ", ...syllable },
    defaultStress,
    unstressMonosyllables: true,
  });
  assert.equal(syllabifiedIpa("ka t͡ɕa˧˥"), "/ka t͡ɕa˧˥/", "a space is a word boundary and takes no separator");
  assert.equal(syllabifiedIpa("kata t͡ɕa"), "/ka.ta t͡ɕa/");
  assert.equal(syllabifiedIpa("ka.ta tata"), "/ka.ta ta.ta/", "a written separator only affects its own word");
  assert.equal(syllabifiedIpa("kata ta", {}, -2), "/ka.ˈta ta/", "an entry with spaces keeps one default stress");
  assert.equal(syllabifiedIpa("taika"), "/tai.ka/", "a multi-character vowel is one nucleus");
  assert.equal(syllabifiedIpa("kə̃tə̃"), "/kə̃.tə̃/");
  assert.equal(syllabifiedIpa("man˧˥ta"), "/man˧˥.ta/", "tone letters stay with the preceding syllable");
  assert.equal(syllabifiedIpa("mant˥˧ka"), "/mant˥˧.ka/");
  assert.equal(syllabifiedIpa("man꜓ta"), "/man꜓.ta/", "left-stem tone letters count as tone letters");
  assert.equal(syllabifiedIpa("man꜌ta"), "/man꜌.ta/", "dotted tone letters count as tone letters");
  assert.equal(syllabifiedIpa("man³⁵ta"), "/man³.⁵ta/", "superscript digits are not tone letters");
  assert.equal(syllabifiedIpa("mansta", { codaClusters: "ns" }), "/mans.ta/");
  assert.deepEqual(
    ipaModel.ipaPipelinePreview("kata t͡ɕa", { syllable: { vowels: "a", complexPhonemes: "t͡ɕ" }, defaultStress: 0 }),
    { mapped: "kata t͡ɕa", syllables: "ka.ta t͡ɕa", final: "/ka.ta t͡ɕa/" },
  );
  const mappedIpa = (lemma: string, mappings: ipaModel.IpaSettingsInput["mappings"], defaultStress = 0) => ipaModel.applyIpaMappings(lemma, { mappings, defaultStress }).output;
  assert.equal(
    mappedIpa("chat", [{ from: "c", to: "k" }, { from: "ch", to: "tɕ" }]),
    "tɕat",
    "the longest input wins regardless of list order",
  );
  assert.equal(
    mappedIpa("ana", [{ from: "n", to: "n" }, { from: "n", to: "ŋ", after: "a" }]),
    "aŋa",
    "a rule with a context beats the same input without one",
  );
  assert.equal(
    mappedIpa("anan", [{ from: "an", to: "X", after: "x" }, { from: "a", to: "A" }]),
    "AnAn",
    "a longer input whose context fails falls back to a shorter input",
  );
  assert.equal(
    mappedIpa("ana", [{ from: "n", to: "1", before: "a" }, { from: "n", to: "2", after: "a" }]),
    "a1a",
    "list order decides only between rules that both have contexts",
  );
  assert.equal(mappedIpa("acnx", [{ from: "n", to: "N", before: "a|b" }]), "acnx", "every branch of a context stays anchored");
  assert.equal(mappedIpa("bnx", [{ from: "n", to: "N", before: "a|b" }]), "bNx");
  assert.equal(mappedIpa("xncb", [{ from: "n", to: "N", after: "a|b" }]), "xncb");
  assert.equal(mappedIpa("xnbc", [{ from: "n", to: "N", after: "a|b" }]), "xNbc");
  const stressedIpa = (lemma: string, to: string, syllable: ipaModel.IpaSyllableInput = {}) => ipaModel.generateIpaFromLemma(lemma, {
    mappings: [{ from: "X", to }],
    syllable: { vowels: "a", separator: ".", ...syllable },
    defaultStress: 0,
    unstressMonosyllables: false,
  });
  assert.equal(stressedIpa("kaXka", "tˈa"), "/ka.ˈta.ka/");
  assert.equal(stressedIpa("kaXka", "taˈ"), "/ka.ta.ˈka/", "a mark marks the syllable of the next character, even past the rule");
  assert.equal(stressedIpa("kaXkkkka", "taˈ"), "/ka.ˈtakk.kka/");
  assert.equal(stressedIpa("kakaX", "ˈ"), "/ka.ˈka/", "a mark with no next character marks the last syllable");
  const reusedIpaSettings = { mappings: [{ from: "a", to: "o" }], syllable: { vowels: "a o" }, defaultStress: 0 };
  assert.equal(ipaModel.generateIpaFromLemma("ta", reusedIpaSettings), "/to/");
  assert.equal(ipaModel.generateIpaFromLemma("ta", ipaModel.normalizeIpaSettings(reusedIpaSettings)), "/to/");
  assert.deepEqual(
    ipaModel.phonemeUnits({ vowels: "a ə̃", complexPhonemes: ["t͡s"] }),
    ["t͡s", "ə̃"],
    "multi-character vowels tokenize like multi-character phonemes",
  );
  assert.deepEqual(
    morphologyModel.extractMorphologyReferences("{lemma}-{a=o}"),
    [
      { body: "lemma", unterminated: false },
      { body: "a=o", unterminated: false },
    ],
  );
  assert.deepEqual(
    morphologyModel.extractMorphologyFunctionCalls("/rightV(a)(x)=x;else=y/").map((call) => ({
      name: call.name,
      invalidOffset: call.invalidOffset,
    })),
    [{ name: "rightV", invalidOffset: true }],
  );
  const withTable = (table: morphologyModel.MorphologyTableInput, functions?: morphologyModel.MorphologyInput["functions"]) => morphologyModel.normalizeMorphology({
    functions, slots: [{ tables: [table] }],
  });
  assert.deepEqual(
    morphologyModel.validateMorphologyReferenceSyntax(withTable(morphologyTableFixture("bad", { title: "Bad", sources: [["{a}"]] }))),
    ["Bad: 1·1: {a} - missing ="],
  );
  assert.deepEqual(
    morphologyModel.validateMorphologyFunctionUsage(withTable(morphologyTableFixture("bad-function", {
      title: "BadFn", sources: [["/rightV(a)=x/"]],
    }), { leftV: "a" })),
    ["BadFn: rightV not configured"],
  );
  const unsaved = withTable({ ...morphologyTableFixture("draft"), id: "" });
  assert.equal(unsaved.slots[0].id, "", "shared normalization leaves allocating slot IDs to callers");
  assert.equal(unsaved.slots[0].tables[0].id, "", "shared normalization leaves allocating table IDs to callers");

  const table = morphologyTableFixture("mtable-auto", {
    matchRules: [{ all: ["n"], none: [] }],
    sources: [["{lemma}-generated", ""]],
    columnLabels: ["", ""],
  });
  const morphology = morphologyModel.normalizeMorphology({ slots: [
    { id: "mslot-auto", tables: [table] },
    { id: "mslot-manual", tables: [morphologyTableFixture("mtable-manual")] },
  ] });
  const resolver = morphologyModel.createMorphologyResolver(morphology);
  const overlay = { tableId: table.id, notes: "Entry-specific note", overrides: [morphologyFormOverride(table, 0, 0, "roots")] };
  const dormant = { tableId: "mtable-manual", notes: "keep dormant", overrides: [] };
  const auto = { lemma: "root", tags: ["n"], morphologyMode: "auto", morphologyTables: [overlay, dormant] };
  assert.deepEqual(morphologyModel.morphologySearchStrings(auto, { morphology }), ["roots"]);
  const resolveCell = resolver.cellResolver(table.id, auto.lemma, overlay.overrides);
  assert.equal(resolveCell(table.rows[0].id, table.columns[1].id).kind, "blank");
  assert.deepEqual(morphologyModel.materializeAutomaticMorphologyTables(auto, morphology).map(({ tableId, notes }) => [tableId, notes]), [
    [table.id, overlay.notes],
    [dormant.tableId, dormant.notes],
  ]);
  assert.deepEqual(resolver.entryTableIds({ ...auto, morphologyMode: "manual" }), [table.id, dormant.tableId]);
  assert.deepEqual(morphologyModel.morphologySearchStrings({ ...auto, morphologyMode: "manual", morphologyTables: [] }, { morphology }), []);
  assert.deepEqual(morphologyModel.normalizeEntryMorphologyState({
    ...auto, morphologyTables: [{ tableId: table.id }, dormant],
  }).morphologyTables.map(({ tableId }) => tableId), ["mtable-manual"]);

  const legacyMorphology = {
    templateGroups: [
      { id: "morph-auto", name: "Auto", matchTags: ["n"], tables: [{ id: "mtable-auto", rowCount: 1, columnCount: 1 }] },
      { id: "morph-manual", name: "Manual", matchTags: ["v"], tables: [{ id: "mtable-manual", rowCount: 1, columnCount: 1 }] },
    ],
  };
  const migrated = migrateLegacyDictionary({
    morphology: legacyMorphology,
    entries: [
      { id: "legacy-auto", lemma: "root", tags: ["n"], morphology: { tableId: "auto", overrides: { "0,0": "roots" } } },
      { id: "legacy-manual", lemma: "root", tags: ["n"], morphology: { tableId: "morph-manual", overrides: { "0,0": "root-manual" } } },
      { id: "legacy-none", lemma: "root", tags: ["n"], morphology: { tableId: "none" } },
    ],
  }).dictionary;
  assert.deepEqual(migrated.entries.map((entry) => entry.morphologyMode), ["auto", "manual", "manual"]);
  const importedMorphology = normalizeImportedDictionary(migrated);
  assert.deepEqual(importedMorphology.entries.map((entry) => morphologyModel.morphologySearchStrings(entry, importedMorphology)), [
    ["roots"], ["root-manual"], [],
  ]);
  // Legacy files declare axis lengths with numbers, before any labels
  // or stable IDs exist. Both generations of the format share the budget.
  const converted = (tables: unknown) => migrateLegacyDictionary({ name: "Bounds", morphology: { tables } });
  const boundary = normalizeImportedDictionary(converted([{ id: "wide", rows: 1, cols: 4096, cells: { "0,4095": "last" } }])
    .dictionary).morphology.slots[0].tables[0];
  assert.ok(boundary.columns);
  assert.equal(boundary.columns.length, 4096);
  assert.equal(boundary.cells[0].columnId, required(boundary.columns.at(-1)).id);
  assert.throws(() => converted([{ rows: 4097, cols: 1 }]), matchesError({
    status: 400, code: "invalid_morphology_shape", details: { axis: "rows", limit: 4096 },
  }));
  const groups = Array.from({ length: 2 }, (_, group) => ({
    id: "group-" + group,
    tables: Array.from({ length: 8 }, (_, index) => ({
      id: `table-${group}-${index}`, rowCount: 4095, columnCount: 1,
    })),
  }));
  const withGroups = () => migrateLegacyDictionary({ name: "All tables", morphology: { templateGroups: groups } });
  assert.equal(normalizeImportedDictionary(withGroups().dictionary).morphology.slots.length, 16);
  groups[1].tables[7].columnCount++;
  assert.throws(withGroups, matchesError({
    status: 400, code: "invalid_morphology_shape",
    details: { reason: "legacy_axis_total", limit: 65536, tableId: "table-1-7" },
  }));


  const normalized = normalizeDictionary({
    name: "Current",
    entries: [
      {
        lemma: "acar",
        tags: ["n"],
        definitions: [{ meaning: "root" }],
        etymology: { sources: [{ entryId: "", text: "entry-source" }], description: "source note" },
      },
    ],
    settings: {
      entryListTagDisplayLimit: 99,
      entryListTagsIncludeParts: false,
      entrySectionOrder: ["notes", "derived", "notes", "unknown"],
      ipa: { mappings: [{ from: "a", to: "ˈa" }] },
    },
  });

  assert.match(normalized.id, /^dict-/);
  assert.equal(normalized.entries[0].tags[0], "n");
  assert.equal(normalized.entries[0].definitions[0].meaning, "root");
  assert.deepEqual(normalized.entries[0].etymology.sources, [{ entryId: "", text: "entry-source" }]);
  assert.equal(normalized.entries[0].etymology.description, "source note");
  assert.equal(normalized.settings.entryListTagDisplayLimit, 10);
  assert.equal(normalized.settings.entryListTagsIncludeParts, false);
  assert.equal(
    normalizeDictionary({ name: "Default" }).settings.entryListTagsIncludeParts,
    true,
    "the entry list tag row includes parts of speech by default",
  );
  // The old part-of-speech position maps to whether the tag row includes parts.
  [["subtitle", false], ["chips", true], ["both", true]].forEach(([position, includeParts]) => {
    const { dictionary } = migrateLegacyDictionary({ name: "Legacy", settings: { entryListPartDisplay: position } });
    const settings = record(dictionary.settings);
    assert.equal(settings.entryListTagsIncludeParts, includeParts, `legacy ${position}`);
    assert.equal(Object.hasOwn(settings, "entryListPartDisplay"), false);
  });
  assert.equal(normalized.settings.showEmptyEntrySections, false);
  assert.equal(normalized.settings.filterMenuRawTagDisplay, false, "Filter menu tags default to their display labels");
  assert.equal(
    normalizeDictionary({ name: "Raw", settings: { filterMenuRawTagDisplay: 1 } }).settings.filterMenuRawTagDisplay,
    true,
  );
  assert.equal(normalized.settings.entryHoverCardRawTagDisplay, false, "Entry hover cards default to display labels");
  assert.equal(
    normalizeDictionary({ name: "Raw", settings: { entryHoverCardRawTagDisplay: 1 } }).settings.entryHoverCardRawTagDisplay,
    true,
  );
  assert.deepEqual(normalized.settings.entrySectionOrder, ["notes", "derived", "definitions", "etymology", "morphology"]);
  assert.equal(normalized.settings.ipa.mappings[0].to, "ˈa");

  const normalizedWithoutDefinitions = normalizeDictionary({
    name: "Definitionless",
    entries: [{ lemma: "empty", definitions: [] }],
  });
  assert.deepEqual(normalizedWithoutDefinitions.entries[0].definitions, []);

  const conversionService = createDictionaryConversionService();
  const { dictionary: imported } = conversionService.importDictionaryFromJsonPayload({
    activeDictionaryId: "dict-11111111-1111-4111-8111-111111111111",
    dictionaries: [
      {
        id: "dict-11111111-1111-4111-8111-111111111111",
        name: "Imported",
        entries: [{ lemma: "item", definitions: [{ meaning: "ok" }] }],
      },
    ],
  });
  assert.equal(imported.id, "dict-11111111-1111-4111-8111-111111111111");
  assert.equal(imported.entries[0].lemma, "item");

  const legacyConvertedImport = conversionService.importDictionaryFromJsonPayload({
    name: "Legacy",
    entries: [
      {
        lemma: "legacy",
        partOfSpeech: "n",
        meaning: "root",
        roots: "old source",
        etymology: { sourceEntryId: "entry-source" },
      },
      {
        lemma: "legacy-note",
        definitions: [{ meaning: "note", notes: "legacy definition note" }],
      },
    ],
    settings: {
      ipa: {
        stressMappings: [{ id: "ipa-legacy", from: "a", to: "a" }],
        syllable: { vowels: "aə̃õi" },
      },
      toolNavOrder: ["editor", "morphology", "settings"],
      glossFontFamily: "sans",
      corpusUnitRenderPattern: "\\gla",
      corpusUnitCardRenderPattern: "\\ft",
      corpusUnitGlossAlign: false,
      entryExampleRenderPattern: "(\\gla)",
      entryExampleGlossAlign: false,
      savePartialEditOnSwitch: true,
      fuzzySearch: false,
      tagFuzzySearch: false,
      sourceFuzzyCompletion: false,
    },
  });
  assert.equal(legacyConvertedImport.dictionary.entries[0].tags[0], "n");
  assert.equal(legacyConvertedImport.dictionary.entries[0].definitions[0].meaning, "root");
  assert.equal(legacyConvertedImport.dictionary.entries[0].etymology.description, "old source");
  assert.deepEqual(legacyConvertedImport.dictionary.entries[0].etymology.sources, [{ entryId: "", text: "entry-source" }]);
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.entries[0], "partOfSpeech"), false);
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.entries[0], "meaning"), false);
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.entries[0], "roots"), false);
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.entries[0].etymology, "sourceEntryId"), false);
  assert.equal(legacyConvertedImport.dictionary.settings.ipa.mappings[0].to, "ˈa");
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.settings.ipa.mappings[0], "id"), false);
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.settings.ipa, "stressMappings"), false);
  assert.deepEqual(legacyConvertedImport.dictionary.settings.ipa.syllable.vowels, ["a", "ə̃", "õ", "i"]);
  const importedVowels = (vowels: unknown) => conversionService.importDictionaryFromJsonPayload({
    name: "Vowels",
    entries: [],
    settings: { ipa: { syllable: { vowels } } },
  }).dictionary.settings.ipa.syllable.vowels;
  assert.deepEqual(importedVowels("a e、ai"), ["a", "e", "ai"], "separators keep multi-character vowels whole");
  assert.deepEqual(importedVowels(" aei "), ["a", "e", "i"], "surrounding space is not a separator");
  assert.deepEqual(importedVowels(["a", "ai"]), ["a", "ai"]);
  assert.equal(legacyConvertedImport.dictionary.settings.glossStyles.gla.fontFamily, "sans");
  assert.equal(legacyConvertedImport.dictionary.settings.partialEditPageSwitchAction, "save");
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.settings, "glossFontFamily"), false);
  // Gloss rendering has no settings, so render patterns and alignment
  // switches of every version stay out of the imported settings.
  ["corpusUnitRenderPattern", "corpusUnitCardRenderPattern", "corpusUnitGlossAlign", "entryExampleRenderPattern", "entryExampleGlossAlign"]
    .forEach((key) => assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.settings, key), false, key));
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.settings, "savePartialEditOnSwitch"), false);
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.settings, "fuzzySearch"), false);
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.settings, "tagFuzzySearch"), false);
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.settings, "sourceFuzzyCompletion"), false);
  assert.equal(legacyConvertedImport.dictionary.settings.search.fields.lemma.enabled, true);

  const migratedIpaSettings = migrateLegacyDictionary({
    settings: { ipa: { mappings: [{ id: "ipa-old", from: "b", to: "p" }] } },
  }).dictionary.settings;
  assert.deepEqual(record(record(migratedIpaSettings).ipa).mappings, [{ from: "b", to: "p" }]);

  const obsoleteChildIds = migrateLegacyDictionary({
    id: "dict-obsolete-child-ids",
    morphology: legacyMorphology,
    entries: [{
      id: "shared-obsolete-id",
      lemma: "legacy",
      morphologyMode: "manual",
      morphologyGroups: [{ id: "shared-obsolete-id", templateGroupId: "morph-manual" }],
    }],
    settings: { ipa: { mappings: [{ id: "shared-obsolete-id", from: "a", to: "b" }] } },
  }).dictionary;
  assert.equal(records(obsoleteChildIds.entries[0].morphologyTables)[0].tableId, "mtable-manual");
  assert.equal(Object.hasOwn(records(record(record(obsoleteChildIds.settings).ipa).mappings)[0], "id"), false);
  assert.doesNotThrow(() => assertUniqueDictionaryEntityIds(normalizeImportedDictionary(obsoleteChildIds)));
  assert.equal(legacyConvertedImport.dictionary.settings.search.fields.lemma.fuzzy, true);
  assert.equal(legacyConvertedImport.dictionary.settings.search.etymologyAutocomplete.fuzzy, true);
  assert.equal(legacyConvertedImport.dictionary.entries[1].definitions[0].note, "legacy definition note");
  assert.equal(Object.hasOwn(legacyConvertedImport.dictionary.entries[1].definitions[0], "notes"), false);
  // The legacy "morphology" view splits in place; the shared settings rule then appends missing views.
  assert.deepEqual(legacyConvertedImport.dictionary.settings.toolNavOrder.slice(0, 4), [
    "editor",
    "morphology-functions",
    "morphology-tables",
    "settings",
  ]);
  assert.equal(legacyConvertedImport.dictionary.settings.toolNavOrder.length, DEFAULT_TOOL_NAV_ORDER.length);
  assert.ok(legacyConvertedImport.report.repairs.length);

  // One invalid rule would silently disable every custom search rule, so the
  // import boundary rejects the whole set with the form's error codes.
  assert.throws(
    () => conversionService.importDictionaryFromJsonPayload({
      name: "Bad search rules",
      settings: { search: { normalization: { customRules: [{ canonical: "a", variants: ["á"] }, { canonical: "", variants: ["x"] }] } } },
    }),
    (error) => {
      const problem = record(error);
      assert.equal(problem.code, "invalid_search_normalization_rule");
      assert.equal(problem.status, 400);
      const first = records(record(problem.details).errors)[0];
      return first.index === 1 && first.code === "empty_canonical";
    },
  );
  assert.throws(
    () => conversionService.importDictionaryFromJsonPayload({
      name: "Non-array search rules",
      settings: { search: { normalization: { customRules: "a=á" } } },
    }),
    (error) => record(error).code === "invalid_search_normalization_rule"
      && records(record(record(error).details).errors)[0].code === "invalid_rules",
  );

  const convertedImport = conversionService.importDictionaryFromJsonPayload({
    id: "dict-22222222-2222-4222-8222-222222222222",
    name: "Converted",
    entries: [{ lemma: "converted", definitions: [{ meaning: "ok" }] }],
  });
  assert.equal(convertedImport.dictionary.id, "dict-22222222-2222-4222-8222-222222222222");
  assert.equal(convertedImport.report.sourceProfile, "legacy-json");
  const convertedExport = conversionService.exportDictionarySnapshot(convertedImport.dictionary, {
    format: "json",
    profile: "portable-json",
  });
  assert.equal(convertedExport.format, "json");
  assert.equal(convertedExport.profile, "portable-json");
  assert.equal(convertedExport.extension, "json");
  assert.equal(convertedExport.payload.id, convertedImport.dictionary.id);

  const ids = Array.from({ length: 25 }, (_, index) => "sample-" + index);
  const withDuplicates = normalizeDictionary({
    entries: [...ids, ...ids.toReversed()].map(id => ({ id })),
    corpus: { items: [{ id: ids[0] }] },
  });
  assert.throws(() => assertUniqueDictionaryEntityIds(withDuplicates), error => {
    const problem = record(error);
    assert.equal(problem.code, "duplicate_entity_ids");
    assert.deepEqual(record(problem.details).duplicates, ids.slice(0, 20).map((id, index) => ({
      id, types: index ? ["entry"] : ["entry", "corpusItem"],
    })));
    return true;
  });
  const brokenLinks = ids.map(itemId => ({ itemId }));
  assert.throws(() => conversionService.importDictionaryFromJsonPayload({
    entries: [{ id: "word", definitions: [{ id: "sense", examples: brokenLinks }] }],
  }), error => {
    const problem = record(error);
    assert.equal(problem.code, "invalid_example_reference");
    assert.deepEqual(record(problem.details).examples, ids.slice(0, 20).map(itemId => ({
      entryId: "word", definitionId: "sense", itemId,
    })));
    return true;
  });

  assert.throws(
    () => conversionService.importDictionaryFromJsonPayload({ unrelated: true }),
    { status: 400 },
  );

  assert.throws(
    () => {
      const duplicate = normalizeDictionary({
        entries: [{ id: "shared-id", lemma: "a" }],
        corpus: { items: [{ id: "shared-id", content: "x" }] },
      });
      assertUniqueDictionaryEntityIds(duplicate);
    },
    (error) => {
      const problem = record(error);
      const duplicate = records(record(problem.details).duplicates)[0];
      assert.ok(Array.isArray(duplicate.types));
      return problem.status === 409 && duplicate.id === "shared-id"
        && duplicate.types.includes("entry") && duplicate.types.includes("corpusItem");
    },
  );

  assert.throws(
    () => {
      const duplicate = normalizeDictionary({
        entries: [
          { id: "shared-entry-id", lemma: "a" },
          { id: "shared-entry-id", lemma: "b" },
        ],
      });
      assertUniqueDictionaryEntityIds(duplicate);
    },
    { status: 409 },
  );

  assert.throws(
    () => {
      const duplicate = normalizeDictionary({
        entries: [{ id: "shared-cross-type-id", lemma: "a" }],
        settings: { ipa: { mappings: [{ from: "a", to: "b" }] } },
        morphology: { slots: [{ id: "shared-cross-type-id", tables: [morphologyTableFixture("table")] }] },
        corpus: { items: [{ id: "shared-cross-type-id", content: "x" }] },
      });
      assertUniqueDictionaryEntityIds(duplicate);
    },
    { status: 409 },
  );

  assert.throws(
    () => {
      const duplicate = normalizeDictionary({
        entries: [
          {
            id: "entry-one",
            lemma: "a",
            definitions: [{ id: "shared-definition-id", meaning: "a" }],
          },
          {
            id: "entry-two",
            lemma: "b",
            definitions: [{ id: "shared-definition-id", meaning: "b" }],
          },
        ],
      });
      assertUniqueDictionaryEntityIds(duplicate);
    },
    { status: 409 },
  );

  assert.throws(
    () => {
      const duplicate = normalizeDictionary({
        entries: [{ id: "shared-config-id", lemma: "a" }],
        morphology: { slots: [{ id: "shared-config-id", tables: [morphologyTableFixture("table")] }] },
      });
      assertUniqueDictionaryEntityIds(duplicate);
    },
    { status: 409 },
  );

  const textOnlyIpa = normalizeDictionary({
    id: "dict-static",
    settings: { ipa: { mappings: [{ from: "a", to: "b" }] } },
  });
  assert.deepEqual(textOnlyIpa.settings.ipa.mappings, [{ from: "a", to: "b", before: "", after: "" }]);
}

// Shared ancestors, cycles and multiple roots must group by the etymology
// graph alone; the expected groups are spelled out rather than derived from
// the same model the repository uses.
async function checkRootTopologyShapes(repository: Repository) {
  const previousState = await repository.readState();
  const entry = (key: string, lemma: string, sources: string[] = []) => ({
    id: `entry-topo-${key}`,
    lemma,
    etymology: {
      sources: sources.map((source) => (source.startsWith("text:")
        ? { entryId: "", text: source.slice(5) }
        : { entryId: `entry-topo-${source}`, text: source })),
    },
  });
  const dictionary = await repository.createDictionary(normalizeDictionary({
    id: "dict-root-topology-shapes",
    name: "Root Topology Shapes",
    entries: [
      entry("t", "tree"),
      entry("l", "leaf", ["t"]),
      entry("r", "root-branch", ["t"]),
      entry("d", "diamond", ["l", "r"]),
      entry("a", "alef", ["b"]),
      entry("b", "bet", ["a"]),
      entry("x", "xi", ["a"]),
      entry("u", "under"),
      entry("p", "pa", ["u", "q"]),
      entry("q", "qa", ["p"]),
      entry("m", "mono"),
      entry("n", "nu"),
      entry("k", "kappa", ["m", "n"]),
      entry("z", "zeta", ["text:lost"]),
      entry("y", "ypsilon", ["z"]),
    ],
  }));
  const id = (key: string) => `entry-topo-${key}`;
  const base = `/api/dictionaries/${encodeURIComponent(dictionary.id)}` as const;
  try {
    const expectedGroups = ([
      ["a", ["b", "x"]],
      ["b", ["a", "x"]],
      ["m", ["k"]],
      ["n", ["k"]],
      ["t", ["d", "l", "r"]],
      ["u", ["p", "q"]],
      ["z", ["y"]],
    ] as const).map(([rootKey, derivedKeys]) => ({ rootId: id(rootKey), derivedIds: derivedKeys.map(id) }));
    const groupsResult = await callApi(repository, "GET", `${base}/root-groups?sort=lemmaAsc&limit=100`);
    assert.equal(groupsResult.statusCode, 200);
    const actualGroups = [];
    for (const group of groupsResult.body.items) {
      const entriesResult = await callApi(repository, "GET", `${base}/root-groups/${encodeURIComponent(group.root.id)}/entries?sort=lemmaAsc`);
      assert.equal(group.derivedCount, entriesResult.body.items.length);
      actualGroups.push({ rootId: group.root.id, derivedIds: entriesResult.body.items.map((item) => item.id) });
    }
    assert.deepEqual(actualGroups, expectedGroups, "root groups follow shared ancestors and cycles, never intermediate entries");
    await assertRootGroupQueryConsistency(repository, dictionary, {});
    await assertRootGroupQueryConsistency(repository, dictionary, { q: "xi" });
    await assertRootGroupQueryConsistency(repository, dictionary, { sort: "lemmaDesc" });

    const locate = (key: string, extra = "") => callApi(
      repository,
      "GET",
      `${base}/root-groups/location?entryId=${encodeURIComponent(id(key))}&sort=lemmaAsc&limit=100${extra}`,
    );
    let located = await locate("x", `&preferredRootId=${encodeURIComponent(id("b"))}`);
    assert.ok(located.body.location.found);
    assert.deepEqual(
      [located.body.location.found, located.body.location.rootId, located.body.location.groupIndex],
      [true, id("b"), 1],
      "a cycle descendant can be located under either cycle root",
    );
    located = await locate("d");
    assert.ok(located.body.location.found);
    assert.deepEqual([located.body.location.rootId, located.body.location.groupIndex], [id("t"), 4]);
    located = await locate("k");
    assert.ok(located.body.location.found);
    assert.equal(located.body.location.rootId, id("m"), "without a position, the first candidate group wins");
    located = await locate("k", "&nearGroupIndex=6");
    assert.ok(located.body.location.found);
    assert.deepEqual(
      [located.body.location.rootId, located.body.location.groupIndex],
      [id("n"), 3],
      "a multi-root entry is located under the candidate group nearest the given position",
    );
    located = await locate("k", "&nearGroupIndex=1");
    assert.ok(located.body.location.found);
    assert.equal(located.body.location.rootId, id("m"));
    located = await locate("k", `&nearGroupIndex=6&preferredRootId=${encodeURIComponent(id("m"))}`);
    assert.ok(located.body.location.found);
    assert.equal(located.body.location.rootId, id("m"), "a preferred root overrides the position");
    await assert.rejects(
      () => locate("k", "&nearGroupIndex=-1"),
      { status: 400, code: "invalid_near_group_index" },
    );
    await assert.rejects(
      () => locate("d", `&preferredRootId=${encodeURIComponent(id("r"))}`),
      { status: 400, code: "invalid_root_context" },
      "an intermediate entry is not a root context",
    );

    const analysis = await callApi(repository, "POST", `${base}/analysis/query`, {
      widgets: [{ id: "families", type: "rootFamilyRanking" }],
    });
    assert.equal(analysis.statusCode, 200);
    assert.equal(analysis.body.widgets.families.familyCount, 7);
    assert.deepEqual(
      analysis.body.widgets.families.rows.map((row) => [row.lemma, row.derivedEntryCount]),
      [["tree", 3], ["alef", 2], ["bet", 2], ["under", 2], ["mono", 1], ["nu", 1], ["zeta", 1]],
    );
  } finally {
    await repository.deleteDictionary(dictionary.id);
    if (previousState.activeDictionaryId) {
      await repository.activateDictionary(previousState.activeDictionaryId);
    }
  }
}

async function checkReadApiConsistency(repository: Repository) {
  const previousState = await repository.readState();
  const table = morphologyTableFixture("mtable-n-main", {
    title: "N table",
    matchRules: [{ all: ["n"], none: [] }],
    columnLabels: ["", ""],
    sources: [["{lemma}-generated", "{a=o}"]],
  });
  const dictionary = await repository.createDictionary(normalizeDictionary({
    id: "dict-read-api-consistency",
    name: "Read API Consistency",
    tagRegistry: [
      { tag: "n", partOfSpeech: true, displayLabel: "Noun Display" },
      { tag: "v", partOfSpeech: true, displayLabel: "Verb Display" },
      { tag: "adj", partOfSpeech: true },
      { tag: "motion", partOfSpeech: false, displayLabel: "Motion Display" },
    ],
    morphology: {
      functions: { leftV: "a,e,i,o,u", rightV: "a,e,i,o,u" },
      slots: [{ id: "mslot-n", tables: [table] }],
    },
    corpus: { items: [{ id: "corpus-read-alpha", content: "alpha example" }] },
    entries: [
      {
        id: "entry-alpha",
        lemma: "alpha",
        pronunciation: "/alpha/",
        tags: ["n", "motion"],
        definitions: [{ id: "def-alpha", meaning: "mirror meaning", examples: [{ itemId: "corpus-read-alpha" }], note: "alpha note" }],
        etymology: { sources: [{ entryId: "", text: "root" }], description: "source note" },
        notes: "entry note",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-03T00:00:00.000Z",
      },
      {
        id: "entry-beta",
        lemma: "beta",
        pronunciation: "/beta/",
        tags: ["v", "n", "derived"],
        definitions: [{ id: "def-beta", meaning: "movement" }],
        etymology: { sources: [{ entryId: "entry-alpha", text: "alpha" }, { entryId: "", text: "root" }], description: "" },
        morphologyTables: [{
          tableId: table.id,
          overrides: [morphologyFormOverride(table, 0, 0, "manual-beta-form")],
        }],
        createdAt: "2026-01-02T23:59:59.999Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
      {
        id: "entry-gamma",
        lemma: "gamma",
        pronunciation: "/gamma/",
        tags: ["topic"],
        definitions: [{ id: "def-gamma", meaning: "topic only" }],
        createdAt: "2026-01-03T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "entry-delta",
        lemma: "delta",
        pronunciation: "",
        tags: [],
        definitions: [{ id: "def-delta", meaning: "untagged" }],
        createdAt: "2026-01-04T00:00:00.000Z",
        updatedAt: "2026-01-04T00:00:00.000Z",
      },
      {
        id: "entry-same-a",
        lemma: "same",
        tags: ["adj"],
        definitions: [{ id: "def-same-a", meaning: "first same lemma" }],
        createdAt: "2026-01-05T00:00:00.000Z",
        updatedAt: "2026-01-05T00:00:00.000Z",
      },
      {
        id: "entry-same-b",
        lemma: "same",
        tags: ["adj"],
        definitions: [{ id: "def-same-b", meaning: "second same lemma" }],
        createdAt: "2026-01-06T00:00:00.000Z",
        updatedAt: "2026-01-06T00:00:00.000Z",
      },
      {
        id: "entry-empty",
        lemma: "empty",
        pronunciation: "",
        tags: [],
        definitions: [],
        createdAt: "2026-01-07T00:00:00.000Z",
        updatedAt: "2026-01-07T00:00:00.000Z",
      },
    ],
  }));

  try {
    await assertEntryQueryConsistency(repository, dictionary, {});
    await assertEntryQueryConsistency(repository, dictionary, { q: "mirror" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "Noun Display" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "source note" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "/beta/" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "alpha-generated" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "manual-beta-form" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "olpha" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "mrmeaning", fuzzyFields: "definitions" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "nd", fuzzyFields: "tags" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "mrmeaning", fuzzyFields: "tags" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "alpha-generated", fields: "morphology" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "alpha-generated", fields: "definitions" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "alpha example", fields: "examples" });
    await assertEntryQueryConsistency(repository, dictionary, { q: "alpha example", fields: "notes" });
    await assertEntryQueryConsistency(repository, dictionary, { part: "n" });
    await assertEntryQueryConsistency(repository, dictionary, { part: "v" });
    await assertEntryQueryConsistency(repository, dictionary, { part: "adj" });
    await assertEntryQueryConsistency(repository, dictionary, { part: NO_PART_FILTER_VALUE });
    await assertEntryQueryConsistency(repository, dictionary, { sort: "lemmaDesc" });
    await assertEntryQueryConsistency(repository, dictionary, { sort: "updatedAsc" });
    await assertEntryQueryConsistency(repository, dictionary, { sort: "updatedDesc" });
    await assertEntryQueryConsistency(repository, dictionary, { sort: "createdAsc" });
    await assertEntryQueryConsistency(repository, dictionary, { sort: "createdDesc" });
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { presence: { definition: false } },
      ["entry-empty"],
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { presence: { example: true } },
      ["entry-alpha"],
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { presence: { entryNote: true } },
      ["entry-alpha"],
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { presence: { source: true } },
      ["entry-alpha", "entry-beta"],
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { presence: { ipa: false } },
      ["entry-delta", "entry-empty", "entry-same-a", "entry-same-b"],
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { presence: { tag: false } },
      ["entry-delta", "entry-empty"],
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { tagCount: { min: 2 } },
      ["entry-alpha", "entry-beta"],
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { sourceCount: { min: 2, max: 2 } },
      ["entry-beta"],
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { activityDay: { field: "created", day: "2026-01-02" } },
      ["entry-beta"],
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      { presence: { source: true } },
      ["entry-beta"],
      { q: "movement", fields: "definitions" },
    );
    await assertStructuredEntryFilter(
      repository,
      dictionary.id,
      {
        tags: { values: ["n"], mode: "all" },
        presence: { source: true },
      },
      ["entry-alpha", "entry-beta"],
    );
    await assertRootGroupQueryConsistency(repository, dictionary, {});
    await assertRootGroupQueryConsistency(repository, dictionary, { q: "movement" });
    await assertRootGroupQueryConsistency(repository, dictionary, { q: "manual-beta-form" });
    await assertRootGroupQueryConsistency(repository, dictionary, { q: "mrmeaning", fuzzyFields: "definitions" });
    await assertRootGroupQueryConsistency(repository, dictionary, { sort: "lemmaDesc" });

    const registryPage = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/tag-registry`);
    assert.equal(registryPage.statusCode, 200);
    const usedParts = registryPage.body.tags.filter((row) => row.partOfSpeech && row.entryCount > 0);
    assert.deepEqual(usedParts.map((row) => row.tag).sort(), expectedParts(dictionary));
    assert.equal(usedParts.find((row) => row.tag === "n")?.displayLabel, "Noun Display");

    const entryPage = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries?sort=lemmaAsc&limit=3`);
    assert.equal(entryPage.statusCode, 200);
    assert.equal(entryPage.body.items.length, 3);
    assert.equal(entryPage.body.pageInfo.hasMore, true);
    assert.ok(entryPage.body.pageInfo.nextCursor);
    assert.ok(entryPage.body.pageInfo.windowCursor);
    const nextPage = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries?sort=lemmaAsc&limit=100&cursor=${encodeURIComponent(entryPage.body.pageInfo.nextCursor)}`,
    );
    assert.equal(nextPage.statusCode, 200);
    assert.deepEqual(
      [...entryPage.body.items, ...nextPage.body.items].map((entry) => entry.id),
      expectedEntryIds(dictionary, { sort: "lemmaAsc" }),
    );

    const orderedEntryIds = expectedEntryIds(dictionary, { sort: "lemmaAsc" });
    const locatedEntryId = required(orderedEntryIds.at(-1));
    const locatedEntry = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/${encodeURIComponent(locatedEntryId)}/location?sort=lemmaAsc&limit=2`,
    );
    assert.equal(locatedEntry.statusCode, 200);
    assert.equal(locatedEntry.body.location.found, true);
    assert.equal(locatedEntry.body.location.entryId, locatedEntryId);
    assert.equal(locatedEntry.body.location.resultIndex, orderedEntryIds.length - 1);
    assert.equal(locatedEntry.body.location.windowOffset, Math.floor((orderedEntryIds.length - 1) / 2) * 2);
    assert.ok(locatedEntry.body.items.some((entry) => entry.id === locatedEntryId));
    assert.ok(locatedEntry.body.pageInfo.windowCursor);

    const excludedEntry = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/${encodeURIComponent(locatedEntryId)}/location?part=missing-part&limit=2`,
    );
    assert.equal(excludedEntry.statusCode, 200);
    assert.equal(excludedEntry.body.location.found, false);
    assert.equal(excludedEntry.body.location.reason, "not_in_results");
    assert.deepEqual(excludedEntry.body.items, []);

    const betaFilter = JSON.stringify({ sourceCount: { min: 2 } });
    const locatedFilteredEntry = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/entry-beta/location?filter=${encodeURIComponent(betaFilter)}&limit=2`,
    );
    assert.equal(locatedFilteredEntry.statusCode, 200);
    assert.equal(locatedFilteredEntry.body.location.found, true);
    assert.deepEqual(locatedFilteredEntry.body.items.map((entry) => entry.id), ["entry-beta"]);

    const locatedFilteredSearchEntry = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/entry-beta/location?filter=${encodeURIComponent(betaFilter)}&q=movement&fields=definitions&limit=2`,
    );
    assert.equal(locatedFilteredSearchEntry.statusCode, 200);
    assert.equal(locatedFilteredSearchEntry.body.location.found, true);
    assert.deepEqual(locatedFilteredSearchEntry.body.items.map((entry) => entry.id), ["entry-beta"]);

    const excludedFilteredEntry = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/entry-alpha/location?filter=${encodeURIComponent(betaFilter)}&limit=2`,
    );
    assert.equal(excludedFilteredEntry.statusCode, 200);
    assert.equal(excludedFilteredEntry.body.location.found, false);
    assert.equal(excludedFilteredEntry.body.location.reason, "not_in_results");

    await assert.rejects(
      () => repository.locateEntryQueryWindow(dictionary.id, "entry-does-not-exist", { limit: 2 }),
      { status: 404, code: "entry_not_found" },
    );

    const rootPage = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups?sort=lemmaAsc&limit=2`);
    assert.equal(rootPage.statusCode, 200);
    assert.equal(rootPage.body.items.length, 2);
    assert.equal(rootPage.body.pageInfo.hasMore, true);
    assert.ok(rootPage.body.pageInfo.nextCursor);
    assert.ok(rootPage.body.pageInfo.windowCursor);
    const nextRootGroupPage = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups?sort=lemmaAsc&limit=100&cursor=${encodeURIComponent(rootPage.body.pageInfo.nextCursor)}`,
    );
    assert.equal(nextRootGroupPage.statusCode, 200);
    assert.deepEqual(
      [...rootPage.body.items, ...nextRootGroupPage.body.items].map((group) => group.root.id),
      expectedRootGroupSnapshot(dictionary, { sort: "lemmaAsc" }).map((group) => group.rootId),
    );

    const rootSnapshot = expectedRootGroupSnapshot(dictionary, { sort: "lemmaAsc" });
    const locatedRootGroup = rootSnapshot.find((group) => group.derivedIds.length > 0);
    assert.ok(locatedRootGroup, "root locator fixture must contain a derived entry");
    const locatedDerivedId = locatedRootGroup.derivedIds[0];
    const locatedRoot = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups/location?entryId=${encodeURIComponent(locatedDerivedId)}&sort=lemmaAsc&limit=1`,
    );
    assert.equal(locatedRoot.statusCode, 200);
    assert.equal(locatedRoot.body.location.found, true);
    assert.equal(locatedRoot.body.location.entryId, locatedDerivedId);
    assert.equal(locatedRoot.body.location.rootId, locatedRootGroup.rootId);
    assert.equal(locatedRoot.body.location.groupIndex, rootSnapshot.indexOf(locatedRootGroup));
    assert.equal(locatedRoot.body.location.windowOffset, rootSnapshot.indexOf(locatedRootGroup));
    assert.equal(locatedRoot.body.items[0]?.root?.id, locatedRootGroup.rootId);
    assert.ok(locatedRoot.body.pageInfo.windowCursor);
    assert.ok(locatedRoot.body.pageInfo.windowMetrics.length > 0);

    const excludedRoot = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups/location?entryId=${encodeURIComponent(locatedDerivedId)}&q=no-such-root-result&limit=1`,
    );
    assert.equal(excludedRoot.statusCode, 200);
    assert.equal(excludedRoot.body.location.found, false);
    assert.ok(["not_in_results", "root_context_not_in_results"].includes(excludedRoot.body.location.reason));

    await assert.rejects(
      () => repository.locateRootGroupQueryWindow(dictionary.id, locatedDerivedId, {
        preferredRootId: "entry-does-not-exist",
        limit: 1,
      }),
      { status: 400, code: "invalid_root_context" },
    );
    await assert.rejects(
      () => callApi(
        repository,
        "GET",
        `/api/dictionaries/${encodeURIComponent(dictionary.id)}/root-groups/location?limit=1`,
      ),
      { status: 400, code: "invalid_entry_location_target" },
    );
  } finally {
    await repository.deleteDictionary(dictionary.id);
    if (previousState.activeDictionaryId) {
      await repository.activateDictionary(previousState.activeDictionaryId);
    }
  }

  const noConfiguredPartDictionary = await repository.createDictionary(normalizeDictionary({
    id: "dict-read-api-no-configured-part",
    name: "Read API No Configured Part",
    tagRegistry: [{ tag: "topic", partOfSpeech: false, displayLabel: "Topic Display" }],
    entries: [
      { id: "entry-topic-first", lemma: "topic first", tags: ["topic", "n"], definitions: [{ id: "def-topic", meaning: "topic" }] },
      { id: "entry-n-first", lemma: "noun first", tags: ["n", "topic"], definitions: [{ id: "def-n", meaning: "noun" }] },
    ],
  }));

  try {
    await assertEntryQueryConsistency(repository, noConfiguredPartDictionary, { part: "topic" });
    const apiResult = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(noConfiguredPartDictionary.id)}/tag-registry`);
    assert.equal(apiResult.statusCode, 200);
    assert.deepEqual(apiResult.body.tags.filter((row) => row.partOfSpeech), []);
  } finally {
    await repository.deleteDictionary(noConfiguredPartDictionary.id);
    if (previousState.activeDictionaryId) {
      await repository.activateDictionary(previousState.activeDictionaryId);
    }
  }
}

type Stage = keyof typeof CONTRACT_STAGES;
async function runRepositoryContractTests({ createRepository, stopAfter = "all" }: {
  createRepository: () => ReturnType<typeof createTempSqliteRepository>;
  stopAfter?: Stage;
}) {
  assert.ok(
    Object.hasOwn(CONTRACT_STAGES, stopAfter),
    `Unknown repository contract stopAfter stage: ${stopAfter}`,
  );
  const shouldStopAfter = (stage: Stage) => CONTRACT_STAGES[stage] >= CONTRACT_STAGES[stopAfter];
  const { repository, cleanup } = await createRepository();
  try {
    await repository.ensureDataStore();

    let state = await repository.readState();
    assert.equal(state.activeDictionaryId, "");
    assert.deepEqual(state.dictionaries, []);
    assert.equal(state.uiLanguage, "zh");
    assert.equal(state.uiTheme, "light");
    assert.equal(state.uiSkin, "classic");

    const first = await repository.createDictionary(normalizeDictionary({
      name: "First",
      language: "one",
      tagRegistry: ["n", "v"].map((tag) => ({ tag, partOfSpeech: true })),
    }));
    const second = await repository.createDictionary(normalizeDictionary({ name: "Second", language: "two" }));

    state = await repository.readState();
    assert.equal(state.activeDictionaryId, second.id);
    assert.deepEqual(state.dictionaries.map((dictionary) => dictionary.id), [first.id, second.id]);

    await repository.activateDictionary(first.id);
    assert.equal((await repository.readState()).activeDictionaryId, first.id);

    const activeExport = await repository.exportDictionary();
    assert.equal(activeExport.id, first.id);
    const portable = await callApi(repository, "GET", `/api/export?dictionaryId=${encodeURIComponent(first.id)}&profile=portable-json`);
    assert.equal(portable.statusCode, 200);
    assert.equal(portable.body.id, first.id);
    await assertRejectStatus(
      callApi(repository, "GET", `/api/export?dictionaryId=${encodeURIComponent(first.id)}&format=xlsx`),
      400,
      "unsupported export format",
    );
    if (shouldStopAfter("lifecycle")) {
      return { completedStage: "lifecycle" };
    }

    const renamed = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/meta`, {
      name: "First Renamed",
      language: "renamed",
      description: "meta only",
    });
    assert.equal(renamed.statusCode, 200);
    assert.equal(renamed.body.name, "First Renamed");
    assert.equal(renamed.body.language, "renamed");
    const removedSnapshotPut = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}`, {
      name: "Must Not Replace Snapshot",
    });
    assert.equal(removedSnapshotPut.handled, false, "full snapshot PUT should not be routed");

    const savedRoot = await repository.saveEntry(first.id, {
      lemma: "root",
      tags: ["n"],
      definitions: [{ meaning: "root meaning" }],
    });
    assert.equal(savedRoot.entry.tags[0], "n");
    assert.equal(savedRoot.entry.definitions[0].meaning, "root meaning");
    assert.deepEqual(savedRoot.summary, { entryCount: 1, rootCount: 1 });
    const rootEntryId = savedRoot.entry.id;
    const explicitPostIdError = await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(first.id)}/entries`, {
        id: rootEntryId,
        lemma: "must not overwrite through POST",
        definitions: [],
      }),
      400,
      "entry collection POST rejects client-provided IDs",
    );
    assert.equal(explicitPostIdError.code, "entry_id_not_allowed");
    assert.equal(required(await repository.getEntry(first.id, rootEntryId)).lemma, "root");

    const savedWithNewEntry = await repository.saveEntry(first.id, {
      lemma: "new entry",
      tags: [" tag ", null, "tag", "null"],
      definitions: [{ meaning: "new" }],
    });
    assert.equal(savedWithNewEntry.id, first.id);
    assert.equal(savedWithNewEntry.entry.lemma, "new entry");
    assert.deepEqual(savedWithNewEntry.entry.tags, ["null", "tag"]);
    const repositoryEntryId = savedWithNewEntry.entry.id;
    assert.equal(required(await repository.getEntry(first.id, repositoryEntryId)).lemma, "new entry");

    const savedWithoutDefinitions = await repository.saveEntry(first.id, { lemma: "definitionless", definitions: [] });
    assert.deepEqual(savedWithoutDefinitions.entry.definitions, []);

    const entriesPage = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/entries`);
    assert.equal(entriesPage.handled, true);
    assert.equal(entriesPage.statusCode, 200);
    assert.equal(entriesPage.body.items.length, 3);
    assert.equal(typeof entriesPage.body.pageInfo, "object");
    assert.equal(Object.hasOwn(entriesPage.body.items[0], "definitions"), false);
    assert.equal(Array.isArray(entriesPage.body.items[0].definitionPreviews), true);

    const apiCreated = await callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(first.id)}/entries`, {
      lemma: "api entry",
      definitions: [{ meaning: "created through API" }],
    });
    assert.equal(apiCreated.statusCode, 201);
    assert.match(apiCreated.body.entry.id, /^entry-/);
    assert.equal(apiCreated.body.entry.lemma, "api entry");
    assert.equal(apiCreated.body.summary.entryCount, 4);
    const apiEntryId = apiCreated.body.entry.id;

    const apiDetail = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/entries/${encodeURIComponent(apiEntryId)}`);
    assert.equal(apiDetail.statusCode, 200);
    assert.equal(apiDetail.body.definitions[0].meaning, "created through API");

    const apiUpdated = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/entries/${encodeURIComponent(apiEntryId)}`, {
      ...apiDetail.body,
      lemma: "api entry updated",
    });
    assert.equal(apiUpdated.statusCode, 200);
    assert.equal(apiUpdated.body.entry.lemma, "api entry updated");
    assert.equal(apiUpdated.body.summary.entryCount, 4);

    const apiDerived = await callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(first.id)}/entries`, {
      lemma: "derived smoke",
      pronunciation: "/derived/",
      tags: ["v", "derived"],
      definitions: [{ meaning: "derived from root" }],
      etymology: { sources: [{ entryId: rootEntryId, text: "root" }], description: "" },
    });
    assert.equal(apiDerived.statusCode, 201);
    assert.equal(apiDerived.body.summary.rootCount, 4);
    const derivedEntryId = apiDerived.body.entry.id;
    if (shouldStopAfter("entryCrud")) {
      return { completedStage: "entryCrud" };
    }

    const derivedSearch = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/entries?q=derived`);
    assert.equal(derivedSearch.statusCode, 200);
    assert.equal(derivedSearch.body.items.length, 1);
    assert.equal(derivedSearch.body.items[0].lemma, "derived smoke");
    assert.deepEqual(derivedSearch.body.items[0].definitionPreviews.map((definition) => definition.meaning), ["derived from root"]);

    const taggedSearch = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/entries?part=v&tags=derived&tagMode=all&limit=1`);
    assert.equal(taggedSearch.statusCode, 200);
    assert.equal(taggedSearch.body.items.length, 1);
    assert.equal(taggedSearch.body.pageInfo.total, 1);

    const sortedPage = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/entries?limit=2&sort=lemmaAsc`);
    assert.equal(sortedPage.statusCode, 200);
    assert.equal(sortedPage.body.items.length, 2);
    assert.equal(sortedPage.body.pageInfo.hasMore, true);
    assert.ok(sortedPage.body.pageInfo.nextCursor);
    assert.ok(sortedPage.body.pageInfo.windowCursor);

    const registryResult = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/tag-registry`);
    assert.equal(registryResult.statusCode, 200);
    assert.equal(registryResult.body.tags.some((row) => row.tag === "n" && row.partOfSpeech && row.entryCount === 1), true);
    assert.equal(registryResult.body.tags.some((row) => row.tag === "v" && row.partOfSpeech && row.entryCount === 1), true);
    assert.equal(registryResult.body.tags.some((row) => row.tag === "derived" && row.entryCount === 1), true);

    const rootRelations = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/entry-relations/${encodeURIComponent(rootEntryId)}`);
    assert.equal(rootRelations.statusCode, 200);
    assert.equal(rootRelations.body.derivedEntries.some((entry) => entry.id === derivedEntryId), true);

    const derivedRelations = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/entry-relations/${encodeURIComponent(derivedEntryId)}`);
    assert.equal(derivedRelations.statusCode, 200);
    assert.equal(derivedRelations.body.sources[0].matchedEntryId, rootEntryId);
    assert.ok(derivedRelations.body.sources[0].matchedEntry);
    assert.equal(derivedRelations.body.sources[0].matchedEntry.id, rootEntryId);
    assert.equal(derivedRelations.body.sources[0].matchedEntry.lemma, "root");

    const rootSearch = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/root-groups?q=derived&limit=100`);
    assert.equal(rootSearch.statusCode, 200);
    assert.equal(rootSearch.body.items.length, 1);
    assert.equal(rootSearch.body.items[0].root.id, rootEntryId);
    assert.equal(rootSearch.body.items[0].derivedCount, 1);
    assert.equal(rootSearch.body.items[0].matchedDerivedCount, 1);
    const derivedPage = await callApi(
      repository,
      "GET",
      `/api/dictionaries/${encodeURIComponent(first.id)}/root-groups/${encodeURIComponent(rootEntryId)}/entries?q=derived`,
    );
    assert.equal(derivedPage.statusCode, 200);
    assert.deepEqual(derivedPage.body.items.map((entry) => entry.id), [derivedEntryId]);
    assert.equal(derivedPage.body.items[0].rootGroupMatch, true);

    await checkReadApiConsistency(repository);
    await checkRootTopologyShapes(repository);
    if (shouldStopAfter("readApi")) {
      return { completedStage: "readApi" };
    }

    const deletedEntry = await callApi(repository, "DELETE", `/api/dictionaries/${encodeURIComponent(first.id)}/entries/${encodeURIComponent(apiEntryId)}`);
    assert.equal(deletedEntry.statusCode, 200);
    assert.deepEqual(Object.keys(deletedEntry.body), ["updatedAt", "summary"]);
    assert.ok(deletedEntry.body.updatedAt);
    assert.equal(deletedEntry.body.summary.entryCount, 4);
    await assertRejectStatus(
      callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/entries/${encodeURIComponent(apiEntryId)}`),
      404,
      "deleted entry lookup",
    );

    const otherSettings = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/settings`, {
      allowEmptyTags: false,
      docsAutoSave: true,
    });
    assert.equal(otherSettings.statusCode, 200);
    assert.equal(otherSettings.body.settings.allowEmptyTags, false);
    assert.equal(otherSettings.body.settings.docsAutoSave, true);
    const settingsBeforeBadRules = await repository.getDictionaryMeta(first.id);
    const badRuleError = await assertRejectStatus(
      callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/settings`, {
        search: { normalization: { customRules: [{ canonical: "a", variants: ["á"] }, { canonical: "b", variants: ["á"] }] } },
      }),
      400,
      "settings with conflicting search rules",
    );
    assert.equal(badRuleError.code, "invalid_search_normalization_rule");
    assert.deepEqual(
      records(record(badRuleError.details).errors).map(({ index, code }) => ({ index, code })),
      [{ index: 1, code: "conflicting_variant" }],
    );
    assert.equal((await repository.getDictionaryMeta(first.id)).updatedAt, settingsBeforeBadRules.updatedAt, "rejected settings are not written");
    const normalizedSettings = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/settings`, {
      search: { normalization: { customRules: [{ canonical: "a", variants: ["á"] }] } },
    });
    assert.equal(normalizedSettings.statusCode, 200);
    assert.deepEqual(normalizedSettings.body.settings.search.normalization.customRules, [{ canonical: "a", variants: ["á"] }]);

    const savedDocs = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/docs`, {
      markdown: "# Notes",
    });
    assert.equal(savedDocs.statusCode, 200);
    assert.equal(savedDocs.body.docs.markdown, "# Notes");

    const corpusCreated = await callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(first.id)}/corpus/items`, {
      item: { content: "corpus unit", group: " story " },
    });
    assert.equal(corpusCreated.statusCode, 201);
    assert.equal(corpusCreated.body.item.content, "corpus unit");
    assert.equal(corpusCreated.body.item.group, "story", "group names are trimmed");
    assert.match(corpusCreated.body.item.id, /^corpus-item-/);
    const corpusItemId = corpusCreated.body.item.id;

    const autosaved = await callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(first.id)}/autosave`, {
      docs: { markdown: "# Autosaved notes" },
      corpusItem: { id: corpusItemId, name: "", group: "story", content: "autosaved corpus unit" },
    });
    assert.equal(autosaved.statusCode, 200);
    assert.equal(required(autosaved.body.docs).markdown, "# Autosaved notes");
    assert.equal(required(autosaved.body.corpusItem).content, "autosaved corpus unit");

    const storyPage = await callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/corpus/items?group=story&limit=1`);
    assert.equal(storyPage.statusCode, 200);
    assert.deepEqual(storyPage.body.items.map((item) => item.content), ["autosaved corpus unit"]);
    assert.equal(storyPage.body.pageInfo.total, 1);
    await assertRejectStatus(
      callApi(repository, "GET", `/api/dictionaries/${encodeURIComponent(first.id)}/corpus/items?limit=0`),
      400,
      "corpus window limit must be positive",
    );
    await assertRejectStatus(
      callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/corpus/items/${corpusItemId}`, { item: { content: 3 } }),
      400,
      "corpus item fields must be strings",
    );

    await assertRejectStatus(
      callApi(repository, "POST", `/api/dictionaries/${encodeURIComponent(first.id)}/autosave`, {}),
      400,
      "empty autosave payload",
    );

    const savedMorphology = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/morphology`, {
      slots: [{ name: "Nouns", tables: [{ ...morphologyTableFixture("api", { title: "Nouns" }), id: "" }] }],
    });
    assert.equal(savedMorphology.statusCode, 200);
    assert.equal(savedMorphology.body.morphology.slots[0].name, "Nouns");
    assert.match(savedMorphology.body.morphology.slots[0].id, /^mslot-/);
    assert.match(savedMorphology.body.morphology.slots[0].tables[0].id, /^mtable-/);
    await assertRejectStatus(
      callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/morphology`, {
        morphology: { slots: [{ tables: [morphologyTableFixture("broken", { sources: [["{a}"]] })] }] },
      }),
      400,
      "invalid morphology syntax save",
    );

    const firstIpa = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/settings/ipa`, {
      mappings: [{ from: "a", to: "ɑ" }],
    });
    assert.equal(firstIpa.statusCode, 200);
    assert.equal(firstIpa.body.settings.ipa.mappings[0].to, "ɑ");
    const ipaWithKeyboard = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/settings/ipa`, {
      mappings: [{ from: "a", to: "ɐ" }],
      ipaKeyboard: ["ɐ", "ˈ"],
    });
    assert.equal(ipaWithKeyboard.body.settings.ipa.mappings[0].to, "ɐ");
    assert.deepEqual(ipaWithKeyboard.body.settings.ipaKeyboard, ["ɐ", "ˈ"], "one IPA save carries the keyboard with the rules");
    assert.equal(Object.hasOwn(ipaWithKeyboard.body.settings.ipa, "ipaKeyboard"), false);
    const ipaOnly = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/settings/ipa`, {
      mappings: [{ from: "a", to: "ɑ" }],
    });
    assert.deepEqual(ipaOnly.body.settings.ipaKeyboard, ["ɐ", "ˈ"], "omitting ipaKeyboard keeps the saved keyboard");
    const wrappedIpa = await callApi(repository, "PUT", `/api/dictionaries/${encodeURIComponent(first.id)}/settings/ipa`, {
      ipa: { mappings: [{ from: "a", to: "ɑ" }] },
      ipaKeyboard: ["ˈ", "ɑ"],
    });
    assert.deepEqual(wrappedIpa.body.settings.ipaKeyboard, ["ˈ", "ɑ"], "a wrapped ipa body still carries the keyboard");
    if (shouldStopAfter("modules")) {
      return { completedStage: "modules" };
    }

    const patchedEntries = await callApi(repository, "PATCH", `/api/dictionaries/${encodeURIComponent(first.id)}/entries`, {
      settings: { allowEmptyDefinitions: false },
      updates: [{ id: repositoryEntryId, patch: { tags: ["n", "root"] } }],
    });
    assert.equal(patchedEntries.statusCode, 200);
    assert.equal(patchedEntries.body.entries.length, 1);
    assert.equal(patchedEntries.body.entries[0].id, repositoryEntryId);
    assert.deepEqual(patchedEntries.body.entries[0].tags, ["n", "root"]);
    assert.equal(required(patchedEntries.body.settings).allowEmptyDefinitions, false);
    const patchRuleError = await assertRejectStatus(
      callApi(repository, "PATCH", `/api/dictionaries/${encodeURIComponent(first.id)}/entries`, {
        settings: { search: { normalization: { customRules: [{ canonical: "a", variants: [] }] } } },
        updates: [{ id: repositoryEntryId, patch: { tags: ["n"] } }],
      }),
      400,
      "patch with invalid search rules",
    );
    assert.equal(patchRuleError.code, "invalid_search_normalization_rule");
    assert.equal(records(record(patchRuleError.details).errors)[0].code, "empty_variants");
    await assertRejectStatus(
      callApi(repository, "PATCH", `/api/dictionaries/${encodeURIComponent(first.id)}/entries`, {
        updates: [{ id: repositoryEntryId, patch: { definitions: [] } }],
      }),
      400,
      "unsupported entry patch field",
    );
    await assertRejectStatus(
      callApi(repository, "PATCH", `/api/dictionaries/${encodeURIComponent(first.id)}/entries`, {
        updates: [{ id: repositoryEntryId, patch: { tags: "n" } }],
      }),
      400,
      "invalid entry patch tags",
    );
    await assertRejectStatus(
      callApi(repository, "PATCH", `/api/dictionaries/${encodeURIComponent(first.id)}/entries`, {
        updates: [{ id: repositoryEntryId, patch: { pronunciation: ["/n/"] } }],
      }),
      400,
      "invalid entry patch pronunciation",
    );

    await checkEntityIdSaveScopeInvariants(repository);
    await checkEntryAndIpaWriteContract(repository);
    await checkImportWriteContract(repository);
    await checkWorkspaceAndEntryBatchContract(repository);
    await checkEntryFilterFactsContract(repository);
    await checkAnalysisQueryContract(repository);
    await checkAnalysisFilters(repository);
    await checkTagSetAnalysisContract(repository);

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

    const liquidSkin = await callApi(repository, "PUT", "/api/preferences", { uiSkin: "liquid-glass" });
    assert.equal(liquidSkin.statusCode, 200);
    assert.equal(liquidSkin.body.uiSkin, "liquid-glass");

    const classicSkin = await callApi(repository, "PUT", "/api/preferences", { uiSkin: "classic" });
    assert.equal(classicSkin.statusCode, 200);
    assert.equal(classicSkin.body.uiSkin, "classic");
    const invalidSkinError = await assertRejectStatus(
      callApi(repository, "PUT", "/api/preferences", { uiSkin: "unknown" }),
      400,
      "invalid UI skin",
    );
    assert.equal(invalidSkinError.code, "invalid_ui_skin");

    const compactDensity = await callApi(repository, "PUT", "/api/preferences", { uiDensity: "compact" });
    assert.equal(compactDensity.statusCode, 200);
    assert.equal(compactDensity.body.uiDensity, "compact");
    assert.equal((await repository.readState()).uiDensity, "compact");
    const invalidDensityError = await assertRejectStatus(
      callApi(repository, "PUT", "/api/preferences", { uiDensity: "dense" }),
      400,
      "invalid UI density",
    );
    assert.equal(invalidDensityError.code, "invalid_ui_density");
    assert.equal((await repository.readState()).uiDensity, "compact");

    await assertRejectStatus(repository.importDictionary(first), 409, "duplicate import");
    await repository.importDictionary({ ...first, name: "First Overwritten" }, { overwrite: true });
    assert.equal((await repository.getDictionarySnapshot(first.id)).name, "First Overwritten");

    await repository.deleteDictionary(first.id);
    state = await repository.readState();
    assert.equal(state.activeDictionaryId, second.id);
    assert.deepEqual(state.dictionaries.map((dictionary) => dictionary.id), [second.id]);

    await assertRejectStatus(repository.activateDictionary(first.id), 404, "activate deleted dictionary");
    await assertRejectStatus(repository.exportDictionary(first.id), 404, "export deleted dictionary");

    const secondBeforeDuplicateCreate = await repository.getDictionaryMeta(second.id);
    await assertRejectStatus(
      repository.createDictionary({ id: second.id, name: "Must Not Overwrite" }),
      409,
      "create dictionary does not overwrite an existing dictionary id",
    );
    assert.equal((await repository.getDictionaryMeta(second.id)).name, secondBeforeDuplicateCreate.name);
    const generated = await repository.createDictionary({ name: "Generated" });
    assert.match(generated.id, /^dict-/);

    await assertRejectStatus(
      repository.importDictionary(normalizeDictionary({
        id: "dict-duplicate-entry-import",
        name: "Duplicate Entry Import",
        entries: [
          { id: "entry-import-duplicate", lemma: "a" },
          { id: "entry-import-duplicate", lemma: "b" },
        ],
      })),
      409,
      "duplicate entry id import",
    );
    await assertRejectStatus(
      repository.importDictionary(normalizeDictionary({
        id: "dict-cross-type-import",
        name: "Cross Type Import",
        entries: [{ id: "shared-import-id", lemma: "a" }],
        settings: { ipa: { mappings: [{ from: "a", to: "b" }] } },
        morphology: { slots: [{ id: "shared-import-id", tables: [morphologyTableFixture("table")] }] },
        corpus: { items: [{ id: "shared-import-id", content: "x" }] },
      })),
      409,
      "cross type duplicate id import",
    );

    await assertRejectStatus(repository.importDictionary({ id: "bad id", name: "Bad" }), 400, "invalid dictionary id import");
    const regeneratedImport = await repository.importDictionary(
      { id: "bad id", name: "Regenerated" },
      { regenerateId: true },
    );
    assert.match(regeneratedImport.id, /^dict-/);
    return { completedStage: "all" };
  } finally {
    await cleanup();
  }
}

export {
  checkModelNormalization,
  runRepositoryContractTests,
};
