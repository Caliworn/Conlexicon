import { normalizeEntryQuery } from "../lib/entry-query-model.mts";
import { matchesError, required } from "./test-assertions.mts";
import assert from "node:assert/strict";

import { normalizeDictionary } from "../lib/dictionary-model.mts";
import { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";
import {
  QuerySessionCache,
  createQueryDescriptor,
  queryDescriptorKey,
} from "../lib/query-session-cache.mts";
import { RootTopologyCache, type RootTopology } from "../lib/root-topology-cache.mts";
import { resultWindowOffset, encodeResultWindowCursor } from "../lib/result-window-cursor.mts";
import {
  createTempSqliteRepository,
  requireSqliteRuntime,
  sampleSqliteDictionary,
} from "./sqlite-check-utils.mts";

function checkWindowFormats() {
  const identity = { processEpoch: "session", descriptorDigest: "list" };
  const entryWindow = { ...identity, cacheGeneration: 7 };
  const reportWindow = { ...identity, generation: 7 };
  for (const [issued, other] of [[entryWindow, reportWindow], [reportWindow, entryWindow]]) {
    const cursor = encodeResultWindowCursor(issued, 25);
    assert.deepEqual(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")), { version: 1, ...issued, offset: 25 });
    assert.equal(resultWindowOffset({ cursor, windowOffset: null }, issued), 25);
    assert.equal(resultWindowOffset({ cursor, windowOffset: 75 }, issued), 75);
    assert.throws(() => resultWindowOffset({ cursor, windowOffset: 0 }, other),
      matchesError({ code: "query_cursor_stale", details: { reason: "cache_generation" } }),
      "a report cursor and an entry cursor bind different generation fields");
  }
}

function checkDescriptorIdentity() {
  const first = createQueryDescriptor({
    kind: "entries",
    dictionaryId: "dict-a",
    cacheGeneration: 3,
    query: normalizeEntryQuery({
      q: "root",
      part: "n",
      tags: ["root", "n", "root"],
      tagMode: "all",
      sort: "lemmaAsc",
      searchFields: new Set(["tags", "lemma"]),
      fuzzyFields: new Set(["lemma"]),
      limit: 10,
      offset: 0,
    }),
  });
  const second = createQueryDescriptor({
    kind: "entries",
    dictionaryId: "dict-a",
    cacheGeneration: 3,
    query: normalizeEntryQuery({
      q: "root",
      part: "n",
      tags: ["n", "root"],
      tagMode: "all",
      sort: "lemmaAsc",
      searchFields: new Set(["lemma", "tags"]),
      fuzzyFields: new Set(["lemma"]),
      limit: 200,
      offset: 100,
    }),
  });
  assert.equal(queryDescriptorKey(first), queryDescriptorKey(second));
  const withIpa = createQueryDescriptor({
    kind: "entries",
    dictionaryId: "dict-a",
    query: normalizeEntryQuery({ filter: { presence: { ipa: true } } }),
  });
  const withoutIpa = createQueryDescriptor({
    kind: "entries",
    dictionaryId: "dict-a",
    query: normalizeEntryQuery({ filter: { presence: { ipa: false } } }),
  });
  assert.notEqual(queryDescriptorKey(withIpa), queryDescriptorKey(withoutIpa));
  assert.notEqual(
    queryDescriptorKey(first),
    queryDescriptorKey(createQueryDescriptor({
      kind: "entries",
      dictionaryId: "dict-a",
      cacheGeneration: 3,
      query: normalizeEntryQuery({
        q: "root",
        part: "n",
        tags: ["n", "root"],
        tagMode: "all",
        sort: "lemmaAsc",
        searchFields: new Set(["lemma", "tags"]),
        fuzzyFields: new Set(["lemma", "tags"]),
      }),
    })),
  );

  const noSearchRootA = createQueryDescriptor({
    kind: "rootGroups",
    dictionaryId: "dict-a",
    query: { searchFields: new Set(["lemma"]), fuzzyFields: new Set(["lemma"]) },
  });
  const noSearchRootB = createQueryDescriptor({
    kind: "rootGroups",
    dictionaryId: "dict-a",
    query: { searchFields: new Set(["morphology"]), fuzzyFields: new Set() },
  });
  assert.equal(queryDescriptorKey(noSearchRootA), queryDescriptorKey(noSearchRootB));
}

function checkRootTopologyCache() {
  let now = 1000;
  let builds = 0;
  const cache = new RootTopologyCache({
    now: () => now,
  });
  assert.equal(cache.maxDictionaries, 2, "the default topology LRU should retain current and previous dictionaries");
  const build = (rootId: string): RootTopology => {
    builds += 1;
    const group = { rootId, derivedIds: [] };
    return {
      groups: [group],
      entriesById: new Map([[rootId, { id: rootId, lemma: rootId, position: 0, sortKey: rootId, createdAt: null, updatedAt: "old" }]]),
      groupsByRootId: new Map([[rootId, group]]),
      rootIdsByEntryId: new Map([[rootId, [rootId]]]),
      groupsBySort: new Map([["lemmaAsc", [{ rootId, derivedIds: [] }]]]),
    };
  };
  const first = cache.getOrCreate({
    dictionaryId: "dict-a",
    build: () => build("root-a"),
  });
  now += 1;
  const repeated = cache.getOrCreate({
    dictionaryId: "dict-a",
    build: () => build("unexpected"),
  });
  assert.equal(first, repeated, "one dictionary generation should reuse a stable root topology");
  assert.equal(builds, 1);
  assert.equal(cache.updateEntryRecords("dict-a", [{ id: "root-a", updatedAt: "new" }]), true);
  assert.equal(required(first.entriesById.get("root-a")).updatedAt, "new");
  assert.equal(first.groupsBySort.size, 0, "entry metadata updates should clear only cached topology sort views");

  const firstGeneration = cache.generation("dict-a");
  cache.invalidateDictionary("dict-a");
  assert.equal(cache.generation("dict-a"), firstGeneration + 1);
  const nextGeneration = cache.getOrCreate({
    dictionaryId: "dict-a",
    build: () => build("root-a-next"),
  });
  assert.equal(nextGeneration.groups[0].rootId, "root-a-next");
  assert.equal(builds, 2, "a new dictionary generation must rebuild the topology");

  cache.getOrCreate({ dictionaryId: "dict-b", build: () => build("root-b") });
  cache.getOrCreate({ dictionaryId: "dict-c", build: () => build("root-c") });
  assert.equal(cache.stats().dictionaryCount, 2);
  assert.equal(cache.stats().evictions, 1, "the stable cache should retain only its configured dictionary count");
  cache.invalidateDictionary("dict-c");
  assert.equal(cache.stats().dictionaryCount, 1);
  assert.equal(cache.stats().invalidations, 2);
}

function entryResult(...orderedIds: string[]) {
  return { orderedIds, entryIndexById: new Map(orderedIds.map((id, index) => [id, index])), searchSummary: null };
}

async function checkCacheLifecycle() {
  let now = 1000;
  const cache = new QuerySessionCache({
    maxSessionsPerDictionary: 2,
    maxBytes: 2000,
    idleTtlMs: 100,
    now: () => now,
    estimateBytes: () => 100,
  });
  let builds = 0;
  const pending = Promise.withResolvers<ReturnType<typeof entryResult>>();
  const first = cache.getOrCreate({
    kind: "entries",
    dictionaryId: "dict-a",
    query: { q: "a" },
    build: () => {
      builds += 1;
      return pending.promise;
    },
  });
  const duplicate = cache.getOrCreate({
    kind: "entries",
    dictionaryId: "dict-a",
    query: { q: "a" },
    build: () => {
      builds += 1;
      return entryResult();
    },
  });
  await Promise.resolve();
  assert.equal(builds, 1);
  pending.resolve(entryResult("entry-a"));
  assert.deepEqual((await first).orderedIds, ["entry-a"]);
  assert.deepEqual((await duplicate).orderedIds, ["entry-a"]);
  assert.equal(cache.stats().inFlightHits, 1);

  await cache.getOrCreate({
    kind: "entries",
    dictionaryId: "dict-a",
    query: { q: "b" },
    build: () => entryResult("entry-b"),
  });
  await cache.getOrCreate({
    kind: "entries",
    dictionaryId: "dict-a",
    query: { q: "c" },
    build: () => entryResult("entry-c"),
  });
  assert.equal(cache.stats().sessionCount, 2);
  assert.equal(cache.stats().evictions, 1);

  now += 101;
  assert.equal(cache.stats().sessionCount, 0, "idle sessions should expire without affecting correctness");

  const beforeInvalidation = cache.generation("dict-a");
  cache.invalidateDictionary("dict-a");
  assert.equal(cache.generation("dict-a"), beforeInvalidation + 1);

  const obsolete = Promise.withResolvers<ReturnType<typeof entryResult>>();
  const stale = cache.getOrCreate({
    kind: "entries",
    dictionaryId: "dict-a",
    query: { q: "generation" },
    build: () => obsolete.promise,
  });
  await Promise.resolve();
  cache.invalidateDictionary("dict-a");
  const fresh = cache.getOrCreate({
    kind: "entries",
    dictionaryId: "dict-a",
    query: { q: "generation" },
    build: () => entryResult("fresh"),
  });
  obsolete.resolve(entryResult("stale"));
  await stale;
  await fresh;
  const repeatedFresh = await cache.getOrCreate({
    kind: "entries",
    dictionaryId: "dict-a",
    query: { q: "generation" },
    build: () => entryResult("unexpected"),
  });
  assert.deepEqual(repeatedFresh.orderedIds, ["fresh"], "an invalidated build must not overwrite a newer generation");

  // clear() drops generations too, so both calls use generation zero.
  // The retired builder can still finish after its replacement has returned.
  const key = { kind: "entries" as const, dictionaryId: "dict-reset", query: { q: "same" } };
  const old = Promise.withResolvers<ReturnType<typeof entryResult>>();
  const retired = cache.getOrCreate({ ...key, build: () => old.promise });
  await Promise.resolve();
  cache.clear();
  const current = await cache.getOrCreate({ ...key, build: () => entryResult("current") });
  old.resolve(entryResult("retired"));
  await retired;
  const again = await cache.getOrCreate({ ...key, build: () => assert.fail("replacement should stay cached") });
  assert.equal(again.sessionId, current.sessionId, "a late result cannot repopulate a cleared cache");
  assert.deepEqual(again.orderedIds, ["current"]);

  let attempts = 0;
  const failingLoad = () => {
    attempts += 1;
    return Promise.reject(new Error("expected failure"));
  };
  await assert.rejects(cache.getOrCreate({ kind: "entries", dictionaryId: "dict-b", query: { q: "x" }, build: failingLoad }));
  await assert.rejects(cache.getOrCreate({ kind: "entries", dictionaryId: "dict-b", query: { q: "x" }, build: failingLoad }));
  assert.equal(attempts, 2, "failed builds must not remain cached or in flight");

  const oversized = new QuerySessionCache({ maxBytes: 50, estimateBytes: () => 51 });
  await oversized.getOrCreate({
    kind: "entries",
    dictionaryId: "dict-large",
    query: { q: "large" },
    build: () => entryResult("entry-large"),
  });
  assert.equal(oversized.stats().sessionCount, 0);
  assert.equal(oversized.stats().oversized, 1);
}

async function checkRepositoryIntegration() {
  requireSqliteRuntime("query-session cache integration check");
  const { repository, cleanup } = await createTempSqliteRepository("conlexicon-query-session-");
  try {
    const dictionary = normalizeDictionary({
      ...sampleSqliteDictionary(),
      id: "dict-query-session",
      entries: [
        ...sampleSqliteDictionary().entries,
        {
          id: "entry-route",
          lemma: "route",
          tags: ["n"],
          definitions: [{ id: "def-route", meaning: "a way" }],
        },
        ...Array.from({ length: 205 }, (_, index) => ({
          id: `entry-derived-window-${index}`,
          lemma: `derived-window-${String(index).padStart(3, "0")}`,
          tags: ["v"],
          definitions: [{ id: `def-derived-window-${index}`, meaning: `derived window ${index}` }],
          etymology: { sources: [{ entryId: "entry-root", text: "root" }], description: "cursor window fixture" },
        })),
      ],
    });
    await repository.importDictionarySnapshot(dictionary);
    await assert.rejects(
      () => repository.queryRootGroups(dictionary.id, { limit: 101 }),
      matchesError({ code: "invalid_root_group_query_limit", details: { maxLimit: 100 } }),
    );

    let fuzzyBuilds = 0;
    let strictBuilds = 0;
    const originalSearchBuilder = repository.buildEntrySearchQuerySession.bind(repository);
    repository.buildEntrySearchQuerySession = (...args) => {
      if (args[1]?.search?.fuzzyFields?.length) {
        fuzzyBuilds += 1;
      } else {
        strictBuilds += 1;
      }
      return originalSearchBuilder(...args);
    };
    const fuzzyQuery = {
      q: "rt",
      fields: "lemma",
      fuzzyFields: "lemma",
      sort: "lemmaAsc",
      limit: 1,
    };
    const fuzzyFirst = await repository.queryEntries(dictionary.id, fuzzyQuery);
    const fuzzySecond = await repository.queryEntries(dictionary.id, { ...fuzzyQuery, limit: 10 });
    assert.equal(fuzzyBuilds, 1, "repeated fuzzy queries should reuse one ordered ID session");
    assert.deepEqual(
      fuzzyFirst.items.map((entry) => entry.id),
      fuzzySecond.items.slice(0, fuzzyFirst.items.length).map((entry) => entry.id),
    );
    const fuzzySession = [...repository.querySessionCache.sessions.values()]
      .find((session) => session.kind === "entries" && "search" in session.descriptor && session.descriptor.search.text === "rt");
    assert.ok(fuzzySession && "entryIndexById" in fuzzySession && fuzzySession.entryIndexById instanceof Map);
    assert.equal(fuzzySession.entryIndexById.size, fuzzySession.orderedIds.length);
    assert.equal(fuzzySession.entryIndexById.get(fuzzyFirst.items[0].id), 0);
    const fuzzyLocated = await repository.locateEntryQueryWindow(
      dictionary.id,
      required(fuzzySecond.items.at(-1)).id,
      fuzzyQuery,
    );
    assert.equal(fuzzyLocated.location.found, true);
    assert.equal(
      fuzzyLocated.location.resultIndex,
      fuzzySession.entryIndexById.get(required(fuzzySecond.items.at(-1)).id),
      "fuzzy location should reuse the session's O(1) entry index",
    );
    assert.ok(
      fuzzyLocated.items.some((entry) => entry.id === required(fuzzySecond.items.at(-1)).id),
      "fuzzy location should return the target window",
    );
    assert.equal(fuzzyBuilds, 1, "fuzzy location should reuse the existing query session");

    const strictQuery = {
      q: "derived window",
      fields: "definitions",
      fuzzyFields: "",
      sort: "lemmaAsc",
      limit: 1,
    };
    const strictFirst = await repository.queryEntries(dictionary.id, strictQuery);
    const strictSecond = await repository.queryEntries(dictionary.id, { ...strictQuery, limit: 10 });
    assert.equal(strictBuilds, 1, "repeated strict searches should reuse one ordered ID session");
    assert.deepEqual(
      strictFirst.items.map((entry) => entry.id),
      strictSecond.items.slice(0, strictFirst.items.length).map((entry) => entry.id),
    );
    const strictSession = [...repository.querySessionCache.sessions.values()]
      .find((session) => session.kind === "entries" && "search" in session.descriptor && session.descriptor.search.text === "derived window");
    assert.ok(strictSession && "entryIndexById" in strictSession && strictSession.entryIndexById instanceof Map);
    const strictLocatedId = required(strictSecond.items.at(-1)).id;
    const strictLocated = await repository.locateEntryQueryWindow(dictionary.id, strictLocatedId, strictQuery);
    assert.ok(strictLocated.location.found);
    assert.equal(strictLocated.location.resultIndex, strictSession.entryIndexById.get(strictLocatedId));
    assert.ok(strictLocated.items.some((entry) => entry.id === strictLocatedId));
    assert.equal(strictBuilds, 1, "strict location should reuse the existing query session");

    assert.ok(fuzzyFirst.pageInfo.nextCursor, "the first fuzzy page should expose a versioned cursor");
    assert.ok(fuzzyFirst.pageInfo.windowCursor, "the first fuzzy page should expose a dedicated window cursor");
    const fuzzyNext = await repository.queryEntries(dictionary.id, {
      ...fuzzyQuery,
      cursor: fuzzyFirst.pageInfo.nextCursor,
    });
    assert.notDeepEqual(
      fuzzyNext.items.map((entry) => entry.id),
      fuzzyFirst.items.map((entry) => entry.id),
      "a valid cursor should continue from its bound offset",
    );
    const fuzzyFirstWindow = await repository.queryEntries(dictionary.id, {
      ...fuzzyQuery,
      cursor: fuzzyFirst.pageInfo.windowCursor,
      windowOffset: 0,
    });
    assert.deepEqual(
      fuzzyFirstWindow.items.map((entry) => entry.id),
      fuzzyFirst.items.map((entry) => entry.id),
      "a validated cursor should permit direct access to another result window",
    );
    const fuzzyLastWindow = await repository.queryEntries(dictionary.id, {
      ...fuzzyQuery,
      cursor: fuzzyFirst.pageInfo.windowCursor,
      windowOffset: fuzzyFirst.pageInfo.total - 1,
    });
    assert.equal(fuzzyLastWindow.pageInfo.nextCursor, "", "the last page should not expose a sequential next cursor");
    assert.ok(fuzzyLastWindow.pageInfo.windowCursor, "the last page should retain a random-access window cursor");
    await assert.rejects(
      () => repository.queryEntries(dictionary.id, {
        ...fuzzyQuery,
        windowOffset: 1,
      }),
      { code: "query_cursor_required" },
      "a non-zero window offset must be bound to a versioned cursor",
    );
    await assert.rejects(
      () => repository.queryEntries(dictionary.id, {
        ...fuzzyQuery,
        cursor: fuzzyFirst.pageInfo.nextCursor,
        windowOffset: "not-an-offset",
      }),
      { code: "invalid_query_window_offset" },
      "window offsets must be non-negative safe integers",
    );
    await assert.rejects(
      () => repository.queryEntries(dictionary.id, {
        ...fuzzyQuery,
        fields: "definitions",
        cursor: fuzzyFirst.pageInfo.nextCursor,
      }),
      matchesError({ code: "query_cursor_stale", details: { reason: "descriptor" } }),
      "a cursor must not be reused with a different query descriptor",
    );
    const otherProcessRepository = new SqliteDictionaryRepository({
      dataDir: repository.dataDir,
      queryProcessEpoch: "other-process-epoch",
    });
    try {
      await assert.rejects(
        () => otherProcessRepository.queryEntries(dictionary.id, {
          ...fuzzyQuery,
          cursor: fuzzyFirst.pageInfo.nextCursor,
        }),
        matchesError({ code: "query_cursor_stale", details: { reason: "process_epoch" } }),
        "a cursor must not survive a repository process epoch change",
      );
    } finally {
      otherProcessRepository.close();
    }

    let topologyBuilds = 0;
    const originalTopologyBuilder = repository.rootTopologyFromDatabase.bind(repository);
    repository.rootTopologyFromDatabase = (...args) => {
      topologyBuilds += 1;
      return originalTopologyBuilder(...args);
    };
    const rootFirst = await repository.queryRootGroups(dictionary.id, {
      fields: "lemma,tags",
      fuzzyFields: "lemma,tags",
      limit: 1,
    });
    const rootSecond = await repository.queryRootGroups(dictionary.id, {
      fields: "morphology",
      limit: 10,
    });
    assert.equal(topologyBuilds, 1, "no-search root groups should build one stable topology");
    const rootSession = [...repository.querySessionCache.sessions.values()]
      .find((session) => session.kind === "rootGroups" && "q" in session.descriptor && !session.descriptor.q);
    assert.ok(rootSession && "groupIndexByRootId" in rootSession && rootSession.groupIndexByRootId instanceof Map);
    assert.equal(rootSession.groupIndexByRootId.size, rootSession.groups.length);
    assert.equal(rootSession.groupIndexByRootId.get(rootFirst.items[0].root.id), 0);
    const topology = repository.currentRootTopology(dictionary.id);
    assert.equal(topology.groupsByRootId.get("entry-root")?.rootId, "entry-root");
    assert.deepEqual(topology.rootIdsByEntryId.get("entry-root"), ["entry-root"]);
    assert.deepEqual(topology.rootIdsByEntryId.get("entry-derived"), ["entry-root"]);
    assert.ok(
      topology.groupsByRootId.get("entry-root")?.derivedIds.includes("entry-derived"),
      "the reverse topology indexes should expose group membership without scanning groups",
    );
    const stateWithRootCount = await repository.readState();
    const activeMetadata = required(stateWithRootCount.dictionaries.find(({ id }) => id === dictionary.id));
    assert.equal(activeMetadata.summary.rootCount, 2);
    assert.equal(topologyBuilds, 1, "dictionary summary root counts should not read the stable topology");
    assert.deepEqual(
      rootFirst.items.map((group) => group.root.id),
      rootSecond.items.slice(0, rootFirst.items.length).map((group) => group.root.id),
    );
    assert.equal(
      rootFirst.pageInfo.windowMetrics.reduce((total, metric) => total + metric.groupCount, 0),
      rootFirst.pageInfo.total,
      "the first root-group window should describe every parent window",
    );
    assert.ok(
      rootFirst.pageInfo.windowMetrics.reduce((total, metric) => total + metric.derivedCount, 0) >= 206,
      "root-group window metrics should include derived-entry counts",
    );
    rootSecond.pageInfo.windowMetrics.forEach((metric) => {
      assert.ok(metric.derivedGroupCount <= metric.groupCount);
      assert.equal(metric.matchedGroupCount, metric.derivedGroupCount, "without a search every group with derived entries counts as matched");
      assert.equal(metric.matchedGroupDerivedCount, metric.derivedCount);
    });
    assert.equal(
      rootSecond.pageInfo.windowMetrics.reduce((total, metric) => total + metric.derivedGroupCount, 0),
      rootSecond.items.filter((group) => group.derivedCount).length,
      "root-group window metrics should count the groups that have derived entries",
    );
    // The navigator places root-group segments by the same totals the windows carry.
    const rootOverview = await repository.getRootGroupQueryOverview(dictionary.id, { fields: "lemma,tags" });
    assert.equal(rootOverview.total, rootFirst.pageInfo.total);
    let nextSegmentStart = 0;
    rootOverview.buckets.forEach((bucket) => {
      assert.equal(bucket.start, nextSegmentStart, "root-group segments should tile the groups in order");
      nextSegmentStart += bucket.count;
    });
    assert.equal(nextSegmentStart, rootOverview.total);
    (["derivedCount", "derivedGroupCount", "matchedGroupCount", "matchedGroupDerivedCount"] as const).forEach((field) => {
      assert.equal(
        rootOverview.buckets.reduce((total, bucket) => total + bucket[field], 0),
        rootFirst.pageInfo.windowMetrics.reduce((total, metric) => total + metric[field], 0),
        `root-group segments and windows should agree on ${field}`,
      );
    });
    await assert.rejects(
      () => repository.getRootGroupQueryOverview(dictionary.id, { sort: "createdAsc", tz: "Mars/Base" }),
      { status: 400, code: "invalid_overview_time_zone" },
    );
    assert.ok(rootFirst.pageInfo.nextCursor, "the first root-group page should expose a versioned cursor");
    assert.ok(rootFirst.pageInfo.windowCursor, "the first root-group page should expose a dedicated window cursor");
    const rootFirstWindow = await repository.queryRootGroups(dictionary.id, {
      cursor: rootFirst.pageInfo.windowCursor,
      windowOffset: 0,
      limit: 1,
    });
    assert.deepEqual(
      rootFirstWindow.items.map((group) => group.root.id),
      rootFirst.items.map((group) => group.root.id),
      "root-group windows should support direct access after cursor validation",
    );
    assert.ok(rootFirstWindow.pageInfo.windowMetrics.length > 0, "offset zero should retain root-group window metrics");
    const derivedWholeGroup = await repository.queryRootGroupEntries(dictionary.id, "entry-root");
    assert.equal(derivedWholeGroup.items.length, 206, "the product UI should be able to read a realistic root group at once");
    assert.equal("pageInfo" in derivedWholeGroup, false, "derived groups should not expose a pagination contract");
    [...repository.querySessionCache.sessions.entries()]
      .filter(([, session]) => session.kind === "rootGroups")
      .forEach(([key]) => repository.querySessionCache.remove(key));
    const rebuiltRootNext = await repository.queryRootGroups(dictionary.id, {
      cursor: rootFirst.pageInfo.nextCursor,
      limit: 1,
    });
    assert.deepEqual(
      rebuiltRootNext.items.map((group) => group.root.id),
      rootSecond.items.slice(1, 2).map((group) => group.root.id),
      "an evicted query session should rebuild behind a still-valid cursor",
    );

    const beforeSearchRoot = repository.querySessionCacheStats();
    const originalSnapshotExport = repository.exportDictionarySnapshot.bind(repository);
    repository.exportDictionarySnapshot = () => {
      throw new Error("root-group search must not export a full dictionary snapshot");
    };
    try {
      await repository.queryRootGroups(dictionary.id, {
        q: "rt",
        fields: "lemma",
        fuzzyFields: "lemma",
        limit: 10,
      });
      await repository.queryRootGroups(dictionary.id, {
        q: "rt",
        fields: "lemma",
        fuzzyFields: "lemma",
        limit: 1,
      });
      await repository.queryRootGroups(dictionary.id, {
        q: "derived",
        fields: "lemma",
        limit: 10,
      });
    } finally {
      repository.exportDictionarySnapshot = originalSnapshotExport;
    }
    const afterSearchRoot = repository.querySessionCacheStats();
    assert.equal(afterSearchRoot.builds, beforeSearchRoot.builds + 2);
    assert.equal(afterSearchRoot.hits, beforeSearchRoot.hits + 1);
    assert.equal(topologyBuilds, 1, "different searches should filter one query-independent topology");

    const generationBeforeNoOp = repository.querySessionCache.generation(dictionary.id);
    await repository.patchEntries(dictionary.id, [], {});
    assert.equal(repository.querySessionCache.generation(dictionary.id), generationBeforeNoOp);
    await repository.queryEntries(dictionary.id, fuzzyQuery);
    assert.equal(fuzzyBuilds, 1, "a no-op patch must not invalidate sessions");

    await assert.rejects(() => repository.deleteEntry(dictionary.id, "entry-missing"));
    assert.equal(repository.querySessionCache.generation(dictionary.id), generationBeforeNoOp);

    const rootEntry = required(await repository.getEntry(dictionary.id, "entry-root"));
    const topologyGenerationBeforeEntrySave = repository.rootTopologyCache.generation(dictionary.id);
    const savedRootEntry = await repository.saveEntry(dictionary.id, { ...rootEntry, notes: "updated" });
    assert.equal(repository.querySessionCache.generation(dictionary.id), generationBeforeNoOp + 1);
    assert.equal(
      repository.rootTopologyCache.generation(dictionary.id),
      topologyGenerationBeforeEntrySave,
      "a non-relation entry edit must not invalidate the root topology",
    );
    await repository.queryRootGroups(dictionary.id, { limit: 10 });
    assert.equal(topologyBuilds, 1, "a non-relation entry edit should reuse the root topology");
    assert.equal(
      required(repository.currentRootTopology(dictionary.id).entriesById.get(rootEntry.id)).updatedAt,
      savedRootEntry.entry.updatedAt,
      "a non-relation edit should refresh cached entry sort metadata",
    );
    await assert.rejects(
      () => repository.queryEntries(dictionary.id, {
        ...fuzzyQuery,
        cursor: fuzzyFirst.pageInfo.nextCursor,
      }),
      matchesError({ code: "query_cursor_stale", details: { reason: "cache_generation" } }),
      "a successful write must invalidate cursors from the previous generation",
    );
    await repository.queryEntries(dictionary.id, fuzzyQuery);
    assert.equal(fuzzyBuilds, 2, "a successful write must rebuild the fuzzy session");

    // The topology depends only on entries and source targets, so a rename
    // refreshes the cached sort record instead of rebuilding.
    const renamedLemma = "zzzz renamed root";
    const renamedRootEntry = await repository.saveEntry(dictionary.id, { ...savedRootEntry.entry, lemma: renamedLemma });
    assert.equal(
      repository.rootTopologyCache.generation(dictionary.id),
      topologyGenerationBeforeEntrySave,
      "a lemma rename must not invalidate the root topology",
    );
    const renamedAsc = await repository.queryRootGroups(dictionary.id, { sort: "lemmaAsc", limit: 100 });
    const renamedDesc = await repository.queryRootGroups(dictionary.id, { sort: "lemmaDesc", limit: 100 });
    assert.equal(topologyBuilds, 1, "a lemma rename should reuse the root topology");
    assert.equal(required(repository.currentRootTopology(dictionary.id).entriesById.get(rootEntry.id)).lemma, renamedLemma);
    assert.equal(required(renamedAsc.items.at(-1)).root.id, rootEntry.id, "root groups sort by the renamed lemma");
    assert.equal(required(renamedAsc.items.at(-1)).root.lemma, renamedLemma);
    assert.equal(renamedDesc.items[0].root.id, rootEntry.id);
    await repository.saveEntry(dictionary.id, { ...renamedRootEntry.entry, lemma: rootEntry.lemma });

    const routeEntry = required(await repository.getEntry(dictionary.id, "entry-route"));
    await repository.saveEntry(dictionary.id, {
      ...routeEntry,
      etymology: { ...(routeEntry.etymology || {}), sources: [{ entryId: "entry-root", text: "root" }] },
    });
    assert.equal(
      repository.rootTopologyCache.generation(dictionary.id),
      topologyGenerationBeforeEntrySave + 1,
      "a source edit must invalidate the independent root topology generation",
    );
    await repository.queryRootGroups(dictionary.id, { limit: 10 });
    assert.equal(topologyBuilds, 2, "a relation edit should rebuild the root topology on demand");

    const topologyGenerationBeforePatch = repository.rootTopologyCache.generation(dictionary.id);
    await repository.patchEntries(dictionary.id, [{
      id: "entry-route",
      patch: { pronunciation: "route-updated" },
    }]);
    assert.equal(
      repository.rootTopologyCache.generation(dictionary.id),
      topologyGenerationBeforePatch,
      "a non-relation batch patch must preserve the root topology",
    );
    await repository.queryRootGroups(dictionary.id, { limit: 10 });
    assert.equal(topologyBuilds, 2);

    const topologyGenerationBeforeMetadata = repository.rootTopologyCache.generation(dictionary.id);
    await repository.updateMetadata(dictionary.id, {
      name: dictionary.name,
      language: dictionary.language,
      description: dictionary.description,
    });
    assert.equal(
      repository.rootTopologyCache.generation(dictionary.id),
      topologyGenerationBeforeMetadata,
      "module and metadata saves must not invalidate the root topology",
    );
    await repository.queryRootGroups(dictionary.id, { limit: 10 });
    assert.equal(topologyBuilds, 2);

    const topologyGenerationBeforeQueryInvalidation = repository.rootTopologyCache.generation(dictionary.id);
    repository.invalidateQuerySessions(dictionary.id);
    assert.equal(
      repository.rootTopologyCache.generation(dictionary.id),
      topologyGenerationBeforeQueryInvalidation,
      "query-session invalidation must not alter the independent root topology generation",
    );
    const rebuilt = await repository.queryEntries(dictionary.id, fuzzyQuery);
    assert.deepEqual(
      rebuilt.items.map((entry) => entry.id),
      fuzzyFirst.items.map((entry) => entry.id),
      "cache eviction and rebuild must preserve result order",
    );
  } finally {
    await cleanup();
  }
}

async function main() {
  checkWindowFormats();
  checkDescriptorIdentity();
  checkRootTopologyCache();
  await checkCacheLifecycle();
  await checkRepositoryIntegration();
  console.log("Query session cache checks passed.");
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
