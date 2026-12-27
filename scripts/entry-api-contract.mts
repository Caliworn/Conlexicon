// Run the real browser operations against the HTTP server and a temporary
// SQLite dictionary. Only the origin that browsers supply for fetch is added.
import { record, required } from "./test-assertions.mts";
import { invalidRequest, observeClient } from "./browser-api-contract.mts";
import assert from "node:assert/strict";
import { request, apiErrorToastMessage } from "../app/core/api.ts";
import * as i18n from "../app/core/i18n.ts";
import { createEntryFromDraft, deleteEntry, prepareEntrySave, readEntry, readEntryRelations } from "../app/workspace/entry-api.ts";
import { readDictionaryIndex, readDictionaryWorkspace } from "../app/workspace/dictionary-api.ts";
import { moveCorpusItem, renameCorpusGroup, unlinkCorpusDefinition, deleteCorpusItem } from "../app/workspace/corpus-api.ts";
import { prepareCorpusSave } from "../app/workspace/autosave-api.ts";
import { checkListQueryApi, checkRootGroupQueryApi } from "./list-query-api-contract.mts";

async function checkEntryApi(port: number) {
  const origin = `http://127.0.0.1:${port}`;
  const id = "dict-entry-api";
  const entryId = "原 文/100%?#";
  const collection = `/api/dictionaries/${id}/entries`;
  const detail = `${collection}/${encodeURIComponent(entryId)}`;
  const { fetch, last, body } = observeClient(port);
  try {
    await request("POST /api/import", {
      params: {}, query: {},
      body: { id, entries: [{ id: entryId, lemma: "sample", etymology: { sources: [{ entryId: "", text: "source" }] } }] },
    });
    const owner = await readEntry(id, entryId);
    assert.equal(owner.id, entryId);
    assert.equal(last().path, detail);
    assert.equal(last().init.method, "GET");
    assert.equal(last().init.body, undefined);
    assert.deepEqual(owner.definitions, []);
    assert.deepEqual(await readEntryRelations(id, entryId), {
      entryId,
      sources: [{ sourceText: "source", targetEntryId: "", matchedEntryId: "", matchedLemma: "", matchedEntry: null }],
      derivedEntries: [],
    });
    assert.equal(last().path, `/api/dictionaries/${id}/entry-relations/${encodeURIComponent(entryId)}`);
    assert.equal(last().init.method, "GET");
    assert.equal(last().init.body, undefined);

    const signal = AbortSignal.timeout(30000);
    const draft = { ...owner, tags: ["first"], definitions: [{ meaning: "before", examples: [{ content: "sentence" }] }] };
    const send = prepareEntrySave(id, draft, { entryId }, signal);
    draft.definitions[0].meaning = "after";
    const updated = await send();
    const write = last();
    assert.equal(write.path, detail);
    assert.equal(write.init.method, "PUT");
    assert.equal(write.init.signal, signal);
    assert.equal(record(write.init.headers)["Content-Type"], "application/json");
    assert.equal(write.status, 200);
    assert.deepEqual(Object.keys(updated).sort(), ["entry", "summary", "tagRegistry"]);
    assert.deepEqual(updated.summary, { entryCount: 1, rootCount: 0 });
    assert.ok(updated.tagRegistry);
    assert.equal(updated.tagRegistry[0].tag, "first");
    assert.equal(updated.entry.definitions[0].meaning, "before");
    const example = updated.entry.definitions[0].examples[0];
    assert.ok(example.itemId);
    assert.equal(example.content, "sentence");
    assert.deepEqual(await readEntry(id, entryId), updated.entry);

    const fresh = { ...owner, id: "local", lemma: "new", etymology: { sources: [], description: "" } };
    const created = await createEntryFromDraft(id, fresh);
    assert.equal(last().path, collection);
    assert.equal(last().init.method, "POST");
    assert.equal(last().status, 201);
    assert.deepEqual(Object.keys(created).sort(), ["entry", "summary"]);
    assert.notEqual(created.entry.id, fresh.id, "only the server assigns a new entry ID");
    assert.deepEqual(created.summary, { entryCount: 2, rootCount: 1 });
    assert.deepEqual(await readEntry(id, created.entry.id), created.entry);

    const sourceBinding = {
      ownerEntryId: entryId, sourcePosition: 0,
      expectedSources: updated.entry.etymology.sources, expectedUpdatedAt: updated.entry.updatedAt,
    };
    const source = { ...fresh, lemma: "source", tags: ["second"] };
    const bound = await prepareEntrySave(id, source, { sourceBinding })();
    assert.equal(last().path, `${collection}/create-source`);
    assert.equal(last().status, 201);
    assert.deepEqual(body().sourceBinding, sourceBinding);
    assert.deepEqual(Object.keys(bound).sort(), ["entry", "ownerEntry", "summary", "tagRegistry"]);
    assert.deepEqual(bound.summary, { entryCount: 3, rootCount: 2 });
    assert.equal(bound.ownerEntry.etymology.sources[0].entryId, bound.entry.id);
    assert.deepEqual(bound.ownerEntry.definitions[0].examples[0], example);
    assert.deepEqual(await readEntry(id, entryId), bound.ownerEntry);

    const { items } = await request("GET /api/dictionaries/:id/entries", { params: { id }, query: { limit: "20" } });
    const ownerSummary = items.find((item) => item.id === entryId);
    const sourceSummary = items.find((item) => item.id === bound.entry.id);
    assert.ok(ownerSummary && sourceSummary);
    assert.equal(Object.hasOwn(ownerSummary, "definitions"), false, "summaries must not transfer full examples");
    assert.deepEqual(ownerSummary.definitionPreviews, [
      { id: bound.ownerEntry.definitions[0].id, position: 0, meaning: "before", parts: [] },
    ]);
    assert.deepEqual(await readEntryRelations(id, entryId), {
      entryId,
      sources: [{
        sourceText: source.lemma, targetEntryId: bound.entry.id,
        matchedEntryId: bound.entry.id, matchedLemma: source.lemma, matchedEntry: sourceSummary,
      }],
      derivedEntries: [],
    });
    assert.deepEqual(await readEntryRelations(id, bound.entry.id), {
      entryId: bound.entry.id, sources: [], derivedEntries: [ownerSummary],
    });

    const read = () => request("GET /api/export", { params: {}, query: { dictionaryId: id } });
    const before = await read();
    await assert.rejects(prepareEntrySave(id, source, { sourceBinding })(), { status: 409, code: "source_binding_conflict" });
    await assert.rejects(readEntry(id, "missing"), { status: 404, code: "entry_not_found" });
    await assert.rejects(readEntryRelations(id, "missing"), { status: 404, code: "entry_not_found" });
    await assert.rejects(prepareEntrySave(id, owner, { entryId: "missing" })(), { status: 404, code: "entry_not_found" });
    await assert.rejects(invalidRequest("POST /api/dictionaries/:id/entries", { params: { id }, body: fresh }),
      { status: 400, code: "entry_id_not_allowed" });
    await assert.rejects(request("PUT /api/dictionaries/:id/entries/:entryId", {
      params: { id, entryId }, body: { entry: { definitions: [{ examples: [{ itemId: "missing" }] }] } },
    }), { status: 400, code: "corpus_item_not_found", details: { itemIds: ["missing"] } });
    await assert.rejects(invalidRequest("PUT /api/dictionaries/:id/entries/:entryId", {
      params: { id, entryId }, body: { definitions: [null] },
    }), (error) => {
      assert.ok(error instanceof Error && "status" in error && "code" in error);
      assert.equal(error.status, 400);
      assert.equal(error.code, "invalid_entry_payload");
      assert.equal(apiErrorToastMessage(error), "保存失败：词条保存请求格式无效");
      const previous = i18n.currentLanguage;
      try {
        i18n.setCurrentLanguage("en");
        assert.equal(apiErrorToastMessage(error), "Save failed: Invalid entry save request");
        assert.equal(apiErrorToastMessage(error, "saveFailed", " "), "Save failed Invalid entry save request");
        assert.equal(apiErrorToastMessage({}), "Save failed");
      } finally {
        i18n.setCurrentLanguage(previous);
      }
      return true;
    });
    // Unregistered method and path exercise the client's plain-text error handling.
    await assert.rejects(invalidRequest("PATCH /api/dictionaries/:id/entries/:entryId", { params: { id, entryId } }),
      { status: 405, code: "", message: "Method not allowed" });
    await assert.rejects(invalidRequest("GET /api/dictionaries/:id/entries/:entryId/missing", { params: { id, entryId } }),
      { status: 404, code: "", message: "Not found" });
    assert.deepEqual(await read(), before);
    const download = await fetch(`${origin}/api/export?dictionaryId=${id}`);
    assert.match(required(download.headers.get("content-disposition")), /^attachment; filename="conlexicon-dict-entry-api-\d{4}-\d{2}-\d{2}\.json"$/);
    assert.deepEqual(await download.json(), before);

    const index = await readDictionaryIndex(signal);
    assert.equal(last().init.signal, signal);
    const row = index.dictionaries.find((item) => item.id === id);
    const workspace = await readDictionaryWorkspace(id, signal);
    assert.ok(row);
    assert.deepEqual(row.summary, workspace.summary);
    assert.equal(row.updatedAt, workspace.updatedAt);
    assert.equal(last().init.signal, signal);
    assert.deepEqual(workspace.tagRegistry, bound.tagRegistry);
    assert.equal(Object.hasOwn(row, "settings"), false, "reading the index must not load other dictionaries' modules");

    const text = { group: "old", name: "", content: "sentence" };
    const first = await prepareCorpusSave(id, "", text, "").send();
    const second = await prepareCorpusSave(id, "", text, "").send();
    const moved = await moveCorpusItem(id, second.item.id, { beforeItemId: first.item.id });
    assert.deepEqual(moved.location, { group: "old", index: 0 });
    const renamed = await renameCorpusGroup(id, "old", "new", false);
    assert.deepEqual(renamed.group, { name: "new", count: 2 });
    assert.equal(renamed.movedCount, 2);

    const definition = bound.ownerEntry.definitions[0];
    const unlinked = await unlinkCorpusDefinition(id, example.itemId, definition.id);
    assert.equal(unlinked.entryId, entryId);
    assert.deepEqual(unlinked.links, []);
    assert.deepEqual((await readEntry(id, entryId)).definitions[0].examples, []);
    const unreferenced = await deleteCorpusItem(id, example.itemId, false);
    assert.deepEqual(unreferenced.entryIds, []);
    assert.equal(last().path, `/api/dictionaries/${id}/corpus/items/${example.itemId}`);
    const linked = await createEntryFromDraft(id, { ...fresh, definitions: [
      { meaning: "linked", examples: [{ itemId: first.item.id }] },
    ] });
    await assert.rejects(deleteCorpusItem(id, first.item.id, false), { status: 409, code: "corpus_item_linked" });
    const deleted = await deleteCorpusItem(id, first.item.id, true);
    assert.match(last().path, /\?unlink=true$/);
    assert.deepEqual(deleted.entryIds, [linked.entry.id]);
    for (const change of [moved, renamed, unlinked, unreferenced, deleted]) {
      assert.equal(change.id, id);
      assert.ok(change.updatedAt);
    }

    const removed = await deleteEntry(id, entryId);
    assert.equal(last().path, detail);
    assert.equal(last().init.method, "DELETE");
    const remaining = await readDictionaryWorkspace(id);
    assert.deepEqual(remaining.summary, removed.summary);
    assert.equal(remaining.updatedAt, removed.updatedAt);
    assert.equal(remaining.summary.entryCount, linked.summary.entryCount - 1);

    await checkListQueryApi();
    await checkRootGroupQueryApi();
  } finally {
    globalThis.fetch = fetch;
  }
}

export { checkEntryApi };
