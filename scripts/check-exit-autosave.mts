#!/usr/bin/env node
import { record, required } from "./test-assertions.mts";
import type { ApiRequest, AutosaveBody, CorpusSaveResponse, CorpusText, DocsSaveResponse, LanguageDocs } from "../lib/api-contract.mts";
// Both pages normally save before leaving, so simultaneous dirty fragments
// and the shared keepalive limit are exercised with real queues in Node.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { prepareAutosave, prepareCorpusSave } from "../app/workspace/autosave-api.ts";
import { createDraftSaves } from "../app/workspace/draft-saves.ts";
import { createSaveTransport, type ExitCapabilities } from "../lib/exit-autosave.mts";

const id = "dict one";
const stamp = "2026-12-12T00:00:00.000Z";
const text = { name: "", group: "story", content: "sentence" };
const initial = { ...text, id: "existing" };
const base = "/api/dictionaries/dict%20one";

// Include characters whose UTF-8 byte length differs from their JS length,
// JSON escaping, and every wrapper and path-independent field.
function sized(bytes: number, prepare: (value: string) => { payload: string } | null) {
  const prefix = '字😀\n"\\';
  const padding = bytes - Buffer.byteLength(required(prepare(prefix)).payload);
  const value = prefix + "x".repeat(padding);
  assert.equal(Buffer.byteLength(required(prepare(value)).payload), bytes);
  return value;
}

type Saves = ReturnType<typeof createDraftSaves>;
type Problem = Parameters<Parameters<Saves["docs"]>[1]["failureChanged"]>[0];

function draft<T>(value: T) {
  const problems: (string | undefined)[] = [];
  return {
    baseline: value, live: value, problems, active: true,
    read() { return this.live; },
    current() { return this.active; },
    saved() { return this.baseline; },
    automatic: () => true,
    composing: () => false,
    failureChanged(problem: Problem) { this.problems.push(problem?.kind); },
  };
}

// The same fetch stub sees the combined envelope, ordinary docs writes,
// and both creation and update of a corpus item.
type Body = Partial<AutosaveBody & LanguageDocs & ApiRequest<"POST /api/dictionaries/:id/corpus/items">["body"]>;
interface Call {
  path: string;
  body: Body;
  bytes: number;
  keepalive?: boolean;
  reply(result: unknown, status?: number): void;
  reject(error: Error): void;
  confirm(): void;
}

function fixture(t: TestContext, { creating = false, ...browser }: Partial<ExitCapabilities> & { creating?: boolean } = {}) {
  const calls: Call[] = [];
  t.mock.method(globalThis, "fetch", (path: string, init: RequestInit) => {
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    assert.ok(typeof init.body === "string");
    const body: Body = JSON.parse(init.body);
    calls.push({
      path, body, bytes: Buffer.byteLength(init.body), keepalive: init.keepalive, reject,
      reply: (result, status = 200) => resolve(Response.json(result, { status })),
      confirm() {
        const row = (value: Partial<CorpusText> & { id: string }) => ({ ...value, createdAt: stamp, updatedAt: stamp, linkCount: 0 });
        const result: Record<string, unknown> = { id, updatedAt: stamp };
        if (body.docs) result.docs = body.docs;
        if (body.corpusItem) result.corpusItem = row(body.corpusItem);
        if (body.markdown !== undefined) result.docs = body;
        if (body.item) result.item = row({ ...body.item, id: path.endsWith("/items") ? "created" : "existing" });
        this.reply(result);
      },
    });
    return promise;
  });
  const saves = createDraftSaves({ keepalive: true, ...browser });
  const document = {
    ...draft("old"),
    apply(result: DocsSaveResponse) { this.baseline = result.docs.markdown; },
  };
  const docs = Object.assign(document, { queue: saves.docs(id, document) });
  const corpus = {
    ...draft({ ...text }),
    id: creating ? "" : initial.id,
    anchorItemId: "anchor",
    structurePending: () => false,
    itemId() { return this.id; },
    apply(result: CorpusSaveResponse) {
      this.id = result.item.id;
      this.baseline = result.item;
    },
  };
  const item = Object.assign(corpus, { queue: saves.corpus(id, corpus) });
  const flush = () => saves.flush(id, [null, docs.queue.exit(), undefined, item.queue.exit()]);
  return { docs, item, flush, calls };
}

