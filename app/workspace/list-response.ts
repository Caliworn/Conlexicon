// Window counts drive allocation and scroll positions. Reject an incoherent
// page before it can enter the cache, remove a good window or publish rows.
import type { EntryLocation, ListedEntry, SearchSummary, WindowResponse } from "../../lib/api-contract.mts";
import { nonEmpty, validCount } from "./receipts.ts";

export type WindowOrigin = { cursor: string; offset: number } | EntryLocation;

function validTextList(items: string[]) {
  return Array.isArray(items) && items.every(value => typeof value === "string");
}

export function validCard(row: ListedEntry) {
  return nonEmpty(row?.id) && typeof row.lemma === "string" && typeof row.pronunciation === "string"
    && validTextList(row.tags) && validTextList(row.parts) && validTextList(row.effectiveTags)
    && Array.isArray(row.definitionPreviews) && row.definitionPreviews.every(preview => nonEmpty(preview?.id)
      && typeof preview.meaning === "string" && validTextList(preview.parts))
    && (row.searchHits === undefined || (Array.isArray(row.searchHits)
      && row.searchHits.every(hit => typeof hit?.field === "string" && typeof hit.value === "string")));
}

function validSearch(summary: SearchSummary | null) {
  return summary === null || (validCount(summary?.matchedEntryCount) && Array.isArray(summary.fields)
    && summary.fields.every(row => nonEmpty(row?.field) && validCount(row.entryCount)
      && (row.matching === "strict" || row.matching === "fuzzy")));
}

export function checkWindow(
  response: WindowResponse<unknown>, size: number, origin: WindowOrigin,
) {
  const page = response?.pageInfo;
  const items = response?.items;
  if (!origin || typeof origin !== "object" || !Array.isArray(items) || !validCount(page?.total) || !nonEmpty(page.windowCursor)
    || !validSearch(response.searchSummary)) throw new Error("Invalid list window metadata");

  if ("found" in origin) {
    // A missing location returns no rows even if the query itself has matches.
    if (origin.found === false && !items.length) return;
    if (origin.found !== true || !validCount(origin.windowIndex)
      || origin.windowOffset !== size * origin.windowIndex || origin.windowOffset >= page.total) {
      throw new Error("Invalid list window location");
    }
  } else if (origin.cursor && page.windowCursor !== origin.cursor) {
    throw new Error("Invalid list window cursor");
  }
  const offset = "found" in origin ? origin.windowOffset : origin.offset;
  if (items.length !== Math.max(0, Math.min(size, page.total - offset))
    || page.hasMore !== (offset + items.length < page.total)) throw new Error("Invalid list window length");
}
