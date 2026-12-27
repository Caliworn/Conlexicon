import type { Entry } from "../lib/dictionary-data-model.mts";
import { matchesError, record, records, required } from "./test-assertions.mts";
import type { SqliteDictionaryRepository as Repository } from "../lib/sqlite-dictionary-repository.mts";
import assert from "node:assert/strict";
import { createTempSqliteRepository, requireSqliteRuntime } from "./sqlite-check-utils.mts";
import { importDictionaryFromJsonPayload } from "../lib/dictionary-conversion-service.mts";
import { CorpusQualityService } from "../lib/corpus-quality-service.mts";
import { callApi } from "./router-contract.mts";

const DICTIONARY_ID = "dict-corpus-check";

function legacyDictionary() {
  return {
    id: DICTIONARY_ID,
    name: "Corpus check",
    entries: [
      {
        id: "entry-wapm",
        lemma: "wapm",
        tags: ["v"],
        definitions: [
          { id: "def-see", meaning: "see", example: String.raw`\gla wapm -a\n\glb see 3acc\n\ft saw them` },
          { id: "def-watch", meaning: "watch", example: "" },
        ],
      },
      {
        id: "entry-derived",
        lemma: "wapmun",
        tags: ["n"],
        definitions: [{ id: "def-derived", meaning: "sight" }],
        etymology: { sources: [{ entryId: "entry-wapm", text: "wapm" }] },
      },
    ],
    corpus: {
      blocks: [
        {
          id: "block-story",
          title: "Story",
          notes: "told by K.",
          unitIds: ["unit-1"],
          layers: [{ id: "layer-main", name: "Main", speaker: "K", unitIds: ["unit-2", "unit-1"] }],
        },
        { id: "block-empty", title: "", notes: "empty block note", unitIds: [] },
      ],
      units: [
        { id: "unit-1", content: String.raw`\gla a b\n\glb A B`, tags: ["t1"] },
        { id: "unit-2", content: "plain", attributes: { place: "here" } },
        { id: "unit-3", content: "orphan" },
      ],
    },
  };
}

function examplesOf(entry: Pick<Entry, "definitions"> | null) {
  assert.ok(entry);
  return entry.definitions.map((definition) => definition.examples.map((example) => example.itemId));
}

const ORDER_DICTIONARY_ID = "dict-corpus-order-check";

