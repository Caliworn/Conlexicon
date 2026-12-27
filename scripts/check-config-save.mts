import { createConfigBindings } from "../app/workspace/config-bindings.ts";
import { workspace } from "./app-test-fixtures.mts";
import type { DictionaryWorkspace } from "../lib/api-contract.mts";
// Configuration saves use a synchronous snapshot and an asynchronous
// result. Drive reentry, replacement and prompt decisions without a DOM.
import test from "node:test";
import assert from "node:assert/strict";
import { createConfigSave } from "../app/workspace/config-save.ts";

interface View {
  target: { id: string } | "";
  value: string;
  saved: string;
  events: (string | [string, string | boolean])[];
  request: PromiseWithResolvers<{ id: string; updatedAt: string; value: string }>;
  answer: PromiseWithResolvers<"save" | "discard">;
  refresh?: PromiseWithResolvers<void>;
  signal?: AbortSignal;
  onLock?: () => void;
}

function setup() {
  const view: View = {
    target: { id: "dict" }, value: "draft", saved: "before", events: [],
    request: Promise.withResolvers(), answer: Promise.withResolvers(),
  };
  const form = createConfigSave({
    target: () => view.target,
    dirty: () => view.value !== view.saved,
    prepare(signal, force) {
      view.events.push("prepare");
      if (!view.value) return "invalid";
      if (!force && view.value === view.saved) return "unchanged";
      const text = view.value;
      return { send() {
        view.events.push(["send", text]);
        view.signal = signal;
        return view.request.promise;
      } };
    },
    apply(saved, signal) {
      assert.equal(signal, view.signal);
      view.saved = saved.value;
      view.events.push("apply");
      return view.refresh?.promise;
    },
    async recover() { view.events.push("recover"); },
    async prompt(actions) {
      view.events.push("prompt");
      return actions[await view.answer.promise]();
    },
    lock(activity) {
      view.events.push(["lock", activity]);
      view.onLock?.();
    },
    unlock: (restore) => view.events.push(["unlock", restore]),
    failed: (error, uncertain) => view.events.push(["failed", uncertain]),
    refreshFailed: () => view.events.push("refreshFailed"),
    unchanged: () => view.events.push("unchanged"),
    saved: () => view.events.push("saved"),
  });
  return { view, form };
}

test("the pending result precedes a synchronous blur and belongs to one destination", async () => {
  const { view, form } = setup();
  let blur: ReturnType<typeof form.submit> | undefined;
  view.onLock = () => {
    view.value = "changed by blur";
    blur = form.submit();
  };
  const submitted = form.submit();
  assert.equal(blur, submitted);
  assert.equal(form.saving, true);
  assert.equal(form.submit(), submitted);
  const leaving = form.leave();
  assert.equal(await form.leave(), false);
  assert.equal(await form.runBatch(async () => true), false);
  assert.ok(view.signal instanceof AbortSignal);
  view.request.resolve({ id: "dict", updatedAt: "saved", value: "draft" });
  assert.equal(await submitted, true);
  assert.equal(await leaving, true);
  assert.equal(form.saving, false);
  assert.deepEqual(view.events, ["prepare", ["lock", "save"], ["send", "draft"], "apply", "saved", ["unlock", false]]);
});

test("invalid and unchanged forms settle without locking or sending", async () => {
  const { view, form } = setup();
  view.value = "";
  assert.equal(await form.submit(), false);
  view.value = view.saved;
  assert.equal(await form.submit(), true);
  assert.deepEqual(view.events, ["prepare", "prepare", "unchanged"]);
});

for (const stage of ["prompt", "write"]) {
  test("replacement with the same ID while awaiting a " + stage + " blocks the old transition", async () => {
    const { view, form } = setup();
    if (stage === "write") {
      form.submit();
      await Promise.resolve();
    }
    const leaving = form.leave();
    assert.equal(await form.leave(), false);
    assert.ok(view.target);
    view.target = { id: view.target.id };
    view.answer.resolve("save");
    view.request.resolve({ id: "dict", updatedAt: "saved", value: "obsolete" });
    assert.equal(await leaving, false);
    assert.equal(view.saved, "before");
    if (stage === "prompt") assert.deepEqual(view.events, ["prompt"]);
  });
}

test("a timeout remains uncertain across refusal and is resolved by reading before discard", async () => {
  const { view, form } = setup();
  const attempt = form.submit();
  view.request.reject(new DOMException("Timed out", "TimeoutError"));
  assert.equal(await attempt, false);
  view.value = view.saved;
  assert.equal(form.dirty(), true);
  view.request = Promise.withResolvers();
  const retry = form.submit();
  view.request.reject(Object.assign(new Error("Refused"), { status: 400 }));
  assert.equal(await retry, false);
  assert.equal(form.unconfirmed, true);
  const leaving = form.leave();
  view.answer.resolve("discard");
  assert.equal(await leaving, true);
  assert.equal(form.unconfirmed, false);
  assert.deepEqual(view.events.slice(-4), ["prompt", ["lock", "recover"], "recover", ["unlock", false]]);
});

