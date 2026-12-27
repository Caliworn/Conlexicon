const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const dataModel = require("../lib/dictionary-data-model.mts");
const { normalizeDictionary } = require("../lib/dictionary-model.mts");

const {
  DEFAULT_TOOL_NAV_ORDER,
  normalizeDictionarySettings,
  normalizeToolNavOrder,
} = dataModel;

function checkToolNavOrder() {
  const custom = ["manager", "editor", "docs"];
  const normalized = normalizeToolNavOrder(custom);
  assert.deepEqual(normalized.slice(0, 3), custom, "valid items keep their saved order");
  assert.deepEqual([...normalized].sort(), [...DEFAULT_TOOL_NAV_ORDER].sort(), "missing views are appended");

  assert.deepEqual(
    normalizeToolNavOrder(["docs", "unknown", " docs ", "", null, "editor"]).slice(0, 2),
    ["docs", "editor"],
    "repeated, blank and unknown items are dropped",
  );
  assert.deepEqual(normalizeToolNavOrder("editor"), [...DEFAULT_TOOL_NAV_ORDER], "a non-array falls back to the default order");

  // The server used to pass toolNavOrder through untouched.
  const dictionary = normalizeDictionary({ settings: { toolNavOrder: ["quality", "quality", "bogus"] } });
  assert.equal(dictionary.settings.toolNavOrder[0], "quality");
  assert.equal(dictionary.settings.toolNavOrder.length, DEFAULT_TOOL_NAV_ORDER.length);
}

function checkSettingsPreservation() {
  const settings = normalizeDictionarySettings({
    futureOption: { nested: true },
    corpusAutoSave: true,
    docsAutoSave: false,
    entryListTagFiltering: false,
    allowEmptyTags: false,
    newEntryButtonAction: "full",
  });
  assert.deepEqual(settings.futureOption, { nested: true }, "unknown settings fields pass through");
  assert.equal(settings.corpusAutoSave, true);
  assert.equal(settings.docsAutoSave, false);
  assert.equal(settings.entryListTagFiltering, false);
  assert.equal(settings.allowEmptyTags, false);
  assert.equal(settings.newEntryButtonAction, "full");
  assert.equal(normalizeDictionarySettings({ newEntryButtonAction: "bogus" }).newEntryButtonAction, "quick");

  const defaults = normalizeDictionarySettings();
  assert.equal(defaults.corpusAutoSave, false);
  assert.equal(defaults.newEntryButtonAction, "quick");
  assert.equal(defaults.glossStyles.ft.italic, true);
}

function checkStability() {
  const raw = {
    toolNavOrder: ["ipa", "ipa", "x"],
    entrySectionOrder: ["notes"],
    glossStyles: { gla: { fontFamily: "mono", fontSize: "huge" } },
    search: { fields: { lemma: { enabled: true, fuzzy: true } } },
  };
  const once = normalizeDictionarySettings(raw);
  assert.deepEqual(normalizeDictionarySettings(once), once, "normalizing twice changes nothing");

  // Results must be fresh objects; callers may sort or edit them.
  once.toolNavOrder.reverse();
  once.entrySectionOrder.reverse();
  assert.deepEqual(normalizeDictionarySettings().toolNavOrder, [...DEFAULT_TOOL_NAV_ORDER]);
  assert.equal(normalizeDictionarySettings().entrySectionOrder[0], "definitions");
  assert.ok(Object.isFrozen(DEFAULT_TOOL_NAV_ORDER), "shared defaults cannot be edited in place");
}

function checkGlossPreambleSettings() {
  assert.deepEqual(normalizeDictionarySettings().glossStyles.preamble, {
    fontFamily: "serif", fontSize: "medium", bold: false, italic: false,
  }, "new dictionaries get regular, medium serif preambles");

  const gla = { fontFamily: "mono", fontSize: "large", bold: true, italic: true };
  const { glossStyles: legacy } = normalizeDictionarySettings({ glossStyles: { gla } });
  assert.deepEqual(legacy.preamble, {
    fontFamily: "mono", fontSize: "large", bold: false, italic: false,
  }, "older settings inherit gla's font and size without inheriting its emphasis");

  const { glossStyles: partial } = normalizeDictionarySettings({
    glossStyles: { gla, preamble: { fontFamily: "sans", italic: true } },
  });
  assert.deepEqual(partial.preamble, {
    fontFamily: "sans", fontSize: "large", bold: false, italic: true,
  }, "missing preamble fields are filled alongside any saved choices");

  const { glossStyles: changed } = normalizeDictionarySettings({
    glossStyles: { ...partial, gla: { ...gla, fontSize: "small" } },
  });
  assert.deepEqual(changed.preamble, partial.preamble, "a saved preamble style stays independent of later gla edits");
}

