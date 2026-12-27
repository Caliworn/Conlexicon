import type * as api from "../app/workspace/entry-api.ts";
import { detail, heldRead, workspace } from "./app-test-fixtures.mts";
import { required } from "./test-assertions.mts";
// Hold the transport promises. The selection, caches, write-back and
// dictionary lifetimes are the same ones the browser uses.
import assert from "node:assert/strict";
import { createDictionaries } from "../app/workspace/dictionaries.ts";
import { createEntryReads, type EntryReads } from "../app/workspace/entry-reads.ts";

const entry = (id: string, lemma = id) => detail({ id, lemma, updatedAt: "v1" });
const links = (entryId: string) => ({ entryId, sources: [], derivedEntries: [] });

function setup() {
  const state = { dictionary: "d", id: "a", visible: true };
  const { send: readEntry, calls: details } = heldRead<typeof api.readEntry>();
  const { send: readEntryRelations, calls: relations } = heldRead<typeof api.readEntryRelations>();
  const updates: string[] = [];
  const starts: boolean[] = [];
  const shown: ReturnType<EntryReads["selectedDetail"]>[] = [];
  const reads = createEntryReads({
    dictionary: () => data.get(state.dictionary) ?? null,
    selectedId: () => state.id,
    visible: () => state.visible,
    beginDetail: (retain) => starts.push(retain),
    endDetail: () => {},
    refreshDetail: () => shown.push(reads.selectedDetail()),
    refreshRelations: (id) => updates.push(id),
  }, { readEntry, readEntryRelations });
  const data = createDictionaries({
    activeId: () => state.dictionary, entryReads: reads,
    lists: [],
    resetEntries() {}, resetTags() {}, resetRoots() {}, resumeEntries() {},
    loadedTagUsageRows: () => null, setTagUsageRows() {}, renderCounts() {},
    // Leave the count refresh of an unconfirmed write pending.
  }, () => new Promise(() => {}));
  const adopt = (id: string) => data.adopt(workspace({ id, name: id, createdAt: "v1", updatedAt: "v1" }));
  adopt(state.dictionary);
  function select(id: string) {
    state.id = id;
    return reads.loadSelected();
  }
  async function cached(id: string) {
    const count = () => details.filter((request) => request.args[0] === state.dictionary && request.args[1] === id).length;
    const before = count();
    const result = select(id);
    // An unexpected request would otherwise leave the test waiting on a
    // transport promise without a producer.
    await Promise.resolve();
    assert.equal(count(), before, `expected a cached detail for ${id}`);
    const loaded = await result;
    assert.ok(loaded?.status === "success");
    return loaded;
  }
  return { state, data, reads, details, relations, updates, starts, shown, adopt, select, cached };
}

async function checkSelections() {
  const { reads, select, details, relations, shown, starts, cached } = setup();
  const first = select("a");
  assert.equal(first, select("a"), "all observers share the handled selection");
  const second = select("b");
  const third = select("a");
  assert.notEqual(third, first);
  await Promise.resolve();
  assert.deepEqual(details.map((call) => call.args[1]), ["a", "b"]);
  assert.equal(reads.selectedEntry(), null);
  details[0].resolve(entry("a"));
  assert.equal(await first, null);
  assert.equal(await third, reads.selectedDetail());
  assert.equal(required(reads.selectedEntry()).id, "a");
  details[1].resolve(entry("b"));
  assert.equal(await second, null);
  assert.deepEqual(shown, [reads.selectedDetail()]);
  assert.deepEqual(relations.map((call) => call.args[1]), ["a"]);

  const fourth = select("c");
  const back = cached("b");
  assert.equal(reads.selectedEntry(), null, "retained display content is never editable as the new entry");
  await back;
  assert.equal(required(reads.selectedEntry()).id, "b");
  assert.equal(details.length, 3, "the late success for B is still usable in this dictionary");
  assert.deepEqual(starts, [false, false, false, true, true]);
  details[2].reject(new Error("obsolete"));
  assert.equal(await fourth, null);
  assert.equal(shown.length, 2);
}

