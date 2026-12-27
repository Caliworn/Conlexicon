import { detail as makeDetail } from "./app-test-fixtures.mts";
import { corrupt, required as expectValue } from "./test-assertions.mts";
import type { EntryDetail, EntryUpdate, ExampleWrite } from "../lib/api-contract.mts";
// Drive the real session and serialization with controllable receipts. No DOM,
// server or wall-clock delays are needed to reopen an entry mid-save.
import assert from "node:assert/strict";
import { createEntryDraft, entryEditSnapshot, entrySaveRequirements, type EditFields, type NewEntryDraft } from "../lib/entry-edit-model.mts";
import { openEntryEdit } from "../app/workspace/entry-edit.ts";
import { createEntryWrites, type DictionaryInstance } from "../app/workspace/entry-writes.ts";
import { openQuickEntrySession } from "../app/workspace/quick-entry.ts";

function detail(id = "A") {
  return makeDetail({ lemma: id, id, createdAt: "created", updatedAt: "opened" });
}

function receipt(id = "A", notes = "saved") {
  return {
    entry: { ...detail(id), notes, updatedAt: "committed" },
    summary: { entryCount: 2, rootCount: 1 },
    tagRegistry: [{ tag: "saved", partOfSpeech: false, displayLabel: "", color: "", displayAmbiguous: false }],
  };
}

function checkModel() {
  const draft = createEntryDraft();
  const required = { allowEmptyPronunciation: false, allowEmptyTags: false, allowEmptyDefinitions: false };
  const missing = (section?: keyof EditFields) => entrySaveRequirements(draft, required, section).map((item) => item.field);
  assert.deepEqual(missing(), ["lemma", "pronunciation", "tags", "meaning"]);
  assert.deepEqual(missing("definitions"), ["meaning"]);
  assert.deepEqual(missing("notes"), []);
  draft.definitions = [{ id: "D", meaning: "", note: "", tags: ["first", "second"], examples: [
    { itemId: "linked", content: "old text" }, { content: "new text" },
  ] }];
  assert.deepEqual(missing("basic"), ["lemma", "pronunciation"], "definition tags count towards required tags");
  assert.deepEqual(missing("definitions"), ["meaning"], "examples alone do not satisfy required meaning");
  draft.tags = ["blue", "green"];
  draft.etymology.sources = [{ entryId: "source", text: "old spelling" }, { entryId: "", text: "pending" }];
  draft.morphologyTables = [{ tableId: "table", notes: "", overrides: [
    { rowId: "b", columnId: "c", kind: "form", value: "B" },
    { rowId: "a", columnId: "c", kind: "form", value: "A" },
  ] }];
  const baseline = entryEditSnapshot(draft);
  draft.tags.reverse();
  draft.definitions[0].tags.reverse();
  expectValue(draft.definitions[0].examples)[0].content = "revised elsewhere";
  draft.definitions.push({ id: "blank", meaning: " ", note: "", tags: [] });
  draft.etymology.sources[0].text = "new spelling";
  draft.morphologyTables[0].overrides.reverse();
  assert.equal(entryEditSnapshot(draft), baseline);
  const changes: ((item: typeof draft) => void)[] = [
    (item) => { item.definitions[0].id = "other"; },
    (item) => { expectValue(item.definitions[0].examples)[0].itemId = "other"; },
    (item) => { expectValue(item.definitions[0].examples)[1].content = "edited"; },
    (item) => expectValue(item.definitions[0].examples).reverse(),
    (item) => { item.etymology.sources[1].text = "edited"; },
    (item) => {
      const cell = item.morphologyTables[0].overrides[0];
      assert.equal(cell.kind, "form");
      cell.value = "edited";
    },
  ];
  for (const change of changes) {
    const next = structuredClone(draft);
    change(next);
    assert.notEqual(entryEditSnapshot(next), baseline);
  }
}

