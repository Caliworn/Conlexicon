// Drive the real session and serialization with controllable receipts. No DOM,
// server or wall-clock delays are needed to reopen an entry mid-save.
const assert = require("node:assert/strict");
const { createEntryDraft, entryEditSnapshot, entrySaveRequirements } = require("../lib/entry-edit-model.mts");
const { openEntryEdit } = require("../app/workspace/entry-edit.ts");
const { createEntryWrites } = require("../app/workspace/entry-writes.ts");

function detail(id = "A") {
  return { ...createEntryDraft({ lemma: id }), id, createdAt: "created", updatedAt: "opened" };
}

function receipt(id = "A", notes = "saved") {
  return {
    entry: { ...detail(id), notes, updatedAt: "committed" },
    summary: { entryCount: 2, rootCount: 1 },
    tagRegistry: [{ tag: "saved" }],
  };
}

function checkModel() {
  const draft = createEntryDraft();
  const required = { allowEmptyPronunciation: false, allowEmptyTags: false, allowEmptyDefinitions: false };
  const missing = (section) => entrySaveRequirements(draft, required, section).map((item) => item.field);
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
  draft.definitions[0].examples[0].content = "revised elsewhere";
  draft.definitions.push({ id: "blank", meaning: " ", note: "", tags: [] });
  draft.etymology.sources[0].text = "new spelling";
  draft.morphologyTables[0].overrides.reverse();
  assert.equal(entryEditSnapshot(draft), baseline);
  for (const change of [
    (item) => { item.definitions[0].id = "other"; },
    (item) => { item.definitions[0].examples[0].itemId = "other"; },
    (item) => { item.definitions[0].examples[1].content = "edited"; },
    (item) => item.definitions[0].examples.reverse(),
    (item) => { item.etymology.sources[1].text = "edited"; },
    (item) => { item.morphologyTables[0].overrides[0].value = "edited"; },
  ]) {
    const next = structuredClone(draft);
    change(next);
    assert.notEqual(entryEditSnapshot(next), baseline);
  }
}

function workspace() {
  const dictionary = { id: "dict" };
  const data = {
    loaded: dictionary, active: dictionary, selected: "A", snapshot: {}, details: new Map(),
    events: [], settings: {
      allowEmptyPronunciation: true, allowEmptyTags: true, allowEmptyDefinitions: true,
      partialEditPageSwitchAction: "prompt", fullEditPageSwitchAction: "discard",
    },
  };
  const writes = createEntryWrites({
    instance: (id) => data.loaded?.id === id ? data.loaded : undefined,
    snapshot: () => data.snapshot,
    readMetadata: () => data.refresh.promise,
    merge(id, meta) {
      data.events.push(["merge", id]);
      data.snapshot = meta;
      data.details.clear();
    },
    cacheDetail: (id, entry) => data.details.set(entry.id, entry),
    invalidate(id, options) {
      data.events.push(["invalidate", id, options.preserveSelection]);
      data.details.clear();
    },
    resetReads: (id) => data.events.push(["reset", id]),
  });

  function open(opening = { section: "full", entry: detail() }) {
    data.selected = opening.entry?.id ?? "";
    const view = { reads: 0, events: [], patch: { notes: "changed" } };
    view.edit = openEntryEdit({
      dictionary: data.active, writes,
      activeDictionary: () => data.active,
      selectedEntryId: () => data.selected,
      settings: () => data.settings,
    }, {
      ...opening,
      read() {
        view.reads++;
        return opening.section === "full" ? { ...view.edit.initial, ...view.patch } : view.patch;
      },
    }, {
      lock() {
        view.events.push("lock");
        view.onLock?.();
      },
      unlock: () => view.events.push("unlock"),
      invalid: (missing) => view.events.push(missing[0].field),
      failed: (result) => view.events.push(result.kind),
      finish: (entry, navigating) => view.events.push(["finish", entry?.id, navigating]),
      discard: (navigating) => view.events.push(["discard", navigating]),
      prompt: (reason) => view.prompt(reason),
      confirmCreationRetry: () => view.retry(),
    });
    return view;
  }
  return { data, open, writes, dictionary };
}

const calls = [];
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
  let onBlur;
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
    const earlierRead = Promise.withResolvers();
    data.refresh = earlierRead;
    const earlier = second(receipt("second"));
    const latestRead = Promise.withResolvers();
    data.refresh = latestRead;
    const latest = third(receipt("third"));
    const order = [[earlierRead, earlier, receipt().summary], [latestRead, latest, fresh.summary]];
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

  const retry = Promise.withResolvers();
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

async function checkDecisions() {
  const { open } = workspace();
  const clean = open();
  clean.patch = {};
  assert.equal((await clean.edit.submit()).kind, "unchanged");
  assert.deepEqual(clean.events, [["finish", undefined, false]]);
  const invalid = open({ section: "full", draft: {} });
  assert.equal((await invalid.edit.submit()).kind, "invalid");
  assert.deepEqual(invalid.events, ["lemma"]);

  const dialog = Promise.withResolvers();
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
  globalThis.fetch = (url, { method, body }) => {
    const request = Promise.withResolvers();
    calls.push({ method, body: JSON.parse(body), resolve: request.resolve });
    return request.promise;
  };
  try {
    checkModel();
    await checkSubmission();
    await checkReplacement();
    await checkConcurrentWrites();
    await checkUnknown();
    await checkDecisions();
    assert.equal(calls.length, 0, "unexpected extra save");
  } finally {
    globalThis.fetch = fetch;
  }
  console.log("Entry editing, write ownership and navigation checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
