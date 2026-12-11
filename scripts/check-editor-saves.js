const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Run the docs and corpus save queues and the exit handling in a VM with stubbed browser
// globals. The docs and corpus pages are loaded whole and driven through their descriptors (the
// corpus page also through the internals named below). The exit code in app.js is cut out as
// two ranges between the markers named below; moving those markers makes this check fail
// loudly, so update the boundaries rather than the behaviour. The editor's leave, cancel,
// detail and filter flows are covered in the browser (e2e/).
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
function appRange(start, end) {
  const from = app.indexOf(start);
  const to = app.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `app.js has ${start} before ${end}`);
  return app.slice(from, to);
}
const pageRegistry = fs.readFileSync(path.join(__dirname, "..", "app", "core", "page-registry.js"), "utf8");
const editorPage = fs.readFileSync(path.join(__dirname, "..", "app", "pages", "editor-page.js"), "utf8");
const exitListeners = appRange('window.addEventListener("beforeunload"', 'desktopNavMediaQuery.addEventListener("change"');
const docsPage = fs.readFileSync(path.join(__dirname, "..", "app", "pages", "docs-page.js"), "utf8");
const glossView = fs.readFileSync(path.join(__dirname, "..", "app", "components", "gloss-view.js"), "utf8");
const glossModel = require("../lib/gloss-model.js");
// The corpus checks drive the page's save queue below its descriptor, so a call spliced in
// before its registration hands these internals to the harness.
const corpusRegistration = '\n  appPages.register({\n    id: "corpus",';
const corpusPageSource = fs.readFileSync(path.join(__dirname, "..", "app", "pages", "corpus-page.js"), "utf8");
assert.equal(corpusPageSource.split(corpusRegistration).length, 2, "corpus-page.js registers the corpus page once");
const corpusPage = corpusPageSource.replace(corpusRegistration, () => `
  exposeCorpusInternals({
    setCorpusDraft, startNewCorpusDraft, saveCorpus, scheduleCorpusSave, syncCorpusEditorToDraft, corpusFormIsDirty, activeCorpusViewState,
    get draftState() { return corpusDraftState; },
    set renameInFlight(value) { corpusGroupRenameInFlight = value; },
  });${corpusRegistration}`);
const exitFunctions = appRange("function hasUnsavedChangesOnExit(", 'elements.searchInput.addEventListener("input"');
const tick = () => new Promise((resolve) => setImmediate(resolve));

// The docs page's DOM, reduced to the fields it reads and the listeners it binds; type() fills
// the editor and fires its input listener.
function docsDom() {
  const listeners = new Map();
  const node = (selector) => ({
    value: "",
    scrollTop: 0,
    hidden: false,
    dataset: {},
    innerHTML: "",
    addEventListener: (type, listener) => listeners.set(`${selector} ${type}`, listener),
    querySelectorAll: () => [],
  });
  const selectors = ["#docsPanel", "#docsModeControl", "#docsMarkdownInput", "#docsEditorMirror", "#docsPreview", "#saveDocsButton", "#docsOpenDictionaryManagerButton"];
  const nodes = new Map(selectors.map((selector) => [selector, node(selector)]));
  // The panel shows the editor alone, so typing renders no preview and measures nothing.
  nodes.get("#docsPanel").dataset.mode = "edit";
  return {
    querySelector: (selector) => nodes.get(selector),
    type(markdown) {
      nodes.get("#docsMarkdownInput").value = markdown;
      listeners.get("#docsMarkdownInput input")();
    },
  };
}

