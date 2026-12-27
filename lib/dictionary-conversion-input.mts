import { isPlainRecord } from "./plain-record.mts";

// The confirmation and the conversion must refer to the same dictionary.
// A missing active ID cannot select a later row with a missing ID.
export function selectImportDictionary(payload: unknown): Record<string, unknown> | null {
  if (!isPlainRecord(payload)) return null;
  if (!Array.isArray(payload.dictionaries)) return payload;
  const dictionaries: unknown[] = payload.dictionaries;
  const active = payload.activeDictionaryId;
  const selected = active == null || active === "" ? dictionaries[0]
    : dictionaries.find(item => isPlainRecord(item) && item.id === active) ?? dictionaries[0];
  return isPlainRecord(selected) ? selected : null;
}

export function isImportDictionary(value: unknown): value is Record<string, unknown> {
  return isPlainRecord(value) && Boolean(value.id || value.name || Array.isArray(value.entries)
    || value.settings || value.docs || value.corpus || value.morphology);
}

export function isDictionaryId(value: unknown): value is string {
  return typeof value === "string" && /^dict-[a-z0-9-]+$/i.test(value);
}
