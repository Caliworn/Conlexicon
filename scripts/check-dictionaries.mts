import type { ApiResponse, DictionaryWorkspace, EntryDetail, TagUsageRow } from "../lib/api-contract.mts";
import { required } from "./test-assertions.mts";
// Use the production page and detail caches. Simulate the read owners in
// the shell, so no browser or timers are needed to delay an old response.
import assert from "node:assert/strict";
import { QueryPageCache } from "../lib/query-page-cache.mts";
import { detail as makeDetail, workspace as makeWorkspace } from "./app-test-fixtures.mts";
import type { DictionaryInstance } from "../app/workspace/entry-writes.ts";
import { createDictionaries, type Dictionaries } from "../app/workspace/dictionaries.ts";

type Index = ApiResponse<"GET /api/state">;
type Snapshot = ApiResponse<"GET /api/dictionaries/:id">;
type Scope = "version" | "entries" | "unchanged";
interface State {
  active: string;
  detail: string;
  reads: string[];
  counted: DictionaryWorkspace[];
  resets: Set<string>;
  resumed: [string, number, TagUsageRow[] | undefined][];
  usage: { dictionary: DictionaryWorkspace; rows: TagUsageRow[] } | null;
  read(id: string, signal?: AbortSignal): Snapshot | Promise<Snapshot>;
}

const A = "dict-a";
const B = "dict-ab";
const counts = { entryCount: 2, rootCount: 1 };
const version = { id: A, updatedAt: "saved" };
const tag = { tag: "green", partOfSpeech: false, displayLabel: "", color: "", displayAmbiguous: false };
const usage = [{ ...tag, entryCount: 2 }];

function row(id: string) {
  return { id, name: id, description: "", language: "", createdAt: "start", updatedAt: "open", summary: counts };
}

function workspace(id: string) {
  return makeWorkspace({ ...row(id), docs: { markdown: "old" }, settings: { searchHighlight: true } });
}

function dictionaryIndex(dictionaries: Index["dictionaries"]): Index {
  return { dictionaries, activeDictionaryId: A, uiTheme: "light", uiSkin: "classic", uiLanguage: "zh", uiDensity: "auto" };
}

async function setup(readIndex?: Parameters<typeof createDictionaries>[2]) {
  const state: State = { active: A, detail: A, reads: [], counted: [], resets: new Set(), resumed: [], usage: null, read: workspace };
  const pages = new QueryPageCache<string>();
  const details = new QueryPageCache<EntryDetail | string>();
  const facts = new QueryPageCache<string>();
  const relations = new Set<string>();
  const data = createDictionaries({
    activeId: () => state.active,
    lists: [pages, facts],
    entryReads: {
      invalidateDetails(id, preserveSelection) {
        details.invalidateDictionary(id);
        if (!preserveSelection && state.detail === id) state.detail = "";
      },
      invalidateRelations(id) { relations.delete(id); },
      cacheDetail(id, entry) { details.set(id + "/" + entry.id, entry, { dictionaryId: id }); },
    },
    resetEntries() { state.resets.add("entries"); },
    resetTags() { state.resets.add("tags"); state.usage = null; },
    resetRoots() { state.resets.add("roots"); },
    // What the list would query with, had it started right here.
    resumeEntries() { state.resumed.push([required(data.get(state.active)).updatedAt, state.resets.size, state.usage?.rows]); },
    loadedTagUsageRows() { return state.usage?.rows ?? null; },
    setTagUsageRows(dictionary, rows) { state.usage = { dictionary, rows }; },
    renderCounts(dictionary) { state.counted.push(dictionary); },
  }, async (id, signal) => {
    state.reads.push(id);
    return state.read(id, signal);
  }, readIndex);

  async function activate(id: string, rows = [row(A), row(B)]) {
    await data.refresh({ activeDictionaryId: id, dictionaries: rows });
    state.active = state.detail = id;
  }

  function seed() {
    for (const id of [A, B]) {
      pages.set(id, "page", { dictionaryId: id });
      details.set(id, "detail", { dictionaryId: id });
      facts.set(id, "available", { dictionaryId: id });
      relations.add(id);
    }
  }

  function checkReads(id: string, scope: Scope) {
    const unchanged = scope === "unchanged";
    assert.equal(pages.get(id), unchanged ? "page" : undefined);
    assert.equal(details.get(id), unchanged ? "detail" : undefined);
    assert.equal(facts.get(id), unchanged ? "available" : undefined);
    assert.equal(relations.has(id), scope !== "entries");
    if (id === state.active) {
      assert.equal(state.detail, unchanged ? id : "");
      assert.deepEqual(state.resets, new Set(scope === "entries" ? ["entries", "tags", "roots"] : []));
    }
  }

  await activate(A);
  return { data, token: required(data.instance(A)), state, activate, seed, checkReads, pages, details };
}