function docsHarness() {
  const dictionaries = new Map([
    ["one", { id: "one", docs: { markdown: "saved" }, settings: { docsAutoSave: true } }],
    ["two", { id: "two", docs: { markdown: "other" }, settings: { docsAutoSave: true } }],
  ]);
  let activeId = "one";
  const requests = [];
  const errors = [];
  const dom = docsDom();
  let page = null;
  const context = vm.createContext({
    appPages: { register: (descriptor) => { page = descriptor; } },
    document: { querySelector: dom.querySelector, activeElement: null },
    window: { matchMedia: () => ({ matches: false, addEventListener() {} }) },
    ResizeObserver: class { observe() {} },
    requestAnimationFrame: () => 1,
    api: (url, options) => new Promise((resolve, reject) => {
      requests.push({ url, docs: JSON.parse(options.body), resolve, reject });
    }),
    clearTimeout() {},
    setTimeout() { return 1; },
    showToast() {},
    showApiErrorToast: (error) => errors.push(error),
    markdownit: require("../lib/vendor/markdown-it.min.js"),
    escapeHtml: (text) => text,
    t: (key) => key,
    console: { error: (error) => errors.push(error) },
  });
  vm.runInContext(docsPage, context, { filename: "app/pages/docs-page.js" });
  page.init({
    activeDictionary: () => dictionaries.get(activeId),
    dictionarySettings: (dictionary = dictionaries.get(activeId)) => dictionary.settings,
    applyDictionaryModulePayload: (saved) => {
      const dictionary = dictionaries.get(saved.id);
      dictionary.docs = saved.docs;
      return dictionary;
    },
    confirmUnsavedChanges() { throw new Error("Auto-saved docs never prompt"); },
    showView() {},
  });
  return {
    requests, errors, dictionaries,
    edit: dom.type,
    // Leaving the page saves an auto-saved draft and resolves to the result of the save.
    save: () => page.confirmLeave(),
    // With auto-save on, the exit request carries the draft exactly while it differs from
    // the saved text.
    unsaved: (id = activeId) => page.exitAutosave(dictionaries.get(id))?.docs.markdown ?? null,
    switchTo(id) { activeId = id; },
    resolve(index) {
      const request = requests[index];
      const id = decodeURIComponent(request.url.split("/")[3]);
      request.resolve({ id, docs: request.docs });
    },
  };
}

async function checkDocsSaves() {
  const h = docsHarness();
  h.edit("first input");
  const first = h.save();
  h.edit("input during request");
  const second = h.save();
  assert.equal(h.requests.length, 1, "Overlapping saves must serialize requests");
  h.resolve(0);
  await tick();
  assert.equal(h.unsaved(), "input during request", "Input typed during a save stays in the draft");
  assert.equal(h.requests.length, 2, "New input must be saved after the pending request");
  assert.equal(h.requests[1].docs.markdown, "input during request");
  h.resolve(1);
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(h.unsaved(), null);

  // Returning to the previous baseline while a save is pending is still an edit.
  h.edit("temporary");
  const revert = h.save();
  h.edit("input during request");
  h.resolve(2);
  await tick();
  assert.equal(h.requests[3].docs.markdown, "input during request");
  h.resolve(3);
  assert.equal(await revert, true);

  const switched = docsHarness();
  switched.edit("one update");
  const oldSave = switched.save();
  switched.switchTo("two");
  switched.edit("two unsaved");
  switched.resolve(0);
  assert.equal(await oldSave, true);
  assert.equal(switched.unsaved(), "two unsaved", "An old response must keep the other dictionary's draft");
  assert.equal(switched.requests.length, 1, "An old response must not start saving another dictionary");

  const failed = docsHarness();
  failed.edit("retry me");
  const pending = failed.save();
  const error = new Error("save failed");
  failed.requests[0].reject(error);
  assert.equal(await pending, false);
  assert.equal(failed.errors[0], error);
  assert.equal(failed.unsaved(), "retry me");
  const retry = failed.save();
  failed.resolve(1);
  assert.equal(await retry, true);
  assert.equal(failed.unsaved(), null);
}