type Metadata = Awaited<ReturnType<Parameters<typeof createEntryWrites>[0]["readMetadata"]>>;
type Controls = Parameters<typeof openEntryEdit>[2];
type Choice = Awaited<ReturnType<Controls["prompt"]>>;
type Opening = { section: "full" | "notes" | "definitions"; entry: EntryDetail } | { section: "full"; draft: NewEntryDraft };
interface View {
  reads: number;
  events: (string | [string, ...Array<string | boolean | undefined>])[];
  patch: Partial<EditFields["full"]>;
  onLock?: () => void;
  prompt?: (reason: Parameters<Controls["prompt"]>[0]) => Choice | Promise<Choice>;
  retry?: Controls["confirmRetry"];
}
interface State {
  loaded?: DictionaryInstance;
  active: DictionaryInstance;
  selected: string;
  snapshot: Metadata;
  details: Map<string, EntryDetail>;
  events: [string, string, boolean?][];
  refresh: PromiseWithResolvers<Metadata>;
  readStarted?: PromiseWithResolvers<AbortSignal>;
  settings: ReturnType<Parameters<typeof openEntryEdit>[0]["settings"]>;
}

function workspace() {
  const dictionary = { id: "dict" };
  const data: State = {
    loaded: dictionary, active: dictionary, selected: "A", details: new Map(),
    snapshot: { updatedAt: "opened", summary: { entryCount: 1, rootCount: 1 } },
    events: [], refresh: Promise.withResolvers(), settings: {
      allowEmptyPronunciation: true, allowEmptyTags: true, allowEmptyDefinitions: true,
      partialEditPageSwitchAction: "prompt", fullEditPageSwitchAction: "discard",
    },
  };
  const writes = createEntryWrites({
    loaded: (instance) => data.loaded === instance,
    snapshot: () => data.snapshot,
    readMetadata: (id, signal) => {
      data.readStarted?.resolve(signal);
      return data.refresh.promise;
    },
    merge({ id }, meta) {
      data.events.push(["merge", id]);
      data.snapshot = meta;
      data.details.clear();
    },
    recount(_instance, metadata) { data.snapshot = { ...data.snapshot, ...metadata }; },
    cacheDetail: (id, entry) => data.details.set(entry.id, entry),
    invalidate(id, options) {
      data.events.push(["invalidate", id, options.preserveSelection]);
      data.details.clear();
    },
    resetReads: (id) => data.events.push(["reset", id]),
    resumeReads() {},
  });

  function open(opening: Opening = { section: "full", entry: detail() }) {
    data.selected = "entry" in opening ? opening.entry.id : "";
    const view: View = { reads: 0, events: [], patch: { notes: "changed" } };
    function controls(): Parameters<typeof openEntryEdit>[1] {
      if (opening.section === "notes") {
        return { ...opening, section: "notes", read() { view.reads++; return { notes: expectValue(view.patch.notes) }; } };
      }
      if (opening.section === "definitions") {
        return { ...opening, section: "definitions", read() { view.reads++; return { definitions: expectValue(view.patch.definitions) }; } };
      }
      return { ...opening, section: "full", read() { view.reads++; return { ...edit.initial, ...view.patch }; } };
    }
    const edit = openEntryEdit({
      dictionary: data.active, writes,
      activeDictionary: () => data.active,
      selectedEntryId: () => data.selected,
      settings: () => data.settings,
    }, controls(), {
      lock() {
        view.events.push("lock");
        view.onLock?.();
      },
      unlock: () => view.events.push("unlock"),
      invalid: (missing) => view.events.push(missing[0].field),
      failed: (result) => view.events.push(result.kind),
      finish: (entry, navigating) => view.events.push(["finish", entry?.id, navigating]),
      discard: (navigating) => view.events.push(["discard", navigating]),
      prompt: async (reason) => expectValue(view.prompt)(reason),
      confirmRetry: () => expectValue(view.retry)(),
    });
    return Object.assign(view, { edit });
  }
  return { data, open, writes, dictionary };
}

const calls: (PromiseWithResolvers<Response> & {
  method?: string; body: EntryUpdate; signal?: AbortSignal | null;
})[] = [];
async function nextRequest() {
  await Promise.resolve();
  const request = calls.shift();
  assert.ok(request, "expected a pending entry request");
  return request;
}

