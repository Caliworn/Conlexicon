import * as entrySearchModel from "./entry-search-model.mts";
import * as searchNormalization from "./search-normalization-model.mts";
import * as orthographyModel from "./orthography-model.mts";
import { isPlainRecord } from "./plain-record.mts";
import type { OrthographyFilter } from "./orthography-model.mts";

export type EntryQuerySort = "lemmaAsc" | "lemmaDesc" | "updatedAsc" | "updatedDesc" | "createdAsc" | "createdDesc";

export interface CountRange {
  min: number;
  max: number | null;
}

export interface EntryFilter {
  part: string;
  partCount: CountRange | null;
  partSet: string[];
  tags: { values: string[]; mode: "exact" | "all" | "any" };
  presence: { field: PresenceField; present: boolean }[];
  sourceCount: CountRange | null;
  tagCount: CountRange | null;
  activityDays: { field: ActivityField; day: string }[];
  orthography: OrthographyFilter | null;
}

export interface EntrySearchQuery {
  text: string;
  fields: string[];
  fuzzyFields: string[];
}

export interface EntryQueryPage {
  limit: number;
  cursor: string;
  windowOffset: number | null;
  offset: number;
}

export interface EntryQuery {
  filter: EntryFilter;
  search: EntrySearchQuery;
  sort: EntryQuerySort;
  page: EntryQueryPage;
}

// What identifies a result list: the query without its page.
export interface EntryQueryIdentity {
  filter: EntryFilter;
  search: EntrySearchQuery;
  sort: EntryQuerySort;
}

export interface EntryQueryLimitOptions {
  defaultLimit?: unknown;
  maxLimit?: unknown;
}

const ENTRY_QUERY_SORTS: ReadonlySet<string> = new Set<EntryQuerySort>([
  "lemmaAsc",
  "lemmaDesc",
  "updatedAsc",
  "updatedDesc",
  "createdAsc",
  "createdDesc",
]);
const PRESENCE_FIELDS = ["definition", "example", "entryNote", "source", "derivedEntries", "ipa", "tag"] as const;
const ACTIVITY_FIELDS = ["created", "updated"] as const;
type PresenceField = typeof PRESENCE_FIELDS[number];
type ActivityField = typeof ACTIVITY_FIELDS[number];
const ENTRY_FILTER_PRESENCE_FIELDS: ReadonlySet<string> = new Set(PRESENCE_FIELDS);
const ENTRY_FILTER_ACTIVITY_FIELDS: ReadonlySet<string> = new Set(ACTIVITY_FIELDS);
const isPresenceField = (field: string): field is PresenceField => ENTRY_FILTER_PRESENCE_FIELDS.has(field);
const isActivityField = (field: string): field is ActivityField => ENTRY_FILTER_ACTIVITY_FIELDS.has(field);
const ENTRY_QUERY_LIMIT_DEFAULT = 100;
const ENTRY_QUERY_LIMIT_MAX = 200;
const ENTRY_FILTER_FACTS_MAX = 16;

class EntryQueryValidationError extends Error {
  declare code: string;
  declare details: unknown;

  constructor(message: string, code: string, details: unknown = undefined) {
    super(message);
    this.name = "EntryQueryValidationError";
    this.code = code;
    this.details = details;
  }
}

function splitList(value: unknown): unknown[] {
  if (Array.isArray(value) || value instanceof Set) {
    return [...value];
  }
  return String(value || "").split(/[,，、\n]/);
}

function sortedUnique(values: unknown, normalizeValue: (value: unknown) => string = String): string[] {
  return [...new Set(splitList(values)
    .map((value) => normalizeValue(value))
    .filter(Boolean))].sort();
}

function normalizeNonNegativeInteger<Fallback extends number | null>(value: unknown, fallback: Fallback, code: string): number | Fallback {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (!/^\d+$/.test(String(value))) {
    throw new EntryQueryValidationError("Entry query value must be a non-negative integer", code, { value });
  }
  const normalized = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(normalized)) {
    throw new EntryQueryValidationError("Entry query value exceeds the safe integer range", code, { value });
  }
  return normalized;
}