// Runs the real page registrations and exit listeners; pages other than docs and corpus are
// reduced to the stubs below. The corpus list is never loaded, so the save queue runs alone.
function corpusHarness({ corpusAutoSave = false, docsAutoSave = false } = {}) {
  // The preview renders with the dictionary's Gloss styles.
  const glossStyles = Object.fromEntries(["preamble", "gla", "glb", "glc", "ft"]
    .map((key) => [key, { fontFamily: "serif", fontSize: "normal", bold: false, italic: false }]));
  const dictionary = { id: "one", docs: { markdown: "saved docs" }, settings: { corpusAutoSave, docsAutoSave, glossStyles } };
  let form = null;
  const editor = {
    set innerHTML(markup) {
      const itemId = markup.match(/data-corpus-item-id="([^"]*)"/)?.[1];
      if (itemId === undefined) {
        form = null;
        return;
      }
      const controls = new Map();
      form = {
        dataset: { corpusItemId: itemId },
        querySelector(selector) {
          if (!controls.has(selector)) {
            controls.set(selector, { focus() {} });
          }
          return controls.get(selector);
        },
      };
    },
    querySelector: (selector) => selector === ".corpus-form" ? form : form?.querySelector(selector),
    addEventListener() {},
  };
  const requests = [];
  const errors = [];
  const beacons = [];
  const fetches = [];
  const listeners = new Map();
  const flags = { beaconAccepted: true, quickEntryDraft: false, morphologyDirty: false };
  const listen = (type, listener) => listeners.set(type, listener);
  const docs = docsDom();
  // The corpus page's other nodes only take listeners and class changes here.
  const corpusNodes = new Map(["#corpusPanel", "#corpusBrowserSlot", "#newCorpusItemButton", "#corpusSearchInput", "#corpusItemList", "#corpusSyntaxButton"]
    .map((selector) => [selector, { value: "", addEventListener() {}, classList: { toggle() {} }, querySelectorAll: () => [] }]));
  corpusNodes.set("#corpusEditor", editor);
  const activeDictionary = () => dictionary;
  const dictionarySettings = () => dictionary.settings;
  const confirmUnsavedChanges = (_, { discard }) => { discard(); return true; };
  let corpus = null;
  const context = vm.createContext({
    exposeCorpusInternals: (internals) => { corpus = internals; },
    activeDictionary,
    dictionarySettings,
    api: (url, options) => {
      if (url.endsWith("/links")) {
        return Promise.resolve({ links: [] });
      }
      return new Promise((resolve, reject) => {
        const { item, afterItemId } = JSON.parse(options.body);
        requests.push({ url, method: options.method, keepalive: options.keepalive, item, afterItemId, resolve, reject });
      });
    },
    markdownit: require("../lib/vendor/markdown-it.min.js"),
    escapeHtml: (text) => text,
    observeAutoHeightTextareas() {},
    QuickEntry: { hasDraft: () => flags.quickEntryDraft },
    morphologyTemplatesAreDirty: () => flags.morphologyDirty,
    navigator: {
      sendBeacon(url, blob) {
        beacons.push({ url, blob });
        return flags.beaconAccepted;
      },
    },
    fetch(url, options) {
      fetches.push({ url, ...options });
      return Promise.resolve();
    },
    window: { addEventListener: listen, matchMedia: () => ({ matches: false, addEventListener() {} }), ConlexiconGloss: glossModel },
    ResizeObserver: class { observe() {} },
    requestAnimationFrame: () => 1,
    document: {
      addEventListener: listen,
      visibilityState: "visible",
      querySelector: (selector) => corpusNodes.get(selector) || docs.querySelector(selector),
      activeElement: null,
    },
    console: { error: (error) => errors.push(error) },
    showToast() {},
    showApiErrorToast: (error) => errors.push(error),
    clearTimeout() {},
    setTimeout() { return 1; },
    t: (key) => key,
    formatText: (key) => key,
    Blob,
  });
  vm.runInContext(pageRegistry + glossView + docsPage + corpusPage + editorPage, context);
  vm.runInContext('appPages.get("docs")', context).init({
    activeDictionary,
    dictionarySettings,
    applyDictionaryModulePayload() {},
    confirmUnsavedChanges,
    showView() {},
  });
  const corpusPageDescriptor = vm.runInContext('appPages.get("corpus")', context);
  corpusPageDescriptor.init({
    activeDictionary,
    activeDictionaryId: () => dictionary.id,
    dictionarySettings,
    confirmUnsavedChanges,
    updateLoadedDictionary: () => dictionary,
    createVirtualListState: () => ({ items: [] }),
    corpusApiPath: (_, suffix) => `/corpus${suffix}`,
    corpusGroupLabel: (group) => group,
  });
  // The morphology tables page registers itself from its own file; a stub stands in for it.
  vm.runInContext('appPages.register({ id: "morphology-tables", render() {}, hasUnsavedChangesOnExit: () => morphologyTemplatesAreDirty() });', context);
  vm.runInContext(exitFunctions + exitListeners, context);
  const draft = () => corpus.draftState;
  const content = () => form.querySelector('[data-field="content"]');
  return {
    context, corpus, dictionary, draft, requests, errors, content, beacons, fetches, flags,
    get view() { return corpus.activeCorpusViewState(); },
    // Leaving the page resolves the draft as the shell's leave check does.
    leave: () => corpusPageDescriptor.confirmLeave(),
    form: () => form,
    editDocs: docs.type,
    beforeUnload() {
      const event = { returnValue: undefined, preventDefault() { this.prompted = true; } };
      listeners.get("beforeunload")(event);
      return Boolean(event.prompted);
    },
    async beaconBodies() {
      return Promise.all(beacons.map(async ({ url, blob }) => ({ url, body: JSON.parse(await blob.text()) })));
    },
    edit(text) {
      content().value = text;
      corpus.syncCorpusEditorToDraft();
    },
    resolve(index) {
      const request = requests[index];
      request.resolve({ updatedAt: String(index), item: { ...request.item, id: "corpus-created", linkCount: 0 } });
    },
  };
}