async function checkSubmission() {
  const { open, data } = workspace();
  const cached = detail();
  const view = open({ section: "notes", entry: cached });
  const { edit } = view;
  cached.lemma = "updated in cache";
  cached.updatedAt = "later";
  assert.equal(edit.baseUpdatedAt, "opened");
  assert.equal(edit.initial.lemma, "A");
  // A blur handler can call submit synchronously while setting inert.
  let onBlur: ReturnType<typeof edit.submit> | undefined;
  view.onLock = () => { onBlur = edit.submit(); };
  const save = edit.submit();
  assert.equal(onBlur, save);
  assert.equal(edit.submit(), save);
  assert.equal(edit.dirty(), true);
  view.patch.notes = "changed after submit";
  const navigation = edit.leave();
  assert.equal(await edit.leave(), false);
  assert.equal(await edit.leave("escape"), false);
  edit.cancel();
  assert.deepEqual(view.events, ["lock"]);
  assert.equal(view.reads, 1);
  const request = await nextRequest();
  assert.equal(request.method, "PUT");
  assert.deepEqual(request.body, { ...detail(), notes: "changed" });
  request.resolve(Response.json(receipt()));
  assert.equal((await save).kind, "saved");
  assert.equal(await navigation, true);
  assert.equal(edit.saving, false);
  assert.deepEqual(view.events, ["lock", "unlock", ["finish", "A", true]]);
  assert.deepEqual(data.snapshot.tagRegistry, receipt().tagRegistry);
  assert.deepEqual(data.snapshot.summary, receipt().summary);
  assert.deepEqual(data.details.get("A"), receipt().entry);
  assert.equal((await edit.submit()).kind, "superseded");
}

function quickSession({ data, dictionary, writes }: ReturnType<typeof workspace>) {
  const fields = { lemma: " first ", pronunciation: " a ", tags: "", definitions: [
    { meaning: "  ", tags: "，" }, { meaning: " word ", tags: "blue,green、blue" }, { meaning: "", tags: "red" },
  ] };
  const session = openQuickEntrySession({
    dictionary, writes, activeDictionary: () => data.active, settings: () => data.settings,
  }, () => fields);
  return { fields, session };
}

async function checkQuickEntry() {
  const context = workspace();
  const { data } = context;
  const { fields, session } = quickSession(context);
  data.settings.allowEmptyTags = false;
  fields.lemma = "  ";
  assert.deepEqual(session.submit(), { kind: "invalid", missing: [{ field: "lemma", key: "requiredEntry" }] });
  assert.equal(session.saving, false);
  fields.lemma = " first ";
  const draft = session.draft();
  assert.deepEqual(draft, createEntryDraft({ lemma: "first", pronunciation: "a", definitions: [
    { meaning: "word", tags: ["blue", "green"], note: "" }, { meaning: "", tags: ["red"], note: "" },
  ] }));

  const pending = session.submit();
  assert.equal(pending.kind, "started");
  fields.lemma = "second";
  fields.definitions[1].meaning = "new";
  assert.equal(session.saving, true);
  assert.equal(session.submit().kind, "blocked");
  assert.equal(session.draft().lemma, "second");
  const request = await nextRequest();
  assert.equal(request.method, "POST");
  assert.ok(request.signal instanceof AbortSignal);
  assert.equal(request.body.lemma, "first");
  assert.deepEqual(request.body.definitions, draft.definitions);
  assert.ok(request.body.createdAt);
  assert.equal(request.body.createdAt, request.body.updatedAt);
  request.resolve(Response.json(receipt("first")));
  assert.deepEqual(await pending.result, { kind: "saved", entry: receipt("first").entry });
  assert.equal(session.saving, false);
  assert.deepEqual(data.details.get("first"), receipt("first").entry);

  const lost = session.submit();
  assert.equal(lost.kind, "started");
  const second = await nextRequest();
  assert.equal(second.body.lemma, "second");
  second.reject(new DOMException("Timed out", "TimeoutError"));
  assert.equal((await lost.result).kind, "unconfirmed");
  assert.equal(session.submit().kind, "confirm");
  assert.deepEqual(data.events.slice(-2), [["invalidate", "dict", true], ["reset", "dict"]]);
  const refused = session.submit(true);
  assert.equal(refused.kind, "started");
  (await nextRequest()).resolve(Response.json({}, { status: 400 }));
  assert.equal((await refused.result).kind, "rejected");
  assert.equal(session.unconfirmed, true);
  assert.equal(session.submit().kind, "confirm");
  fields.lemma = "third";
  const retry = session.submit(true);
  assert.equal(retry.kind, "started");
  const third = await nextRequest();
  assert.equal(third.body.lemma, "third");
  third.resolve(Response.json(receipt("third")));
  assert.equal((await retry.result).kind, "saved");
  assert.equal(session.unconfirmed, false);
}

