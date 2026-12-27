#!/usr/bin/env node
import { required, searchHits } from "./test-assertions.mts";
import type { FilterAction } from "../lib/analysis-contract.mts";
import type { SqliteDictionaryRepository as Repository } from "../lib/sqlite-dictionary-repository.mts";
// Contract for definition tags: an entry as a whole carries its own tags plus
// its definitions' tags, whichever layer a tag is stored on.
import assert from "node:assert/strict";

import { createDictionaryConversionService } from "../lib/dictionary-conversion-service.mts";
import { normalizeDictionary } from "../lib/dictionary-model.mts";
import { morphologyMatchContexts, resolveAutomaticTables } from "../lib/morphology-model.mts";
import { buildQualityIssues } from "../lib/quality-model.mts";
import { createTempSqliteRepository, morphologyTableFixture, requireSqliteRuntime } from "./sqlite-check-utils.mts";

const NO_PART = "__conlexicon_no_part__";
const PART_RANK = ["v", "n", "adj"];

// Each entry spec lists its tags and the tags of each definition. The "flat"
// layout puts every tag on the entry; the "split" layout stores them as given.
const ENTRY_SPECS = [
  { id: "red", entryTags: ["archaic"], definitionTags: [["adj"], ["n", "color"]] },
  { id: "walk", entryTags: ["v"], definitionTags: [["n"]] },
  { id: "stone", entryTags: ["n"], definitionTags: [[]] },
  { id: "who", entryTags: [], definitionTags: [["adj", "n"], ["v"]] },
  { id: "and", entryTags: ["particle"], definitionTags: [[]] },
  { id: "bare", entryTags: [], definitionTags: [[]] },
  { id: "dup", entryTags: ["n"], definitionTags: [["adj", "n"], ["adj"]] },
];

function definitionId(entryId: string, index: number) {
  return `def-${entryId}-${index}`;
}

function layoutDictionary(id: string, layout: "flat" | "split") {
  return normalizeDictionary({
    id,
    name: id,
    tagRegistry: PART_RANK.map((tag) => ({ tag, partOfSpeech: true })),
    morphology: {
      slots: [{
        id: "mslot-noun",
        name: "Nouns",
        tables: [morphologyTableFixture("mtable-noun", {
          title: "Cases",
          matchRules: [{ all: ["n"], none: [] }],
          sources: [["{}-s"]],
        })],
      }],
    },
    entries: ENTRY_SPECS.map((spec) => {
      const allTags = [...new Set([...spec.entryTags, ...spec.definitionTags.flat()])];
      return {
        id: spec.id,
        lemma: spec.id,
        tags: layout === "flat" ? allTags : spec.entryTags,
        definitions: spec.definitionTags.map((tags, index) => ({
          id: definitionId(spec.id, index),
          meaning: `${spec.id} ${index}`,
          tags: layout === "flat" ? [] : tags,
        })),
      };
    }),
  });
}

async function resultIds(repository: Repository, dictionaryId: string, filter: FilterAction["filter"]) {
  const result = await repository.queryEntries(dictionaryId, { filter, limit: 200 });
  return result.items.map((item) => item.id).sort();
}

const FILTERS = {
  partN: { part: "n" },
  partAdj: { part: "adj" },
  noPart: { part: NO_PART },
  anyColor: { tags: { values: ["color"], mode: "any" } },
  allNounAdj: { tags: { values: ["n", "adj"], mode: "all" } },
  exactNounAdj: { tags: { values: ["n", "adj"], mode: "exact" } },
  exactNounVerb: { tags: { values: ["n", "v"], mode: "exact" } },
  tagged: { presence: [{ field: "tag", present: true }] },
  untagged: { presence: [{ field: "tag", present: false }] },
  twoTagsOrMore: { tagCount: { min: 2 } },
  oneTag: { tagCount: { min: 1, max: 1 } },
  multiPart: { partCount: { min: 2 } },
  singlePart: { partCount: { min: 1, max: 1 } },
  nounAdjSet: { partSet: ["n", "adj"] },
  nounVerbSet: { partSet: ["n", "v"] },
  allPartsSet: { partSet: ["n", "v", "adj"] },
  unconfiguredSet: { partSet: ["n", "color"] },
} satisfies Record<string, FilterAction["filter"]>;

