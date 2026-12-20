// Run the real browser operations against the HTTP server and a temporary
// SQLite dictionary. Only the origin that browsers supply for fetch is added.
const assert = require("node:assert/strict");
const { api, request, apiErrorToastMessage } = require("../app/core/api.ts");
const { createEntryFromDraft, prepareEntrySave, readEntry } = require("../app/workspace/entry-api.ts");

async function checkEntryApi(port) {
  const origin = `http://127.0.0.1:${port}`;
  const id = "dict-entry-api";
  const entryId = "原 文/100%?#";
  const collection = `/api/dictionaries/${id}/entries`;
  const detail = `${collection}/${encodeURIComponent(entryId)}`;
  const fetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (path, init) => {
    const response = await fetch(new URL(path, origin), init);
    calls.push({ path, init, status: response.status });
    return response;
  };
  try {
    await api("/api/import", {
      method: "POST",
      body: JSON.stringify({ id, entries: [{ id: entryId, lemma: "sample", etymology: { sources: [{ entryId: "", text: "source" }] } }] }),
    });
    const owner = await readEntry(id, entryId);
    assert.equal(owner.id, entryId);
    assert.equal(calls.at(-1).path, detail);
    assert.equal(calls.at(-1).init.method, "GET");
    assert.equal(calls.at(-1).init.body, undefined);
    assert.deepEqual(owner.definitions, []);

    const signal = AbortSignal.timeout(30000);
    const draft = { ...owner, tags: ["first"], definitions: [{ meaning: "before", examples: [{ content: "sentence" }] }] };
    const send = prepareEntrySave(id, draft, { entryId }, signal);
    draft.definitions[0].meaning = "after";
    const updated = await send();
    const write = calls.at(-1);
    assert.equal(write.path, detail);
    assert.equal(write.init.method, "PUT");
    assert.equal(write.init.signal, signal);
    assert.equal(write.init.headers["Content-Type"], "application/json");
    assert.equal(write.status, 200);
    assert.deepEqual(Object.keys(updated).sort(), ["entry", "summary", "tagRegistry"]);
    assert.deepEqual(updated.summary, { entryCount: 1, rootCount: 0 });
    assert.equal(updated.tagRegistry[0].tag, "first");
    assert.equal(updated.entry.definitions[0].meaning, "before");
    const example = updated.entry.definitions[0].examples[0];
    assert.ok(example.itemId);
    assert.equal(example.content, "sentence");
    assert.deepEqual(await readEntry(id, entryId), updated.entry);

    const fresh = { ...owner, id: "local", lemma: "new", etymology: { sources: [], description: "" } };
    const created = await createEntryFromDraft(id, fresh);
    assert.equal(calls.at(-1).path, collection);
    assert.equal(calls.at(-1).init.method, "POST");
    assert.equal(calls.at(-1).status, 201);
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
    assert.equal(calls.at(-1).path, `${collection}/create-source`);
    assert.equal(calls.at(-1).status, 201);
    assert.deepEqual(JSON.parse(calls.at(-1).init.body).sourceBinding, sourceBinding);
    assert.deepEqual(Object.keys(bound).sort(), ["entry", "ownerEntry", "summary", "tagRegistry"]);
    assert.deepEqual(bound.summary, { entryCount: 3, rootCount: 2 });
    assert.equal(bound.ownerEntry.etymology.sources[0].entryId, bound.entry.id);
    assert.deepEqual(bound.ownerEntry.definitions[0].examples[0], example);
    assert.deepEqual(await readEntry(id, entryId), bound.ownerEntry);

    const read = () => api(`/api/export?dictionaryId=${id}`);
    const before = await read();
    await assert.rejects(prepareEntrySave(id, source, { sourceBinding })(), { status: 409, code: "source_binding_conflict" });
    await assert.rejects(readEntry(id, "missing"), { status: 404, code: "entry_not_found" });
    await assert.rejects(prepareEntrySave(id, owner, { entryId: "missing" })(), { status: 404, code: "entry_not_found" });
    await assert.rejects(request("POST /api/dictionaries/:id/entries", { params: { id }, body: fresh }),
      { status: 400, code: "entry_id_not_allowed" });
    await assert.rejects(request("PUT /api/dictionaries/:id/entries/:entryId", {
      params: { id, entryId }, body: { entry: { definitions: [{ examples: [{ itemId: "missing" }] }] } },
    }), { status: 400, code: "corpus_item_not_found", details: { itemIds: ["missing"] } });
    await assert.rejects(api(detail, { method: "PUT", body: '{"definitions":[null]}' }), (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.code, "invalid_entry_payload");
      assert.match(apiErrorToastMessage(error), /词条保存请求格式无效/);
      return true;
    });
    await assert.rejects(api(detail, { method: "PATCH" }), { status: 405, code: "", message: "Method not allowed" });
    await assert.rejects(api(`${detail}/missing`), { status: 404, code: "", message: "Not found" });
    assert.deepEqual(await read(), before);
    const download = await fetch(`${origin}/api/export?dictionaryId=${id}`);
    assert.match(download.headers.get("content-disposition"), /^attachment; filename="conlexicon-dict-entry-api-\d{4}-\d{2}-\d{2}\.json"$/);
    assert.deepEqual(await download.json(), before);
  } finally {
    globalThis.fetch = fetch;
  }
}

module.exports = { checkEntryApi };