test("combined JSON keeps the path, timestamp, document and item identity", () => {
  assert.equal(prepareAutosave(id, [null, undefined], stamp), null);
  const docs = { markdown: "edited docs" };
  const request = required(prepareAutosave(id, [{ docs }, null, { corpusItem: initial }], stamp));
  assert.equal(request.path, base + "/autosave");
  assert.deepEqual(JSON.parse(request.payload), { updatedAt: stamp, docs, corpusItem: initial });
});

test("IME pre-edit stays protected while the last committed words can still leave with keepalive", async (t) => {
  const { calls, docs, item, flush } = fixture(t);
  docs.live = "confirmed text";
  docs.composing = item.composing = () => true;
  flush();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.docs, { markdown: docs.live });
  assert.equal(calls[0].body.corpusItem, undefined);
  assert.equal(docs.queue.protectExit(), true);
  assert.equal(item.queue.protectExit(), true);
  assert.equal(item.queue.dirty(), true);
  calls[0].confirm();
  assert.equal(await docs.queue.pending, false, "The receipt cannot authorize leaving a live composition");
  assert.equal(docs.baseline, docs.live);
  assert.equal(docs.queue.protectExit(), true);
  docs.composing = item.composing = () => false;
  assert.equal(docs.queue.dirty(), false);
  assert.equal(item.queue.protectExit(), false);
  assert.equal(calls.length, 1);
});

for (const bytes of [65535, 65536, 65537]) {
  test("combined exit with " + bytes + " bytes", async (t) => {
    const { calls, docs, item, flush } = fixture(t);
    const corpusItem = { ...initial, content: "new text" };
    item.live = { ...text, content: corpusItem.content };
    docs.live = sized(bytes, (markdown) => prepareAutosave(id, [{ docs: { markdown } }, { corpusItem }], stamp));
    flush();
    flush();
    const pending = [docs.queue.pending, item.queue.pending];
    const over = bytes > 65536;
    assert.equal(docs.queue.protectExit(), over);
    assert.equal(item.queue.protectExit(), over);
    if (over) {
      assert.deepEqual(calls.map((call) => call.path), [base + "/docs", base + "/corpus/items/existing"]);
      assert.ok(calls.every((call) => !call.keepalive));
    } else {
      assert.equal(calls.length, 1);
      assert.equal(calls[0].bytes, bytes);
      assert.equal(calls[0].keepalive, true);
      assert.deepEqual(calls[0].body.corpusItem, corpusItem);
      assert.equal(required(calls[0].body.docs).markdown, docs.live);
    }
    for (const call of calls) call.confirm();
    assert.deepEqual(await Promise.all(pending), [true, true]);
    assert.equal(item.baseline.content, "new text");
    assert.equal(docs.baseline, docs.live);
    flush();
    assert.equal(calls.length, over ? 2 : 1, "confirmed fragments stay out of subsequent exits");
  });
}

