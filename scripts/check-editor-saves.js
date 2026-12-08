const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Run the editor save and navigation functions from app.js in a VM with
// stubbed browser globals.
// Reordering app.js or adding functions inside those ranges makes this check
// fail loudly; update the boundaries (or the stubs) rather than the behaviour.
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const pageRegistry = fs.readFileSync(path.join(__dirname, "..", "app", "core", "page-registry.js"), "utf8");
const registrationEnd = "].forEach((page) => appPages.register(page));";
const pageRegistrations = app.slice(app.indexOf("// The pages still implemented in this file."), app.indexOf(registrationEnd) + registrationEnd.length);
const exitListeners = app.slice(app.indexOf('window.addEventListener("beforeunload"'), app.indexOf('desktopNavMediaQuery.addEventListener("change"'));
const docsFunctions = app.slice(app.indexOf("function ensureDocsDraft("), app.indexOf("function createCorpusViewState("));
const corpusFunctions = app.slice(app.indexOf("function corpusTextOf("), app.indexOf("function corpusLinkSummary("));
const exitFunctions = app.slice(app.indexOf("function hasUnsavedChangesOnExit("), app.indexOf('elements.searchInput.addEventListener("input"'));
const switchFunction = app.slice(app.indexOf("async function closePendingEditsForPageSwitch("), app.indexOf("function activeFilterVariantUsesEntryQuery("));
const fullEditCancelFunction = app.slice(app.indexOf("async function requestFullEditCancel("), app.indexOf("async function saveEntry("));
const tick = () => new Promise((resolve) => setImmediate(resolve));