const EXPECTED_IDS: Record<keyof typeof FILTERS, string[]> = {
  partN: ["dup", "red", "stone", "walk", "who"],
  partAdj: ["dup", "red", "who"],
  noPart: ["and", "bare"],
  anyColor: ["red"],
  allNounAdj: ["dup", "red", "who"],
  exactNounAdj: ["dup"],
  exactNounVerb: ["walk"],
  tagged: ["and", "dup", "red", "stone", "walk", "who"],
  untagged: ["bare"],
  twoTagsOrMore: ["dup", "red", "walk", "who"],
  oneTag: ["and", "stone"],
  multiPart: ["dup", "red", "walk", "who"],
  singlePart: ["stone"],
  nounAdjSet: ["dup", "red"],
  nounVerbSet: ["walk"],
  allPartsSet: ["who"],
  unconfiguredSet: [],
};

async function checkPlacementIndependence(repository: Repository) {
  await repository.importDictionarySnapshot(layoutDictionary("dict-flat", "flat"));
  await repository.importDictionarySnapshot(layoutDictionary("dict-split", "split"));

  for (const name of Object.keys(FILTERS) as (keyof typeof FILTERS)[]) {
    const filter = FILTERS[name];
    const flat = await resultIds(repository, "dict-flat", filter);
    const split = await resultIds(repository, "dict-split", filter);
    assert.deepEqual(split, flat, `${name}: results must not depend on the tag layer`);
    assert.deepEqual(split, EXPECTED_IDS[name], `${name}: effective tag semantics`);
  }

  const facts = await repository.getEntryFilterFacts("dict-split", {
    filters: [
      { id: "multi", filter: FILTERS.multiPart },
      { id: "none", filter: FILTERS.unconfiguredSet },
    ],
  });
  assert.deepEqual(facts.facts, { multi: { available: true }, none: { available: false } });

  // The detailed view can get tag usage from the complete combinations.
  // Limiting a widget must not truncate counts for other widgets or the registry.
  const combined = (await repository.queryAnalysis("dict-split", {
    widgets: [
      { id: "parts", type: "partDistribution" }, { id: "frequencies", type: "tagFrequency" },
      { id: "partSets", type: "partSetDistribution", limit: 1 }, { id: "tagSets", type: "tagSetDistribution", limit: 1 },
    ],
  })).widgets;
  assert.equal(combined.tagSets.type, "tagSetDistribution");
  assert.equal(combined.partSets.type, "partSetDistribution");
  assert.equal(combined.tagSets.rows.length, 1);
  assert.equal(combined.partSets.rows.length, 1);
  for (const [id, type] of [["parts", "partDistribution"], ["frequencies", "tagFrequency"]]) {
    const separate = await repository.queryAnalysis("dict-flat", { widgets: [{ id, type }] });
    assert.deepEqual(combined[id], separate.widgets[id], `${type} agrees with the standalone query`);
  }

  const usage = async (dictionaryId: string) => (await repository.getTagRegistry(dictionaryId)).tags
    .map(({ tag, entryCount }) => [tag, entryCount])
    .sort();
  assert.deepEqual(await usage("dict-split"), await usage("dict-flat"), "each entry counts once per effective tag");
  assert.deepEqual(
    (await usage("dict-split")).find(([tag]) => tag === "n"),
    ["n", 5],
  );

  const analysisQuery = {
    widgets: [
      { id: "parts", type: "partDistribution" },
      { id: "partSets", type: "partSetDistribution" },
      { id: "tagSets", type: "tagSetDistribution" },
    ],
  };
  const flatAnalysis = await repository.queryAnalysis("dict-flat", analysisQuery);
  const splitAnalysis = await repository.queryAnalysis("dict-split", analysisQuery);
  assert.deepEqual(splitAnalysis.widgets, flatAnalysis.widgets, "analysis must not depend on the tag layer");

  const { parts, partSets, tagSets } = splitAnalysis.widgets;
  assert.equal(parts.type, "partDistribution");
  assert.equal(tagSets.type, "tagSetDistribution");
  assert.equal(partSets.type, "partSetDistribution");
  assert.ok(parts.multiPartAction);
  assert.equal(parts.noPartOfSpeechCount, 2);
  assert.equal(parts.multiPartEntryCount, 4);
  assert.deepEqual(parts.multiPartAction.filter, { partCount: { min: 2 } });
  assert.equal(parts.multiPartAction.resultCount, EXPECTED_IDS.multiPart.length);
  assert.equal(partSets.multiPartEntryCount, parts.multiPartEntryCount);
  assert.equal(partSets.partSetCount, 3);
  assert.deepEqual(
    partSets.rows.map((row) => [row.parts, row.entryCount]),
    [[["n", "adj"], 2], [["v", "n"], 1], [["v", "n", "adj"], 1]],
    "rows order by entry count, parts by registry rank",
  );
  for (const row of partSets.rows) {
    assert.ok(row.action);
    const ids = await resultIds(repository, "dict-split", row.action.filter);
    assert.equal(ids.length, row.entryCount, "a part-set row links to exactly its entries");
    assert.equal(row.action.resultCount, row.entryCount);
  }
  assert.equal(tagSets.taggedEntryCount, 6);
  assert.equal(tagSets.multiTagEntryCount, 4);
}