test("a confirmed profile is not retried when its refresh fails", async () => {
  const { view, form } = setup();
  view.target = "";
  view.refresh = Promise.withResolvers();
  const submitted = form.submit();
  view.request.resolve({ id: "dict", updatedAt: "saved", value: view.value });
  await Promise.resolve();
  const leaving = form.leave();
  view.refresh.reject(new Error("index unavailable"));
  assert.equal(await submitted, false);
  assert.equal(await leaving, false);
  assert.equal(form.dirty(), false);
  assert.deepEqual(view.events.slice(-3), ["apply", "refreshFailed", ["unlock", true]]);
});

test("configuration bindings keep a pending leave and an equivalent new dictionary separate", async () => {
  const receipt = Promise.withResolvers<DictionaryWorkspace>();
  const snapshot = workspace({ id: "dict", updatedAt: "same" });
  let active = true;
  let locked = false;
  let owner = { id: "dict" };
  let accepted: DictionaryWorkspace | null = null;
  let sends = 0;
  let lastMessage: string | undefined;
  const { bindModuleForm } = createConfigBindings({
    instance: () => owner,
    notify: key => { lastMessage = key; },
    moduleSaved: (instance, saved) => { assert.equal(owner, instance); assert.equal(saved, snapshot); return snapshot; },
    confirm: () => assert.fail("a pending save needs no further decision"),
    failed: () => assert.fail("a replacement is not a refusal"),
  });
  const session = bindModuleForm({
    lock() { locked = true; }, unlock() { locked = false; },
    active: () => active, blocked: () => locked,
  }, {
    module: "settings", promptKey: "settings",
    dirty: () => !accepted,
    fill: value => { accepted = value; },
    prepare() { return { send() { sends++; return receipt.promise; } }; },
  });
  session.submitForm();
  session.submitForm();
  const leaving = session.leave();
  assert.ok(locked);
  assert.ok(session.protectExit());
  assert.equal(await session.leave(), false);
  assert.equal(sends, 1);
  owner = { ...owner };
  receipt.resolve(snapshot);
  assert.equal(await leaving, false);
  assert.equal(accepted, null);
  assert.equal(lastMessage, undefined);
  assert.equal(locked, false);
  assert.equal(session.protectExit(), true);
  active = false;
  assert.equal(session.protectExit(), false);
  active = true;
  assert.equal(await session.submit(), true);
  assert.equal(sends, 2);
  assert.equal(accepted, await receipt.promise);
  assert.equal(lastMessage, "dictionarySaved");
});

for (const stage of ["prompt", "write", "refused", "refresh"]) {
  test("retiring a form during " + stage + " releases no destination or UI effect", async () => {
    const { view, form } = setup();
    if (stage === "refresh") view.refresh = Promise.withResolvers();
    const submitted = stage === "prompt" ? null : form.submit();
    const leaving = form.leave();
    await Promise.resolve();
    if (stage === "refresh") {
      view.request.resolve({ id: "dict", updatedAt: "saved", value: "draft" });
      await Promise.resolve();
      assert.equal(view.saved, "draft");
    }
    const before = [...view.events];
    form.dispose();
    if (stage === "refused") view.request.reject(new Error("no reply"));
    else view.request.resolve({ id: "dict", updatedAt: "saved", value: "draft" });
    view.answer.resolve("save");
    view.refresh?.resolve();
    if (submitted) assert.equal(await submitted, false);
    assert.equal(await leaving, false);
    assert.equal(form.saving, false);
    assert.equal(await form.submit(), false);
    assert.equal(await form.leave(), false);
    assert.equal(await form.revert(), false);
    assert.equal(await form.runBatch(async () => true), false);
    assert.deepEqual(view.events, before);
    if (view.signal) assert.equal(view.signal.aborted, false, "retiring a form does not cancel its write");
  });
}

test("an inert ancestor can block submissions but never suppress a configuration draft", async () => {
  const owner = { id: "A" };
  let edited = true;
  let active = true;
  let writes = 0;
  let prompts = 0;
  let accept = false;
  const bindings = createConfigBindings({
    instance: () => owner,
    async confirm(message, actions) {
      assert.equal(message, "leave");
      prompts++;
      return accept && actions.save();
    },
    notify() {},
    failed(error) { throw error; },
    moduleSaved(target, saved) {
      assert.equal(target, owner);
      assert.ok("settings" in saved);
      return workspace(saved);
    },
  });
  const session = bindings.bindModuleForm({
    active: () => active, blocked: () => true, lock() {}, unlock() {},
  }, {
    promptKey: "leave",
    module: "settings",
    dirty: () => edited,
    prepare: () => ({ send: async () => {
      writes++;
      return workspace({ id: owner.id, updatedAt: "saved", settings: { searchHighlight: false } });
    } }),
    fill(saved) { assert.equal(saved.settings.searchHighlight, false); edited = false; },
  });
  session.submitForm();
  await Promise.resolve();
  assert.equal(writes, 0);
  assert.equal(session.protectExit(), true);
  assert.equal(await session.leave(), false);
  assert.equal(prompts, 1);
  assert.equal(session.dirty(), true);
  active = false;
  assert.equal(session.protectExit(), false);
  active = accept = true;
  assert.equal(await session.leave(), true);
  assert.equal(prompts, 2);
  assert.equal(writes, 1);
  assert.equal(session.dirty(), false);
});