async function checkIndex() {
  const { data, state, token, activate, seed, checkReads } = await setup();
  assert.deepEqual(state.reads, [A]);
  assert.equal(data.instance(B), undefined);
  const updated = { ...row(B), name: "renamed", updatedAt: "renamed" };
  data.profileSaved(updated);
  assert.deepEqual(data.get(B), updated);
  seed();
  state.read = async () => { throw new Error("offline"); };
  await assert.rejects(activate(B, [updated, row(A)]), /offline/);
  assert.deepEqual(data.list().map((d) => d.id), [A, B]);
  assert.ok(data.loaded(token));
  checkReads(A, "unchanged");
  checkReads(B, "unchanged");

  state.read = (id) => ({ ...workspace(id), ...updated });
  await activate(B, [updated, row(A)]);
  assert.deepEqual(data.list().map((d) => d.id), [B, A]);
  await activate(A, [updated, row(A)]);
  assert.equal(data.instance(A), token);
  assert.deepEqual(state.reads, [A, B, B]);
  assert.equal(required(data.get(B)).name, "renamed");
  const docs = required(data.workspace(B)).docs;
  data.profileSaved({ ...updated, description: "changed" });
  assert.equal(required(data.workspace(B)).docs, docs);
  assert.equal(required(data.get(B)).description, "changed");

  const { summary, ...created } = workspace("created");
  data.adopt(created);
  const instance = data.instance(created.id);
  assert.ok(instance);
  assert.deepEqual(required(data.get(created.id)).summary, { entryCount: 0, rootCount: 0 });
  await activate(created.id, [required(data.get(created.id))]);
  assert.equal(data.instance(created.id), instance);
  assert.equal(data.loaded(token), false);
  assert.deepEqual(state.reads, [A, B, B]);
}

async function checkWriteScopes() {
  const item = (linkCount: number) => ({
    id: "item", name: "", content: "sentence", group: "g", createdAt: "open", updatedAt: "saved", linkCount,
  });
  const writes: [Scope, (data: Dictionaries, token: DictionaryInstance) => unknown][] = [
    ["version", (d) => d.profileSaved({ ...row(A), ...version, name: "renamed" })],
    ["version", (d, t) => d.moduleSaved(t, { ...version, docs: { markdown: "updated" } })],
    ["version", (d, t) => d.corpusChanged(t, { ...version, location: { group: "g", index: 1 } })],
    ["version", (d, t) => d.corpusChanged(t, { ...version, group: { name: "g", count: 1 }, movedCount: 1 })],
    ["version", (d, t) => d.corpusChanged(t, { ...version, item: item(0) })],
    ["version", (d, t) => d.corpusChanged(t, { ...version, entryIds: [] })],
    ["entries", (d, t) => d.moduleSaved(t, { ...version, settings: { searchHighlight: false } })],
    ["entries", (d, t) => d.moduleSaved(t, { ...version, morphology: workspace(A).morphology })],
    ["entries", (d, t) => d.corpusChanged(t, { ...version, item: item(1) })],
    ["entries", (d, t) => d.corpusChanged(t, { ...version, entryIds: ["linked"] })],
    ["entries", (d, t) => d.corpusChanged(t, { ...version, entryId: "linked", links: [] })],
    ["entries", (d, t) => d.entries.beginChange(t)({ updatedAt: "saved", summary: counts })],
    ["entries", (d, t) => d.beginIpaBatch(t)({ ...version, operation: "generateIpa", dryRun: false, targetCount: 1, summary: counts })],
  ];
  for (const [scope, save] of writes) {
    const { data, state, token, seed, checkReads } = await setup();
    seed();
    await save(data, token);
    assert.equal(required(data.get(A)).updatedAt, "saved");
    assert.equal(data.instance(A), token);
    assert.deepEqual(state.reads, [A]);
    checkReads(A, scope);
    checkReads(B, "unchanged");
    assert.deepEqual(state.resumed, [["saved", scope === "entries" ? 3 : 0, undefined]], "resume once, on the saved data");
  }
}

