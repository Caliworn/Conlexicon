const test = require("node:test");
const assert = require("node:assert/strict");
const { createListCache } = require("../app/workspace/list-cache.ts");
const { createTagUsage } = require("../app/workspace/tag-usage.ts");

const settle = () => new Promise(setImmediate);
const rows = tag => [{ tag, partOfSpeech: true, entryCount: 1 }, { tag: "unused", partOfSpeech: true, entryCount: 0 }];

function setup() {
  const cache = createListCache();
  const reads = [];
  const events = [];
  const active = { dictionary: { id: "shared", updatedAt: "same" }, instance: { id: "shared" }, online: true };
  const tags = createTagUsage({
    dictionary: () => active.dictionary, instance: () => active.instance,
    online: () => active.online, changed: () => events.push(tags.state()),
  }, cache, id => {
    const read = Promise.withResolvers();
    reads.push({ ...read, id });
    return read.promise;
  });
  return { tags, active, cache, reads, events };
}

test("all consumers share one load, one retry and the root cache budget", async t => {
  const { tags, active, cache, reads, events } = setup();
  const errors = t.mock.method(console, "error", () => {});
  assert.equal(cache.maxEntries, 4);
  assert.equal(cache.maxBytes, 16 * 1024 * 1024);
  tags.start();
  tags.start();
  tags.reset();
  tags.start();
  await settle();
  assert.equal(reads.length, 1);
  assert.equal(tags.loaded(), null);
  const failure = new Error("offline");
  reads[0].reject(failure);
  await settle();
  assert.equal(tags.state().status, "error");
  assert.deepEqual(errors.mock.calls.map(call => call.arguments[0]), [failure]);
  tags.start();
  await settle();
  assert.equal(reads.length, 1);
  tags.retry();
  tags.retry();
  await settle();
  const fresh = rows("fresh");
  reads[1].resolve({ rows: fresh });
  await settle();
  assert.equal(tags.loaded(), fresh);
  assert.deepEqual(tags.parts(active.dictionary), ["fresh"]);
  tags.reset();
  tags.start();
  assert.equal(tags.loaded(), fresh);
  assert.equal(reads.length, 2);
  assert.deepEqual(events.map(event => event.status), ["error", "success"]);
  for (let i = 0; i < 4; i++) cache.set("root" + i, []);
  assert.equal(cache.entries.size, 4);
  assert.equal(tags.loaded(), fresh);
  tags.reset();
  tags.start();
  await settle();
  assert.equal(reads.length, 3);
  assert.equal(reads[2].id, "shared");
  active.online = false;
  tags.start();
  reads[2].resolve({ rows: fresh });
  await settle();
  assert.equal(tags.state().status, "idle");
  assert.equal(events.length, 2);
});

test("a replacement with identical id and timestamp cannot reuse an old load or accept its result", async () => {
  const { tags, active, reads, events } = setup();
  tags.start();
  await settle();
  active.instance = { id: "shared" };
  active.dictionary = { ...active.dictionary };
  assert.equal(tags.state().status, "idle");
  tags.start();
  await settle();
  assert.equal(reads.length, 2);
  const fresh = rows("new");
  reads[1].resolve({ rows: fresh });
  await settle();
  reads[0].resolve({ rows: rows("old") });
  await settle();
  assert.equal(tags.loaded(), fresh);
  assert.equal(events.length, 1);
  tags.reset();
  tags.start();
  assert.equal(tags.loaded(), fresh);
  active.instance = { id: "shared" };
  assert.equal(tags.loaded(), null);
});

test("a write wins over both the earlier request and its late rejection", async t => {
  const errors = t.mock.method(console, "error", () => {});
  for (const late of ["success", "failure"]) {
    const { tags, active, cache, reads, events } = setup();
    tags.start();
    await settle();
    const previous = active.dictionary;
    active.dictionary = { ...previous, updatedAt: "new" };
    cache.invalidateDictionary(previous.id);
    tags.reset();
    const fresh = rows("write");
    tags.accept(active.dictionary, fresh);
    tags.start(previous);
    if (late === "failure") reads[0].reject(new Error("offline"));
    else reads[0].resolve({ rows: rows("old") });
    await settle();
    assert.equal(tags.loaded(), fresh);
    assert.equal(tags.loaded(previous), null);
    assert.equal(reads.length, 1);
    assert.equal(events.length, 0);
    assert.equal(cache.entries.size, 0);
  }
  assert.equal(errors.mock.callCount(), 0);
});
