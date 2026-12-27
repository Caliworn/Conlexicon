import { EntryQueryValidationError, entryQueryIdentity, normalizeEntryQuery } from "./entry-query-model.mts";
import type { EntryQueryPage, EntryQuerySort, EntrySearchQuery } from "./entry-query-model.mts";
import type { FeatureSource } from "./api-contract.mts";
import { isPlainRecord } from "./plain-record.mts";

export interface FeatureSelectors {
  ipaAutoCompare: ReturnType<typeof normalizeIpaAutoCompareView>;
  ipaDistribution: ReturnType<typeof normalizeIpaDistributionView>;
  morphologyAnalysis: ReturnType<typeof normalizeMorphologyAnalysisView>;
}
export type FeatureView = FeatureSelectors[FeatureSource["type"]] & {
  value?: string;
  scope?: string;
  search: EntrySearchQuery & { rawText?: string };
  sort: EntryQuerySort;
};
export interface FeatureItemsQuery {
  source: FeatureSource;
  responseMode: "items";
  view: FeatureView;
  page: EntryQueryPage;
}
export type FeatureLocationQuery = FeatureItemsQuery & { entryId: string };
export type FeatureQuery = FeatureItemsQuery | { source: FeatureSource; responseMode: "summary" };

const FEATURE_RESULT_SOURCE_TYPE = "ipaAutoCompare";
const FEATURE_RESULT_SOURCE_VERSION = 1;
const IPA_DISTRIBUTION_SOURCE_TYPE = "ipaDistribution";
const IPA_DISTRIBUTION_SOURCE_VERSION = 1;
const MORPHOLOGY_ANALYSIS_SOURCE_TYPE = "morphologyAnalysis";
const MORPHOLOGY_ANALYSIS_SOURCE_VERSION = 1;
const FEATURE_RESULT_CATEGORIES = new Set([
  "match",
  "looseMismatch",
  "strictMismatch",
] as const);
const IPA_DISTRIBUTION_CATEGORIES = new Set([
  "unit",
  "initial",
  "final",
  "syllableCount",
] as const);
const MORPHOLOGY_ANALYSIS_CATEGORIES = new Set([
  "assignment",
  "mode",
  "table",
  "override",
  "overrideTable",
] as const);
const MORPHOLOGY_OVERRIDE_SCOPES = new Set(["any", "active", "inactive"] as const);
const FEATURE_RESULT_PAGE_LIMIT_DEFAULT = 200;
const FEATURE_RESULT_PAGE_LIMIT_MAX = 200;
const FEATURE_RESULT_RESPONSE_MODES = new Set(["items", "summary"]);

class FeatureResultQueryValidationError extends Error {
  readonly code: string;
  readonly details?: unknown;

  constructor(message: string, code: string, details?: unknown) {
    super(message);
    this.name = "FeatureResultQueryValidationError";
    this.code = code;
    this.details = details;
  }
}

function isMember<T extends string>(choices: ReadonlySet<T>, key: string): key is T {
  const values: ReadonlySet<string> = choices;
  return values.has(key);
}

function assertObject(value: unknown, code: string, message: string) {
  if (!isPlainRecord(value)) {
    throw new FeatureResultQueryValidationError(message, code);
  }
  return value;
}

function normalizeIpaAutoCompareView(view: Record<string, unknown>) {
  const category = String(view.category || "match").trim();
  if (!isMember(FEATURE_RESULT_CATEGORIES, category)) {
    throw new FeatureResultQueryValidationError(
      "Unsupported feature result category",
      "invalid_feature_result_category",
      { category },
    );
  }
  return { category };
}

function normalizeIpaDistributionView(view: Record<string, unknown>) {
  const category = String(view.category || "").trim();
  if (!isMember(IPA_DISTRIBUTION_CATEGORIES, category)) {
    throw new FeatureResultQueryValidationError(
      "Unsupported IPA distribution category",
      "invalid_feature_result_category",
      { category },
    );
  }
  const rawValue = String(view.value ?? "").trim();
  if (!rawValue) {
    throw new FeatureResultQueryValidationError(
      "IPA distribution value is required",
      "invalid_feature_result_value",
      { category },
    );
  }
  if (category === "syllableCount") {
    const syllableCount = Number(rawValue);
    if (!Number.isSafeInteger(syllableCount) || syllableCount < 1) {
      throw new FeatureResultQueryValidationError(
        "Invalid IPA distribution syllable count",
        "invalid_feature_result_value",
        { category, value: view.value },
      );
    }
    return { category, value: String(syllableCount) };
  }
  return { category, value: rawValue };
}