async function checkRetiredAndInactive() {
  const { data, token, state, activate, seed, checkReads } = await setup();
  const finish = data.entries.begin(token);
  const batch = data.beginIpaBatch(token);
  data.retire(A);
  assert.equal(data.loaded(token), false);
  await activate(A);
  assert.notEqual(data.instance(A), token);
  const current = data.get(A);
  seed();
  await finish({ entry: makeDetail({ id: "late", updatedAt: "saved" }), summary: counts });
  await batch({ ...version, operation: "generateIpa", dryRun: false, targetCount: 1, summary: counts });
  assert.equal(data.moduleSaved(token, { ...version, docs: { markdown: "late" } }), null);
  assert.equal(data.corpusChanged(token, { ...version, entryId: "linked", links: [] }), null);
  assert.equal(data.tagsChanged(token, { ...version, tagRegistry: usage }), null);
  assert.equal(data.get(A), current);
  checkReads(A, "unchanged");

  const inactive = required(data.instance(A));
  await activate(B);
  seed();
  assert.equal(data.moduleSaved(inactive, { ...version, id: B, settings: {} }), null);
  checkReads(A, "unchanged");
  checkReads(B, "unchanged");
  data.tagsChanged(inactive, { ...version, tagRegistry: usage });
  assert.deepEqual(state.resumed, [], "neither a retired instance nor another dictionary has a list on screen");
  assert.deepEqual(required(data.workspace(A)).tagRegistry, [tag]);
  assert.equal(state.usage, null);
  checkReads(A, "entries");
  checkReads(B, "unchanged");
}

async function checkTagsAndIpa() {
  const { data, state, token, seed, checkReads } = await setup();
  seed();
  await data.beginIpaBatch(token)({ operation: "generateIpa", dryRun: true, targetCount: 1 });
  await data.beginIpaBatch(token)({ operation: "generateIpa", dryRun: false, targetCount: 0 });
  checkReads(A, "unchanged");
  data.tagsChanged(token, { ...version, tagRegistry: usage });
  assert.deepEqual(required(data.workspace(A)).tagRegistry, [tag]);
  assert.deepEqual(state.usage, { dictionary: data.get(A), rows: usage });
  checkReads(A, "entries");
  data.tagPreferencesSaved(token, makeWorkspace({ id: A, updatedAt: "settings", settings: { searchHighlight: false } }));
  assert.equal(required(data.workspace(A)).settings.searchHighlight, false);
  assert.deepEqual(required(data.workspace(A)).tagRegistry, [tag]);
  assert.deepEqual(state.usage, { dictionary: data.get(A), rows: usage });
  assert.deepEqual(state.resumed.map(([, , rows]) => rows), [usage, usage], "resume with the counts in place");
  state.usage = null;
  data.tagPreferencesSaved(token, makeWorkspace({ id: A, updatedAt: "pending", settings: {} }));
  assert.equal(state.usage, null, "unavailable counts must stay distinct from a successful empty result");
  data.tagsChanged(token, { ...version, tagRegistry: [] });
  data.tagPreferencesSaved(token, makeWorkspace({ id: A, updatedAt: "empty", settings: {} }));
  assert.deepEqual(state.usage, { dictionary: data.get(A), rows: [] });
}