function docsHarness() {
  const dictionaries = new Map([
    ["one", { id: "one", docs: { markdown: "saved" }, settings: { docsAutoSave: true } }],
    ["two", { id: "two", docs: { markdown: "other" }, settings: { docsAutoSave: true } }],
  ]);
  let activeId = "one";
  const requests = [];
  const errors = [];
  const context = vm.createContext({
    activeDictionary: () => dictionaries.get(activeId),
    api: (url, options) => new Promise((resolve, reject) => {
      requests.push({ url, docs: JSON.parse(options.body), resolve, reject });
    }),
    applyDictionaryModulePayload: (saved) => {
      const dictionary = dictionaries.get(saved.id);
      dictionary.docs = saved.docs;
      return dictionary;
    },
    clearTimeout() {},
    setTimeout() { return 1; },
    dictionarySettings: (dictionary) => dictionary.settings,
    showToast() {},
    showApiErrorToast: (error) => errors.push(error),
    t: (key) => key,
    console: { error: (error) => errors.push(error) },
  });
  vm.runInContext("let docsDraftState = null; let docsSaveTimer = null; let docsSavePromise = null; let docsSaveRequested = false;", context);
  vm.runInContext(docsFunctions, context);
  return {
    context, requests, errors, dictionaries,
    edit(markdown) { context.ensureDocsDraft().markdown = markdown; },
    draft() { return context.ensureDocsDraft(); },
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
  const draft = h.draft();
  const first = h.context.saveLanguageDocs(false);
  h.edit("input during request");
  const second = h.context.saveLanguageDocs(false);
  assert.equal(h.requests.length, 1, "Overlapping saves must serialize requests");
  h.resolve(0);
  await tick();
  assert.equal(h.draft(), draft, "Save must retain the live draft object");
  assert.equal(h.draft().markdown, "input during request");
  assert.equal(h.requests.length, 2, "New input must be saved after the pending request");
  assert.equal(h.requests[1].docs.markdown, "input during request");
  h.resolve(1);
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(h.context.docsFormIsDirty(), false);

  // Returning to the previous baseline while a save is pending is still an edit.
  h.edit("temporary");
  const revert = h.context.saveLanguageDocs(false);
  h.edit("input during request");
  h.resolve(2);
  await tick();
  assert.equal(h.requests[3].docs.markdown, "input during request");
  h.resolve(3);
  assert.equal(await revert, true);

  const switched = docsHarness();
  switched.edit("one update");
  const oldSave = switched.context.saveLanguageDocs(false);
  switched.switchTo("two");
  switched.edit("two unsaved");
  const otherDraft = switched.draft();
  switched.resolve(0);
  assert.equal(await oldSave, true);
  assert.equal(switched.draft(), otherDraft);
  assert.equal(switched.draft().markdown, "two unsaved");
  assert.equal(switched.requests.length, 1, "An old response must not start saving another dictionary");
  assert.equal(switched.context.docsFormIsDirty(), true);

  const failed = docsHarness();
  failed.edit("retry me");
  const pending = failed.context.saveLanguageDocs(false);
  const error = new Error("save failed");
  failed.requests[0].reject(error);
  assert.equal(await pending, false);
  assert.equal(failed.errors[0], error);
  assert.equal(failed.draft().markdown, "retry me");
  assert.equal(failed.context.docsFormIsDirty(), true);
  const retry = failed.context.saveLanguageDocs(false);
  failed.resolve(1);
  assert.equal(await retry, true);
  assert.equal(failed.context.docsFormIsDirty(), false);
}

// Runs the real page registrations and exit listeners; pages other than docs and corpus are
// reduced to the stubs below.
function corpusHarness({ corpusAutoSave = false, docsAutoSave = false } = {}) {
  const dictionary = { id: "one", docs: { markdown: "saved docs" }, settings: { corpusAutoSave, docsAutoSave } };
  const view = { selectedItemId: "", query: "", collapsedGroups: new Set() };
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
  };
  const requests = [];
  const errors = [];
  const beacons = [];
  const fetches = [];
  const listeners = new Map();
  const flags = { beaconAccepted: true, quickEntryDraft: false, morphologyDirty: false };
  const listen = (type, listener) => listeners.set(type, listener);
  const context = vm.createContext({
    activeDictionary: () => dictionary,
    activeCorpusViewState: () => view,
    dictionarySettings: () => dictionary.settings,
    elements: { corpusSearchInput: {}, corpusEditor: editor },
    corpusApiPath: (_, suffix) => `/corpus${suffix}`,
    corpusItemApiPath: (_, itemId, suffix = "") => `/corpus/items/${itemId}${suffix}`,
    api: (url, options) => {
      if (url.endsWith("/links")) {
        return Promise.resolve({ links: [] });
      }
      return new Promise((resolve, reject) => {
        const { item, afterItemId } = JSON.parse(options.body);
        requests.push({ url, method: options.method, keepalive: options.keepalive, item, afterItemId, resolve, reject });
      });
    },
    updateLoadedDictionary: () => dictionary,
    renderCorpusList() {},
    corpusGroupLabel: (group) => group,
    escapeHtml: (text) => text,
    observeAutoHeightTextareas() {},
    quickEntryHasDraft: () => flags.quickEntryDraft,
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
    window: { addEventListener: listen },
    document: { addEventListener: listen, visibilityState: "visible" },
    console: { error: (error) => errors.push(error) },
    confirmUnsavedChanges: (_, { discard }) => { discard(); return true; },
    showToast() {},
    showApiErrorToast: (error) => errors.push(error),
    clearTimeout() {},
    t: (key) => key,
    Blob,
  });
  vm.runInContext(pageRegistry + pageRegistrations, context);
  // The morphology tables page registers itself from its own file; a stub stands in for it.
  vm.runInContext('appPages.register({ id: "morphology-tables", render() {}, hasUnsavedChangesOnExit: () => morphologyTemplatesAreDirty() });', context);
  vm.runInContext("let corpusDraftState = null; let corpusSaveTimer = null; let corpusSavePromise = null; let corpusListState = null; let corpusGroupRenameInFlight = false;", context);
  vm.runInContext("let docsDraftState = null; let docsSaveTimer = null; let docsSavePromise = null; let docsSaveRequested = false;", context);
  vm.runInContext(docsFunctions + corpusFunctions + exitFunctions + exitListeners, context);
  context.renderCorpusContentHtml = (content) => content;
  context.refreshCorpusDraftRow = () => {};
  const draft = () => vm.runInContext("corpusDraftState", context);
  const content = () => form.querySelector('[data-field="content"]');
  return {
    context, dictionary, draft, requests, errors, view, content, beacons, fetches, flags,
    form: () => form,
    editDocs(markdown) { context.ensureDocsDraft().markdown = markdown; },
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
      context.syncCorpusEditorToDraft();
    },
    resolve(index) {
      const request = requests[index];
      request.resolve({ updatedAt: String(index), item: { ...request.item, id: "corpus-created", linkCount: 0 } });
    },
  };
}