async function checkDtosAndPersistence(repository: Repository) {
  const dictionaryId = "dict-split";
  const red = required(await repository.getEntry(dictionaryId, "red"));
  assert.deepEqual(red.tags, ["archaic"], "detail tags stay entry tags");
  assert.deepEqual(red.definitions.map((definition) => definition.tags), [["adj"], ["color", "n"]]);

  const summaries = (await repository.queryEntries(dictionaryId, { limit: 200 })).items;
  const redSummary = required(summaries.find((item) => item.id === "red"));
  assert.deepEqual(redSummary.tags, ["archaic"], "summary tags stay entry tags");
  assert.deepEqual(
    redSummary.effectiveTags,
    ["archaic", "adj", "color", "n"],
    "effective tags: entry tags, then each definition's new tags, in canonical order",
  );
  assert.deepEqual(redSummary.parts, ["adj", "n"]);
  assert.equal(Object.hasOwn(redSummary.definitionPreviews[0], "tags"), false, "previews carry no tags");
  assert.deepEqual(
    redSummary.definitionPreviews.map((preview) => preview.parts),
    [["adj"], ["n"]],
    "previews carry each definition's own parts of speech only",
  );
  assert.deepEqual(
    required(summaries.find((item) => item.id === "stone")).definitionPreviews[0].parts,
    [],
    "a part of speech on the entry is not repeated on its definitions",
  );

  const exported = await repository.exportDictionary(dictionaryId);
  assert.deepEqual(
    required(exported.entries.find((entry) => entry.id === "who")).definitions.map((definition) => definition.tags),
    [["n", "adj"], ["v"]],
  );

  // Two definitions may hold a tag at the same position; tags normalize like entry tags.
  const saved = await repository.saveEntry(dictionaryId, {
    ...red,
    definitions: [
      { ...red.definitions[0], tags: [" adj ", "rare", "adj", ""] },
      { ...red.definitions[1], tags: ["rare"] },
      { id: "def-red-tag-only", meaning: "", tags: ["v"] },
    ],
  }, { requireExisting: true });
  assert.deepEqual(saved.entry.definitions.map((definition) => definition.tags), [["adj", "rare"], ["rare"], ["v"]]);

  // A definition removed from the entry takes its tags with it.
  await repository.saveEntry(dictionaryId, {
    ...saved.entry,
    definitions: [saved.entry.definitions[0]],
  }, { requireExisting: true });
  const db = repository.openDictionaryDatabase(dictionaryId);
  const definitionTagIds = () => db.prepare("SELECT DISTINCT definition_id AS id FROM definition_tags WHERE entry_id = 'red' ORDER BY id").all()
    .map((row) => row.id);
  assert.deepEqual(definitionTagIds(), [definitionId("red", 0)]);
  await repository.deleteEntry(dictionaryId, "red");
  assert.deepEqual(definitionTagIds(), []);
}

async function checkSearch(repository: Repository) {
  const dictionaryId = "dict-split";
  const result = await repository.queryEntries(dictionaryId, {
    search: { text: "adj", fields: ["tags"], fuzzyFields: [] },
    limit: 200,
  });
  const who = result.items.find((item) => item.id === "who");
  assert.ok(who, "tag search finds definition tags");
  assert.deepEqual(
    searchHits(who).filter((hit) => hit.field === "tags").map((hit) => [hit.sourceType, hit.sourceId, hit.sourcePosition]),
    [["definitionTag", definitionId("who", 0), 0]],
    "hits locate the definition and the tag position inside it",
  );

  const db = repository.openDictionaryDatabase(dictionaryId);
  const projection = () => db.prepare(`
    SELECT entry_id, field, source_type, source_id, source_position, value_type, raw_value, normalized_value
    FROM entry_search_values
    ORDER BY entry_id, field, source_type, source_id, source_position, value_type
  `).all().map((row) => ({ ...row }));
  const incremental = projection();
  db.exec("BEGIN");
  try {
    repository.rebuildNormalizedSearch(db, repository.baseDictionarySnapshot(dictionaryId, ["morphology"]));
    assert.deepEqual(projection(), incremental, "incremental search projection matches a full rebuild");
  } finally {
    db.exec("ROLLBACK");
  }
}