for (const first of ["creation", "document"]) {
  test(first + " reserves 40,000 bytes until its response, including the anchor or envelope", async (t) => {
    const { calls, docs, item, flush } = fixture(t, { creating: true });
    const markdown = sized(40000, (value) => prepareAutosave(id, [{ docs: { markdown: value } }], stamp));
    const content = sized(40000, (value) => prepareCorpusSave(id, "", { ...text, content: value }, item.anchorItemId));
    if (first === "creation") item.live = { ...text, content };
    else docs.live = markdown;
    flush();
    item.live = { ...text, content };
    docs.live = markdown;
    flush();
    const pending = [item.queue.pending, docs.queue.pending];
    assert.deepEqual(calls.map((call) => call.keepalive), [true, false]);
    assert.equal(calls[0].bytes, 40000);
    assert.equal(required(calls.find((call) => call.path.endsWith("/items"))).body.afterItemId, item.anchorItemId);
    assert.equal(docs.queue.protectExit(), first === "creation");
    assert.equal(item.queue.protectExit(), first === "document");
    calls[1].confirm();
    calls[0].confirm();
    assert.deepEqual(await Promise.all(pending), [true, true]);
    assert.equal(item.id, "created");
    docs.live = markdown + "!";
    flush();
    assert.equal(calls[2].keepalive, true, "the settled request released its bytes");
    calls[2].confirm();
    assert.equal(await docs.queue.pending, true);
  });
}

for (const remaining of [25536, 25537]) {
  test("a 40,000-byte first creation leaves exactly 25,536 bytes for a document: " + remaining, async (t) => {
    const { calls, docs, item, flush } = fixture(t, { creating: true });
    const content = sized(40000, (value) => prepareCorpusSave(id, "", { ...text, content: value }, item.anchorItemId));
    item.live = { ...text, content };
    const created = item.queue.save();
    docs.live = sized(remaining, (markdown) => prepareAutosave(id, [{ docs: { markdown } }], stamp));
    flush();
    assert.deepEqual(calls.map((call) => call.keepalive), [true, remaining === 25536]);
    assert.equal(docs.queue.protectExit(), remaining > 25536);
    for (const call of calls) call.confirm();
    assert.deepEqual(await Promise.all([created, docs.queue.pending]), [true, true]);
  });
}

test("a failed merged request leaves both drafts unconfirmed, even back at the baseline", async (t) => {
  const { calls, docs, item, flush } = fixture(t);
  docs.live = "B";
  item.live = { ...text, content: "B" };
  flush();
  const pending = [docs.queue.pending, item.queue.pending];
  docs.live = docs.baseline;
  item.live = item.baseline;
  calls[0].reply({ error: { code: "invalid_corpus_payload" } }, 400);
  assert.deepEqual(await Promise.all(pending), [false, false]);
  for (const page of [docs, item]) {
    assert.equal(required(page.queue.failure).kind, "unconfirmed");
    assert.equal(page.queue.protectExit(), true);
    page.queue.resume();
  }
  flush();
  assert.equal(calls.length, 1, "an ambiguous result does not trigger a replay");
  const explicit = docs.queue.save();
  calls[1].confirm();
  assert.equal(await explicit, true);
  assert.equal(docs.queue.protectExit(), false);
  assert.equal(item.queue.protectExit(), true, "confirming one fragment does not settle the other");
});

test("each fragment requires its own receipt and the current draft", async (t) => {
  const { calls, docs, item, flush } = fixture(t);
  docs.live = "B";
  item.live = { ...text, content: "B" };
  flush();
  const pending = [docs.queue.pending, item.queue.pending];
  calls[0].reply({ id, updatedAt: stamp, docs: { markdown: "B" } });
  assert.deepEqual(await Promise.all(pending), [true, false]);
  assert.equal(required(item.queue.failure).kind, "unconfirmed");
  assert.equal(docs.baseline, "B");

  docs.live = "later";
  flush();
  const result = docs.queue.pending;
  docs.active = false;
  docs.live = "another dictionary";
  calls[1].confirm();
  assert.equal(await result, false);
  assert.equal(docs.baseline, "B", "a retired draft cannot receive the old result");
  assert.equal(calls.length, 2, "a retired draft cannot start a follow-up save");
});

