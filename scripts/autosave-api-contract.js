// Exercise the browser's real operations against the HTTP server and a
// temporary SQLite dictionary. Supply only the origin missing from Node.
const assert = require("node:assert/strict");
const { api } = require("../app/core/api.ts");
const { prepareAutosave, prepareDocsSave, prepareCorpusSave } = require("../app/workspace/autosave-api.ts");

async function checkAutosaveApi(port) {
  const fetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (path, init) => {
    const response = await fetch(new URL(path, `http://127.0.0.1:${port}`), init);
    calls.push({ path, init, status: response.status });
    return response;
  };
  try {
    const { id } = await api("/api/dictionaries", { method: "POST", body: JSON.stringify({ name: "Auto-save" }) });
    const base = `/api/dictionaries/${id}`;
    const docs = { markdown: "line one\n中文" };
    const text = { name: "example", group: "group", content: "sentence" };
    const document = prepareDocsSave(id, docs);
    const saved = await document.send();
    assert.deepEqual(saved.docs, docs);
    assert.equal(calls.at(-1).init.body, document.payload);
    const created = await prepareCorpusSave(id, "", text, "").send(true);
    assert.equal(calls.at(-1).status, 201);
    assert.equal(calls.at(-1).init.keepalive, true);
    assert.ok(created.item.id);
    const next = await prepareCorpusSave(id, "", text, created.item.id).send();
    assert.equal(JSON.parse(calls.at(-1).init.body).afterItemId, created.item.id);
    const update = prepareCorpusSave(id, next.item.id, { ...text, group: " other " }, created.item.id);
    const updated = await update.send();
    assert.equal(calls.at(-1).path, `${base}/corpus/items/${next.item.id}`);
    assert.deepEqual(JSON.parse(update.payload), { item: { ...text, group: " other " } });
    assert.equal(updated.item.group, "other");

    const corpusItem = { ...text, id: next.item.id, content: "also saved" };
    const combined = prepareAutosave(id, [{ docs }, { corpusItem }], "time");
    docs.markdown = "later";
    const receipt = await combined.send(true);
    assert.equal(calls.at(-1).path, `${base}/autosave`);
    assert.equal(calls.at(-1).init.body, combined.payload);
    assert.equal(calls.at(-1).init.headers["Content-Type"], "application/json");
    assert.equal(receipt.id, id);
    assert.deepEqual(receipt.docs, saved.docs);
    assert.deepEqual(receipt.corpusItem, (await api(`${base}/corpus/items/${next.item.id}`)).item);
    assert.equal(receipt.corpusItem.content, corpusItem.content);
    assert.equal(receipt.updatedAt, (await api(base)).updatedAt);

    // A04: failure of the second transaction cannot be taken as evidence
    // that the first did not commit.
    const invalid = prepareAutosave(id, [{ docs }, { corpusItem: { ...corpusItem, content: null } }], "time");
    await assert.rejects(invalid.send(), { status: 400, code: "invalid_corpus_payload" });
    assert.deepEqual((await api(base)).docs, docs);
    assert.deepEqual((await api(`${base}/corpus/items/${next.item.id}`)).item, receipt.corpusItem);
    await assert.rejects(api(`${base}/autosave`, { method: "POST", body: "{}" }),
      { status: 400, code: "invalid_autosave_payload" });
  } finally {
    globalThis.fetch = fetch;
  }
}

module.exports = { checkAutosaveApi };