async function checkQuickEntryOwnership() {
  for (const reimport of [false, true]) {
    const context = workspace();
    const { session } = quickSession(context);
    const { data, dictionary } = context;
    const pending = session.submit();
    assert.equal(pending.kind, "started");
    const request = await nextRequest();
    if (reimport) data.active = data.loaded = { id: dictionary.id };
    else data.active = { id: "another" };
    request.resolve(Response.json(receipt("earlier")));
    assert.equal((await pending.result).kind, "superseded");
    assert.equal(session.active, false);
    assert.equal(session.submit().kind, "blocked");
    assert.equal(data.details.has("earlier"), !reimport, "only the original instance can take the receipt");
  }

  // A concurrent edit can force a metadata read after creation. Its
  // completion must still belong to this opening and dictionary.
  const context = workspace();
  const { data, dictionary, writes } = context;
  const { session } = quickSession(context);
  const pending = session.submit();
  assert.equal(pending.kind, "started");
  const request = await nextRequest();
  await writes.begin(dictionary)(receipt("other"));
  data.refresh = Promise.withResolvers();
  data.readStarted = Promise.withResolvers();
  request.resolve(Response.json(receipt("earlier")));
  assert.equal(await Promise.race([data.readStarted.promise, pending.result]), request.signal,
    "the refresh shares the write deadline");
  assert.equal(session.submit().kind, "blocked");
  data.active = data.loaded = { id: dictionary.id };
  const before = data.snapshot;
  data.refresh.resolve({ ...receipt("earlier"), updatedAt: "older" });
  assert.equal((await pending.result).kind, "superseded");
  assert.equal(data.snapshot, before);
}

async function checkReplacement() {
  for (const change of ["reopen A", "select B", "switch dictionary", "reimport", "delete"]) {
    const { open, data, dictionary } = workspace();
    const first = open();
    const save = first.edit.submit();
    const leave = first.edit.leave();
    const old = await nextRequest();
    first.edit.close();
    if (change === "reimport") data.active = data.loaded = { id: dictionary.id };
    if (change === "delete") data.loaded = undefined;
    if (change === "delete" || change === "switch dictionary") data.active = { id: "another" };
    const next = open({ section: "full", entry: detail(change === "select B" ? "B" : "A") });
    next.patch.notes = "new draft";
    const following = next.edit.submit();
    const newRequest = await nextRequest();
    old.resolve(Response.json(receipt()));
    assert.equal((await save).kind, "superseded", change);
    assert.equal(await leave, false, change);
    assert.deepEqual(first.events, ["lock", "unlock"], change);
    assert.equal(next.edit.saving, true, change);
    assert.deepEqual(next.events, ["lock"], change);
    assert.equal(next.patch.notes, "new draft", change);
    if (change === "reimport" || change === "delete") {
      assert.deepEqual(data.events, [], change);
    } else {
      assert.deepEqual(data.events, [["merge", "dict"], ["reset", "dict"]], change);
      assert.deepEqual(data.details.get("A"), receipt().entry, change);
    }
    newRequest.resolve(Response.json({ error: { code: "invalid_entry_payload" } }, { status: 400 }));
    assert.equal((await following).kind, "rejected");
    assert.deepEqual(next.events, ["lock", "unlock", "rejected"]);
    assert.equal(next.edit.dirty(), true);
  }
}