// An empty definition is not stored, so it cannot add a morphology context that the editor,
// which never shows empty definitions, would leave out.
function checkEmptyDefinitionsDropped() {
  const entry = dataModel.normalizeEntryFields({
    lemma: "walk",
    definitions: [
      { id: "empty", meaning: "  ", note: "", tags: [], examples: [] },
      { id: "tagged", meaning: "", tags: ["v"] },
      { id: "example", examples: [{ itemId: "corpus-item-1" }] },
      { id: "meaning", meaning: "to go on foot" },
    ],
  }, []);
  assert.deepEqual(entry.definitions.map(({ id }) => id), ["tagged", "example", "meaning"]);
}

// Stored settings, documents, corpus items, definitions and IPA rules are read as unknown JSON:
// a value that is not an object counts as empty, and list elements that are not objects are dropped.
function checkMalformedInputs() {
  const ipaModel = require("../lib/ipa-model.mts");
  const settings = normalizeDictionarySettings(null);
  assert.deepEqual(settings, normalizeDictionarySettings({}));
  assert.equal(Object.hasOwn(normalizeDictionarySettings(["x"]), "0"), false, "array settings add no index keys");
  assert.deepEqual(dataModel.normalizeDocs(null), { markdown: "" });
  const corpus = dataModel.normalizeCorpus({ items: [null, "text", { content: "a" }] });
  assert.deepEqual(corpus.items.map((item) => item.content), ["a"]);
  const entry = dataModel.normalizeEntryFields({ definitions: [null, { meaning: "m" }] }, []);
  assert.deepEqual(entry.definitions.map((definition) => definition.meaning), ["m"]);
  assert.deepEqual(dataModel.normalizeDefinition({ examples: [null, { content: "e" }] }).examples, [{ content: "e" }]);
  const ipa = ipaModel.normalizeIpaSettings({ mappings: [null, { from: "a", to: "b" }], syllable: null });
  assert.deepEqual(ipa.mappings, [{ from: "a", to: "b", before: "", after: "" }]);
  assert.equal(ipa.syllable.separator, ".");
}

function checkIdGeneration() {
  assert.equal(dataModel.ensureEntityId(" kept ", "def"), "kept");
  assert.match(dataModel.ensureEntityId("", "def"), /^def-[0-9a-f-]{36}$/);
}

// Plain-HTTP LAN origins offer crypto.getRandomValues() but not crypto.randomUUID(), so the
// browser's dictionary and morphology draft IDs must come from the former alone.
// A page on the LAN debug server is served over plain HTTP, where browsers offer
// crypto.getRandomValues() but not crypto.randomUUID(). The models load in a fresh process whose
// crypto has only getRandomValues(), so a module that reads crypto while loading is covered too.
function checkIdsWithoutRandomUuid() {
  const lib = (name) => JSON.stringify(path.join(__dirname, "..", "lib", name));
  const script = `
    const assert = require("node:assert/strict");
    const webCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { getRandomValues: (array) => webCrypto.getRandomValues(array) },
    });
    const dataModel = require(${lib("dictionary-data-model.mts")});
    const { createTable } = require(${lib("morphology-draft-model.mts")});
    assert.match(dataModel.uid("entry"), /^entry-[0-9a-f-]{36}$/);
    assert.match(dataModel.ensureEntityId("", "def"), /^def-[0-9a-f-]{36}$/);
    const { tableId } = createTable({ functions: {}, slots: [] });
    assert.match(tableId, /^mtable-[0-9a-f-]{36}$/, "morphology drafts create IDs without randomUUID()");
  `;
  execFileSync(process.execPath, ["--no-warnings", "-e", script], { stdio: "inherit" });
}

checkToolNavOrder();
checkSettingsPreservation();
checkStability();
checkGlossPreambleSettings();
checkEmptyDefinitionsDropped();
checkMalformedInputs();
checkIdGeneration();
checkIdsWithoutRandomUuid();
console.log("Dictionary data model checks passed.");