function normalizeMorphologyAnalysisView(view: Record<string, unknown>) {
  const category = String(view.category || "").trim();
  if (!isMember(MORPHOLOGY_ANALYSIS_CATEGORIES, category)) {
    throw new FeatureResultQueryValidationError(
      "Unsupported morphology analysis category",
      "invalid_feature_result_category",
      { category },
    );
  }
  const value = String(view.value ?? "").trim();
  const allowedValues: Partial<Record<typeof category, ReadonlySet<string>>> = {
    assignment: new Set(["assigned", "unassigned"]),
    mode: new Set(["auto", "manual"]),
    override: MORPHOLOGY_OVERRIDE_SCOPES,
  };
  const allowed = allowedValues[category];
  if (allowed ? !allowed.has(value) : !value) {
    throw new FeatureResultQueryValidationError(
      "Invalid morphology analysis value",
      "invalid_feature_result_value",
      { category, value: view.value },
    );
  }

  const acceptsScope = category === "overrideTable";
  if (!acceptsScope && Object.hasOwn(view, "scope")) {
    throw new FeatureResultQueryValidationError(
      "Morphology analysis scope is not valid for this category",
      "invalid_feature_result_value",
      { category, scope: view.scope },
    );
  }
  if (!acceptsScope) {
    return { category, value };
  }
  const scope = view.scope === undefined ? "any" : String(view.scope).trim();
  if (!isMember(MORPHOLOGY_OVERRIDE_SCOPES, scope)) {
    throw new FeatureResultQueryValidationError(
      "Invalid morphology analysis scope",
      "invalid_feature_result_value",
      { category, scope: view.scope },
    );
  }
  return { category, value, scope };
}

const FEATURE_RESULT_SOURCE_DEFINITIONS = {
  [FEATURE_RESULT_SOURCE_TYPE]: { version: FEATURE_RESULT_SOURCE_VERSION, normalizeView: normalizeIpaAutoCompareView },
  [IPA_DISTRIBUTION_SOURCE_TYPE]: { version: IPA_DISTRIBUTION_SOURCE_VERSION, normalizeView: normalizeIpaDistributionView },
  [MORPHOLOGY_ANALYSIS_SOURCE_TYPE]: { version: MORPHOLOGY_ANALYSIS_SOURCE_VERSION, normalizeView: normalizeMorphologyAnalysisView },
} as const;

function isSourceType(type: string): type is keyof typeof FEATURE_RESULT_SOURCE_DEFINITIONS {
  return Object.hasOwn(FEATURE_RESULT_SOURCE_DEFINITIONS, type);
}

function normalizeFeatureResultSource(value: unknown): FeatureSource {
  const source = assertObject(
    value,
    "invalid_feature_result_source",
    "Feature result source is required",
  );
  const type = String(source.type || "").trim();
  if (!isSourceType(type)) {
    throw new FeatureResultQueryValidationError(
      "Unsupported feature result source",
      "unsupported_feature_result_source",
      { type },
    );
  }
  const version = Number(source.version);
  if (version !== FEATURE_RESULT_SOURCE_DEFINITIONS[type].version) {
    throw new FeatureResultQueryValidationError(
      "Unsupported feature result source version",
      "invalid_feature_result_source_version",
      { type, version: source.version },
    );
  }
  const options = source.options === undefined
    ? {}
    : assertObject(
      source.options,
      "invalid_feature_result_source_options",
      "Invalid feature result source options",
    );
  const unsupportedOptions = Object.keys(options);
  if (unsupportedOptions.length) {
    throw new FeatureResultQueryValidationError(
      "Unsupported feature result source options",
      "invalid_feature_result_source_options",
      { unsupportedOptions },
    );
  }
  return {
    type,
    version,
    options: {},
  };
}

function normalizeFeatureResultQuery(value: unknown = {}): FeatureQuery {
  const request = assertObject(
    value,
    "invalid_feature_result_query_payload",
    "Invalid feature result query payload",
  );
  const source = normalizeFeatureResultSource(request.source);
  const responseMode = String(request.responseMode || "items").trim();
  if (!FEATURE_RESULT_RESPONSE_MODES.has(responseMode)) {
    throw new FeatureResultQueryValidationError(
      "Unsupported feature result response mode",
      "invalid_feature_result_response_mode",
      { responseMode },
    );
  }
  if (responseMode === "summary") {
    const unsupportedFields = ["view", "page"].filter((field) => request[field] !== undefined);
    if (unsupportedFields.length) {
      throw new FeatureResultQueryValidationError(
        "Summary feature result queries do not accept view or page",
        "invalid_feature_result_summary_request",
        { unsupportedFields },
      );
    }
    return {
      source,
      responseMode,
    };
  }
  return normalizeItems(source, request);
}