function normalizeLimit(value: unknown, options: EntryQueryLimitOptions = {}): number {
  const defaultLimit = Math.min(
    ENTRY_QUERY_LIMIT_MAX,
    Math.max(1, Number(options.defaultLimit) || ENTRY_QUERY_LIMIT_DEFAULT),
  );
  const maxLimit = Math.min(
    ENTRY_QUERY_LIMIT_MAX,
    Math.max(defaultLimit, Number(options.maxLimit) || ENTRY_QUERY_LIMIT_MAX),
  );
  if (value === undefined || value === null || value === "") {
    return defaultLimit;
  }
  const normalized = normalizeNonNegativeInteger(value, defaultLimit, "invalid_entry_query_limit");
  if (normalized < 1 || normalized > maxLimit) {
    throw new EntryQueryValidationError(
      `Entry query limit must be between 1 and ${maxLimit}`,
      "invalid_entry_query_limit",
      { value, maxLimit },
    );
  }
  return normalized;
}

function normalizePresence(value: unknown): EntryFilter["presence"] {
  const source: readonly unknown[] = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? Object.entries(value).map(([field, present]) => ({ field, present }))
      : [];
  const byField = new Map<PresenceField, boolean>();
  source.forEach((condition) => {
    const record = isPlainRecord(condition) ? condition : {};
    const field = String(record.field || "").trim();
    if (!isPresenceField(field)) {
      throw new EntryQueryValidationError("Unsupported entry presence filter", "invalid_entry_filter_presence", { field });
    }
    const present = record.present !== false;
    if (byField.has(field) && byField.get(field) !== present) {
      throw new EntryQueryValidationError("Conflicting entry presence filters", "conflicting_entry_filter_presence", { field });
    }
    byField.set(field, present);
  });
  return [...byField.entries()]
    .map(([field, present]) => ({ field, present }))
    .sort((left, right) => left.field.localeCompare(right.field));
}

function normalizeSourceCount(value: unknown): CountRange | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const source = typeof value === "number" || typeof value === "string" ? { min: value } : value;
  if (!isPlainRecord(source)) {
    throw new EntryQueryValidationError("Invalid source count filter", "invalid_entry_filter_source_count");
  }
  if ((source.min === undefined || source.min === null || source.min === "")
    && (source.max === undefined || source.max === null || source.max === "")) {
    return null;
  }
  const min = normalizeNonNegativeInteger(source.min, 0, "invalid_entry_filter_source_count");
  const max = normalizeNonNegativeInteger(source.max, null, "invalid_entry_filter_source_count");
  if (max !== null && max < min) {
    throw new EntryQueryValidationError("Source count maximum is smaller than its minimum", "invalid_entry_filter_source_count", { min, max });
  }
  return { min, max };
}

function normalizeCountRange(value: unknown, label: string, code: string): CountRange | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const source = typeof value === "number" || typeof value === "string" ? { min: value } : value;
  if (!isPlainRecord(source)) {
    throw new EntryQueryValidationError(`Invalid ${label} count filter`, code);
  }
  if ((source.min === undefined || source.min === null || source.min === "")
    && (source.max === undefined || source.max === null || source.max === "")) {
    return null;
  }
  const min = normalizeNonNegativeInteger(source.min, 0, code);
  const max = normalizeNonNegativeInteger(source.max, null, code);
  if (max !== null && max < min) {
    throw new EntryQueryValidationError(`${label[0].toUpperCase()}${label.slice(1)} count maximum is smaller than its minimum`, code, { min, max });
  }
  return { min, max };
}

function normalizeTagCount(value: unknown): CountRange | null {
  return normalizeCountRange(value, "tag", "invalid_entry_filter_tag_count");
}

function normalizePartCount(value: unknown): CountRange | null {
  return normalizeCountRange(value, "part", "invalid_entry_filter_part_count");
}

// An exact set of parts of speech; a single part is the `part` filter.
function normalizePartSet(value: unknown): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value) || value.some((part) => typeof part !== "string")) {
    throw new EntryQueryValidationError("Invalid part set filter", "invalid_entry_filter_part_set");
  }
  const parts = sortedUnique(value, searchNormalization.normalizeStructuralKey);
  if (parts.length && parts.length < 2) {
    throw new EntryQueryValidationError("A part set filter needs at least two parts", "invalid_entry_filter_part_set", {
      parts,
    });
  }
  return parts;
}

