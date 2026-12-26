import type { CorpusItemDetail } from "../../lib/api-contract.mts";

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

// Older rows may have an empty timestamp on GET. A successful write
// always returns a version for the dictionary and the saved item.
export function validCorpusItem(row: CorpusItemDetail) {
  return nonEmpty(row?.id) && typeof row.createdAt === "string" && typeof row.updatedAt === "string"
    && typeof row.name === "string" && typeof row.group === "string" && typeof row.content === "string"
    && validCount(row.linkCount);
}