// Group order: moves, anchored creation, renames and merges, and group ExPex.
async function checkGroupOperations(repository: Repository) {
  const item = (id: string, group: string, content = id) => ({ id, group, content });
  const { dictionary } = importDictionaryFromJsonPayload({
    id: ORDER_DICTIONARY_ID,
    name: "Corpus order check",
    entries: [],
    corpus: {
      items: [
        ...["a0", "a1", "a2", "a3", "a4", "a5"].map((id) => item(id, "A")),
        item("b0", "B", String.raw`\gla b //` + "\nstray"),
        item("b1", "B", "% only a comment"),
        item("b2", "B", String.raw`\gla x \ft y`),
        item("e0", "Empty", ""),
        item("u0", ""),
      ],
    },
  });
  await repository.importDictionary(dictionary, { overwrite: true });
  const id = ORDER_DICTIONARY_ID;
  const base = `/api/dictionaries/${id}/corpus` as const;
  const db = repository.openDictionaryDatabase(id);
  const order = async (group: string) => (await repository.queryCorpusItems(id, { group, limit: 200 })).items.map((row) => row.id);
  const rows = () => new Map(db.prepare("SELECT id, group_name, position, updated_at FROM corpus_items").all()
    .map((row) => [row.id, `${row.group_name}|${row.position}|${row.updated_at}`]));
  const changedRows = (before: ReturnType<typeof rows>, after: ReturnType<typeof rows>) => [...after].filter(([key, value]) => before.get(key) !== value).map(([key]) => key).sort();
  const generation = () => repository.querySessionCache.generation(id);
  const move = (itemId: string, body: unknown) => callApi(repository, "POST", `${base}/items/${itemId}/move`, body);
  const rejectsWith = (promise: Promise<unknown>, code: string, fields?: { status?: number; details?: unknown }) =>
    assert.rejects(promise, matchesError({ code, ...fields }));

  // Moves: before and after, later and earlier; only the passed rows shift.
  let before = rows();
  let generationBefore = generation();
  let moved = await move("a0", { afterItemId: "a2" });
  assert.equal(moved.statusCode, 200);
  assert.deepEqual(moved.body.location, { group: "A", index: 2 });
  assert.deepEqual(await order("A"), ["a1", "a2", "a0", "a3", "a4", "a5"]);
  assert.deepEqual(changedRows(before, rows()), ["a0", "a1", "a2"], "a move writes only the rows it passes, and keeps their updatedAt");
  assert.ok(generation() > generationBefore, "a move advances the query session generation");
  assert.equal((await repository.getDictionaryMeta(id)).updatedAt, moved.body.updatedAt);
  await move("a5", { beforeItemId: "a1" });
  assert.deepEqual(await order("A"), ["a5", "a1", "a2", "a0", "a3", "a4"]);
  await move("a5", { beforeItemId: "a4" });
  assert.deepEqual(await order("A"), ["a1", "a2", "a0", "a3", "a5", "a4"]);
  await move("a4", { afterItemId: "a1" });
  assert.deepEqual(await order("A"), ["a1", "a4", "a2", "a0", "a3", "a5"]);
  before = rows();
  moved = await move("a2", { beforeItemId: "a4" });
  assert.deepEqual(await order("A"), ["a1", "a2", "a4", "a0", "a3", "a5"]);
  assert.deepEqual(changedRows(before, rows()), ["a2", "a4"], "moving to a neighbour writes two rows");
  assert.deepEqual(moved.body.location, { group: "A", index: 1 });
  before = rows();
  await move("a2", { afterItemId: "a1" });
  assert.deepEqual(changedRows(before, rows()), [], "a move to the current place writes nothing");
  // A gap left by a delete does not break the shifts.
  await repository.deleteCorpusItem(id, "a4");
  moved = await move("a1", { afterItemId: "a0" });
  assert.deepEqual(moved.body.location, { group: "A", index: 2 }, "list index counts surviving items across a gap");
  assert.deepEqual(await order("A"), ["a2", "a0", "a1", "a3", "a5"]);
  moved = await move("a5", { beforeItemId: "a2" });
  assert.deepEqual(moved.body.location, { group: "A", index: 0 });
  assert.deepEqual(await order("A"), ["a5", "a2", "a0", "a1", "a3"]);
  const positions = db.prepare("SELECT position FROM corpus_items WHERE group_name = 'A'").all().map((row) => row.position);
  assert.equal(new Set(positions).size, positions.length, "positions within a group never repeat");

  const invalidReason = (reason: string) => ({ status: 400, details: { reason } });
  await rejectsWith(move("a0", {}), "invalid_corpus_move", invalidReason("missing_target"));
  await rejectsWith(move("a0", { beforeItemId: "a1", afterItemId: "a2" }), "invalid_corpus_move", invalidReason("both_targets"));
  await rejectsWith(move("a0", { afterItemId: 3 }), "invalid_corpus_move", invalidReason("invalid_target"));
  await rejectsWith(move("a0", { afterItemId: "a0" }), "invalid_corpus_move", invalidReason("same_item"));
  await rejectsWith(move("a0", { afterItemId: "b0" }), "invalid_corpus_move", invalidReason("different_group"));
  await rejectsWith(move("a0", { afterItemId: "missing" }), "invalid_corpus_move", invalidReason("target_not_found"));
  await rejectsWith(move("missing", { afterItemId: "a0" }), "corpus_item_not_found", { status: 404 });
  assert.deepEqual(await order("A"), ["a5", "a2", "a0", "a1", "a3"], "rejected moves write nothing");

  // Anchored creation: right after the anchor in its group, else at the end.
  const create = (body: unknown) => callApi(repository, "POST", `${base}/items`, body);
  const afterA0 = (await create({ item: { group: " A ", content: "n1" }, afterItemId: "a0" })).body.item.id;
  assert.deepEqual(await order("A"), ["a5", "a2", "a0", afterA0, "a1", "a3"]);
  const otherGroup = (await create({ item: { group: "B", content: "n2" }, afterItemId: "a0" })).body.item.id;
  assert.equal((await order("B")).at(-1), otherGroup, "an anchor in another group appends to the item's group");
  const deletedAnchor = (await create({ item: { group: "A", content: "n3" }, afterItemId: "a4" })).body.item.id;
  assert.equal((await order("A")).at(-1), deletedAnchor, "a deleted anchor appends");
  await rejectsWith(create({ item: { content: "x" }, afterItemId: 1 }), "invalid_corpus_payload");
  await repository.deleteCorpusItem(id, otherGroup);
  await repository.deleteCorpusItem(id, deletedAnchor);

  // Renames: a free name keeps positions; an existing name merges behind its
  // last item; the empty name merges into the ungrouped items.
  const rename = (body: unknown) => callApi(repository, "POST", `${base}/groups/rename`, body);
  generationBefore = generation();
  let renamed = await rename({ from: " B ", to: " Zeta ", merge: false });
  assert.deepEqual({ ...renamed.body, updatedAt: "" }, { id, updatedAt: "", group: { name: "Zeta", count: 3 }, movedCount: 3 });
  assert.ok(generation() > generationBefore, "a rename advances the query session generation");
  assert.deepEqual(await order("Zeta"), ["b0", "b1", "b2"]);
  assert.deepEqual((await repository.queryCorpusItems(id, { q: "Zeta" })).items.map((row) => row.id), ["b0", "b1", "b2"],
    "renamed items are found by the new group name");
  assert.equal((await repository.getCorpusItem(id, "b0")).item.updatedAt, renamed.body.updatedAt);
  await rejectsWith(rename({ from: "A", to: "Zeta", merge: false }), "corpus_group_rename_conflict",
    { status: 409, details: { merge: true, count: 3 } });
  await rejectsWith(rename({ from: "A", to: "Fresh", merge: true }), "corpus_group_rename_conflict",
    { details: { merge: false, count: 0 } });
  assert.deepEqual(await order("A"), ["a5", "a2", "a0", afterA0, "a1", "a3"], "a conflict writes nothing");
  renamed = await rename({ from: "A", to: "Zeta", merge: true });
  assert.deepEqual(renamed.body.group, { name: "Zeta", count: 9 });
  assert.equal(renamed.body.movedCount, 6);
  assert.deepEqual(await order("Zeta"), ["b0", "b1", "b2", "a5", "a2", "a0", afterA0, "a1", "a3"]);
  await move("a5", { beforeItemId: "b0" });
  assert.deepEqual((await order("Zeta")).slice(0, 2), ["a5", "b0"], "merged positions stay unique for moves");
  renamed = await rename({ from: "Empty", to: "", merge: true });
  assert.deepEqual(renamed.body.group, { name: "", count: 2 });
  assert.deepEqual(await order(""), ["u0", "e0"]);
  assert.deepEqual((await repository.getCorpusGroups(id)).groups, [{ name: "Zeta", count: 9 }, { name: "", count: 2 }]);
  await rejectsWith(rename({ from: "", to: "X", merge: false }), "invalid_corpus_group_rename");
  await rejectsWith(rename({ from: "Zeta", to: " Zeta", merge: false }), "invalid_corpus_group_rename");
  await rejectsWith(rename({ from: "Zeta", to: "X" }), "invalid_corpus_group_rename");
  await rejectsWith(rename({ from: "Zeta", to: 1, merge: false }), "invalid_corpus_group_rename");
  await rejectsWith(rename({ from: "Gone", to: "X", merge: false }), "corpus_group_not_found", { status: 404 });

  // Group ExPex: group order, blank lines, commented-out and skipped items.
  const expex = <P extends string>(query: P) => callApi(repository, "GET", `${base}/expex${query}`);
  const zeta = (await expex("?group=Zeta")).body;
  assert.deepEqual([zeta.count, zeta.verbatimCount, zeta.emptyCount], [8, 1, 1]);
  const blocks = zeta.text.split("\n\n");
  assert.equal(blocks.length, 8);
  assert.equal(blocks[0], [String.raw`\ex<a5>`, "a5", String.raw`\xe`].join("\n"));
  assert.equal(blocks[1], ["% b0: not parsed, copied as comments", String.raw`% \gla b //`, "% stray"].join("\n"));
  assert.match(blocks[2], /^\\ex<b2>\n\\begingl\n\\gla x \/\/\n\\glft y \/\/\n\\endgl\n\\xe$/);
  assert.deepEqual((await expex("?group=")).body, {
    text: [String.raw`\ex<u0>`, "u0", String.raw`\xe`].join("\n"),
    count: 1,
    verbatimCount: 0,
    emptyCount: 1,
  });
  await repository.deleteCorpusItem(id, "u0");
  assert.deepEqual((await expex("?group=")).body, { text: "", count: 0, verbatimCount: 0, emptyCount: 1 });
  await rejectsWith(expex(""), "invalid_corpus_query");
  await rejectsWith(expex("?group=Gone"), "corpus_group_not_found", { status: 404 });
}