function normalizeActivityDays(value: unknown): EntryFilter["activityDays"] {
  const source: readonly unknown[] = Array.isArray(value) ? value : value ? [value] : [];
  const byField = new Map<ActivityField, string>();
  source.forEach((condition) => {
    const record = isPlainRecord(condition) ? condition : {};
    const field = String(record.field || "").trim();
    const day = String(record.day || "").trim();
    const dayMatch = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const dayIsValid = dayMatch && (() => {
      const year = Number(dayMatch[1]);
      const month = Number(dayMatch[2]);
      const date = Number(dayMatch[3]);
      // Date.UTC treats 0–99 as 1900–1999. SQL activity buckets use the
      // four-digit ISO year literally, including leap day in year 0000.
      const parsed = new Date(0);
      parsed.setUTCFullYear(year, month - 1, date);
      return parsed.getUTCFullYear() === year
        && parsed.getUTCMonth() === month - 1
        && parsed.getUTCDate() === date;
    })();
    if (!isActivityField(field) || !dayIsValid) {
      throw new EntryQueryValidationError("Invalid entry activity day filter", "invalid_entry_filter_activity_day", { field, day });
    }
    if (byField.has(field) && byField.get(field) !== day) {
      throw new EntryQueryValidationError("Conflicting entry activity day filters", "conflicting_entry_filter_activity_day", { field });
    }
    byField.set(field, day);
  });
  return [...byField.entries()]
    .map(([field, day]) => ({ field, day }))
    .sort((left, right) => left.field.localeCompare(right.field));
}

function normalizeOrthography(value: unknown): OrthographyFilter | null {
  try {
    return orthographyModel.normalizedOrthographyFilter(value);
  } catch (error) {
    throw new EntryQueryValidationError(
      "Invalid entry orthography filter",
      "invalid_entry_filter_orthography",
      // normalizedOrthographyFilter() only throws TypeError.
      { cause: (error as TypeError).message },
    );
  }
}

function normalizeEntryFilter(value: unknown = {}): EntryFilter {
  const source = isPlainRecord(value) ? value : {};
  const tagSource = isPlainRecord(source.tags)
    ? source.tags
    : { values: source.tags, mode: source.tagMode };
  return {
    part: searchNormalization.normalizeStructuralKey(source.part),
    partCount: normalizePartCount(source.partCount),
    partSet: normalizePartSet(source.partSet),
    tags: {
      values: sortedUnique(tagSource.values, searchNormalization.normalizeStructuralKey),
      mode: tagSource.mode === "exact"
        ? "exact"
        : (tagSource.mode === "all" ? "all" : "any"),
    },
    presence: normalizePresence(source.presence),
    sourceCount: normalizeSourceCount(source.sourceCount),
    tagCount: normalizeTagCount(source.tagCount),
    activityDays: normalizeActivityDays(source.activityDays ?? source.activityDay),
    orthography: normalizeOrthography(source.orthography),
  };
}

function parseEntryFilterTransport(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value === "string") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new EntryQueryValidationError("Entry filter is not valid JSON", "invalid_entry_filter_json");
    }
    if (!isPlainRecord(parsed)) {
      throw new EntryQueryValidationError("Entry filter must be an object", "invalid_entry_filter_payload");
    }
    return parsed;
  }
  if (!isPlainRecord(value)) {
    throw new EntryQueryValidationError("Entry filter must be an object", "invalid_entry_filter_payload");
  }
  return value;
}

function hasFlatFilterTransport(source: Record<string, unknown> = {}): boolean {
  return ["part", "tags", "tagMode"]
    .some((key) => Object.hasOwn(source, key) && source[key] !== undefined && source[key] !== null && source[key] !== "");
}

function normalizeEntrySearch(value: unknown = {}): EntrySearchQuery {
  const source = isPlainRecord(value) ? value : {};
  const fields = source.fields || source.searchFields;
  const fuzzyFields = source.fuzzyFields;
  const normalizedFields = [...entrySearchModel.normalizeSearchFields(fields instanceof Set ? [...fields] : fields)].sort();
  const normalizedFuzzyFields = [...entrySearchModel.normalizeFuzzyFields(fuzzyFields instanceof Set ? [...fuzzyFields] : fuzzyFields)]
    .filter((field) => normalizedFields.includes(field))
    .sort();
  return {
    text: String(source.text ?? source.q ?? source.query ?? "").trim(),
    fields: normalizedFields,
    fuzzyFields: normalizedFuzzyFields,
  };
}

function transportFilterInput(query: Record<string, unknown>): Record<string, unknown> {
  return {
    part: query.part,
    tags: query.tags,
    tagMode: query.tagMode,
  };
}

