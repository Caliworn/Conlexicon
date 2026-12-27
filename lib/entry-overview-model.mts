// Entry list overview: the segments the list navigator shows as ticks and in its
// bubble (docs/LIST_NAVIGATOR_SPEC.md section 5). Segments are cut from the
// results in their sort order as runs of equal keys, so each segment is
// contiguous by construction; a key that appears in two places (an unparseable
// date between valid ones) simply forms two segments.

import type { EntryOverview, OverviewSegment } from "./api-contract.mts";
import type { EntryQuerySort } from "./entry-query-model.mts";

export type OverviewKey = { sortKey: string | null; timestamp?: never } | { timestamp: string | null; sortKey?: never };
const OVERVIEW_TIME_GRAINS = Object.freeze(["day", "month", "year"] as const);
const NO_DATE_KEY = "none";
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T/;
const TIME_SLOT_MS = 15 * 60 * 1000;

class EntryOverviewValidationError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "EntryOverviewValidationError";
    this.code = code;
  }
}

// The first unit of the lemma sort order. Lemma sort compares sort_key as code
// points, so the first code point is the unit; a custom alphabet sort would
// change this function and nothing else (list navigator specification, section 5.2).
function firstSortUnit(sortKey: string | null | undefined) {
  const value = String(sortKey || "");
  return value ? String.fromCodePoint(value.codePointAt(0)!) : "";
}

function parseTimestamp(value: unknown) {
  const text = String(value || "");
  if (!ISO_TIMESTAMP.test(text)) {
    return null;
  }
  const time = Date.parse(text);
  return Number.isFinite(time) ? time : null;
}

function normalizeOverviewTimeZone(value: unknown) {
  const timeZone = String(value || "").trim() || "UTC";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch (error) {
    if (error instanceof RangeError) {
      throw new EntryOverviewValidationError(`Unknown time zone: ${timeZone}`, "invalid_overview_time_zone");
    }
    throw error;
  }
}

// Spans up to 60 days read by day, up to four years by month, longer by year.
function overviewTimeGrain(times: readonly (number | null)[]): typeof OVERVIEW_TIME_GRAINS[number] {
  let min = Infinity;
  let max = -Infinity;
  times.forEach((time) => {
    if (time === null) return;
    min = Math.min(min, time);
    max = Math.max(max, time);
  });
  const days = max >= min ? (max - min) / 86400000 : 0;
  return days <= 60 ? "day" : days <= 4 * 366 ? "month" : "year";
}

// Local calendar keys in the viewer's time zone. Entries created in bursts
// share 15-minute UTC slots, so dates are formatted once per slot. This assumes
// local midnight falls on a slot boundary, which holds for every time zone
// offset in use since 1972 (all whole quarter hours). Older timestamps in zones
// that then had other offsets (Liberia ran on UTC−0:44:30) can put two local
// dates in one slot and land in the same segment; not worth slowing every
// overview down for (user decision, 2026-11-10).
function timeKeyFormatter(timeZone: string, grain: typeof OVERVIEW_TIME_GRAINS[number]) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hourCycle: "h23",
  });
  const slots = new Map<number, string>();
  return (time: number | null) => {
    if (time === null) {
      return NO_DATE_KEY;
    }
    const slot = Math.floor(time / TIME_SLOT_MS);
    let key = slots.get(slot);
    if (key === undefined) {
      const parts = Object.fromEntries(format.formatToParts(new Date(time)).map((part) => [part.type, part.value]));
      key = grain === "year" ? parts.year : grain === "month" ? `${parts.year}-${parts.month}` : `${parts.year}-${parts.month}-${parts.day}`;
      slots.set(slot, key);
    }
    return key;
  };
}

function runLengthSegments(keys: readonly string[]) {
  const buckets: OverviewSegment[] = [];
  keys.forEach((key, index) => {
    const last = buckets[buckets.length - 1];
    if (last && last.key === key) {
      last.count += 1;
    } else {
      buckets.push({ key, start: index, count: 1 });
    }
  });
  return buckets;
}

// rows: the results in sort order, each { sortKey } for lemma sorts or
// { timestamp } for time sorts.
function buildEntryOverview(
  rows: readonly OverviewKey[], { sort, timeZone }: { sort: EntryQuerySort; timeZone: string },
): EntryOverview {
  if (sort.startsWith("lemma")) {
    return {
      total: rows.length,
      sort,
      grain: "",
      buckets: runLengthSegments(rows.map((row) => firstSortUnit(row.sortKey))),
    };
  }
  const times = rows.map((row) => parseTimestamp(row.timestamp));
  const grain = overviewTimeGrain(times);
  const keyOf = timeKeyFormatter(timeZone, grain);
  return {
    total: rows.length,
    sort,
    grain,
    buckets: runLengthSegments(times.map(keyOf)),
  };
}

export {
  NO_DATE_KEY,
  OVERVIEW_TIME_GRAINS,
  EntryOverviewValidationError,
  buildEntryOverview,
  firstSortUnit,
  normalizeOverviewTimeZone,
  overviewTimeGrain,
  parseTimestamp,
};
