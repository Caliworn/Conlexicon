import type { ApiRequest, ApiResponse, CorpusItemDetail } from "../lib/api-contract.mts";
import { required } from "./test-assertions.mts";
// Real query state, controlled transport. Exercise visibility independently
// of the browser and cover receipts delivered after cancellation.
import assert from "node:assert/strict";
import { CORPUS_PAGE_SIZE, createCorpusQuery, type CorpusSlot, type CorpusSource } from "../app/workspace/corpus-query.ts";

const group = "group:one";
const at = (index: number): CorpusSlot[] => [{ kind: "item", sourceKey: group, index: CORPUS_PAGE_SIZE * index }];
const row = (id: number | string): CorpusItemDetail => ({
  id: String(id), name: "test", content: "", group: "one", linkCount: 0, createdAt: "v1", updatedAt: "v1",
});
type Endpoint = "GET /api/dictionaries/:id/corpus/items";
type Query = ApiRequest<Endpoint>["query"];
function page(source: CorpusSource | undefined, index = 0) {
  return required(required(source).pages.get(index));
}

function environment() {
  const pending: {
    query: Query; signal: AbortSignal;
    resolve(items: CorpusItemDetail[], total?: number): void;
    reject(error: Error): void;
  }[] = [];
  const errors: unknown[] = [];
  let changed = 0, groups = 0;
  const list = createCorpusQuery({ id: "dict" }, "v1", {
    ready: async () => {},
    groupsChanged() { groups++; },
    rowsChanged() { changed++; },
    failed(error) { errors.push(error); },
  }, {
    readCorpusGroups: async () => ({ groups: [{ name: "one", count: 10000 }] }),
    readCorpusPage(id, query, signal) {
      assert.equal(id, "dict");
      assert.ok(signal);
      const gate = Promise.withResolvers<ApiResponse<Endpoint>>();
      const windowOffset = Number(query.offset);
      pending.push({
        query, signal, reject: gate.reject,
        resolve(items, total = 10000) {
          gate.resolve({ items, pageInfo: { total, windowOffset, limit: CORPUS_PAGE_SIZE, hasMore: windowOffset + items.length < total } });
        },
      });
      return gate.promise;
    },
  });
  return { list, pending, errors, changed: () => changed, groups: () => groups };
}

async function testWindows() {
  const { list, pending, groups } = environment();
  await Promise.all([list.loadGroups(), list.loadGroups()]);
  assert.equal(groups(), 1);
  assert.equal(required(list.groups)[0].count, 10000);
  const loaded = () => [...list.sources.values()].flatMap(source => [...source.pages.values()]);
  async function visit(index: number, keep: string[] = []) {
    list.range(at(index), keep);
    const done = loaded().map(page => page.promise);
    for (const read of pending.splice(0)) {
      assert.equal(read.query.group, "one");
      read.resolve([row(required(read.query.offset))]);
    }
    await Promise.all(done);
    list.range(at(index), keep);
  }
  await visit(0);
  assert.equal(pending.length, 1, "read the next group window beside the visible one");
  assert.equal(pending[0].query.offset, String(CORPUS_PAGE_SIZE));
  for (let i = 1; i < 80; i++) {
    await visit(i, ["0"]);
    const pages = required(list.sources.get(group)).pages;
    assert.ok(pages.has(0) && pages.has(i), "protect the selection and the viewport");
    assert.ok(loaded().length <= 5, "retire distant pages");
  }
  assert.equal(required(list.sources.get(group)).pages.has(1), false);
  await visit(1);
  assert.equal(page(list.sources.get(group), 1).items[0].id, String(CORPUS_PAGE_SIZE));
  list.updateItem(String(CORPUS_PAGE_SIZE), item => ({ ...item, name: "renamed" }), true);
  assert.equal(page(list.sources.get(group), 1).items[0].name, "renamed");
  list.dispose();
  assert.equal(list.sources.size, 0);
}

async function testReadAhead() {
  const { list, pending } = environment();
  function show(start: number) {
    list.range(Array.from({ length: 40 }, (_, i) => ({ kind: "item", sourceKey: group, index: start + i })), []);
  }
  async function answer(offset: number) {
    assert.deepEqual(pending.map(request => Number(request.query.offset)), [offset]);
    const done = page(list.sources.get(group), offset / CORPUS_PAGE_SIZE).promise;
    required(pending.shift()).resolve([row(offset)]);
    await done;
  }
  show(0);
  await answer(0);
  show(0);
  await answer(100);
  show(615);
  await answer(600);
  show(615);
  assert.equal(pending.length, 0, "redrawing a distant landing must not preload both neighbours");
  show(620);
  await answer(700);
  show(625);
  assert.equal(pending.length, 0, "the page ahead is already available");
  show(610);
  await answer(500);
  list.dispose();
}

async function testSearch() {
  const { list, pending, errors, changed } = environment();
  const old = list.searchFor("search:aa");
  const oldDone = page(old).promise;
  assert.equal(list.searchFor("search:aa"), old);
  assert.equal(pending.length, 1, "same query shares its read");
  list.searchFor("search:b");
  const current = list.searchFor("search:aa");
  assert.notEqual(current, old);
  assert.equal(pending[0].signal.aborted, true);
  assert.equal(pending[1].signal.aborted, true);
  pending[0].resolve([row(1)]);
  pending[1].reject(new Error("superseded"));
  await oldDone;
  assert.equal(changed(), 0);
  assert.equal(errors.length, 0);
  assert.deepEqual(pending.map(item => item.query.q), ["aa", "b", "aa"]);
  pending[2].reject(new Error("offline"));
  await page(current).promise;
  assert.equal(errors.length, 1);
  assert.equal(page(list.searchFor("search:aa")).status, "error");
  assert.equal(pending.length, 3, "a redraw does not retry an error");
  list.retry("search:aa", 0);
  const again = page(list.searchFor("search:aa"));
  list.updateItem("1", () => row(1), true);
  pending[3].resolve([row(1)]);
  await again.promise;
  assert.equal(changed(), 1, "pre-save search result ignored");
  for (let i = 0; i < 50; i++) {
    const source = list.searchFor("search:prefix" + i);
    required(pending.at(-1)).resolve([], 0);
    await page(source).promise;
    list.range([], []);
    assert.ok(list.sources.size <= 5);
  }
  const last = page(list.searchFor("search:after"));
  const before = changed();
  list.dispose();
  required(pending.at(-1)).resolve([row(10)]);
  await last.promise;
  assert.equal(changed(), before);
  assert.equal(list.sources.size, 0);
}

Promise.all([testWindows(), testReadAhead(), testSearch()]).then(() => {
  console.log("Corpus query visibility, eviction, retry, snapshot and disposal checks passed.");
});