async function checkOverlaps() {
  const { data, state, token, pages, details } = await setup();
  const late = Promise.withResolvers<string>();
  const page = pages.load({ dictionaryId: A, key: A, load: () => late.promise });
  const detail = details.load({ dictionaryId: A, key: A + "/one", load: () => late.promise });
  const entry = makeDetail({ id: "one", updatedAt: "saved", notes: "saved" });
  await data.entries.begin(token)({ entry, summary: counts });
  late.resolve("old");
  await Promise.all([page, detail]);
  assert.equal(pages.get(A), undefined);
  assert.equal(details.get(A + "/one"), entry);

  const finish = data.entries.begin(token);
  data.moduleSaved(token, { ...version, docs: { markdown: "newer" } });
  const summary = { entryCount: 3, rootCount: 1 };
  state.read = (id) => ({ ...workspace(id), updatedAt: "latest", summary, tagRegistry: [tag] });
  state.resumed = [];
  await finish({ entry, summary: counts });
  assert.deepEqual(state.resumed, [["latest", 3, undefined]], "not before the re-read has settled");
  assert.deepEqual(state.reads, [A, A]);
  assert.equal(required(data.get(A)).updatedAt, "latest");
  assert.deepEqual(required(data.get(A)).summary, summary);
  assert.deepEqual(required(data.workspace(A)).tagRegistry, [tag]);
  assert.equal(required(data.workspace(A)).docs.markdown, "newer");
  assert.equal(details.get(A + "/one"), undefined, "a concurrent write can change the links in the saved detail");

  state.detail = A;
  state.resumed = [];
  data.entries.recover(token, true);
  assert.equal(state.detail, A, "an unconfirmed save must preserve the selection during recovery");
  assert.equal(state.resumed.length, 1);
  data.entries.recover(token, false);
  assert.equal(state.detail, "");
  assert.equal(state.resumed.length, 1, "after a discard the caller resumes the list, or leaves");
}

// The list is read again after an unconfirmed write, so the counts beside it
// must be, too. A later receipt can supply just the counts or both fields.
async function checkUnconfirmed() {
  const { data, state, token } = await setup();
  const before = data.get(A);
  const summary = { entryCount: 3, rootCount: 2 };
  const settled = () => new Promise(setImmediate);
  const fresh = { ...workspace(A), updatedAt: "latest", docs: { markdown: "elsewhere" }, summary, tagRegistry: [tag] };
  state.read = () => fresh;
  data.entries.recover(token, true);
  await settled();
  assert.deepEqual(data.get(A), { ...before, summary, tagRegistry: [tag] }, "only the counts and tags are taken over");
  assert.deepEqual(state.counted, [data.get(A)]);

  const late = Promise.withResolvers<Snapshot>();
  state.read = () => late.promise;
  data.entries.recover(token, false);
  const saved = { entry: makeDetail({ id: "one", updatedAt: "saved" }), summary: { entryCount: 9, rootCount: 9 } };
  await data.entries.begin(token)(saved);
  late.resolve(fresh);
  await settled();
  assert.deepEqual(required(data.get(A)).summary, saved.summary, "a confirmed write is newer than the read");

  // A settings reply replaces the snapshot without any counts.
  const reads = [Promise.withResolvers<Snapshot>(), Promise.withResolvers<Snapshot>()];
  let read = 0;
  state.read = () => reads[read++].promise;
  data.entries.recover(token, false);
  data.moduleSaved(token, { id: A, updatedAt: "settings", settings: { searchHighlight: false } });
  reads[0].resolve(fresh);
  await settled();
  assert.equal(read, 2, "the counts still have to be recovered");
  assert.deepEqual(required(data.get(A)).summary, saved.summary);
  reads[1].resolve(fresh);
  await settled();
  assert.deepEqual(required(data.get(A)).summary, summary);
  assert.equal(required(data.get(A)).updatedAt, "settings");

  // The server may have counted this deletion before the unconfirmed write.
  const deletion = data.entries.beginDeletion(token);
  const { length: resumed } = state.resumed;
  const recovered = Promise.withResolvers<Snapshot>();
  state.read = () => recovered.promise;
  data.entries.recover(token, false);
  const latest = { ...fresh, updatedAt: "both", summary: { entryCount: 4, rootCount: 2 } };
  state.read = () => latest;
  await deletion({ updatedAt: "deleted", summary: { entryCount: 2, rootCount: 1 } });
  recovered.resolve(fresh);
  await settled();
  assert.deepEqual(required(data.get(A)).summary, latest.summary);
  assert.equal(required(data.get(A)).updatedAt, "both");
  assert.equal(state.resumed.length, resumed, "its page resumes the reads, once the deleted entry is no longer selected");
  await data.entries.begin(token)(saved);
  const counted = state.counted.length;

  const report = console.error;
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => errors.push(args);
  try {
    state.read = async () => { throw new Error("offline"); };
    data.entries.recover(token, false);
    await settled();
  } finally {
    console.error = report;
  }
  assert.equal(errors.length, 1);
  assert.deepEqual(required(data.get(A)).summary, saved.summary);
  assert.equal(state.counted.length, counted);
}