function normalizeItems(source: FeatureSource, request: Record<string, unknown>): FeatureItemsQuery {
  const responseMode = "items";
  const view = request.view === undefined
    ? {}
    : assertObject(
      request.view,
      "invalid_feature_result_view",
      "Invalid feature result query view",
    );
  const normalizedView = FEATURE_RESULT_SOURCE_DEFINITIONS[source.type].normalizeView(view);

  let entryQuery;
  try {
    entryQuery = normalizeEntryQuery({
      search: view.search,
      sort: view.sort,
      page: request.page,
    }, {
      defaultLimit: FEATURE_RESULT_PAGE_LIMIT_DEFAULT,
      maxLimit: FEATURE_RESULT_PAGE_LIMIT_MAX,
    });
  } catch (error) {
    if (error instanceof EntryQueryValidationError) {
      throw new FeatureResultQueryValidationError(error.message, error.code, error.details);
    }
    throw error;
  }

  return {
    source,
    responseMode,
    view: {
      ...normalizedView,
      search: entryQuery.search,
      sort: entryQuery.sort,
    },
    page: entryQuery.page,
  };
}

function normalizeFeatureResultLocationQuery(value: unknown = {}): FeatureLocationQuery {
  const request = assertObject(
    value,
    "invalid_feature_result_location_payload",
    "Invalid feature result location payload",
  );
  const entryId = String(request.entryId || "").trim();
  if (!entryId) {
    throw new FeatureResultQueryValidationError(
      "Feature result location entry ID is required",
      "invalid_feature_result_location_entry_id",
    );
  }
  if (request.responseMode !== undefined && String(request.responseMode).trim() !== "items") {
    throw new FeatureResultQueryValidationError(
      "Feature result location only supports item responses",
      "invalid_feature_result_response_mode",
      { responseMode: request.responseMode },
    );
  }
  const query = normalizeItems(normalizeFeatureResultSource(request.source), {
    view: request.view,
    page: {
      ...(isPlainRecord(request.page) ? request.page : {}),
      cursor: "",
      windowOffset: null,
      offset: 0,
    },
  });
  return { ...query, entryId };
}

function featureResultSourceIdentity(source: unknown) {
  return normalizeFeatureResultSource(source);
}

function featureResultViewIdentity(query: FeatureQuery) {
  const normalized = query.source && "view" in query && query.view && query.page
    ? query
    : normalizeFeatureResultQuery(query);
  if (normalized.responseMode === "summary") {
    throw new TypeError("Summary feature result queries do not have a view identity.");
  }
  return {
    source: featureResultSourceIdentity(normalized.source),
    category: normalized.view.category,
    ...(normalized.view.value === undefined ? {} : { value: normalized.view.value }),
    ...(normalized.view.scope === undefined ? {} : { scope: normalized.view.scope }),
    ...entryQueryIdentity({
      filter: {},
      search: normalized.view.search,
      sort: normalized.view.sort,
      page: normalized.page,
    }),
  };
}

export {
  FEATURE_RESULT_CATEGORIES,
  FEATURE_RESULT_PAGE_LIMIT_DEFAULT,
  FEATURE_RESULT_PAGE_LIMIT_MAX,
  FEATURE_RESULT_RESPONSE_MODES,
  FEATURE_RESULT_SOURCE_TYPE,
  FEATURE_RESULT_SOURCE_VERSION,
  IPA_DISTRIBUTION_CATEGORIES,
  IPA_DISTRIBUTION_SOURCE_TYPE,
  IPA_DISTRIBUTION_SOURCE_VERSION,
  MORPHOLOGY_ANALYSIS_CATEGORIES,
  MORPHOLOGY_ANALYSIS_SOURCE_TYPE,
  MORPHOLOGY_ANALYSIS_SOURCE_VERSION,
  MORPHOLOGY_OVERRIDE_SCOPES,
  FeatureResultQueryValidationError,
  featureResultSourceIdentity,
  featureResultViewIdentity,
  normalizeFeatureResultLocationQuery,
  normalizeFeatureResultQuery,
  normalizeFeatureResultSource,
};
