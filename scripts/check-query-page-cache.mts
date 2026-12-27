import { required } from "./test-assertions.mts";
import assert from "node:assert/strict";
import { QueryPageCache } from "../lib/query-page-cache.mts";

async function checkLruAndCapacity() {
  const cache = new QueryPageCache<{ bytes: number }>({ maxEntries: 2, maxBytes: 100, estimateBytes: (value) => value.bytes });
  assert.equal(cache.set("a", { bytes: 20 }, { dictionaryId: "dict-a" }), true);
  assert.equal(cache.set("b", { bytes: 20 }, { dictionaryId: "dict-b" }), true);
  assert.equal(required(cache.get("a")).bytes, 20, "reading an item should refresh its LRU position");
  cache.set("c", { bytes: 20 }, { dictionaryId: "dict-c" });
  assert.equal(cache.get("b"), undefined, "the least recently used item should be evicted");
  assert.equal(cache.set("oversized", { bytes: 101 }, { dictionaryId: "dict-a" }), false);
  assert.equal(cache.get("oversized"), undefined, "an oversized item must not enter the cache");
}

async function checkInFlightCoalescing() {
  const cache = new QueryPageCache();
  let loadCount = 0;
  const pending = Promise.withResolvers<{ ids: string[] }>();
  const loader = () => {
    loadCount += 1;
    return pending.promise;
  };
  const first = cache.load({ key: "entries-a", dictionaryId: "dict-a", load: loader });
  const second = cache.load({ key: "entries-a", dictionaryId: "dict-a", load: loader });
  await Promise.resolve();
  assert.equal(loadCount, 1, "identical in-flight queries should share one loader call");
  pending.resolve({ ids: ["entry-a"] });
  assert.deepEqual(await first, { ids: ["entry-a"] });
  assert.deepEqual(await second, { ids: ["entry-a"] });
  assert.deepEqual(cache.get("entries-a"), { ids: ["entry-a"] });
}

async function checkDictionaryInvalidation() {
  const cache = new QueryPageCache();
  cache.set("dict-a-page", { ids: ["entry-a"] }, { dictionaryId: "dict-a" });
  cache.set("dict-b-page", { ids: ["entry-b"] }, { dictionaryId: "dict-b" });
  cache.invalidateDictionary("dict-a");
  assert.equal(cache.get("dict-a-page"), undefined);
  assert.deepEqual(cache.get("dict-b-page"), { ids: ["entry-b"] });

  const pending = Promise.withResolvers<{ ids: string[] }>();
  const oldLoad = cache.load({
    key: "dict-a-pending",
    dictionaryId: "dict-a",
    load: () => pending.promise,
  });
  await Promise.resolve();
  cache.invalidateDictionary("dict-a");
  const freshLoad = cache.load({
    key: "dict-a-pending",
    dictionaryId: "dict-a",
    load: () => Promise.resolve({ ids: ["fresh-entry"] }),
  });
  pending.resolve({ ids: ["stale-entry"] });
  assert.deepEqual(await oldLoad, { ids: ["stale-entry"] }, "the original caller still receives its response");
  assert.deepEqual(await freshLoad, { ids: ["fresh-entry"] });
  assert.deepEqual(
    cache.get("dict-a-pending"),
    { ids: ["fresh-entry"] },
    "an old response must not overwrite a newer generation",
  );
}

async function checkPrefixInvalidation() {
  const cache = new QueryPageCache();
  cache.set("entries\0query-a\0page-0", { ids: ["entry-a"] }, { dictionaryId: "dict-a" });
  cache.set("entries\0query-b\0page-0", { ids: ["entry-b"] }, { dictionaryId: "dict-a" });
  cache.set("tag-usage\0dict-a", { parts: ["n"] }, { dictionaryId: "dict-a" });
  assert.equal(cache.invalidatePrefix("entries\0query-a\0", { dictionaryId: "dict-a" }), 1);
  assert.equal(cache.get("entries\0query-a\0page-0"), undefined);
  assert.deepEqual(cache.get("entries\0query-b\0page-0"), { ids: ["entry-b"] });
  assert.deepEqual(cache.get("tag-usage\0dict-a"), { parts: ["n"] });

  const pending = Promise.withResolvers<{ ids: string[] }>();
  const oldLoad = cache.load({
    key: "entries\0query-a\0page-1",
    dictionaryId: "dict-a",
    load: () => pending.promise,
  });
  await Promise.resolve();
  cache.invalidatePrefix("entries\0query-a\0", { dictionaryId: "dict-a" });
  const freshLoad = cache.load({
    key: "entries\0query-a\0page-1",
    dictionaryId: "dict-a",
    load: () => Promise.resolve({ ids: ["fresh-entry"] }),
  });
  pending.resolve({ ids: ["stale-entry"] });
  assert.deepEqual(await oldLoad, { ids: ["stale-entry"] });
  assert.deepEqual(await freshLoad, { ids: ["fresh-entry"] });
  assert.deepEqual(cache.get("entries\0query-a\0page-1"), { ids: ["fresh-entry"] });
}

async function checkFailureIsNotCached() {
  const cache = new QueryPageCache();
  let attempts = 0;
  const load = () => {
    attempts += 1;
    return Promise.reject(new Error("expected failure"));
  };
  await assert.rejects(cache.load({ key: "failure", dictionaryId: "dict-a", load }));
  await assert.rejects(cache.load({ key: "failure", dictionaryId: "dict-a", load }));
  assert.equal(attempts, 2, "failed requests must not remain cached or in flight");
}

async function main() {
  await checkLruAndCapacity();
  await checkInFlightCoalescing();
  await checkDictionaryInvalidation();
  await checkPrefixInvalidation();
  await checkFailureIsNotCached();
  console.log("Query page cache checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