async function checkLateRegistry() {
  for (const action of ["counts only", "new tags", "rename", "import"]) {
    const { data, state, token, details } = await setup();
    const pending = Promise.withResolvers<Snapshot>();
    state.read = () => pending.promise;
    data.entries.recover(token, true);
    const saved = { entry: makeDetail({ id: "one", updatedAt: "saved" }), summary: { entryCount: 9, rootCount: 3 } };
    const recent = [{ ...tag, displayLabel: "latest" }];
    await data.entries.begin(token)({ ...saved, ...(action === "new tags" && { tagRegistry: recent }) });
    if (action === "rename") data.tagsChanged(token, { ...version, tagRegistry: recent.map(row => ({ ...row, entryCount: 2 })) });
    if (action === "import") data.adopt(workspace(A));
    const before = data.get(A);
    const savedDetail = details.get(A + "/one");
    const reads = state.reads.length;
    pending.resolve({ ...workspace(A), tagRegistry: [tag], updatedAt: "earlier" });
    await new Promise(setImmediate);
    assert.equal(state.reads.length, reads, "no second request is needed to fill a missing registry");
    assert.equal(details.get(A + "/one"), savedDetail);
    if (action === "counts only") {
      assert.deepEqual(data.get(A), { ...before, tagRegistry: [tag] });
      assert.deepEqual(state.counted, [data.get(A)]);
    } else {
      assert.equal(data.get(A), before, action + " supersedes the earlier registry");
      assert.deepEqual(state.counted, []);
    }
  }
}

// The write itself is confirmed, so the list has to come back even if the
// counts that an overlapping write needs cannot be read.
async function checkFailedReread() {
  const { data, state, token } = await setup();
  const finish = data.entries.begin(token);
  data.moduleSaved(token, { ...version, docs: { markdown: "newer" } });
  state.read = async () => { throw new Error("offline"); };
  state.resumed = [];
  const report = console.error;
  console.error = () => {};
  try {
    await finish({ entry: makeDetail({ id: "one", updatedAt: "saved" }), summary: counts });
  } finally {
    console.error = report;
  }
  assert.equal(state.resumed.length, 1);
}

async function checkExternalCounts() {
  const reads: ((snapshot: Index) => void)[] = [];
  const { data, token, state, activate, seed, checkReads } = await setup(() => new Promise(resolve => reads.push(resolve)));
  const index = (count: number) => dictionaryIndex([{ ...row(A), updatedAt: "remote", name: "foreign",
    summary: { entryCount: count, rootCount: count - 1 } }]);
  seed();
  const first = data.refreshCounts(token);
  const second = data.refreshCounts(token);
  reads[1](index(42));
  await second;
  reads[0](index(7));
  await first;
  assert.equal(required(data.get(A)).summary.entryCount, 42);
  assert.equal(required(data.get(A)).updatedAt, "open");
  assert.equal(required(data.get(A)).name, A);
  assert.equal(state.counted.length, 1);
  checkReads(A, "unchanged");

  const old = data.refreshCounts(token);
  data.retire(A);
  await activate(A);
  reads[2](index(99));
  await old;
  assert.notEqual(token, data.instance(A));
  assert.equal(required(data.get(A)).summary.entryCount, 2);
  assert.equal(state.counted.length, 1);

  const other = data.refreshCounts(required(data.instance(A)));
  await data.entries.beginDeletion(required(data.instance(A)))({ updatedAt: "new", summary: index(5).dictionaries[0].summary });
  reads[3](index(3));
  await other;
  assert.equal(required(data.get(A)).summary.entryCount, 5);
  assert.equal(state.counted.length, 1);
}