function normalizeEntryQuery(value: unknown = {}, options: EntryQueryLimitOptions = {}): EntryQuery {
  const source = isPlainRecord(value) ? value : {};
  const structuredFilter = parseEntryFilterTransport(source.filter);
  if (structuredFilter && hasFlatFilterTransport(source)) {
    throw new EntryQueryValidationError(
      "Structured and flat entry filters cannot be combined",
      "conflicting_entry_filter_transport",
    );
  }
  const filter = structuredFilter || transportFilterInput(source);
  const search = isPlainRecord(source.search)
    ? source.search
    : {
      text: source.q ?? source.query,
      fields: source.fields ?? source.searchFields,
      fuzzyFields: source.fuzzyFields,
    };
  const page = isPlainRecord(source.page)
    ? source.page
    : source;
  return {
    filter: normalizeEntryFilter(filter),
    search: normalizeEntrySearch(search),
    sort: isEntryQuerySort(source.sort) ? source.sort : "lemmaAsc",
    page: {
      limit: normalizeLimit(page.limit, options),
      cursor: String(page.cursor || ""),
      windowOffset: normalizeNonNegativeInteger(page.windowOffset, null, "invalid_query_window_offset"),
      offset: normalizeNonNegativeInteger(page.offset, 0, "invalid_query_offset"),
    },
  };
}

function isEntryQuerySort(value: unknown): value is EntryQuerySort {
  return typeof value === "string" && ENTRY_QUERY_SORTS.has(value);
}

function entryQueryIdentity(value: Partial<EntryQuery> | Record<string, unknown> = {}): EntryQueryIdentity {
  // A normalized query has all three parts; anything else is normalized first.
  const query = value.filter && value.search && value.page ? value as EntryQuery : normalizeEntryQuery(value);
  const hasSearch = Boolean(query.search.text);
  return {
    filter: normalizeEntryFilter(query.filter),
    search: {
      text: query.search.text,
      fields: hasSearch ? sortedUnique(query.search.fields) : [],
      fuzzyFields: hasSearch ? sortedUnique(query.search.fuzzyFields) : [],
    },
    sort: query.sort,
  };
}

function normalizeEntryFilterFactsRequest(value: unknown = {}): { filters: { id: string; filter: EntryFilter }[] } {
  if (!isPlainRecord(value)) {
    throw new EntryQueryValidationError("Invalid entry filter facts payload", "invalid_entry_filter_facts_payload");
  }
  if (!Array.isArray(value.filters) || !value.filters.length || value.filters.length > ENTRY_FILTER_FACTS_MAX) {
    throw new EntryQueryValidationError("Entry filter facts are required", "invalid_entry_filter_facts", {
      maxFilters: ENTRY_FILTER_FACTS_MAX,
    });
  }
  const ids = new Set<string>();
  const filters = value.filters.map((item: unknown, index: number) => {
    if (!isPlainRecord(item)) {
      throw new EntryQueryValidationError("Invalid entry filter fact", "invalid_entry_filter_fact", { index });
    }
    const id = String(item.id || "").trim();
    if (!id || id.length > 80 || !/^[a-z0-9._-]+$/i.test(id)) {
      throw new EntryQueryValidationError("Invalid entry filter fact ID", "invalid_entry_filter_fact_id", { index, id });
    }
    if (ids.has(id)) {
      throw new EntryQueryValidationError("Duplicate entry filter fact ID", "duplicate_entry_filter_fact_id", { id });
    }
    ids.add(id);
    const unsupportedKeys = Object.keys(item).filter((key) => !["id", "filter"].includes(key));
    const invalidFilter = item.filter !== undefined
      && !isPlainRecord(item.filter);
    if (unsupportedKeys.length || invalidFilter) {
      throw new EntryQueryValidationError("Invalid entry filter fact", "invalid_entry_filter_fact", {
        index,
        unsupportedKeys,
      });
    }
    return {
      id,
      filter: normalizeEntryFilter(item.filter),
    };
  });
  return { filters };
}

function serializeEntryFilter(value: unknown = {}): string {
  return JSON.stringify(normalizeEntryFilter(value));
}

export {
  ENTRY_FILTER_ACTIVITY_FIELDS,
  ENTRY_FILTER_PRESENCE_FIELDS,
  ENTRY_QUERY_LIMIT_DEFAULT,
  ENTRY_QUERY_LIMIT_MAX,
  ENTRY_FILTER_FACTS_MAX,
  ENTRY_QUERY_SORTS,
  EntryQueryValidationError,
  entryQueryIdentity,
  isEntryQuerySort,
  normalizeEntryFilter,
  normalizeEntryFilterFactsRequest,
  normalizeEntryQuery,
  normalizeEntrySearch,
  parseEntryFilterTransport,
  serializeEntryFilter,
};