// Links carry their definition's own parts of speech, in registry order.
async function checkLinkParts(repository: Repository) {
  const id = "dict-corpus-link-parts-check";
  const examples = [{ itemId: "item" }];
  const { dictionary } = importDictionaryFromJsonPayload({
    id,
    name: "Corpus link parts check",
    tagRegistry: [
      { tag: "v", partOfSpeech: true },
      { tag: "adj", partOfSpeech: true },
      { tag: "color", partOfSpeech: false },
    ],
    entries: [{
      id: "entry",
      lemma: "red",
      tags: ["v"],
      definitions: [
        { id: "def-none", meaning: "plain", tags: [], examples },
        { id: "def-tag", meaning: "tagged", tags: ["color"], examples },
        { id: "def-parts", meaning: "parts", tags: ["adj", "color", "v"], examples },
      ],
    }],
    corpus: { items: [{ id: "item", group: "", content: "text" }] },
  });
  await repository.importDictionary(dictionary, { overwrite: true });

  const expected = [["def-none", []], ["def-tag", []], ["def-parts", ["v", "adj"]]];
  const partsOf = (links: unknown) => records(links).map((link) => [link.definitionId, link.parts]);
  const itemPath = `/api/dictionaries/${id}/corpus/items/item` as const;
  assert.deepEqual(partsOf((await callApi(repository, "GET", `${itemPath}/links`)).body.links), expected);
  await assert.rejects(repository.deleteCorpusItem(id, "item"), (error) => {
    assert.deepEqual(partsOf(record(record(error).details).links), expected);
    return record(error).code === "corpus_item_linked";
  });
  const unlinked = await callApi(repository, "DELETE", `${itemPath}/links/def-none`);
  assert.deepEqual(partsOf(unlinked.body.links), expected.slice(1));
}