async function checkFailures(errors: unknown[][]) {
  const { reads, select, state, details, relations, shown, updates } = setup();
  const request = select("a");
  await Promise.resolve();
  const missing = Object.assign(new Error("missing"), { code: "entry_not_found" });
  details[0].reject(missing);
  const failure = await request;
  assert.ok(failure?.status === "error");
  assert.equal(failure.missing, true);
  assert.equal(shown[0], reads.selectedDetail());
  reads.resumeSelection();
  await Promise.resolve();
  assert.equal(details.length, 1, "returning to the display must not loop on a failed request");
  const retry = select("a");
  await Promise.resolve();
  details[1].resolve(entry("a"));
  await retry;
  const unavailable = new Error("offline");
  relations[0].reject(unavailable);
  await Promise.resolve();
  reads.loadRelations("a");
  assert.equal(reads.relationState("a").status, "error");
  assert.equal(relations.length, 1);
  assert.deepEqual(updates, ["a"]);
  assert.deepEqual(errors.splice(0), [[missing], ["Entry relations API unavailable.", unavailable]]);

  const old = select("b");
  await Promise.resolve();
  state.id = "";
  details[2].reject(missing);
  assert.equal(await old, null);
  state.id = "b";
  assert.equal(reads.selectedDetail(), null, "cancelling a draft must not find a finished read still pending");
  state.dictionary = "";
  assert.equal(await reads.loadSelected(), null);
  assert.equal(reads.relationState("a").status, "idle");
}

async function checkHiddenSelection() {
  const { state, reads, details, relations, select, shown } = setup();
  const result = select("target");
  await Promise.resolve();
  state.visible = false;
  details[0].resolve(entry("target"));
  const loaded = await result;
  assert.ok(loaded?.status === "success");
  assert.equal(loaded.entry.id, "target");
  assert.equal(relations.length, 0, "the covered page must not chain a separate relation query");
  assert.equal(shown.length, 0);
  state.visible = true;
  reads.resumeSelection();
  assert.equal(required(reads.selectedEntry()).id, "target");
  assert.equal(details.length, 1);
  assert.equal(relations.length, 1);
  assert.equal(relations[0].args[1], "target");
}

async function checkTrialRead() {
  const { reads, data, select, details, relations, starts, shown } = setup();
  const generation = reads.detailGeneration("d");
  const trial = reads.loadDetail("d", "b");
  await Promise.resolve();
  assert.equal(details.length, 1);
  assert.deepEqual(starts, []);
  assert.equal(reads.selectedDetail(), null);
  const old = entry("b", "before");
  details[0].resolve(old);
  assert.equal(await trial, old);
  assert.deepEqual(relations, []);
  assert.deepEqual(shown, []);
  const selected = select("a");
  await Promise.resolve();
  const active = entry("a");
  details[1].resolve(active);
  await selected;
  assert.equal(reads.detailGeneration("d"), generation, "changing selection does not invalidate a trial");
  const cached = reads.loadDetail("d", "b");
  await Promise.resolve();
  assert.equal(details.length, 2);
  assert.equal(await cached, old);
  assert.equal(reads.selectedEntry(), active);

  const saved = entry("b", "after");
  await data.entries.begin(required(data.instance("d")))({ entry: saved, summary: { entryCount: 2, rootCount: 1 } });
  assert.notEqual(reads.detailGeneration("d"), generation);
  const updated = reads.loadDetail("d", "b");
  await Promise.resolve();
  assert.equal(details.length, 2, "the trial can reuse the saved detail without requesting it again");
  assert.equal(await updated, saved);
}

async function checkWriteBack() {
  const { reads, data, select, details, relations, shown, updates, cached } = setup();
  const old = select("a");
  await Promise.resolve();
  reads.loadRelations("a");
  const token = required(data.instance("d"));
  const ownerEntry = entry("a", "saved");
  const source = entry("source");
  await data.entries.begin(token)({
    ownerEntry, entry: source, summary: { entryCount: 2, rootCount: 1 },
  });
  assert.equal(reads.selectedEntry(), ownerEntry);
  assert.equal(relations.length, 1, "write-back must not initiate an on-screen read");
  reads.resumeSelection();
  assert.equal(relations.length, 2);
  const latest = links("a");
  relations[1].resolve(latest);
  relations[0].resolve(links("a"));
  details[0].resolve(entry("a", "old"));
  assert.equal(await old, null);
  assert.deepEqual(shown, []);
  assert.deepEqual(updates, ["a"]);
  const relation = reads.relationState("a");
  assert.ok(relation.status === "success");
  assert.equal(relation.relation, latest);
  assert.equal((await cached("source")).entry, source);
  assert.equal((await cached("a")).entry, ownerEntry);
  assert.equal(details.length, 1, "a retired response cannot overwrite either saved detail in the cache");

  data.entries.recover(token, true);
  assert.equal(reads.selectedEntry(), ownerEntry);
  data.entries.recover(token, false);
  assert.equal(reads.selectedEntry(), null);
  const pending = select("a");
  await Promise.resolve();
  data.entries.recover(token, true);
  details[1].resolve(entry("a", "before unconfirmed save"));
  assert.equal(await pending, null);
  assert.equal(reads.selectedEntry(), null);
}

