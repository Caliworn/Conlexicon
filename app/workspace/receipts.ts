import type { CorpusItemDetail } from "../../lib/api-contract.mts";
import { normalizeDictionarySettings } from "../../lib/dictionary-data-model.mts";
import { isPlainRecord } from "../../lib/plain-record.mts";
import { stableJson } from "../core/values.ts";

// Shared HTTP boundary checks. A receipt with no usable version cannot
// establish a new editing baseline or safely identify cached query rows.
export function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export function identifies(row: { id: string; updatedAt: string }, id?: string) {
  return nonEmpty(row?.id) && (id === undefined || row.id === id) && nonEmpty(row.updatedAt);
}

export function validCount(count: number) {
  return Number.isSafeInteger(count) && count >= 0;
}

export function validCounts(summary: { entryCount: number; rootCount: number }) {
  return validCount(summary?.entryCount) && validCount(summary.rootCount);
}

// A settings write returns the whole normalized module, even when only
// one preference changed. Normalizing a partial receipt would silently
// fill the missing fields with defaults before the next save.
// Lists contain strings except for these two lists of records. Provide
// one item shape for each so an empty default does not hide a missing field.
const savedSettingsShape = normalizeDictionarySettings({
  ipa: { mappings: [{ from: "x" }] },
  search: { normalization: { customRules: [{ canonical: "x", variants: ["y"] }] } },
});

function hasFields(value: unknown, shape: unknown): boolean {
  if (Array.isArray(shape)) {
    const itemShape: unknown = shape.length ? shape[0] : "";
    return Array.isArray(value) && value.every(item => hasFields(item, itemShape));
  }
  if (!isPlainRecord(shape)) return typeof value === typeof shape;
  return isPlainRecord(value) && Object.keys(shape).every(key => hasFields(value[key], shape[key]));
}

export function validSavedSettings(settings: unknown) {
  return hasFields(settings, savedSettingsShape);
}

// A write can return newer settings from another form. Only the fields
// in this submission must match, even if its caller edits the draft again.
export function settingsReceipt(fields: object) {
  const expected = Object.entries(fields).map(([key, value]) => [key, stableJson(value)] as const);
  return (settings: unknown) => isPlainRecord(settings) && validSavedSettings(settings)
    && expected.every(([key, value]) => stableJson(settings[key]) === value);
}

// Older rows may have an empty timestamp on GET. A successful write
// always returns a version for the dictionary and the saved item.
export function validCorpusItem(row: CorpusItemDetail) {
  return nonEmpty(row?.id) && typeof row.createdAt === "string" && typeof row.updatedAt === "string"
    && typeof row.name === "string" && typeof row.group === "string" && typeof row.content === "string"
    && validCount(row.linkCount);
}