test("a merged receipt without a dictionary version protects both fragments even when the text matches", async (t) => {
  const { calls, docs, item, flush } = fixture(t);
  docs.live = "B";
  item.live = { ...text, content: "B" };
  flush();
  const pending = [docs.queue.pending, item.queue.pending];
  calls[0].reply({
    id, docs: calls[0].body.docs, corpusItem: { ...initial, ...item.live, createdAt: stamp, updatedAt: stamp, linkCount: 0 },
  });
  assert.deepEqual(await Promise.all(pending), [false, false]);
  for (const page of [docs, item]) {
    assert.equal(required(page.queue.failure).kind, "unconfirmed");
    assert.equal(page.queue.protectExit(), true);
    page.queue.resume();
  }
  flush();
  assert.equal(calls.length, 1);
});

for (const missing of ["updatedAt", "linkCount"] as const) {
  test("a first creation missing item." + missing + " cannot adopt the ID or trigger a follow-up", async t => {
    const { item, calls, flush } = fixture(t, { creating: true });
    item.live = { ...text, content: "submit" };
    const pending = item.queue.save();
    const saved = { ...item.live, id: "created", createdAt: stamp, updatedAt: stamp, linkCount: 0 };
    assert.ok(Reflect.deleteProperty(saved, missing));
    item.live = { ...item.live, content: "still editing" };
    calls[0].reply({ id, updatedAt: stamp, item: saved });
    // Drain an incorrect follow-up as well, so a regression reports its
    // extra write directly instead of leaving an unresolved test promise.
    await new Promise(setImmediate);
    calls[1]?.confirm();
    assert.equal(await pending, false);
    assert.equal(required(item.queue.failure).kind, "unconfirmed");
    assert.equal(item.id, "");
    assert.equal(item.queue.protectExit(), true);
    item.queue.resume();
    flush();
    assert.equal(calls.length, 1);
  });
}

test("a reply for a different dictionary or item cannot advance the baseline", async (t) => {
  const { calls, docs, item, flush } = fixture(t);
  docs.live = "changed";
  flush();
  calls[0].reply({ id: "another", updatedAt: stamp, docs: calls[0].body.docs });
  assert.equal(await docs.queue.pending, false);
  assert.equal(docs.baseline, "old");
  assert.equal(docs.queue.protectExit(), true);

  item.live = { ...text, content: "changed" };
  const saved = item.queue.save();
  calls[1].reply({ id, updatedAt: stamp, item: { ...item.live, id: "another" } });
  assert.equal(await saved, false);
  assert.equal(item.id, "existing");
  assert.equal(item.queue.protectExit(), true);
});

test("a refused retry reports the new problem without confirming the earlier write", async (t) => {
  const { calls, docs, flush } = fixture(t);
  docs.live = "B";
  flush();
  calls[0].reject(new TypeError("disconnected"));
  assert.equal(await docs.queue.pending, false);
  docs.live = docs.baseline;
  const retry = docs.queue.save();
  calls[1].reply({ error: { code: "request_body_too_large" } }, 413);
  assert.equal(await retry, false);
  assert.equal(required(docs.queue.failure).kind, "unconfirmed");
  assert.equal(record(required(docs.queue.failure).error).status, 413);
  assert.equal(docs.queue.protectExit(), true);
  docs.queue.edited();
  docs.queue.resume();
  flush();
  assert.equal(calls.length, 2);
});

test("undo during an explicitly refused write returns to the confirmed text", async (t) => {
  const { calls, docs, flush } = fixture(t);
  docs.live = "B";
  flush();
  docs.live = docs.baseline;
  docs.queue.edited();
  calls[0].reply({ error: { code: "invalid_autosave_payload" } }, 400);
  assert.equal(await docs.queue.pending, false);
  assert.equal(docs.queue.failure, null);
  assert.equal(docs.queue.protectExit(), false);
  assert.equal(calls.length, 1);
});