async function checkTagRecovery() {
  const { state, data, token } = await setup();
  const first = Promise.withResolvers<Snapshot>();
  state.read = () => first.promise;
  const recovery = data.reconcileTags(token);
  data.moduleSaved(token, { id: A, updatedAt: "docs", docs: { markdown: "updated" } });
  const doc = required(data.workspace(A)).docs;
  const settings = required(data.workspace(A)).settings;
  const id = { id: A, updatedAt: "recovered" };
  state.read = () => ({ ...workspace(A), ...id, tagRegistry: [tag] });
  first.resolve({ ...workspace(A), tagRegistry: [] });
  const accepted = required(await recovery);
  assert.equal(accepted.updatedAt, "recovered");
  assert.deepEqual(accepted.tagRegistry, [tag]);
  assert.equal(accepted.docs, doc);
  assert.equal(accepted.settings, settings);
  assert.equal(state.reads.length, 3);

  const changed = !settings.entryListTagFiltering;
  state.read = () => ({ ...workspace(A), ...id, settings: { entryListTagFiltering: changed, searchHighlight: false } });
  const pref = required(await data.reconcileTags(token, "entryListTagFiltering"));
  assert.deepEqual(pref.settings, { ...settings, entryListTagFiltering: changed });
  assert.equal(pref.tagRegistry, accepted.tagRegistry);
  assert.equal(pref.docs, doc);
  state.read = () => ({ ...workspace(A), ...id, settings: {} });
  await assert.rejects(data.reconcileTags(token, "entryListTagFiltering"), /Missing tag preference/);
  assert.equal(data.get(A), pref);

  const late = Promise.withResolvers<Snapshot>();
  state.read = () => late.promise;
  const closing = data.reconcileTags(token);
  data.adopt({ ...workspace(A), ...id });
  late.resolve({ ...workspace(A), ...id, tagRegistry: [tag] });
  assert.equal(await closing, null);
  assert.deepEqual(required(data.workspace(A)).tagRegistry, []);
}

async function checkDispose() {
  const counts = Promise.withResolvers<Index>(), activation = Promise.withResolvers<Snapshot>();
  let workspaceSignal: AbortSignal | undefined, countSignal: AbortSignal | undefined;
  const { data, state, token, activate } = await setup(signal => {
    countSignal = signal;
    return counts.promise;
  });
  const queued = data.refreshCounts(token);
  state.read = (_id, signal) => {
    workspaceSignal = signal;
    return activation.promise;
  };
  const change = activate(B);
  data.dispose();
  assert.equal(required(workspaceSignal).aborted, true);
  assert.equal(required(countSignal).aborted, true);
  assert.equal(data.loaded(token), false);
  counts.resolve(dictionaryIndex([row(A)]));
  activation.resolve(workspace(B));
  await Promise.all([change, queued]);
  assert.equal(data.moduleSaved(token, { ...version, docs: { markdown: "late" } }), null);
  data.adopt(workspace(B));
  assert.deepEqual(data.list(), []);
  assert.deepEqual(state.counted, []);
  assert.deepEqual(state.resumed, []);
}

async function main() {
  await checkDispose();
  await checkTagRecovery();
  await checkExternalCounts();
  await checkIndex();
  await checkWriteScopes();
  await checkRetiredAndInactive();
  await checkTagsAndIpa();
  await checkOverlaps();
  await checkUnconfirmed();
  await checkLateRegistry();
  await checkFailedReread();
  console.log("Dictionary instances, write scopes and cache invalidation checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
