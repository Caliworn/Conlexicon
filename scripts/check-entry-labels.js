// List summaries, full details and hover text must agree on tag ownership.
// The active registry can change without changing the saved entry's ID.
const assert = require("node:assert/strict");
const test = require("node:test");
const { EntryLabels } = require("../app/components/entry-labels.ts");
const { QualityLabels } = require("../app/components/quality-labels.ts");
const { setCurrentLanguage } = require("../app/core/i18n.ts");
const { stableJson } = require("../app/core/values.ts");

test("separates definition tags and preserves ambiguity, ranking and omitted chip order across dictionary replacement", () => {
  const part = tag => ({ tag, displayLabel: "P", displayAmbiguous: true, color: "", partOfSpeech: true });
  const tag = { tag: "other", displayLabel: "Else", displayAmbiguous: false, color: "red", partOfSpeech: false };
  const registry = [part("v"), part("n"), tag];
  const options = { entryListTagsIncludeParts: true, entryListTagDisplayLimit: 2 };
  let dictionary = { id: "shared", settings: options, tagRegistry: registry };
  const labels = EntryLabels.create(() => dictionary);
  const entry = {
    lemma: "b", pronunciation: "β", tags: ["other", "n"], definitions: [
      { tags: ["v"], meaning: " word " }, { tags: [], meaning: " " }, { tags: [], meaning: "more" },
    ],
  };
  const { definitions, ...header } = entry;
  const summary = { ...header, effectiveTags: ["n", "v", "other"],
    definitionPreviews: definitions.map(({ tags, meaning }) => ({ parts: tags, meaning })) };
  const hint = labels.entrySummaryHint(entry);
  assert.deepEqual(labels.entrySummaryHint(summary), hint);
  assert.equal(hint.parts, "P (n)");
  assert.deepEqual(hint.meanings, [
    { number: 1, parts: "P (v)", meaning: "word" }, { number: 2, parts: "", meaning: "more" },
  ]);
  assert.deepEqual(labels.entryListChips(entry), labels.entryListChips(summary));
  const { visible, hiddenHints, hiddenTagTitle } = labels.entryListChips(entry);
  assert.deepEqual(visible.map(chip => chip.text), ["P (v)"]);
  assert.equal(hiddenTagTitle, "P (n), Else");
  assert.match(hiddenHints.chips[1].classes, /highlight-tag/);
  const previous = labels.tagRegistrySignature();
  dictionary = { ...dictionary, settings: { ...options, entryListTagsIncludeParts: false, entryHoverCardRawTagDisplay: true },
    tagRegistry: [part("n"), tag] };
  assert.notEqual(labels.tagRegistrySignature(), previous);
  assert.equal(labels.entrySummaryHint(entry).parts, "n");
  assert.deepEqual(labels.entryListChips(entry).visible.map(row => row.text), ["Else", "v"]);
  dictionary = null;
  assert.ok(Object.isFrozen(labels.dictionarySettings()));
  assert.deepEqual(labels.tagRegistry(), []);
});

test("unknown issue codes remain visible and invalid gloss parameters cannot become markup", () => {
  setCurrentLanguage("en");
  for (const code of ["__proto__", "new"]) {
    assert.deepEqual(QualityLabels.qualityIssueText({ code }), { title: code, detail: "" });
  }
  assert.equal(QualityLabels.qualityIssueText({
    code: "gloss_unparsed", params: { problems: [1, null, {}, { code: "duplicate_level", line: 3, level: "<a>" }] },
  }).detail, "");
  const problem = { code: "missing_definition_part_of_speech", params: { definitionPosition: 0 } };
  assert.equal(QualityLabels.qualityIssueText(problem).detail, "Definition 1");
  setCurrentLanguage("zh");
  assert.equal(QualityLabels.qualityIssueText(problem).detail, "释义 1");
});

test("a settings signature ignores object order but records a reordering of the registry", () => {
  assert.equal(stableJson({ a: true, b: [1, 2] }), stableJson({ b: [1, 2], a: true }));
  assert.notEqual(stableJson({ b: [2, 1] }), stableJson({ b: [1, 2] }));
});
