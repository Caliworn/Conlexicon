const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Run the editor save and navigation functions from app.js in a VM with
// stubbed browser globals.
// Reordering app.js or adding functions inside those ranges makes this check
// fail loudly; update the boundaries (or the stubs) rather than the behaviour.
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const docsFunctions = app.slice(app.indexOf("function ensureDocsDraft("), app.indexOf("function createCorpusViewState("));
const corpusFunctions = app.slice(app.indexOf("function corpusTextOf("), app.indexOf("function corpusLinkSummary("));
const exitFunctions = app.slice(app.indexOf("function hasUnsavedChangesOnExit("), app.indexOf("function escapeHtml("));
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

function corpusHarness(corpusAutoSave = false) {
  const dictionary = { id: "one", settings: { corpusAutoSave } };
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
    docsFormIsDirty: () => false,
    quickEntryHasDraft: () => false,
    morphologyTemplatesAreDirty: () => false,
    confirmUnsavedChanges: (_, { discard }) => { discard(); return true; },
    showToast() {},
    showApiErrorToast: (error) => errors.push(error),
    clearTimeout() {},
    t: (key) => key,
    Blob,
  });
  vm.runInContext("let corpusDraftState = null; let corpusSaveTimer = null; let corpusSavePromise = null; let corpusListState = null; let corpusGroupRenameInFlight = false;", context);
  vm.runInContext(corpusFunctions + exitFunctions, context);
  context.renderCorpusContentHtml = (content) => content;
  context.refreshCorpusDraftRow = () => {};
  const draft = () => vm.runInContext("corpusDraftState", context);
  const content = () => form.querySelector('[data-field="content"]');
  return {
    context, dictionary, draft, requests, errors, view, content,
    form: () => form,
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

  const automatic = corpusHarness(true);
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
  await checkEditSwitchErrors();
  await checkFullEditCancel();
  console.log("Editor save and navigation checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
