// Check incoming ownership and required data before placing rows into a
// shared cache or acknowledging a write. A damaged 2xx is not a refusal.
import type { TagRegistryChange, TagRegistryRow, TagUsageRow } from "../../lib/api-contract.mts";
import type { DictionarySettings } from "../../lib/dictionary-data-model.mts";
import { isPlainRecord } from "../../lib/plain-record.mts";
import { readDeadline, request } from "../core/api.ts";

export type SwitchName = "entryListTagsIncludeParts" | "entryListTagFiltering"
  | "entryListRawTagDisplay" | "entryListRawPartDisplay" | "filterMenuRawTagDisplay"
  | "entryHoverCardRawTagDisplay";
export type TagPreferences = Pick<DictionarySettings, SwitchName | "tagListSeparatorStyle" | "entryListTagDisplayLimit">;

export function validRegistry(rows: TagRegistryRow[]) {
  if (!Array.isArray(rows)) return false;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row.tag !== "string" || !row.tag || seen.has(row.tag)
      || typeof row.partOfSpeech !== "boolean" || typeof row.displayLabel !== "string"
      || typeof row.color !== "string" || typeof row.displayAmbiguous !== "boolean") return false;
    seen.add(row.tag);
  }
  return true;
}

function validUsage(rows: TagUsageRow[]) {
  return validRegistry(rows) && rows.every(row => Number.isSafeInteger(row.entryCount) && row.entryCount >= 0);
}

export async function readTagUsage(id: string, signal?: AbortSignal) {
  const result = await request("GET /api/dictionaries/:id/tag-registry", { params: { id }, signal: readDeadline(signal) });
  if (result?.id !== id || !Number.isSafeInteger(result.generation) || !validUsage(result.tags)) {
    throw new Error("Invalid tag usage response");
  }
  return { rows: result.tags };
}

export async function saveTagChange(id: string, body: TagRegistryChange) {
  const saved = await request("POST /api/dictionaries/:id/tag-registry/changes", {
    params: { id }, body, signal: AbortSignal.timeout(30_000),
  });
  if (saved?.id !== id || typeof saved.updatedAt !== "string" || !saved.updatedAt || !validUsage(saved.tagRegistry)) {
    throw new Error("Missing or mismatched tag change receipt");
  }
  return saved;
}

function includesChanges(settings: unknown, body: Partial<TagPreferences>) {
  return isPlainRecord(settings) && Object.entries(body).every(([key, value]) => Object.hasOwn(settings, key)
    && typeof settings[key] === typeof value);
}

export async function saveTagPreference(id: string, body: Partial<TagPreferences>) {
  const saved = await request("PUT /api/dictionaries/:id/settings", {
    params: { id }, body, signal: AbortSignal.timeout(30_000),
  });
  if (saved?.id !== id || typeof saved.updatedAt !== "string" || !saved.updatedAt || !includesChanges(saved.settings, body)) {
    throw new Error("Missing or mismatched tag preference receipt");
  }
  return saved;
}
