#!/usr/bin/env node
import { workspace } from "./app-test-fixtures.mts";
import { normalizeIpaSettings } from "../lib/ipa-model.mts";
// Exercise the real transport options. Deliberately settle fetch *after*
// abort so the session's ownership checks are tested independently of it.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { createEntryReads } from "../app/workspace/entry-reads.ts";
import { createEntryConditions } from "../app/workspace/entry-conditions.ts";
import { createEntryQuery } from "../app/workspace/entry-query.ts";
import { createEntryFilters } from "../app/workspace/entry-filters.ts";
import { normalizeEntryFilter } from "../lib/entry-query-model.mts";
import { createRootGroupQuery } from "../app/workspace/root-group-query.ts";
import { createListCache } from "../app/workspace/list-cache.ts";
import { createAnalysisQueries } from "../app/workspace/analysis-api.ts";
import { createQualityQueries } from "../app/workspace/quality-api.ts";
import { createTagUsage } from "../app/workspace/tag-usage.ts";

function fixture(t: TestContext) {
  const calls: (PromiseWithResolvers<Response> & { path: string; signal: AbortSignal })[] = [];
  const events: string[] = [];
  t.mock.method(globalThis, "fetch", (path: string, { signal }: { signal: AbortSignal }) => {
    const held = Promise.withResolvers<Response>();
    calls.push({ ...held, path, signal });
    return held.promise;
  });
  const dictionary = workspace({ id: "d", updatedAt: "fixed" });
  const instance = { id: dictionary.id };
  const publish = () => events.push("publish");
  const env = {
    online: () => true, visible: () => true, dictionary: () => dictionary, selectedId: () => "one",
    instance: () => instance, owner: () => instance, loaded: () => true, ipa: () => normalizeIpaSettings(),
    keep: () => false, stored() {}, entriesArrived: publish,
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
  filters.open([{
    filter: normalizeEntryFilter({ part: "n" }), titleDescriptor: { key: "n" }, searchScope: null, initialSearchText: "",
  }]);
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
  const entries = { source: "dictionary", group: "all", value: "" } as const;
  const owner = env.owner();
  const pending = analysis.load("overview", env.dictionary());
  quality.show(owner, env.dictionary().updatedAt, entries);
  assert.equal(calls.length, 4);
  const first = calls.slice(1);
  analysis.forget("other");
  quality.forget("other");
  assert.ok(calls.every(call => !call.signal.aborted));
  quality.show({ ...owner }, env.dictionary().updatedAt, entries);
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
