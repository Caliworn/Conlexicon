#!/usr/bin/env node
import type { Preferences } from "../lib/api-contract.mts";
import { corrupt, record, required } from "./test-assertions.mts";
import assert from "node:assert/strict";
import { cachedAppearance, createPreferences } from "../app/workspace/preferences.ts";

let stored: string;
const key = "conlexicon:ui-preferences";
const defaults: Preferences = { uiTheme: "light", uiSkin: "classic", uiDensity: "auto", uiLanguage: "zh" };
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem(name: string) { assert.equal(name, key); return stored; },
    setItem(name: string, text: string) { assert.equal(name, key); stored = text; },
  },
});

async function checkPreferences() {
  const warn = console.warn;
  const warnings: unknown[][] = [];
  const original = globalThis.localStorage;
  const { getItem, setItem } = original;
  console.warn = (...args: unknown[]) => warnings.push(args);
  try {
    stored = "{private cached text";
    assert.deepEqual(cachedAppearance(), defaults);
    original.getItem = () => { throw new DOMException("blocked", "SecurityError"); };
    original.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    assert.deepEqual(cachedAppearance(), defaults);
    const current = { ...defaults };
    const accepted: Partial<Preferences>[] = [];
    const prefs = createPreferences(current, new Set(), async body => {
      accepted.push(body);
      return { ...defaults, ...body };
    });
    await prefs.change("uiTheme", "dark", true, () => {});
    assert.deepEqual(accepted, [{ uiTheme: "dark" }]);
    assert.equal(current.uiTheme, "dark");
    assert.deepEqual(warnings.map(args => args[1]), ["SyntaxError", "SecurityError", "QuotaExceededError"]);
    assert(!JSON.stringify(warnings).includes("private cached text"));
  } finally {
    console.warn = warn;
    Object.assign(original, { getItem, setItem });
  }
  for (const invalid of ["null", "false", '{"uiSkin":0,"uiTheme":"foo","uiDensity":2}']) {
    stored = invalid;
    assert.deepEqual(cachedAppearance(), defaults);
  }
  stored = JSON.stringify({ uiSkin: "liquid-glass", uiDensity: "comfortable", uiTheme: "dark", uiLanguage: "en" });
  assert.deepEqual(cachedAppearance(), { ...record(JSON.parse(stored)), uiLanguage: "zh" });

  const writes: (PromiseWithResolvers<Preferences> & { body: Partial<Preferences> })[] = [];
  const busy = new Set<keyof Preferences>(), current = { ...defaults };
  const prefs = createPreferences(current, busy, body => {
    const gate = Promise.withResolvers<Preferences>();
    writes.push({ body, ...gate });
    return gate.promise;
  });
  const first = prefs.startRead();
  const updates: Preferences[] = [];
  const paint = () => updates.push({ ...current });
  const skin = prefs.change("uiSkin", "layered-glass", true, paint);
  const during = prefs.startRead();
  const locale = prefs.change("uiLanguage", "en", true, paint);
  await prefs.change("uiLanguage", "zh", true, paint);
  assert.deepEqual(writes.map(item => item.body), [{ uiSkin: "layered-glass" }, { uiLanguage: "en" }]);
  assert.deepEqual([...busy], ["uiSkin", "uiLanguage"]);
  prefs.accept(first, { ...defaults, uiTheme: "dark" });
  writes[1].resolve({ ...defaults, uiLanguage: "en" });
  await locale;
  writes[0].resolve({ ...defaults, uiSkin: "layered-glass" });
  await skin;
  assert.equal(updates.length, 2);
  assert.equal(busy.size, 0);
  assert.deepEqual(current, { ...defaults, uiTheme: "dark", uiLanguage: "en", uiSkin: "layered-glass" });
  prefs.accept(during, { ...defaults, uiDensity: "compact" });
  prefs.accept(first, defaults);
  assert.deepEqual(current, { ...defaults, uiDensity: "compact", uiLanguage: "en", uiSkin: "layered-glass" });
  assert.deepEqual(record(JSON.parse(stored)), { uiTheme: "light", uiSkin: "layered-glass", uiDensity: "compact" });

  // Failure rolls back just that field, including the first-paint cache.
  const snapshot = { ...current };
  const bad = prefs.change("uiDensity", "comfortable", true, paint);
  assert.equal(current.uiDensity, "comfortable");
  const invalid = { ...defaults };
  corrupt(invalid, "uiDensity", "custom");
  writes[2].resolve(invalid);
  await assert.rejects(bad, /Invalid saved preference/);
  assert.deepEqual(current, snapshot);
  assert.equal(record(JSON.parse(stored)).uiDensity, "compact");
  const denied = prefs.change("uiLanguage", "zh", true, paint);
  writes[3].reject(new Error("refused"));
  await assert.rejects(denied, /refused/);
  assert.deepEqual(current, snapshot);

  const applied = Promise.withResolvers<void>(), finished = Promise.withResolvers<void>();
  let effect: (() => void) | undefined;
  const theme = prefs.change("uiTheme", "dark", true, paint, callback => {
    effect = callback;
    return { applied: applied.promise, finished: finished.promise };
  });
  assert.equal(writes.length, 4);
  required(effect)();
  applied.resolve();
  await applied.promise;
  assert.deepEqual(writes[4].body, { uiTheme: "dark" });
  writes[4].resolve({ ...defaults, uiTheme: "dark" });
  assert(busy.has("uiTheme"));
  finished.resolve();
  await theme;
  assert.equal(current.uiTheme, "dark");
  assert(!busy.size);

  prefs.accept(prefs.startRead(), defaults);
  assert.deepEqual(current, defaults);
  await prefs.change("uiLanguage", "en", false, paint);
  assert.equal(current.uiLanguage, "en");
  assert.equal(writes.length, 5);
  const late = prefs.change("uiLanguage", "zh", true, paint);
  prefs.dispose();
  const count = updates.length;
  writes[5].reject(new Error("after unmount"));
  await late;
  prefs.accept(prefs.startRead(), { ...defaults, uiLanguage: "en" });
  assert.equal(current.uiLanguage, "zh");
  assert.equal(updates.length, count);
  assert(!busy.size);
  console.log("Preference ordering, fallback, animation and teardown checks passed.");
}

checkPreferences().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