async function checkMorphologyInput(repository: Repository) {
  const dictionaryId = "dict-split";
  const who = required(await repository.getEntry(dictionaryId, "who"));
  const dictionary = await repository.exportDictionary(dictionaryId);
  assert.deepEqual(
    resolveAutomaticTables(morphologyMatchContexts(who), dictionary.morphology).tableIds,
    ["mtable-noun"],
    "automatic morphology matches a part of speech stored on a definition",
  );
  const featureInput = repository.morphologyAnalysisFeatureInput(dictionaryId).entries.find((entry) => entry.id === "who");
  assert.ok(featureInput);
  assert.deepEqual(featureInput.tags, [], "only entry-level tags are at the entry level");
  assert.deepEqual(required(featureInput.definitions).map(({ tags }) => tags), [["adj", "n"], ["v"]]);
  const db = repository.openDictionaryDatabase(dictionaryId);
  assert.ok(
    db.prepare("SELECT 1 FROM entry_morphology_search_values WHERE entry_id = 'who'").get(),
    "morphology search projection includes forms from definition-tag matches",
  );

  await repository.saveMorphology(dictionaryId, {
    ...dictionary.morphology,
    slots: dictionary.morphology.slots.map((slot) => ({
      ...slot,
      tables: slot.tables.map((table) => ({ ...table, matchRules: [{ all: ["particle"], none: [] }] })),
    })),
  });
  assert.equal(
    db.prepare("SELECT 1 FROM entry_morphology_search_values WHERE entry_id = 'who'").get(),
    undefined,
    "a template change re-resolves entries matched through definition tags",
  );
}

async function checkQuality(repository: Repository) {
  const dictionaryId = "dict-split";
  const settings = repository.qualityInputSettings(dictionaryId);
  assert.deepEqual(settings.tagRegistry.filter((row) => row.partOfSpeech).map((row) => row.tag), PART_RANK);
  const issues = buildQualityIssues(repository.qualityInputRecords(dictionaryId), settings);
  assert.deepEqual(
    issues.filter((issue) => issue.code === "missing_tags").map((issue) => issue.entryId),
    ["bare"],
    "missing_tags reads effective tags",
  );
  // Parts of speech belong either on the entry alone or on every definition.
  assert.deepEqual(
    issues
      .filter((issue) => [
        "duplicate_definition_tag",
        "mixed_part_of_speech_levels",
        "missing_definition_part_of_speech",
      ].includes(issue.code))
      .map((issue) => [issue.code, issue.params.definitionId, issue.params.tag || issue.params.part || ""]),
    [
      ["mixed_part_of_speech_levels", "def-walk-0", "n"],
      ["missing_definition_part_of_speech", "def-and-0", ""],
      ["missing_definition_part_of_speech", "def-bare-0", ""],
      ["mixed_part_of_speech_levels", "def-dup-0", "adj"],
      ["duplicate_definition_tag", "def-dup-0", "n"],
      ["mixed_part_of_speech_levels", "def-dup-1", "adj"],
    ],
  );

  await assert.rejects(
    repository.patchEntries(dictionaryId, [{ id: "who", patch: { definitions: [] } }]),
    { code: "unsupported_entry_patch_fields" },
    "PATCH /entries still accepts only entry-level fields",
  );
}

async function checkJsonImport(repository: Repository) {
  const conversion = createDictionaryConversionService();
  const { dictionary } = conversion.importDictionaryFromJsonPayload({
    id: "dict-json-definition-tags",
    name: "JSON",
    entries: [{
      id: "entry-json",
      lemma: "json",
      tags: [],
      definitions: [
        { id: "def-json-tag-only", meaning: "", note: "", tags: ["n"] },
        { id: "def-json-legacy", meaning: "old" },
      ],
    }],
  });
  assert.deepEqual(
    dictionary.entries[0].definitions.map((definition) => [definition.id, definition.tags]),
    [["def-json-tag-only", ["n"]], ["def-json-legacy", []]],
    "JSON import keeps tag-only definitions and defaults missing tags to []",
  );
  await repository.importDictionarySnapshot(dictionary);
  const exported = await repository.exportDictionary(dictionary.id);
  assert.deepEqual(exported.entries[0].definitions[0].tags, ["n"]);
}

async function main() {
  requireSqliteRuntime("Definition tag check");
  const { repository, cleanup } = await createTempSqliteRepository("conlexicon-definition-tags-");
  try {
    await checkPlacementIndependence(repository);
    await checkSearch(repository);
    await checkMorphologyInput(repository);
    await checkQuality(repository);
    await checkDtosAndPersistence(repository);
    await checkJsonImport(repository);
  } finally {
    await cleanup();
  }
  console.log("Definition tag checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