async function checkDictionaryLifetimes() {
  const { reads, data, select, state, details, relations, updates, adopt } = setup();
  const old = select("a");
  reads.loadRelations("a");
  await Promise.resolve();
  data.retire("d");
  adopt("d");
  const current = select("a");
  await Promise.resolve();
  const replacement = entry("a", "imported");
  details[1].resolve(replacement);
  await current;
  details[0].resolve(entry("a"));
  relations[0].reject(new Error("old import"));
  assert.equal(await old, null);
  assert.equal(reads.selectedEntry(), replacement);
  assert.equal(reads.relationState("a").status, "loading");
  assert.deepEqual(updates, []);

  // A metadata-only write changes the version without dropping unrelated
  // relation records. An answer for the earlier version must not repaint.
  data.profileSaved({ ...required(data.get("d")), updatedAt: "v2" });
  relations[1].resolve(links("a"));
  await Promise.resolve();
  assert.equal(reads.relationState("a").status, "idle");
  assert.deepEqual(updates, []);
  reads.loadRelations("branch|a");
  state.dictionary = "d|branch";
  adopt(state.dictionary);
  data.profileSaved({ ...required(data.get(state.dictionary)), updatedAt: "v2" });
  reads.loadRelations("a");
  assert.equal(relations.length, 4, "dictionary and entry IDs must not collide across separators");
  data.retire("d");
  relations[2].resolve(links("branch|a"));
  relations[3].resolve(links("a"));
  await Promise.resolve();
  assert.deepEqual(updates, ["a"]);
  assert.equal(reads.relationState("a").status, "success");
}

async function checkLimits() {
  const { reads, select, details, relations, updates, cached } = setup();
  for (let i = 0; i < 12; i++) {
    const read = select(String(i));
    await Promise.resolve();
    details[i].resolve(entry(String(i)));
    await read;
  }
  await cached("0");
  assert.equal(details.length, 12);
  const large = select("large");
  await Promise.resolve();
  details[12].resolve({ ...entry("large"), notes: "x".repeat(6 * 1024 * 1024) });
  await large;
  assert.equal(required(reads.selectedEntry()).id, "large", "a detail larger than the cache can still be displayed");
  await cached("0");
  const again = select("large");
  await Promise.resolve();
  assert.equal(details.length, 14, "a detail exceeding the 12 MiB budget must be read again");
  details[13].resolve(entry("large"));
  await again;
  const evicted = select("1");
  await Promise.resolve();
  assert.equal(details.length, 15, "the 13th cached detail evicts the least recently used one");
  details[14].resolve(entry("1"));
  await evicted;

  reads.invalidateRelations("d");
  const count = relations.length;
  for (let i = 0; i < 24; i++) reads.loadRelations(String(i));
  reads.loadRelations("0");
  reads.loadRelations("24");
  assert.equal(relations.length, count + 25);
  assert.equal(reads.relationState("0").status, "loading");
  assert.equal(reads.relationState("1").status, "idle");
  reads.loadRelations("1");
  relations[count + 1].resolve(links("1"));
  await Promise.resolve();
  assert.equal(reads.relationState("1").status, "loading", "an evicted read cannot take over a new one");
  assert.deepEqual(updates, []);
  required(relations.at(-1)).resolve(links("1"));
  await Promise.resolve();
  assert.deepEqual(updates, ["1"]);
}

async function main() {
  const errors: unknown[][] = [];
  const report = console.error;
  console.error = (...args: unknown[]) => errors.push(args);
  try {
    await checkSelections();
    await checkFailures(errors);
    await checkHiddenSelection();
    await checkTrialRead();
    await checkWriteBack();
    await checkDictionaryLifetimes();
    await checkLimits();
    assert.deepEqual(errors, [], "obsolete requests should not report an error for the current selection");
  } finally {
    console.error = report;
  }
  console.log("Entry selection, detail and relation cache checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
