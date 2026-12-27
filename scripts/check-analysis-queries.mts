import type { ApiRequest } from "../lib/api-contract.mts";
// Deliberately give two loads identical IDs and timestamps. The old owner,
// an older request ID or a late arrival on an inactive page cannot repaint it.
import assert from "node:assert/strict";
import { FilterActions as labels } from "../app/components/filter-actions.ts";
import type { request as apiRequest } from "../app/core/api.ts";
import { workspace } from "./app-test-fixtures.mts";
import { createAnalysisQueries, type QueryName } from "../app/workspace/analysis-api.ts";
import { normalizeIpaSettings } from "../lib/ipa-model.mts";

const dictionary = workspace({ id: "experiment", updatedAt: "fixed" });
const families = (lemma: string) => ({
  dictionaryId: dictionary.id, widgets: { families: { rows: [{ rootId: "root", lemma, derivedEntryCount: 3 }] } },
});
async function main() {
  type Endpoint = "POST /api/dictionaries/:id/analysis/query" | "POST /api/dictionaries/:id/analysis/features/query";
  type Call = { endpoint: Endpoint; params: { id: string }; body: ApiRequest<Endpoint>["body"] };
  const calls: (PromiseWithResolvers<unknown> & Call)[] = [];
  let owner = { id: dictionary.id };
  let ipa = normalizeIpaSettings();
  const changes: QueryName[] = [];
  // Test the decoder against partial wire responses, including an invalidated null.
  function send(endpoint: Endpoint, { params, body }: ApiRequest<Endpoint>) {
    const gate = Promise.withResolvers();
    calls.push({ ...gate, endpoint, params, body });
    return gate.promise;
  }
  const queries = createAnalysisQueries({
    owner: () => owner, loaded: token => token === owner, ipa: () => ipa, changed: name => changes.push(name),
  }, send as typeof apiRequest);
  const state = (name: QueryName = "rootFamilies") => queries.state(name, dictionary);
  const read = (options?: { force: boolean }) => queries.load("rootFamilies", dictionary, options);
  assert.equal(state().status, "idle");
  const old = read();
  await read();
  assert.equal(state().status, "loading");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].endpoint, "POST /api/dictionaries/:id/analysis/query");
  assert.deepEqual(calls[0].params, { id: dictionary.id });
  assert.ok("widgets" in calls[0].body);
  assert.deepEqual(calls[0].body.widgets, [{ id: "families", type: "rootFamilyRanking" }]);
  owner = { id: dictionary.id };
  const replaced = read();
  const fresh = read({ force: true });
  assert.equal(calls.length, 3);
  calls[2].resolve(families("fresh"));
  await fresh;
  calls[0].resolve(families("old"));
  calls[1].resolve(families("replaced"));
  await Promise.all([old, replaced]);
  function firstFamily() {
    const result = state().response;
    assert.ok(result?.kind === "rootFamilies");
    return result.data[0].lemma;
  }
  assert.equal(firstFamily(), "fresh");
  assert.deepEqual(changes, ["rootFamilies"]);
  await read();
  assert.equal(calls.length, 3);

  // The key of IPA coverage excludes generation options; comparison needs all of them.
  const key = (name: QueryName) => state(name).key;
  const before = [key("ipaDistribution"), key("ipaCompare"), key("rootFamilies")];
  ipa.defaultStress++;
  assert.equal(key("ipaDistribution"), before[0]);
  assert.notEqual(key("ipaCompare"), before[1]);
  ipa.syllable.complexPhonemes.push("ts");
  assert.notEqual(key("ipaDistribution"), before[0]);
  assert.equal(key("rootFamilies"), before[2]);
  const pending = queries.load("ipaDistribution", dictionary);
  assert.equal(calls[3].endpoint, "POST /api/dictionaries/:id/analysis/features/query");
  assert.deepEqual(calls[3].params, { id: dictionary.id });
  assert.deepEqual(calls[3].body, { source: { type: "ipaDistribution", version: 1, options: {} }, responseMode: "summary" });
  queries.forget(dictionary.id);
  calls[3].resolve(null);
  await pending;
  assert.equal(state("ipaDistribution").status, "idle");
  assert.deepEqual(changes, ["rootFamilies"]);

  dictionary.updatedAt = "later";
  const request = read();
  calls[4].resolve(families("later"));
  await request;
  assert.equal(firstFamily(), "later");
  const selected = labels.structure({ key: "present" }, { part: "n" }, {
    resultCount: 4, variants: [{ titleDescriptor: { key: "missing" }, filter: { part: "v" }, resultCount: 0 }],
  });
  assert.ok(selected && "filter" in selected.variants[1] && "filter" in selected.variants[0]);
  assert.equal(selected.variants[1].available, false);
  assert.equal(selected.variants[0].filter.part, "n");
  assert.equal(labels.structure({ key: "empty" }, {}, { resultCount: 0 }), null);
  const choices = ["any", "active", "inactive"].map(scope => ({
    category: "overrideTable", value: "table", scope, resultCount: 5, titleDescriptor: { key: scope },
  }));
  const filter = labels.feature({ type: "morphologyAnalysis", version: 1, options: {} }, choices, "overrideTable", "table", "active");
  assert.ok(filter);
  assert.deepEqual(filter.variants.map(row => "scope" in row && row.scope), ["active", "any", "inactive"]);
  console.log("Analysis ownership, query keys, invalidation and filter variants passed.");
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