async function checkConcurrentWrites() {
  const { writes, data, dictionary } = workspace();
  const late = writes.begin(dictionary);
  const source = writes.begin(dictionary);
  const ownerEntry = detail("owner");
  await source({ ...receipt(), ownerEntry });
  assert.deepEqual(data.details.get("owner"), ownerEntry);
  assert.deepEqual(data.details.get("A"), receipt().entry);
  data.refresh = Promise.withResolvers();
  const stale = late(receipt("A", "stale"));
  assert.equal(data.details.size, 0, "ambiguous details are re-read on demand");
  const fresh = { summary: { entryCount: 3, rootCount: 1 }, tagRegistry: [], updatedAt: "fresh" };
  data.refresh.resolve(fresh);
  await stale;
  assert.deepEqual(data.snapshot, fresh);

  // Two overlapping refreshes can start from the very same snapshot.
  // Only the second read is guaranteed to include the third commit.
  for (const newerFirst of [false, true]) {
    const second = writes.begin(dictionary);
    const third = writes.begin(dictionary);
    await writes.begin(dictionary)(receipt("first"));
    const earlierRead = Promise.withResolvers<Metadata>();
    data.refresh = earlierRead;
    const earlier = second(receipt("second"));
    const latestRead = Promise.withResolvers<Metadata>();
    data.refresh = latestRead;
    const latest = third(receipt("third"));
    const order = [[earlierRead, earlier, receipt().summary] as const, [latestRead, latest, fresh.summary] as const];
    for (const [read, saved, summary] of newerFirst ? order.reverse() : order) {
      read.resolve({ ...fresh, summary });
      await saved;
    }
    assert.deepEqual(data.snapshot.summary, fresh.summary, "the last read must include all three writes");
  }

  const first = writes.begin(dictionary);
  await writes.begin(dictionary)(receipt("A", "recent"));
  data.refresh = Promise.withResolvers();
  const refreshing = first(receipt("A", "old"));
  const newer = receipt("A", "newest");
  await writes.begin(dictionary)(newer);
  data.refresh.resolve(fresh);
  await refreshing;
  assert.deepEqual(data.details.get("A"), newer.entry, "a late metadata read must not invalidate a newer save");
  assert.deepEqual(data.snapshot.summary, newer.summary);

  const pending = writes.begin(dictionary);
  await writes.begin(dictionary)(receipt("A", "other"));
  data.refresh = Promise.withResolvers();
  const oldRefresh = pending(receipt("A", "late"));
  data.loaded = { id: dictionary.id };
  const eventCount = data.events.length;
  data.refresh.resolve(fresh);
  await oldRefresh;
  assert.equal(data.events.length, eventCount, "a refresh finishing after an import cannot touch the new instance");
}

async function checkDamagedReplies() {
  const damage: ((saved: ReturnType<typeof receipt>) => void)[] = [
    (saved) => { saved.entry.id = "B"; },
    (saved) => { saved.entry.updatedAt = ""; },
    (saved) => { assert.ok(Reflect.deleteProperty(saved.entry, "etymology")); },
    (saved) => { saved.summary.rootCount = -1; },
    (saved) => { corrupt(saved.tagRegistry[0], "displayLabel", null); },
    (saved) => { Object.assign(saved, { ownerEntry: detail("B") }); },
  ];
  for (const change of damage) {
    const { open, data } = workspace();
    const view = open();
    const pending = view.edit.submit();
    const navigation = view.edit.leave();
    const result = receipt();
    change(result);
    (await nextRequest()).resolve(Response.json(result));
    assert.equal((await pending).kind, "unconfirmed");
    assert.equal(await navigation, false);
    assert.deepEqual(view.events, ["lock", "unlock", "unconfirmed"]);
    assert.equal(view.edit.dirty(), true);
    assert.equal(data.details.size, 0);
  }
}

async function checkUnknown() {
  const { open, data } = workspace();
  const view = open({ section: "full", draft: { lemma: "prefilled" } });
  view.patch = {};
  const { edit } = view;
  assert.equal(edit.baseUpdatedAt, undefined);
  assert.equal(edit.dirty(), true);
  const save = edit.submit();
  const request = await nextRequest();
  assert.equal(request.method, "POST");
  assert.equal(Object.hasOwn(request.body, "id"), false, "new IDs are assigned by the server");
  const navigation = edit.leave();
  request.resolve(Response.json({}));
  assert.equal((await save).kind, "unconfirmed");
  assert.equal(await navigation, false);
  assert.equal(edit.unconfirmed, true);
  assert.deepEqual(view.events, ["lock", "unlock", "unconfirmed"]);
  assert.deepEqual(data.events, [["invalidate", "dict", true], ["reset", "dict"]]);

  const retry = Promise.withResolvers<boolean>();
  view.retry = () => retry.promise;
  const again = edit.submit();
  assert.equal((await edit.submit()).kind, "cancelled");
  assert.equal(await edit.leave(), false);
  retry.resolve(false);
  assert.equal((await again).kind, "cancelled");
  view.prompt = () => "save";
  const leave = edit.leave();
  await new Promise((resolve) => setImmediate(resolve));
  (await nextRequest()).resolve(Response.json({ error: { code: "invalid_entry_payload" } }, { status: 400 }));
  assert.equal(await leave, false);
  assert.equal(edit.unconfirmed, true, "a refused retry did not settle the earlier creation");
  view.prompt = () => "discard";
  assert.equal(await edit.leave(), true);
  assert.deepEqual(data.events.at(-2), ["invalidate", "dict", false]);
}