async function main() {
  requireSqliteRuntime("corpus check");
  const temp = await createTempSqliteRepository("conlexicon-corpus-check-");
  try {
    const { repository } = temp;
    const { dictionary, report } = importDictionaryFromJsonPayload(legacyDictionary());

    // Legacy JSON: blocks become groups, units keep IDs and order, extra
    // structure becomes % comments, and examples become linked items.
    assert.ok(report.warnings.some((line) => line.includes("unit-1")), "a unit placed twice is reported");
    assert.deepEqual(dictionary.corpus.items.slice(0, 5).map(({ id, group, content }) => [id, group, content]), [
      ["unit-1", "Story", ["% 块备注：told by K.", "% 标签：t1", String.raw`\gla a b`, String.raw`\glb A B`].join("\n")],
      ["unit-2", "Story", ["% 层：Main · 发言人：K", "% 属性 place：here", "plain"].join("\n")],
      [dictionary.corpus.items[2].id, "未命名块 2", "% 块备注：empty block note"],
      ["unit-3", "", "orphan"],
      [dictionary.corpus.items[4].id, "", [String.raw`\gla wapm -a`, String.raw`\glb see 3acc`, String.raw`\ft saw them`].join("\n")],
    ]);
    const exampleItemId = dictionary.corpus.items[4].id;
    assert.deepEqual(examplesOf(dictionary.entries[0]), [[exampleItemId], []], "empty examples create no items");
    await repository.importDictionary(dictionary, { overwrite: true });

    assert.deepEqual((await repository.getCorpusGroups(DICTIONARY_ID)).groups, [
      { name: "Story", count: 2 },
      { name: "未命名块 2", count: 1 },
      { name: "", count: 2 },
    ]);
    const storyWindow = await repository.queryCorpusItems(DICTIONARY_ID, { group: "Story", limit: 1, offset: 1 });
    assert.deepEqual(storyWindow.items.map((item) => item.id), ["unit-2"]);
    assert.deepEqual(storyWindow.pageInfo, { total: 2, limit: 1, windowOffset: 1, hasMore: false });
    assert.deepEqual((await repository.queryCorpusItems(DICTIONARY_ID, { q: "here" })).items.map((item) => item.id), ["unit-2"],
      "corpus search includes comment lines");
    assert.deepEqual((await repository.queryCorpusItems(DICTIONARY_ID, { q: "3acc" })).items.map((item) => item.linkCount), [1]);

    const entry = required(await repository.getEntry(DICTIONARY_ID, "entry-wapm"));
    assert.deepEqual(entry.definitions[0].examples, [{
      itemId: exampleItemId,
      content: [String.raw`\gla wapm -a`, String.raw`\glb see 3acc`, String.raw`\ft saw them`].join("\n"),
    }]);
    assert.equal((await repository.queryEntries(DICTIONARY_ID, { q: "3acc", fields: "examples" })).items.length, 1);

    // A new example written in the entry editor becomes an ungrouped item.
    const saved = await repository.saveEntry(DICTIONARY_ID, {
      ...entry,
      definitions: [entry.definitions[0], { ...entry.definitions[1], examples: [{ content: String.raw`new \textsc{sentence}` }] }],
    }, { requireExisting: true });
    const newItem = saved.entry.definitions[1].examples[0];
    assert.match(newItem.itemId, /^corpus-item-/);
    assert.equal(newItem.content, String.raw`new \textsc{sentence}`);
    assert.equal((await repository.queryEntries(DICTIONARY_ID, { q: "new sentence", fields: "examples" })).items.length, 1,
      "example search values have the inline markup removed");

    // Writes that rebuild an entry from the database keep its links.
    await repository.patchEntries(DICTIONARY_ID, [{ id: "entry-wapm", patch: { pronunciation: "/wapm/" } }]);
    await repository.batchUpdateEntries(DICTIONARY_ID, { operation: "generateIpa", mode: "all" });
    const renamed = required(await repository.getEntry(DICTIONARY_ID, "entry-wapm"));
    await repository.saveEntry(DICTIONARY_ID, { ...renamed, lemma: "wapma" }, { requireExisting: true });
    assert.deepEqual(examplesOf(await repository.getEntry(DICTIONARY_ID, "entry-wapm")), [[exampleItemId], [newItem.itemId]],
      "patches, batch edits and a lemma rename that rewrites referencing entries keep the links");

    // Editing an item updates the search values of the entries linking to it.
    const edited = await repository.saveCorpusItem(DICTIONARY_ID, newItem.itemId, { name: "N", group: "Story", content: "changed text" });
    assert.equal(edited.item.group, "Story");
    assert.equal((await repository.queryEntries(DICTIONARY_ID, { q: "sentence", fields: "examples" })).items.length, 0);
    assert.equal((await repository.queryEntries(DICTIONARY_ID, { q: "changed", fields: "examples" })).items.length, 1);
    assert.deepEqual((await repository.getCorpusItem(DICTIONARY_ID, newItem.itemId)).location, { group: "Story", index: 2 },
      "a new group appends the item at its end");
    assert.deepEqual((await repository.getCorpusItemLinks(DICTIONARY_ID, newItem.itemId)).links.map((link) => [link.entryId, link.definitionPosition]),
      [["entry-wapm", 1]]);

    // Unlinking one definition keeps the item, the definition and its other
    // examples, and updates the entry like an entry save does.
    const unlinkPath = (itemId: string, definitionId: string) => `/api/dictionaries/${DICTIONARY_ID}/corpus/items/${itemId}/links/${definitionId}` as const;
    const both = required(await repository.getEntry(DICTIONARY_ID, "entry-wapm"));
    await repository.saveEntry(DICTIONARY_ID, {
      ...both,
      definitions: [
        { ...both.definitions[0], examples: [{ itemId: newItem.itemId }, { itemId: exampleItemId }] },
        both.definitions[1],
      ],
    }, { requireExisting: true });
    const linkedBefore = required(await repository.getEntry(DICTIONARY_ID, "entry-wapm"));
    const generationBefore = repository.querySessionCache.generation(DICTIONARY_ID);
    const unlinked = (await callApi(repository, "DELETE", unlinkPath(newItem.itemId, "def-see"))).body;
    assert.equal(unlinked.entryId, "entry-wapm");
    assert.deepEqual(unlinked.links.map((link) => link.definitionId), ["def-watch"], "the response has the remaining links");
    const linkedAfter = required(await repository.getEntry(DICTIONARY_ID, "entry-wapm"));
    assert.deepEqual(examplesOf(linkedAfter), [[exampleItemId], [newItem.itemId]]);
    assert.notEqual(linkedAfter.updatedAt, linkedBefore.updatedAt);
    assert.equal(linkedAfter.updatedAt, unlinked.updatedAt);
    assert.equal((await repository.getDictionaryMeta(DICTIONARY_ID)).updatedAt, unlinked.updatedAt);
    assert.ok(repository.querySessionCache.generation(DICTIONARY_ID) > generationBefore);
    assert.equal((await repository.getCorpusItem(DICTIONARY_ID, newItem.itemId)).item.linkCount, 1);
    await assert.rejects(callApi(repository, "DELETE", unlinkPath(newItem.itemId, "def-see")),
      { status: 404, code: "corpus_link_not_found" });
    await assert.rejects(callApi(repository, "DELETE", unlinkPath("missing", "def-see")),
      { status: 404, code: "corpus_item_not_found" });
    await callApi(repository, "DELETE", unlinkPath(newItem.itemId, "def-watch"));
    assert.equal((await repository.queryEntries(DICTIONARY_ID, { q: "changed", fields: "examples" })).items.length, 0,
      "the entry is no longer found by the example");
    const relink = required(await repository.getEntry(DICTIONARY_ID, "entry-wapm"));
    await repository.saveEntry(DICTIONARY_ID, {
      ...relink,
      definitions: [relink.definitions[0], { ...relink.definitions[1], examples: [{ itemId: newItem.itemId }] }],
    }, { requireExisting: true });

    // A linked item is only deleted together with its links.
    await assert.rejects(repository.deleteCorpusItem(DICTIONARY_ID, newItem.itemId), (error) => {
      const problem = record(error);
      return problem.code === "corpus_item_linked" && records(record(problem.details).links).length === 1;
    });
    assert.deepEqual((await repository.deleteCorpusItem(DICTIONARY_ID, newItem.itemId, { unlink: true })).entryIds, ["entry-wapm"]);
    assert.deepEqual(examplesOf(await repository.getEntry(DICTIONARY_ID, "entry-wapm")), [[exampleItemId], []]);
    assert.equal((await repository.queryEntries(DICTIONARY_ID, { q: "changed", fields: "examples" })).items.length, 0);
    await assert.rejects(repository.getCorpusItem(DICTIONARY_ID, newItem.itemId), { code: "corpus_item_not_found" });

    const withExample = await repository.queryEntries(DICTIONARY_ID, { filter: JSON.stringify({ presence: { example: true } }) });
    assert.deepEqual(withExample.items.map((item) => item.id), ["entry-wapm"]);

    // Export writes examples by item ID and imports back unchanged.
    const exported = await repository.exportDictionary(DICTIONARY_ID);
    assert.deepEqual(required(exported.entries.find((item) => item.id === "entry-wapm")).definitions[0].examples, [{ itemId: exampleItemId }]);
    const roundTrip = importDictionaryFromJsonPayload({ ...exported, id: "dict-corpus-check-copy" }).dictionary;
    await repository.importDictionary(roundTrip, { overwrite: true });
    const reexported = await repository.exportDictionary("dict-corpus-check-copy");
    assert.deepEqual(reexported.corpus.items.map(({ id, group, content }) => [id, group, content]),
      exported.corpus.items.map(({ id, group, content }) => [id, group, content]));
    assert.throws(() => importDictionaryFromJsonPayload({
      name: "Broken",
      entries: [{ lemma: "x", definitions: [{ meaning: "x", examples: [{ itemId: "corpus-item-missing" }] }] }],
    }), { code: "invalid_example_reference" });

    // Corpus quality checks every item once.
    const quality = new CorpusQualityService({ repository });
    await repository.createCorpusItem(DICTIONARY_ID, { content: [String.raw`\gla a b`, String.raw`\glb A`, String.raw`\ft x`].join("\n") });
    await repository.createCorpusItem(DICTIONARY_ID, { content: [String.raw`\gla a //`, "stray", String.raw`\glb A //`, String.raw`\ft x`].join("\n") });
    const unknownCommand = await repository.createCorpusItem(DICTIONARY_ID, {
      content: [String.raw`\pex`, String.raw`\gla a`, String.raw`\glb A`, String.raw`\ft x`].join("\n"),
    });
    const source = { type: "corpusQuality", version: 1 };
    const summary = await quality.query(DICTIONARY_ID, { source, responseMode: "summary" });
    assert.deepEqual(summary.summary.codes.map((row) => [row.key, row.itemCount]), [
      ["gloss_unparsed", 1],
      ["gloss_incomplete", 1],
      ["gloss_alignment_mismatch", 1],
      ["gloss_unknown_command", 1],
    ]);
    const mismatch = await quality.query(DICTIONARY_ID, {
      source,
      view: { itemKind: "corpusItem", selector: { group: "code", value: "gloss_alignment_mismatch" } },
    });
    assert.ok("items" in mismatch);
    assert.deepEqual(mismatch.items.map(({ issues }) => issues.map((issue) => issue.params)), [[{ glaCount: 2, glbCount: 1 }]]);
    await assert.rejects(quality.query(DICTIONARY_ID, { source, view: { itemKind: "entry" } }),
      { code: "invalid_quality_item_kind" });

    // The same item can appear in more than one category. Page offsets count
    // matching items, and category views must not strip other issues from "all".
    const corpusWindow = async (code: string, offset: number, limit = 1) => {
      const result = await quality.query(DICTIONARY_ID, {
        source,
        view: { itemKind: "corpusItem", selector: code ? { group: "code", value: code } : { group: "all" } },
        page: { offset, limit },
      });
      assert.ok("items" in result);
      return result;
    };
    const unknown = "gloss_unknown_command";
    assert.equal((await corpusWindow(unknown, 0)).pageInfo.total, 1);
    const mixed = await repository.createCorpusItem(DICTIONARY_ID, {
      content: [String.raw`\pex`, String.raw`\gla a`, String.raw`\glb A`].join("\n"),
    });
    const first = await corpusWindow(unknown, 0);
    assert.deepEqual(first.pageInfo, { total: 2, limit: 1, windowOffset: 0, hasMore: true });
    assert.equal(first.items[0].item.id, unknownCommand.item.id);
    const second = await corpusWindow(unknown, 1);
    assert.deepEqual(second.pageInfo, { total: 2, limit: 1, windowOffset: 1, hasMore: false });
    assert.equal(second.items[0].item.id, mixed.item.id);
    assert.deepEqual(second.items[0].issues.map(issue => issue.code), [unknown]);
    assert.deepEqual((await corpusWindow(unknown, 2)).items, []);
    const all = await corpusWindow("", 0, 100);
    const combined = required(all.items.find(row => row.item.id === mixed.item.id));
    assert.deepEqual(combined.issues.map(issue => issue.code), ["gloss_incomplete", unknown]);
    assert.equal(all.pageInfo.total, all.summary.itemCount);
    assert.deepEqual((await corpusWindow("", 1)).items, all.items.slice(1, 2));
    await repository.saveCorpusItem(DICTIONARY_ID, mixed.item.id, { content: "fixed" });
    assert.equal((await corpusWindow(unknown, 1)).pageInfo.total, 1);

    await checkGroupOperations(repository);
    await checkLinkParts(repository);

    console.log("Corpus checks passed.");
  } finally {
    await temp.cleanup();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
