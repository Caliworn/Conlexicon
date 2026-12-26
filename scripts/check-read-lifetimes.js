#!/usr/bin/env node
// Exercise the real transport options. Deliberately settle fetch *after*
// abort so the session's ownership checks are tested independently of it.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate: settle } = require("node:timers/promises");
const { createEntryReads } = require("../app/workspace/entry-reads.ts");
const { createEntryConditions } = require("../app/workspace/entry-conditions.ts");
const { createEntryQuery } = require("../app/workspace/entry-query.ts");
const { createEntryFilters } = require("../app/workspace/entry-filters.ts");
const { normalizeEntryFilter } = require("../lib/entry-query-model.mts");
const { createRootGroupQuery } = require("../app/workspace/root-group-query.ts");
const { createListCache } = require("../app/workspace/list-cache.ts");
const { createAnalysisQueries } = require("../app/workspace/analysis-api.ts");
const { createQualityQueries } = require("../app/workspace/quality-api.ts");
const { createTagUsage } = require("../app/workspace/tag-usage.ts");

function fixture(t) {
  const calls = [], events = [];
  t.mock.method(globalThis, "fetch", (path, { signal }) => {
    const held = Promise.withResolvers();
    calls.push({ ...held, path, signal });
    return held.promise;
  });
  const dictionary = { id: "d", updatedAt: "fixed" };
  const publish = () => events.push("publish");
  const env = {
    online: () => true, visible: () => true, dictionary: () => dictionary, selectedId: () => "one",
    instance: () => dictionary, owner: () => dictionary, loaded: () => true,
    changed: publish, started: () => {}, arrived: publish, failed: publish, located: publish, expired: publish,
    beginDetail() {}, endDetail: publish, refreshDetail: publish, refreshRelations: publish,
  };
  return { calls, events, env };
}

test("unmount cancels entry, relation, tag, filter, ordinary and grouped reads", async t => {
  const { calls, events, env } = fixture(t);
  const reads = createEntryReads(env);
  const conditions = createEntryConditions(env.dictionary);
  const filters = createEntryFilters(env);
  const list = createEntryQuery(env, conditions, filters);
  const cache = createListCache();
  const roots = createRootGroupQuery(env, conditions, cache);
  const tags = createTagUsage(env, cache);
  const detail = reads.loadSelected();
  reads.loadRelations("two");
  tags.start();
  list.start();
  roots.start();
  filters.open([{ filter: normalizeEntryFilter({ part: "n" }) }]);
  filters.loadFacts();
  await settle();
  assert.equal(calls.length, 6);
  assert.ok(calls.every(call => call.signal instanceof AbortSignal && !call.signal.aborted));
  for (const owner of [reads, list, filters, roots, tags]) owner.dispose();
  cache.clear();
  for (const call of calls) {
    assert.equal(call.signal.aborted, true, call.path);
    call.reject(call.signal.reason);
  }
  assert.equal(await detail, null);
  await settle();
  reads.loadRelations("two");
  await reads.loadSelected();
  list.start();
  tags.start();
  roots.start();
  await settle();
  assert.equal(calls.length, 6);
  assert.equal(list.current(), null);
  assert.equal(roots.current(), null);
  assert.equal(reads.selectedDetail(), null);
  assert.deepEqual(events, []);
});

test("replacing or forgetting a report cancels only the corresponding owner's requests", async t => {
  const { calls, events, env } = fixture(t);
  const analysis = createAnalysisQueries(env);
  const quality = createQualityQueries(env.changed);
  const entries = { source: "dictionary", group: "all", value: "" };
  const owner = env.owner();
  const pending = analysis.load("overview", owner);
  quality.show(owner, owner.updatedAt, entries);
  assert.equal(calls.length, 4);
  const first = calls.slice(1);
  analysis.forget("other");
  quality.forget("other");
  assert.ok(calls.every(call => !call.signal.aborted));
  quality.show({ ...owner }, owner.updatedAt, entries);
  assert.ok(first.every(call => call.signal.aborted));
  assert.equal(calls[0].signal.aborted, false);
  assert.equal(calls.length, 7);
  assert.ok(calls.slice(4).every(call => !call.signal.aborted));
  analysis.forget();
  quality.forget();
  for (const call of calls) {
    assert.equal(call.signal.aborted, true, call.path);
    call.resolve(Response.json({ dictionaryId: owner.id }));
  }
  await pending;
  await settle();
  assert.deepEqual(events, []);
});
