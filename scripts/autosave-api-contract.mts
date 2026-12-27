// Exercise the browser's real operations against the HTTP server and a
// temporary SQLite dictionary. Supply only the origin missing from Node.
import { corrupt, record } from "./test-assertions.mts";
import { invalidRequest, observeClient } from "./browser-api-contract.mts";
import assert from "node:assert/strict";
import { request } from "../app/core/api.ts";
import { prepareAutosave, prepareDocsSave, prepareCorpusSave } from "../app/workspace/autosave-api.ts";

async function checkAutosaveApi(port: number) {
  const { fetch, last, body } = observeClient(port);
  try {
    const { id } = await request("POST /api/dictionaries", {
      params: {}, body: { name: "Auto-save", language: "", description: "" },
    });
    const base = `/api/dictionaries/${id}`;
    const workspace = () => request("GET /api/dictionaries/:id", { params: { id } });
    const docs = { markdown: "line one\n中文" };
    const text = { name: "example", group: "group", content: "sentence" };
    const document = prepareDocsSave(id, docs);
    const saved = await document.send();
    assert.deepEqual(saved.docs, docs);
    assert.equal(last().init.body, document.payload);
    const created = await prepareCorpusSave(id, "", text, "").send(true);
    assert.equal(last().status, 201);
    assert.equal(last().init.keepalive, true);
    assert.ok(created.item.id);
    const next = await prepareCorpusSave(id, "", text, created.item.id).send();
    assert.equal(body().afterItemId, created.item.id);
    const update = prepareCorpusSave(id, next.item.id, { ...text, group: " other " }, created.item.id);
    const updated = await update.send();
    assert.equal(last().path, `${base}/corpus/items/${next.item.id}`);
    assert.deepEqual(JSON.parse(update.payload), { item: { ...text, group: " other " } });
    assert.equal(updated.item.group, "other");

    const corpusItem = { ...text, id: next.item.id, content: "also saved" };
    const combined = prepareAutosave(id, [{ docs }, { corpusItem }], "time");
    assert.ok(combined);
    docs.markdown = "later";
    const receipt = await combined.send(true);
    assert.equal(last().path, `${base}/autosave`);
    assert.equal(last().init.body, combined.payload);
    assert.equal(record(last().init.headers)["Content-Type"], "application/json");
    assert.equal(receipt.id, id);
    assert.deepEqual(receipt.docs, saved.docs);
    const readItem = () => request("GET /api/dictionaries/:id/corpus/items/:itemId", {
      params: { id, itemId: next.item.id },
    });
    assert.deepEqual(receipt.corpusItem, (await readItem()).item);
    assert.equal(receipt.corpusItem.content, corpusItem.content);
    assert.equal(receipt.updatedAt, (await workspace()).updatedAt);

    // A04: failure of the second transaction cannot be taken as evidence
    // that the first did not commit.
    const broken = { ...corpusItem };
    corrupt(broken, "content", null);
    const invalid = prepareAutosave(id, [{ docs }, { corpusItem: broken }], "time");
    assert.ok(invalid);
    await assert.rejects(invalid.send(), { status: 400, code: "invalid_corpus_payload" });
    assert.deepEqual((await workspace()).docs, docs);
    assert.deepEqual((await readItem()).item, receipt.corpusItem);
    await assert.rejects(invalidRequest("POST /api/dictionaries/:id/autosave", { params: { id }, body: {} }),
      { status: 400, code: "invalid_autosave_payload" });
  } finally {
    globalThis.fetch = fetch;
  }
}

export { checkAutosaveApi };