async function checkCorpusSaves() {
  const manual = corpusHarness();
  manual.corpus.setCorpusDraft(manual.dictionary, { id: "existing", name: "", group: "story", content: "saved" });
  manual.edit("discard this edit");
  assert.equal(await manual.leave(), true);
  assert.equal(manual.draft().draft.content, "saved");
  assert.equal(manual.content().value, "saved", "Discard must also restore the input fields");
  await manual.corpus.startNewCorpusDraft();
  assert.equal(manual.draft().draft.group, "story");
  assert.equal(manual.draft().anchorItemId, "existing", "A new draft follows the current item");
  manual.edit("discarded when starting the next one");
  await manual.corpus.startNewCorpusDraft();
  assert.deepEqual([manual.draft().anchorItemId, manual.draft().draft.group], ["existing", "story"],
    "A discarded new draft passes its anchor and group on");
  manual.edit("discard this new draft");
  assert.equal(await manual.leave(), true);
  assert.equal(manual.draft(), null);
  assert.equal(manual.form(), null);
  assert.equal(manual.requests.length, 0, "Starting and discarding a draft requires no write");

  await manual.corpus.startNewCorpusDraft();
  manual.edit("retry this draft");
  const failed = manual.corpus.saveCorpus();
  const error = new Error("save failed");
  manual.requests[0].reject(error);
  assert.equal(await failed, false);
  assert.equal(manual.errors[0], error);
  assert.equal(manual.draft().itemId, "");
  assert.equal(manual.draft().draft.content, "retry this draft");
  const retry = manual.corpus.saveCorpus();
  assert.equal(manual.requests[1].method, "POST");
  manual.resolve(1);
  assert.equal(await retry, true);
  assert.equal(manual.view.selectedItemId, "corpus-created");
  assert.equal(manual.requests[1].afterItemId, undefined, "Without a selected item the new item has no anchor");
  await manual.corpus.startNewCorpusDraft();
  manual.edit("next sentence");
  const next = manual.corpus.saveCorpus();
  assert.equal(manual.requests[2].afterItemId, "corpus-created", "The first save of a new draft names its anchor");
  manual.resolve(2);
  assert.equal(await next, true);

  const automatic = corpusHarness({ corpusAutoSave: true });
  await automatic.corpus.startNewCorpusDraft();
  const liveInput = automatic.content();
  automatic.edit("first snapshot");
  automatic.context.flushAutomaticModuleSaves();
  automatic.context.flushAutomaticModuleSaves();
  assert.equal(automatic.requests.length, 1, "Repeated exit events must share the first create request");
  assert.equal(automatic.requests[0].method, "POST");
  assert.equal(automatic.requests[0].keepalive, true);
  assert.equal(automatic.context.hasUnsavedChangesOnExit(), false);
  automatic.edit("typed while creating");
  assert.equal(automatic.context.hasUnsavedChangesOnExit(), true, "Newer text needs the server ID to be saved");
  const leave = automatic.leave();
  automatic.resolve(0);
  await tick();
  assert.equal(automatic.form().dataset.corpusItemId, "corpus-created");
  assert.equal(automatic.content(), liveInput, "First autosave must keep the live input element");
  assert.equal(automatic.requests.length, 2);
  assert.equal(automatic.requests[1].method, "PUT");
  assert.equal(automatic.requests[1].url, "/corpus/items/corpus-created");
  assert.equal(automatic.requests[1].item.content, "typed while creating");
  automatic.resolve(1);
  assert.equal(await leave, true);
  assert.equal(automatic.corpus.corpusFormIsDirty(), false);

  // While a group rename is in flight, neither the timer nor the page-hide
  // flush sends the item, so the old group cannot be saved back.
  automatic.edit("typed during a rename");
  automatic.corpus.renameInFlight = true;
  automatic.corpus.scheduleCorpusSave();
  automatic.context.flushAutomaticModuleSaves();
  assert.equal(automatic.requests.length, 2);
}