async function checkCorpusSaves() {
  const manual = corpusHarness();
  manual.context.setCorpusDraft(manual.dictionary, { id: "existing", name: "", group: "story", content: "saved" });
  manual.edit("discard this edit");
  assert.equal(await manual.context.resolveCorpusDraft(), true);
  assert.equal(manual.draft().draft.content, "saved");
  assert.equal(manual.content().value, "saved", "Discard must also restore the input fields");
  await manual.context.startNewCorpusDraft();
  assert.equal(manual.draft().draft.group, "story");
  assert.equal(manual.draft().anchorItemId, "existing", "A new draft follows the current item");
  manual.edit("discarded when starting the next one");
  await manual.context.startNewCorpusDraft();
  assert.deepEqual([manual.draft().anchorItemId, manual.draft().draft.group], ["existing", "story"],
    "A discarded new draft passes its anchor and group on");
  manual.edit("discard this new draft");
  assert.equal(await manual.context.resolveCorpusDraft(), true);
  assert.equal(manual.draft(), null);
  assert.equal(manual.form(), null);
  assert.equal(manual.requests.length, 0, "Starting and discarding a draft requires no write");

  await manual.context.startNewCorpusDraft();
  manual.edit("retry this draft");
  const failed = manual.context.saveCorpus();
  const error = new Error("save failed");
  manual.requests[0].reject(error);
  assert.equal(await failed, false);
  assert.equal(manual.errors[0], error);
  assert.equal(manual.draft().itemId, "");
  assert.equal(manual.draft().draft.content, "retry this draft");
  const retry = manual.context.saveCorpus();
  assert.equal(manual.requests[1].method, "POST");
  manual.resolve(1);
  assert.equal(await retry, true);
  assert.equal(manual.view.selectedItemId, "corpus-created");
  assert.equal(manual.requests[1].afterItemId, undefined, "Without a selected item the new item has no anchor");
  await manual.context.startNewCorpusDraft();
  manual.edit("next sentence");
  const next = manual.context.saveCorpus();
  assert.equal(manual.requests[2].afterItemId, "corpus-created", "The first save of a new draft names its anchor");
  manual.resolve(2);
  assert.equal(await next, true);

  const automatic = corpusHarness({ corpusAutoSave: true });
  await automatic.context.startNewCorpusDraft();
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
  const leave = automatic.context.resolveCorpusDraft();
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
  assert.equal(automatic.context.corpusFormIsDirty(), false);

  // While a group rename is in flight, neither the timer nor the page-hide
  // flush sends the item, so the old group cannot be saved back.
  automatic.edit("typed during a rename");
  vm.runInContext("corpusGroupRenameInFlight = true", automatic.context);
  automatic.context.scheduleCorpusSave();
  automatic.context.flushAutomaticModuleSaves();
  assert.equal(automatic.requests.length, 2);
}