test("a failed keepalive releases the budget and never switches transport", async (t) => {
  const { calls, docs, item, flush } = fixture(t, { creating: true, sendBeacon: () => assert.fail("double send") });
  docs.live = "a".repeat(40000);
  flush();
  const pending = docs.queue.pending;
  calls[0].reject(new TypeError("disconnected"));
  assert.equal(await pending, false);
  flush();
  assert.equal(calls.length, 1);
  assert.equal(docs.queue.protectExit(), true);
  item.live = { ...text, content: "b".repeat(40000) };
  flush();
  assert.equal(calls[1].keepalive, true);
  calls[1].confirm();
  assert.equal(await item.queue.pending, true);
});

test("an immediate dispatch refusal is visible before the exit check and releases its bytes", () => {
  const transport = createSaveTransport({ keepalive: true });
  const expected = new Error("refused");
  const request = { path: base + "/autosave", payload: "x".repeat(65536), send() { throw expected; } };
  assert.deepEqual(transport.exit(request), { kind: "refused", error: expected });
  assert.deepEqual(transport.exit(request), { kind: "refused", error: expected });
});

test("a synchronous browser refusal protects the draft in the same beforeunload handler", (t) => {
  const { docs, flush } = fixture(t, { sendBeacon: () => assert.fail("double send") });
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("blocked"); });
  docs.live = "B";
  flush();
  assert.equal(docs.queue.protectExit(), true);
  assert.deepEqual(docs.problems, ["rejected"]);
  flush();
  assert.equal(fetch.mock.callCount(), 1);
});

test("a beacon is used only without keepalive, cannot confirm, and never creates an item", async (t) => {
  const queued: { path: string; blob: Blob }[] = [];
  const { calls, docs, item, flush } = fixture(t, {
    creating: true, keepalive: false,
    sendBeacon(path, blob) { queued.push({ path, blob }); return true; },
  });
  docs.live = "document";
  item.live = { ...text, content: "new item" };
  flush();
  flush();
  assert.equal(queued.length, 1);
  assert.equal(queued[0].path, base + "/autosave");
  assert.equal(queued[0].blob.type, "application/json");
  assert.equal(record(record(JSON.parse(await queued[0].blob.text())).docs).markdown, docs.live);
  assert.equal(docs.queue.protectExit(), true);
  assert.equal(item.queue.protectExit(), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, base + "/corpus/items");
  assert.equal(calls[0].keepalive, false);
  calls[0].confirm();
  assert.equal(await item.queue.pending, true);
});

test("uncertain group changes suspend exit/resume and keep unsent content until checked", async (t) => {
  const { calls, item, flush } = fixture(t);
  const { queue } = item;
  queue.requireReview(new Error("Group read unavailable"));
  item.live = { ...text, content: "unsent edit" };
  queue.edited();
  flush();
  queue.resume();
  assert.equal(queue.protectExit(), true);
  assert.equal(queue.autoSaveEnabled(), false);
  assert.equal(calls.length, 0);
  item.live.group = item.baseline.group = "new group";
  queue.reviewed();
  assert.equal(queue.failure, null);
  assert.equal(queue.protectExit(), true);
  const saved = queue.save();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.item, item.live);
  calls[0].confirm();
  assert.equal(await saved, true);
  assert.equal(queue.protectExit(), false);
  queue.requireReview(new Error("No content changes"));
  assert.equal(queue.protectExit(), true);
  queue.reviewed();
  assert.equal(await queue.save(), true);
  assert.equal(calls.length, 1);
});

test("checking structure cannot settle an earlier lost text receipt", async (t) => {
  const { calls, item } = fixture(t);
  item.live = { ...text, content: "intermediate value" };
  const lost = item.queue.save();
  calls[0].reply({}, 500);
  assert.equal(await lost, false);
  item.live = { ...text };
  item.queue.requireReview(new Error("Separate structural error"));
  item.queue.reviewed();
  assert.equal(item.queue.failure?.kind, "unconfirmed");
  assert.equal(item.queue.protectExit(), true);
});