async function checkExitHandling() {
  const autosavePath = "/api/dictionaries/one/autosave";

  // Docs and a saved corpus item share one /autosave request.
  const saved = corpusHarness({ corpusAutoSave: true, docsAutoSave: true });
  saved.corpus.setCorpusDraft(saved.dictionary, { id: "existing", name: "", group: "story", content: "saved" });
  saved.edit("edited item");
  saved.editDocs("edited docs");
  saved.context.flushAutomaticModuleSaves();
  assert.equal(saved.requests.length, 0, "A saved item is not sent through the save queue on exit");
  const [beacon] = await saved.beaconBodies();
  assert.equal(saved.beacons.length, 1, "Docs and a saved item must share one /autosave request");
  assert.equal(beacon.url, autosavePath);
  assert.equal(beacon.body.docs.markdown, "edited docs");
  assert.deepEqual(beacon.body.corpusItem, { id: "existing", name: "", group: "story", content: "edited item" });
  assert.equal(typeof beacon.body.updatedAt, "string");
  assert.equal(saved.context.hasUnsavedChangesOnExit(), false, "Auto-saved drafts do not prompt");

  // A new corpus item is created by its own request; the docs still go to /autosave.
  const created = corpusHarness({ corpusAutoSave: true, docsAutoSave: true });
  await created.corpus.startNewCorpusDraft();
  created.edit("new item");
  created.editDocs("edited docs");
  created.context.flushAutomaticModuleSaves();
  assert.equal(created.requests.length, 1);
  assert.equal(created.requests[0].method, "POST");
  const bodies = await created.beaconBodies();
  assert.equal(bodies.length, 1, "Docs and a new item take one request each");
  assert.equal(bodies[0].body.docs.markdown, "edited docs");
  assert.equal(bodies[0].body.corpusItem, undefined);

  // When the browser refuses the beacon, a keepalive fetch carries the same body.
  const refused = corpusHarness({ docsAutoSave: true });
  refused.flags.beaconAccepted = false;
  refused.editDocs("edited docs");
  refused.context.flushAutomaticModuleSaves();
  assert.equal(refused.beacons.length, 1);
  assert.equal(refused.fetches.length, 1, "A refused beacon falls back to fetch");
  assert.equal(refused.fetches[0].url, autosavePath);
  assert.equal(refused.fetches[0].method, "POST");
  assert.equal(refused.fetches[0].keepalive, true);
  assert.equal(JSON.parse(refused.fetches[0].body).docs.markdown, "edited docs");

  // Manual saving keeps drafts out of the exit request and prompts instead; every page is
  // asked, and the quick entry draft is the shell's own.
  const manual = corpusHarness();
  manual.editDocs("edited docs");
  manual.context.flushAutomaticModuleSaves();
  assert.equal(manual.beacons.length + manual.fetches.length, 0);
  assert.equal(manual.context.hasUnsavedChangesOnExit(), true, "Unsaved docs prompt on exit");
  manual.editDocs("saved docs");
  assert.equal(manual.context.hasUnsavedChangesOnExit(), false);
  manual.flags.morphologyDirty = true;
  assert.equal(manual.context.hasUnsavedChangesOnExit(), true, "Unsaved morphology tables prompt on exit");
  manual.flags.morphologyDirty = false;
  manual.flags.quickEntryDraft = true;
  assert.equal(manual.context.hasUnsavedChangesOnExit(), true, "A quick entry draft prompts on exit");

  // beforeunload sends the exit saves before it decides on the prompt: the input is synced
  // into the draft, and a first save over 64 KiB is not kept alive, so it must prompt.
  const unsynced = corpusHarness();
  unsynced.corpus.setCorpusDraft(unsynced.dictionary, { id: "existing", name: "", group: "story", content: "saved" });
  unsynced.content().value = "typed but not synced";
  assert.equal(unsynced.beforeUnload(), true, "Input must be synced before the prompt check");

  const large = corpusHarness({ corpusAutoSave: true });
  await large.corpus.startNewCorpusDraft();
  large.content().value = "x".repeat(64 * 1024);
  assert.equal(large.beforeUnload(), true, "A create request too large to keep alive must prompt");
  assert.equal(large.requests.length, 1);
  assert.equal(large.requests[0].keepalive, false, "Bodies over 64 KiB are not sent with keepalive");
}

async function main() {
  await checkDocsSaves();
  await checkCorpusSaves();
  await checkExitHandling();
  console.log("Docs, corpus and exit save checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