async function checkExitHandling() {
  const autosavePath = "/api/dictionaries/one/autosave";

  // Docs and a saved corpus item share one /autosave request.
  const saved = corpusHarness({ corpusAutoSave: true, docsAutoSave: true });
  saved.context.setCorpusDraft(saved.dictionary, { id: "existing", name: "", group: "story", content: "saved" });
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
  await created.context.startNewCorpusDraft();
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
  unsynced.context.setCorpusDraft(unsynced.dictionary, { id: "existing", name: "", group: "story", content: "saved" });
  unsynced.content().value = "typed but not synced";
  assert.equal(unsynced.beforeUnload(), true, "Input must be synced before the prompt check");

  const large = corpusHarness({ corpusAutoSave: true });
  await large.context.startNewCorpusDraft();
  large.content().value = "x".repeat(64 * 1024);
  assert.equal(large.beforeUnload(), true, "A create request too large to keep alive must prompt");
  assert.equal(large.requests.length, 1);
  assert.equal(large.requests[0].keepalive, false, "Bodies over 64 KiB are not sent with keepalive");
}

async function checkEditSwitchErrors() {
  const errors = [];
  const error = new Error("unexpected dirty check error");
  const context = vm.createContext({
    activeDictionary: () => ({ settings: { partialEditPageSwitchAction: "prompt" } }),
    dictionarySettings: (dictionary) => dictionary.settings,
    partialEditForm: () => ({}),
    partialEntryFormIsDirty: () => { throw error; },
    console: { error: (value) => errors.push(value) },
    t: (key) => key,
    appEditSwitchPrompt: async () => "cancel",
  });
  vm.runInContext(switchFunction, context);
  assert.equal(await context.closePendingEditsForPageSwitch(), false);
  assert.equal(errors[0], error, "Unexpected errors must be logged while blocking navigation");
  errors.length = 0;
  context.partialEntryFormIsDirty = () => true;
  assert.equal(await context.closePendingEditsForPageSwitch(), false);
  assert.equal(errors.length, 0, "Normal cancellation is not an error");
}

async function checkFullEditCancel() {
  const run = async ({ dirty, action, saved = true }) => {
    const calls = [];
    let focused = "";
    const context = vm.createContext({
      editorMode: "edit",
      document: { activeElement: { focus: () => { focused = "field"; } } },
      elements: { editEntryButton: { focus: () => { focused = "edit button"; } } },
      fullEntryFormIsDirty: () => dirty,
      appEditSwitchPrompt: async () => {
        calls.push("prompt");
        return action;
      },
      cancelEntryEdit: () => {
        calls.push("discard");
        context.editorMode = "display";
      },
      saveEntry: async () => {
        calls.push("save");
        if (saved) {
          context.editorMode = "display";
        }
        return saved;
      },
      t: (key) => key,
    });
    vm.runInContext(fullEditCancelFunction, context);
    await context.requestFullEditCancel();
    return { calls, focused, editorMode: context.editorMode };
  };

  assert.deepEqual(
    await run({ dirty: false }),
    { calls: ["discard"], focused: "edit button", editorMode: "display" },
    "A clean edit closes without asking",
  );
  assert.deepEqual(
    await run({ dirty: true, action: "cancel" }),
    { calls: ["prompt"], focused: "field", editorMode: "edit" },
    "Cancelling the prompt keeps the edit and the focus",
  );
  assert.deepEqual(
    await run({ dirty: true, action: "discard" }),
    { calls: ["prompt", "discard"], focused: "edit button", editorMode: "display" },
    "Discarding closes the edit",
  );
  assert.deepEqual(
    await run({ dirty: true, action: "save" }),
    { calls: ["prompt", "save"], focused: "edit button", editorMode: "display" },
    "Saving closes the edit",
  );
  assert.deepEqual(
    await run({ dirty: true, action: "save", saved: false }),
    { calls: ["prompt", "save"], focused: "field", editorMode: "edit" },
    "A failed save keeps the edit open and never discards it",
  );
}

async function main() {
  await checkDocsSaves();
  await checkCorpusSaves();
  await checkExitHandling();
  await checkEditSwitchErrors();
  await checkFullEditCancel();
  console.log("Editor save and navigation checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
