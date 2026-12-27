import { required } from "./test-assertions.mts";
import type { QualityReportQuery } from "../lib/api-contract.mts";
// Window ownership is tested without a DOM. Keep the same dictionary id and
// version while changing the instance, source, selector and request order.
import assert from "node:assert/strict";
import { createQualityQueries, type QualitySelection } from "../app/workspace/quality-api.ts";

const entries: QualitySelection = { source: "dictionary", group: "all", value: "" };
const tags: QualitySelection = { source: "dictionary", group: "module", value: "tags" };
const corpus: QualitySelection = { source: "corpus", group: "all", value: "" };
const summary = (n: number) => ({ affectedEntryCount: n, severities: [], modules: [] });
const issue = (id: string) => ({
  issue: { id, code: "missing_ipa", params: {}, severity: "low" }, entry: { id, lemma: "lemma-" + id },
});
const item = (id: string) => ({ item: { id, name: "test", group: "", content: "x" }, issues: [{ code: "gloss_incomplete", params: {}, severity: "medium" }] });
const result = (generation: number, items: unknown[], total: number, isCorpus = false) => ({
  items, generation, summary: isCorpus ? { itemCount: total, codes: [] } : summary(total),
  pageInfo: { total, nextCursor: total > items.length ? "next" : "" },
});
async function main() {
  const calls: (PromiseWithResolvers<unknown> & { id: string; body: QualityReportQuery })[] = [];
  let updates = 0;
  let owner = { id: "one" };
  // The fake server supplies only fields consumed by the report decoder.
  function send(id: string, body: QualityReportQuery) {
    const gate = Promise.withResolvers();
    calls.push({ ...gate, id, body });
    return gate.promise;
  }
  type Send = NonNullable<Parameters<typeof createQualityQueries>[1]>;
  const queries = createQualityQueries(() => { updates++; }, send as Send);
  const show = (choice: QualitySelection = entries, operation?: Parameters<typeof queries.show>[3]) => queries.show(owner, "unchanged", choice, operation);
  const settle = async (position: number, response: unknown) => {
    calls[position].resolve(response);
    await calls[position].promise;
  };
  assert.equal(show().rows.status, "loading");
  for (let i = 0; i < 10; i++) show();
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(x => x.body.source.type), ["dictionaryQuality", "corpusQuality", "dictionaryQuality"]);
  show(tags);
  show(entries);
  assert.equal(calls.length, 5);
  await settle(4, result(4, [issue("new")], 8));
  await settle(3, result(3, [issue("unrelated")], 3));
  await settle(2, result(1, [issue("old")], 1));
  await settle(0, { generation: 1, summary: summary(1) });
  assert.equal(required(show().dictionary.value).affectedEntryCount, 8);
  assert.deepEqual(show().rows.rows.map(row => row.key), ["new"]);
  assert.equal(updates, 1);

  show(corpus);
  await settle(5, result(4, [item("first")], 2, true));
  assert.equal(show(corpus).more, 1);
  show(corpus, "more");
  show(corpus, "more");
  assert.equal(calls.length, 7);
  assert.equal(required(calls[6].body.page).offset, 1);
  await settle(6, result(5, [item("out-of-order")], 2, true));
  assert.equal(required(calls[7].body.page).offset, 0, "generation change invalidates the offset");
  await settle(7, result(5, [item("second"), item("first")], 2, true));
  assert.deepEqual(show(corpus).rows.rows.map(row => row.key), ["second", "first"]);
  show(corpus, "more");
  assert.equal(calls.length, 8);

  show(entries, "more");
  assert.equal(required(calls[8].body.page).cursor, "next");
  const count = updates;
  owner = { id: "one" };
  show();
  assert.equal(calls.length, 12);
  await settle(8, result(4, [issue("stale")], 8));
  await settle(1, { generation: 4, summary: { itemCount: 6, codes: [] } });
  assert.equal(updates, count);
  assert.equal(show().dictionary.value, null);
  assert.equal(show().corpus.value, null);
  assert.equal(show().rows.status, "loading");
  queries.forget("one");
  await settle(11, result(4, [issue("forgotten")], 1));
  assert.equal(updates, count);
  console.log("Quality window identity, append and generation checks passed.");
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