async function checkRefusals() {
  // Reading the row back can fail after COMMIT, so only a 4xx permits a
  // second creation without asking.
  for (const [status, kind] of [[400, "rejected"], [409, "rejected"], [500, "unconfirmed"], [503, "unconfirmed"]] as const) {
    const { open } = workspace();
    const view = open({ section: "full", draft: { lemma: "new" } });
    let asked = 0;
    view.retry = async () => { asked++; return false; };
    const save = view.edit.submit();
    (await nextRequest()).resolve(Response.json({}, { status }));
    assert.equal((await save).kind, kind, String(status));
    const again = view.edit.submit();
    if (kind === "rejected") (await nextRequest()).resolve(Response.json(receipt("new")));
    assert.equal((await again).kind, kind === "rejected" ? "saved" : "cancelled", String(status));
    assert.equal(asked, kind === "rejected" ? 0 : 1, String(status));
  }
}

async function checkExampleRetries() {
  const definitions = <T extends ExampleWrite>(...examples: T[]) => [{ id: "D", meaning: "m", note: "", tags: [], examples }];
  const linked = { itemId: "old", content: "linked" };
  const added = { content: "written here" };
  for (const section of ["full", "definitions"] as const) {
    const { open } = workspace();
    const entry = { ...detail(), definitions: definitions(linked) };
    const view = open({ section, entry });
    let asked = 0;
    let answer = false;
    view.retry = async () => { asked++; return answer; };
    const submit = async (examples: ExampleWrite[], status: number) => {
      view.patch = { definitions: definitions(...examples) };
      const save = view.edit.submit();
      await new Promise(setImmediate);
      const request = calls.shift();
      request?.resolve(Response.json(status === 200 ? receipt() : {}, { status }));
      return { kind: (await save).kind, sent: Boolean(request) };
    };
    // No new example was sent, so nothing can exist twice yet.
    assert.deepEqual(await submit([], 500), { kind: "unconfirmed", sent: true });
    assert.equal(view.edit.retryRisk, null);
    assert.deepEqual(await submit([linked, added], 500), { kind: "unconfirmed", sent: true });
    assert.equal(view.edit.retryRisk, "examples");
    assert.deepEqual(await submit([linked, added], 200), { kind: "cancelled", sent: false });
    answer = true;
    assert.deepEqual(await submit([linked, added], 400), { kind: "rejected", sent: true });
    assert.equal(asked, 2, "a refused retry did not settle the earlier save");
    // Linking the stored item instead leaves nothing to create.
    assert.deepEqual(await submit([linked, { itemId: "stored", content: "written here" }], 200), { kind: "saved", sent: true });
    assert.equal(asked, 2);
  }
}

async function checkDecisions() {
  const { open } = workspace();
  const clean = open();
  clean.patch = {};
  assert.equal((await clean.edit.submit()).kind, "unchanged");
  assert.deepEqual(clean.events, [["finish", undefined, false]]);
  const invalid = open({ section: "full", draft: {} });
  assert.equal((await invalid.edit.submit()).kind, "invalid");
  assert.deepEqual(invalid.events, ["lemma"]);

  const dialog = Promise.withResolvers<Choice>();
  invalid.prompt = () => dialog.promise;
  const escape = invalid.edit.leave("escape");
  assert.equal(await invalid.edit.leave(), false);
  invalid.edit.close();
  dialog.resolve("discard");
  assert.equal(await escape, false);
  assert.deepEqual(invalid.events, ["lemma"], "late dialog must not close a replacement form");
}

async function main() {
  const fetch = globalThis.fetch;
  globalThis.fetch = (_url, { method, body, signal } = {}) => {
    assert.ok(typeof body === "string");
    const request = Promise.withResolvers<Response>();
    calls.push({ ...request, method, body: JSON.parse(body), signal });
    return request.promise;
  };
  try {
    checkModel();
    await checkSubmission();
    await checkQuickEntry();
    await checkQuickEntryOwnership();
    await checkReplacement();
    await checkConcurrentWrites();
    await checkDamagedReplies();
    await checkUnknown();
    await checkRefusals();
    await checkExampleRetries();
    await checkDecisions();
    assert.equal(calls.length, 0, "unexpected extra save");
  } finally {
    globalThis.fetch = fetch;
  }
  console.log("Entry editing, write ownership and navigation checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
