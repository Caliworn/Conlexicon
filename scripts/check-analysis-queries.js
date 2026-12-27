// Deliberately give two loads identical IDs and timestamps. The old owner,
// an older request ID or a late arrival on an inactive page cannot repaint it.
const assert = require("node:assert/strict");
const { createAnalysisQueries } = require("../app/workspace/analysis-api.ts");
const { normalizeIpaSettings } = require("../lib/ipa-model.mts");

const dictionary = { id: "experiment", updatedAt: "fixed" };
const families = lemma => ({
  dictionaryId: dictionary.id, widgets: { families: { rows: [{ rootId: "root", lemma, derivedEntryCount: 3 }] } },
});
async function main() {
  const calls = [];
  let owner = { id: dictionary.id };
  let ipa = normalizeIpaSettings();
  const changes = [];
  const queries = createAnalysisQueries({
    owner: () => owner, loaded: token => token === owner, ipa: () => ipa, changed: name => changes.push(name),
  }, (endpoint, { params, body }) => {
    const gate = Promise.withResolvers();
    calls.push({ ...gate, endpoint, params, body });
    return gate.promise;
  });
  const state = (name = "rootFamilies") => queries.state(name, dictionary);
  const read = (options) => queries.load("rootFamilies", dictionary, options);
  assert.equal(state().status, "idle");
  const old = read();
  await read();
  assert.equal(state().status, "loading");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].endpoint, "POST /api/dictionaries/:id/analysis/query");
  assert.deepEqual(calls[0].params, { id: dictionary.id });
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
  assert.equal(state().response.data[0].lemma, "fresh");
  assert.deepEqual(changes, ["rootFamilies"]);
  await read();
  assert.equal(calls.length, 3);

  // The key of IPA coverage excludes generation options; comparison needs all of them.
  const key = name => state(name).key;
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
  assert.equal(state().response.data[0].lemma, "later");
  const labels = require("../app/components/filter-actions.ts").FilterActions;
  const selected = labels.structure({ key: "present" }, { part: "n" }, {
    resultCount: 4, variants: [{ titleDescriptor: { key: "missing" }, filter: { part: "v" }, resultCount: 0 }],
  });
  assert.equal(selected.variants[1].available, false);
  assert.equal(selected.variants[0].filter.part, "n");
  assert.equal(labels.structure({ key: "empty" }, {}, { resultCount: 0 }), null);
  const choices = ["any", "active", "inactive"].map(scope => ({
    category: "overrideTable", value: "table", scope, resultCount: 5, titleDescriptor: { key: scope },
  }));
  const filter = labels.feature({ type: "morphologyAnalysis", version: 1, options: {} }, choices, "overrideTable", "table", "active");
  assert.deepEqual(filter.variants.map(row => row.scope), ["active", "any", "inactive"]);
  console.log("Analysis ownership, query keys, invalidation and filter variants passed.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
