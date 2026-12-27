#!/usr/bin/env node
const assert = require("node:assert/strict");
const { cachedAppearance, createPreferences } = require("../app/workspace/preferences.ts");

let stored;
const key = "conlexicon:ui-preferences";
const defaults = { uiTheme: "light", uiSkin: "classic", uiDensity: "auto", uiLanguage: "zh" };
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem(name) { assert.equal(name, key); return stored; },
    setItem(name, text) { assert.equal(name, key); stored = text; },
  },
});

async function checkPreferences() {
  const warn = console.warn;
  const warnings = [];
  const original = globalThis.localStorage;
  const { getItem, setItem } = original;
  console.warn = (...args) => warnings.push(args);
  try {
    stored = "{private cached text";
    assert.deepEqual(cachedAppearance(), defaults);
    original.getItem = () => { throw new DOMException("blocked", "SecurityError"); };
    original.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    assert.deepEqual(cachedAppearance(), defaults);
    const current = { ...defaults };
    const accepted = [];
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
  assert.deepEqual(cachedAppearance(), { ...JSON.parse(stored), uiLanguage: "zh" });

  const writes = [], busy = new Set(), current = { ...defaults };
  const prefs = createPreferences(current, busy, body => {
    const { promise, resolve, reject } = Promise.withResolvers();
    writes.push({ body, resolve, reject });
    return promise;
  });
  const first = prefs.startRead();
  const updates = [];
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
  assert.deepEqual(JSON.parse(stored), { uiTheme: "light", uiSkin: "layered-glass", uiDensity: "compact" });

  // Failure rolls back just that field, including the first-paint cache.
  const snapshot = { ...current };
  const bad = prefs.change("uiDensity", "comfortable", true, paint);
  assert.equal(current.uiDensity, "comfortable");
  writes[2].resolve({ ...defaults, uiDensity: "custom" });
  await assert.rejects(bad, /Invalid saved preference/);
  assert.deepEqual(current, snapshot);
  assert.equal(JSON.parse(stored).uiDensity, "compact");
  const denied = prefs.change("uiLanguage", "zh", true, paint);
  writes[3].reject(new Error("refused"));
  await assert.rejects(denied, /refused/);
  assert.deepEqual(current, snapshot);

  const applied = Promise.withResolvers(), finished = Promise.withResolvers();
  let effect;
  const theme = prefs.change("uiTheme", "dark", true, paint, callback => {
    effect = callback;
    return { applied: applied.promise, finished: finished.promise };
  });
  assert.equal(writes.length, 4);
  effect();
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

checkPreferences().catch(error => { console.error(error); process.exitCode = 1; });
