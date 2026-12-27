#!/usr/bin/env node
import { element } from "./app-test-fixtures.mts";
// The overlay stack decides keys by its top layer only: shortcut rules, Escape and the Tab cycle.
import assert from "node:assert/strict";

// The module reads document only when a key arrives, so the stub can go in after loading it.
const documentStub: { activeElement: object | null } = { activeElement: null };
Object.assign(globalThis, { document: documentStub });
import { appOverlays } from "../app/core/overlays.ts";

function keyEvent(key: string, init: KeyboardEventInit = {}) {
  const event = {
    key,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    prevented: false,
    stopped: false,
    stoppedImmediately: false,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stoppedImmediately = true; },
    ...init,
  };
  return event as typeof event & KeyboardEvent;
}

function focusable(name: string) {
  const node = {
    name,
    disabled: false,
    getClientRects: () => [{}],
    focus() { documentStub.activeElement = node; },
  };
  return node;
}

function container(items: object[]) {
  return element(Object.assign(new EventTarget(), {
    querySelectorAll: () => items,
    contains: (node: object) => items.includes(node),
  }));
}

// Without a layer every shortcut runs and no key is taken.
assert.equal(appOverlays.top(), null);
assert.equal(appOverlays.handleKeydown(keyEvent("Escape")), false);
assert.equal(appOverlays.blocksShortcut("pageSave", keyEvent("s")), false);

// Only the top layer's rules apply; an omitted kind runs.
{
  const lower = appOverlays.open({ element: container([]), shortcuts: { newEntry: "swallow", app: "pass" } });
  const upper = appOverlays.open({ element: container([]), shortcuts: { newEntry: "pass" } });
  assert.equal(appOverlays.top(), upper);
  const passed = keyEvent("Enter", { ctrlKey: true });
  assert.equal(appOverlays.blocksShortcut("newEntry", passed), true);
  assert.equal(passed.prevented || passed.stopped, false, "pass leaves the event alone");
  assert.equal(appOverlays.blocksShortcut("app", keyEvent("k")), false, "an omitted kind runs");
  upper.close();
  const swallowed = keyEvent("Enter", { ctrlKey: true });
  assert.equal(appOverlays.blocksShortcut("newEntry", swallowed), true);
  assert(swallowed.prevented && swallowed.stopped, "swallow stops the default and propagation");
  lower.close();
  assert.equal(appOverlays.top(), null);
}

// A layer below the top can close, e.g. a drawer that docks while a prompt is open.
{
  const drawer = appOverlays.open({ element: container([]) });
  const prompt = appOverlays.open({ element: container([]) });
  drawer.close();
  assert.equal(appOverlays.top(), prompt);
  prompt.close();
  prompt.close();
  assert.equal(appOverlays.top(), null, "closing twice leaves nothing behind");
}

// Escape goes to the top layer only and stops there.
{
  const calls: string[] = [];
  const lower = appOverlays.open({ element: container([]), trapFocus: true, onEscape: () => calls.push("lower") });
  const upper = appOverlays.open({ element: container([]), trapFocus: true, onEscape: () => calls.push("upper") });
  const escape = keyEvent("Escape");
  assert.equal(appOverlays.handleKeydown(escape), true);
  assert.deepEqual(calls, ["upper"]);
  assert(escape.prevented && escape.stoppedImmediately);
  upper.close();
  lower.close();
}

// Without onEscape a modal layer keeps Escape from the page but leaves the default, so a
// modal <dialog> still gets its native cancel event.
{
  const drawer = appOverlays.open({ element: container([]), trapFocus: true });
  const escape = keyEvent("Escape");
  assert.equal(appOverlays.handleKeydown(escape), true);
  assert.equal(escape.prevented, false);
  assert.equal(appOverlays.handleKeydown(keyEvent("a")), false, "other keys reach the page");
  drawer.close();
}

// The layer's own keys come first.
{
  const layer = appOverlays.open({
    element: container([]),
    trapFocus: true,
    onEscape: () => assert.fail("onKeydown took the key"),
    onKeydown: (event) => event.key === "Escape",
  });
  assert.equal(appOverlays.handleKeydown(keyEvent("Escape")), true);
  layer.close();
}

// Tab cycles inside a trapping layer, also from focus outside it or on the surface itself.
{
  const first = focusable("first");
  const last = focusable("last");
  const surface = element(Object.assign(new EventTarget(), {
    querySelectorAll: () => [first, last],
    contains: (node: object): boolean => node === surface || node === first || node === last,
  }));
  const layer = appOverlays.open({ element: surface, trapFocus: true });
  documentStub.activeElement = last;
  const forward = keyEvent("Tab");
  assert.equal(appOverlays.handleKeydown(forward), true);
  assert(forward.prevented);
  assert.equal(documentStub.activeElement, first);
  documentStub.activeElement = surface;
  assert.equal(appOverlays.handleKeydown(keyEvent("Tab", { shiftKey: true })), true);
  assert.equal(documentStub.activeElement, last);
  documentStub.activeElement = { name: "page" };
  assert.equal(appOverlays.handleKeydown(keyEvent("Tab")), true);
  assert.equal(documentStub.activeElement, first);
  documentStub.activeElement = first;
  const inside = keyEvent("Tab");
  assert.equal(appOverlays.handleKeydown(inside), false, "Tab between inner items is native");
  assert.equal(inside.prevented, false);
  layer.close();
}

console.log("Overlay stack checks passed.");
