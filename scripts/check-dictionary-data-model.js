const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const dataModel = require("../lib/dictionary-data-model");
const { normalizeDictionary } = require("../lib/dictionary-model");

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

function checkIdGeneration() {
  assert.equal(dataModel.ensureEntityId(" kept ", "def"), "kept");
  assert.match(dataModel.ensureEntityId("", "def"), /^def-[0-9a-f-]{36}$/);
}

// Loads every classic script index.html includes before the app.js module, in page order, so a
// wrong order or a missing browser global fails here instead of at startup.
function checkBrowserLoadOrder() {
  const root = path.join(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g)].map((match) => match[1]);
  const appIndex = scripts.indexOf("app.js");
  assert.ok(appIndex > 0, "index.html loads app.js");
  assert.ok(scripts.indexOf("lib/dictionary-data-model.js") >= 0 && scripts.indexOf("lib/dictionary-data-model.js") < appIndex);

  // Plain-HTTP LAN origins offer getRandomValues() but not randomUUID().
  const context = vm.createContext({
    crypto: { getRandomValues: (array) => globalThis.crypto.getRandomValues(array) },
    structuredClone,
  });
  context.window = context;
  scripts.slice(0, appIndex).forEach((script) => {
    vm.runInContext(fs.readFileSync(path.join(root, script), "utf8"), context, { filename: script });
  });
  const browserModel = context.ConlexiconDictionaryData;
  assert.ok(browserModel, "the shared model registers its browser global");
  const settings = browserModel.normalizeDictionarySettings({ toolNavOrder: ["docs"], search: {} });
  assert.equal(settings.toolNavOrder[0], "docs");
  assert.ok(settings.search.fields.lemma, "dependencies resolve in the browser load order");
  assert.match(browserModel.uid("entry"), /^entry-[0-9a-f-]{36}$/);
  const { tableId } = context.ConlexiconMorphologyDraft.createTable({ functions: {}, slots: [] });
  assert.match(tableId, /^mtable-[0-9a-f-]{36}$/, "morphology drafts create IDs without randomUUID()");
}

checkToolNavOrder();
checkSettingsPreservation();
checkStability();
checkGlossPreambleSettings();
checkEmptyDefinitionsDropped();
checkIdGeneration();
checkBrowserLoadOrder();
console.log("Dictionary data model checks passed.");
