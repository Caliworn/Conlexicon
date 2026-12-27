// A state refresh can overlap writes to separate global preferences. Give
// each field its own write interval. Never use a PUT's full response as
// authority over the other fields, or an earlier read over an ongoing write.
import { request } from "../core/api.ts";
import type { Preferences } from "../../lib/api-contract.mts";
import { normalizeUiDensity, normalizeUiLanguage, normalizeUiSkin, normalizeUiTheme } from "../../lib/dictionary-data-model.mts";
import { isPlainRecord } from "../../lib/plain-record.mts";

type Key = keyof Preferences;
export type { Preferences };

const storageKey = "conlexicon:ui-preferences";
const fields: Key[] = ["uiLanguage", "uiTheme", "uiSkin", "uiDensity"];
const normalize = {
  uiLanguage: normalizeUiLanguage, uiTheme: normalizeUiTheme, uiSkin: normalizeUiSkin, uiDensity: normalizeUiDensity,
};

function apply<K extends Key>(values: Preferences, key: K, next: Preferences) {
  values[key] = next[key];
}

async function save(body: Partial<Preferences>) {
  return request("PUT /api/preferences", { params: {}, body });
}

export function cachedAppearance(): Preferences {
  let cached: unknown = null;
  try {
    cached = JSON.parse(localStorage.getItem(storageKey) ?? "null");
  } catch (error) {
    // Parse errors may include cached text. Log only the reason, then use
    // the default appearance until the server supplies its preferences.
    console.warn("Could not read the cached appearance", error instanceof Error ? error.name : typeof error);
  }
  const input = isPlainRecord(cached) ? cached : {};
  return {
    uiTheme: normalizeUiTheme(input.uiTheme), uiSkin: normalizeUiSkin(input.uiSkin),
    uiDensity: normalizeUiDensity(input.uiDensity), uiLanguage: "zh",
  };
}

function cache({ uiTheme, uiSkin, uiDensity }: Preferences) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ uiTheme, uiSkin, uiDensity }));
  } catch (error) {
    // A blocked first-paint cache must not cancel the server write.
    console.warn("Could not cache the appearance", error instanceof Error ? error.name : typeof error);
  }
}

export function createPreferences(current: Preferences, busy: Set<Key>, send = save) {
  const versions = new Map<Key, number>();
  let time = 0;
  let disposed = false;

  function accept(started: number, snapshot: Preferences) {
    if (disposed) return;
    for (const key of fields) {
      if (busy.has(key) || (versions.get(key) ?? 0) > started) continue;
      if (normalize[key](snapshot[key]) !== snapshot[key]) continue;
      apply(current, key, snapshot);
      versions.set(key, started);
    }
    cache(current);
  }

  type Transition = { applied: Promise<unknown>; finished: Promise<unknown> };
  // An immediate change paints once. For animated theme changes the browser
  // runs paint during the transition; reconciliation waits for both outcomes.
  async function change<K extends Key>(
    key: K, value: Preferences[K], online: boolean, changed: () => void,
    animate?: (paint: () => void) => Transition | undefined,
  ) {
    if (disposed || busy.has(key) || current[key] === value) return;
    const previous = current[key];
    const paint = (next: Preferences[K]) => {
      if (disposed || next === current[key]) return;
      current[key] = next;
      if (key !== "uiLanguage") cache(current);
      changed();
    };
    busy.add(key);
    versions.set(key, ++time);
    try {
      const transition = animate?.(() => paint(value));
      if (!transition) paint(value);
      const write = async () => {
        if (transition) await transition.applied;
        if (disposed || !online) return value;
        const body: Partial<Preferences> = {};
        body[key] = value;
        const saved = await send(body);
        if (!saved || normalize[key](saved[key]) !== saved[key]) throw new Error(`Invalid saved preference ${key}`);
        return saved[key];
      };
      const [result] = await Promise.allSettled([write(), transition?.finished]);
      if (result.status === "rejected") throw result.reason;
      paint(result.value);
    } catch (error) {
      paint(previous);
      if (!disposed) throw error;
    } finally {
      versions.set(key, ++time);
      busy.delete(key);
    }
  }

  return { startRead: () => ++time, accept, change, dispose() { disposed = true; } };
}
