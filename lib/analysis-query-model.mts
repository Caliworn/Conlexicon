import { isPlainRecord } from "./plain-record.mts";
import type { FilterAction, LimitedWidget, WidgetData } from "./analysis-contract.mts";
import type { OrthographyDistribution, OrthographyFilterCategory } from "./orthography-model.mts";

type WidgetType = keyof WidgetData;
type RankedType = Exclude<LimitedWidget, "activityPreview">;
type Widget =
  | { id: string; type: "activityPreview"; limit: number }
  | { id: string; type: RankedType; limit?: number }
  | { id: string; type: Exclude<WidgetType, LimitedWidget>; limit?: never };
export interface NormalizedAnalysisQuery {
  widgets: Widget[];
  options: { includeActions: boolean };
}
type WidgetResult<K extends WidgetType = WidgetType> = {
  [T in K]: { type: T } & WidgetData[T]
}[K];
type DayRow = { day: string; entryCount: number };
type LabelCount = { displayLabel: string; entryCount: number };
export interface AnalysisTasks {
  entryStats: {
    entryCount: number;
    definitionCount: number;
    definitionEntryCount: number;
    exampleCount: number;
    exampleEntryCount: number;
    noteEntryCount: number;
    ipaEntryCount: number;
    sourceEntryCount: number;
    multiSourceEntryCount: number;
    isolatedRootEntryCount: number;
  };
  partStats: {
    parts: (LabelCount & { part: string })[];
    noPartOfSpeechCount: number;
    multiPartEntryCount: number;
  };
  partSetStats: { partSetCount: number; multiPartEntryCount: number; rows: { parts: string[]; entryCount: number }[] };
  tagStats: { tags: (LabelCount & { tag: string })[] };
  tagSetStats: {
    tagSetCount: number;
    taggedEntryCount: number;
    untaggedEntryCount: number;
    multiTagEntryCount: number;
    rows: { tags: string[]; entryCount: number }[];
  };
  orthographyStats: OrthographyDistribution;
  activityStats: { created: DayRow[]; updated: DayRow[] };
  rootTopology: { familyCount: number; rows: { rootId: string; lemma: string; derivedEntryCount: number }[] };
}
type Task = keyof AnalysisTasks;
type Definition = { tasks: readonly [Task, ...Task[]]; acceptsLimit?: boolean; defaultLimit?: number };

const ANALYSIS_WIDGET_LIMIT_MAX = 50;
const ANALYSIS_WIDGETS_MAX = 16;
const NO_PART_FILTER_VALUE = "__conlexicon_no_part__";

const ANALYSIS_WIDGET_DEFINITIONS = {
  entryCount: { tasks: ["entryStats"] },
  lexiconSummary: { tasks: ["entryStats"] },
  coverageBreakdown: { tasks: ["entryStats"] },
  partDistribution: { tasks: ["partStats"], acceptsLimit: true },
  partSetDistribution: { tasks: ["partSetStats"], acceptsLimit: true },
  tagFrequency: { tasks: ["tagStats"], acceptsLimit: true },
  tagSetDistribution: { tasks: ["tagSetStats"], acceptsLimit: true },
  orthographyDistribution: { tasks: ["orthographyStats"] },
  activityPreview: { tasks: ["activityStats"], defaultLimit: 6 },
  activityDistribution: { tasks: ["activityStats"] },
  rootFamilyRanking: { tasks: ["rootTopology"] },
} as const satisfies Record<WidgetType, Definition>;

class AnalysisQueryValidationError extends Error {
  readonly code: string;
  readonly details?: unknown;

  constructor(message: string, code: string, details?: unknown) {
    super(message);
    this.name = "AnalysisQueryValidationError";
    this.code = code;
    this.details = details;
  }
}

function normalizeLimit(value: unknown, type: WidgetType) {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (!/^\d+$/.test(String(value))) {
    throw new AnalysisQueryValidationError("Invalid analysis widget limit", "invalid_analysis_widget_limit", { type, value });
  }
  const limit = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > ANALYSIS_WIDGET_LIMIT_MAX) {
    throw new AnalysisQueryValidationError("Invalid analysis widget limit", "invalid_analysis_widget_limit", { type, value });
  }
  return limit;
}

function isWidgetType(type: string): type is WidgetType {
  return Object.hasOwn(ANALYSIS_WIDGET_DEFINITIONS, type);
}

function isRanking(type: WidgetType): type is RankedType {
  return "acceptsLimit" in ANALYSIS_WIDGET_DEFINITIONS[type];
}

function normalizeAnalysisWidget(widget: unknown, index: number): Widget {
  if (!isPlainRecord(widget)) {
    throw new AnalysisQueryValidationError("Invalid analysis widget", "invalid_analysis_widget", { index });
  }
  const id = String(widget.id || "").trim();
  if (!id || id.length > 80 || !/^[a-z0-9._-]+$/i.test(id)) {
    throw new AnalysisQueryValidationError("Invalid analysis widget ID", "invalid_analysis_widget_id", { index, id });
  }
  const type = String(widget.type || "").trim();
  if (!isWidgetType(type)) {
    throw new AnalysisQueryValidationError("Unsupported analysis widget", "unsupported_analysis_widget", { index, type });
  }
  if (type === "activityPreview") {
    const limit = normalizeLimit(widget.limit, type) ?? ANALYSIS_WIDGET_DEFINITIONS[type].defaultLimit;
    return { id, type, limit };
  }
  if (isRanking(type)) {
    const limit = normalizeLimit(widget.limit, type);
    return { id, type, ...(limit === undefined ? {} : { limit }) };
  }
  if (widget.limit !== undefined) {
    throw new AnalysisQueryValidationError("Analysis widget does not accept a limit", "invalid_analysis_widget_limit", { type, value: widget.limit });
  }
  return { id, type };
}

function normalizeAnalysisQuery(value: unknown = {}): NormalizedAnalysisQuery {
  if (!isPlainRecord(value)) {
    throw new AnalysisQueryValidationError("Invalid analysis query payload", "invalid_analysis_query_payload");
  }
  if (!Array.isArray(value.widgets) || !value.widgets.length || value.widgets.length > ANALYSIS_WIDGETS_MAX) {
    throw new AnalysisQueryValidationError("Analysis widgets are required", "invalid_analysis_widgets", {
      maxWidgets: ANALYSIS_WIDGETS_MAX,
    });
  }
  const widgets = value.widgets.map(normalizeAnalysisWidget);
  const ids = new Set<string>();
  widgets.forEach((widget) => {
    if (ids.has(widget.id)) {
      throw new AnalysisQueryValidationError("Duplicate analysis widget ID", "duplicate_analysis_widget_id", { id: widget.id });
    }
    ids.add(widget.id);
  });
  const options = isPlainRecord(value.options) ? value.options : {};
  return {
    widgets,
    options: {
      includeActions: options.includeActions !== false,
    },
  };
}

function planAnalysisQuery(query: NormalizedAnalysisQuery) {
  const tasks = new Set<Task>();
  let activityLimit = 0;
  let fullActivity = false;
  for (const widget of query.widgets) {
    for (const task of ANALYSIS_WIDGET_DEFINITIONS[widget.type].tasks) tasks.add(task);
    if (widget.type === "activityDistribution") fullActivity = true;
    if (widget.type === "activityPreview") activityLimit = Math.max(activityLimit, widget.limit);
  }
  return { tasks: [...tasks], activityLimit: fullActivity ? null : activityLimit };
}

function entryFilterAction(filter: FilterAction["filter"], resultCount: number): FilterAction {
  return {
    type: "entryFilter",
    resultCount,
    filter,
  };
}

function coverageWidget(
  task: AnalysisTasks["entryStats"], includeActions: boolean,
): WidgetResult<"coverageBreakdown"> {
  const entryCount = task.entryCount;
  const fields = [
    ["definition", task.definitionEntryCount, task.definitionCount],
    ["example", task.exampleEntryCount, task.exampleCount],
    ["entryNote", task.noteEntryCount, null],
    ["ipa", task.ipaEntryCount, null],
  ] as const;
  return {
    type: "coverageBreakdown",
    entryTotal: entryCount,
    rows: fields.map(([field, rawCount, rawItemCount]) => {
      const coveredEntryCount = rawCount;
      const missingEntryCount = Math.max(0, entryCount - coveredEntryCount);
      return {
        field,
        coveredEntryCount,
        missingEntryCount,
        ratio: entryCount ? coveredEntryCount / entryCount : 0,
        ...(rawItemCount === null ? {} : { itemCount: rawItemCount }),
        ...(includeActions ? {
          action: entryFilterAction({ presence: [{ field, present: true }] }, coveredEntryCount),
          missingAction: entryFilterAction({ presence: [{ field, present: false }] }, missingEntryCount),
        } : {}),
      };
    }),
  };
}

function lexiconSummaryWidget(
  task: AnalysisTasks["entryStats"], includeActions: boolean,
): WidgetResult<"lexiconSummary"> {
  const entryCount = task.entryCount;
  const derivedEntryCount = task.sourceEntryCount;
  const rootEntryCount = Math.max(0, entryCount - derivedEntryCount);
  const multiSourceEntryCount = task.multiSourceEntryCount;
  const { isolatedRootEntryCount } = task;
  return {
    type: "lexiconSummary",
    entryCount,
    rootEntryCount,
    derivedEntryCount,
    multiSourceEntryCount,
    isolatedRootEntryCount,
    ...(includeActions ? {
      action: { type: "view", target: "editor" },
      rootAction: entryFilterAction({ presence: [{ field: "source", present: false }] }, rootEntryCount),
      derivedAction: entryFilterAction({ presence: [{ field: "source", present: true }] }, derivedEntryCount),
      multiSourceAction: entryFilterAction({ sourceCount: { min: 2 } }, multiSourceEntryCount),
      // Roots that nothing derives from: no source records and no bound references.
      isolatedRootAction: entryFilterAction({
        presence: [{ field: "source", present: false }, { field: "derivedEntries", present: false }],
      }, isolatedRootEntryCount),
    } : {}),
  };
}

function ranking<T>(rows: T[], limit: number | undefined) {
  return limit === undefined ? rows : rows.slice(0, limit);
}

function partDistributionWidget(
  task: AnalysisTasks["partStats"], widget: { limit?: number }, includeActions: boolean,
): WidgetResult<"partDistribution"> {
  const rows = [...task.parts];
  const noPartOfSpeechCount = task.noPartOfSpeechCount;
  const multiPartEntryCount = task.multiPartEntryCount;
  if (task.noPartOfSpeechCount > 0) {
    rows.push({
      part: NO_PART_FILTER_VALUE,
      displayLabel: "",
      entryCount: noPartOfSpeechCount,
    });
  }
  rows.sort((left, right) => (
    right.entryCount - left.entryCount
    || (left.displayLabel || left.part).localeCompare(right.displayLabel || right.part, "zh-CN")
  ));
  return {
    type: "partDistribution",
    partTypeCount: task.parts.filter((row) => row.entryCount > 0).length,
    noPartOfSpeechCount,
    multiPartEntryCount,
    ...(includeActions ? {
      noPartAction: entryFilterAction({ part: NO_PART_FILTER_VALUE }, noPartOfSpeechCount),
      multiPartAction: entryFilterAction({ partCount: { min: 2 } }, multiPartEntryCount),
    } : {}),
    rows: ranking(rows, widget.limit).map((row) => ({
      part: row.part,
      entryCount: row.entryCount,
      ...(includeActions && row.entryCount > 0 ? {
        action: entryFilterAction({ part: row.part }, row.entryCount),
      } : {}),
    })),
  };
}

// Only sets of two or more parts; single parts are partDistribution rows.
function partSetDistributionWidget(
  task: AnalysisTasks["partSetStats"], widget: { limit?: number }, includeActions: boolean,
): WidgetResult<"partSetDistribution"> {
  const { rows } = task;
  return {
    type: "partSetDistribution",
    partSetCount: task.partSetCount,
    multiPartEntryCount: task.multiPartEntryCount,
    rows: ranking(rows, widget.limit).map((row) => ({
      parts: row.parts,
      entryCount: row.entryCount,
      ...(includeActions ? {
        action: entryFilterAction({ partSet: row.parts }, row.entryCount),
      } : {}),
    })),
  };
}

function tagFrequencyWidget(
  task: AnalysisTasks["tagStats"], widget: { limit?: number }, includeActions: boolean,
): WidgetResult<"tagFrequency"> {
  const rows = [...task.tags]
    .sort((left, right) => (
      right.entryCount - left.entryCount
      || (left.displayLabel || left.tag).localeCompare(right.displayLabel || right.tag, "zh-CN")
    ));
  return {
    type: "tagFrequency",
    tagTypeCount: rows.length,
    rows: ranking(rows, widget.limit).map((row) => ({
      tag: row.tag,
      entryCount: row.entryCount,
      ...(includeActions ? {
        action: entryFilterAction({ tags: { values: [row.tag], mode: "any" } }, row.entryCount),
      } : {}),
    })),
  };
}

function tagSetDistributionWidget(
  task: AnalysisTasks["tagSetStats"], widget: { limit?: number }, includeActions: boolean,
): WidgetResult<"tagSetDistribution"> {
  const { rows } = task;
  const taggedEntryCount = task.taggedEntryCount;
  const untaggedEntryCount = task.untaggedEntryCount;
  const multiTagEntryCount = task.multiTagEntryCount;
  return {
    type: "tagSetDistribution",
    tagSetCount: task.tagSetCount,
    taggedEntryCount,
    untaggedEntryCount,
    multiTagEntryCount,
    ...(includeActions ? {
      taggedAction: entryFilterAction(
        { presence: [{ field: "tag", present: true }] },
        taggedEntryCount,
      ),
      untaggedAction: entryFilterAction(
        { presence: [{ field: "tag", present: false }] },
        untaggedEntryCount,
      ),
      multiTagAction: entryFilterAction(
        { tagCount: { min: 2 } },
        multiTagEntryCount,
      ),
    } : {}),
    rows: ranking(rows, widget.limit).map((row) => ({
      tags: row.tags,
      entryCount: row.entryCount,
      ...(includeActions ? {
        action: entryFilterAction({ tags: { values: row.tags, mode: "exact" } }, row.entryCount),
      } : {}),
    })),
  };
}

function orthographyRows(
  rows: { value: string; entryCount: number; occurrenceCount?: number }[],
  category: OrthographyFilterCategory, includeActions: boolean,
) {
  return rows.map((row) => ({
    value: row.value,
    entryCount: row.entryCount,
    ...(row.occurrenceCount === undefined ? {} : {
      occurrenceCount: row.occurrenceCount,
    }),
    ...(includeActions ? {
      action: entryFilterAction({
        orthography: { category, value: row.value },
      }, row.entryCount),
    } : {}),
  }));
}

function orthographyDistributionWidget(
  task: AnalysisTasks["orthographyStats"], includeActions: boolean,
): WidgetResult<"orthographyDistribution"> {
  return {
    type: "orthographyDistribution",
    lemmaEntryCount: task.lemmaEntryCount,
    wordLengths: orthographyRows(task.wordLengths, "length", includeActions),
    initials: orthographyRows(task.initials, "initial", includeActions),
    characters: orthographyRows(task.characters, "character", includeActions),
    bigrams: orthographyRows(task.bigrams, "bigram", includeActions),
  };
}

function activityRows(rows: DayRow[], field: "created" | "updated", includeActions: boolean) {
  return rows.map((row) => ({
    day: row.day,
    entryCount: row.entryCount,
    ...(includeActions ? {
      action: entryFilterAction({ activityDays: [{ field, day: row.day }] }, row.entryCount),
    } : {}),
  }));
}

function activityPreviewWidget(
  task: AnalysisTasks["activityStats"], widget: { limit: number }, includeActions: boolean,
): WidgetResult<"activityPreview"> {
  const created = activityRows(task.created.slice(-widget.limit), "created", includeActions);
  const updated = activityRows(task.updated.slice(-widget.limit), "updated", includeActions);
  return {
    type: "activityPreview",
    created,
    updated,
  };
}

function activityDistributionWidget(
  task: AnalysisTasks["activityStats"], includeActions: boolean,
): WidgetResult<"activityDistribution"> {
  return {
    type: "activityDistribution",
    created: activityRows(task.created, "created", includeActions),
    updated: activityRows(task.updated, "updated", includeActions),
  };
}

function rootFamilyRankingWidget(
  task: AnalysisTasks["rootTopology"], includeActions: boolean,
): WidgetResult<"rootFamilyRanking"> {
  return {
    type: "rootFamilyRanking",
    familyCount: task.familyCount,
    rows: task.rows.map((row) => ({
      rootId: row.rootId,
      lemma: row.lemma,
      derivedEntryCount: row.derivedEntryCount,
      ...(includeActions ? {
        action: { type: "entry", entryId: row.rootId },
      } : {}),
    })),
  };
}

function buildAnalysisWidgets(query: NormalizedAnalysisQuery, tasks: Partial<AnalysisTasks>): Record<string, WidgetResult> {
  const { includeActions } = query.options;
  // The repository executes all tasks in this query's plan before projecting any rows.
  type TaskFor<T extends WidgetType> = typeof ANALYSIS_WIDGET_DEFINITIONS[T]["tasks"][0];
  function input<T extends WidgetType>(type: T): AnalysisTasks[TaskFor<T>] {
    const key: TaskFor<T> = ANALYSIS_WIDGET_DEFINITIONS[type].tasks[0];
    return tasks[key]!;
  }
  function project(widget: Widget): WidgetResult {
    switch (widget.type) {
      case "entryCount":
        return {
          type: "entryCount",
          value: input(widget.type).entryCount,
          ...(includeActions ? { action: { type: "view", target: "editor" } } : {}),
        };
      case "lexiconSummary": return lexiconSummaryWidget(input(widget.type), includeActions);
      case "coverageBreakdown": return coverageWidget(input(widget.type), includeActions);
      case "partDistribution": return partDistributionWidget(input(widget.type), widget, includeActions);
      case "partSetDistribution": return partSetDistributionWidget(input(widget.type), widget, includeActions);
      case "tagFrequency": return tagFrequencyWidget(input(widget.type), widget, includeActions);
      case "tagSetDistribution": return tagSetDistributionWidget(input(widget.type), widget, includeActions);
      case "orthographyDistribution": return orthographyDistributionWidget(input(widget.type), includeActions);
      case "activityPreview": return activityPreviewWidget(input(widget.type), widget, includeActions);
      case "activityDistribution": return activityDistributionWidget(input(widget.type), includeActions);
      case "rootFamilyRanking": return rootFamilyRankingWidget(input(widget.type), includeActions);
    }
  }
  return Object.fromEntries(query.widgets.map((widget): [string, WidgetResult] => [widget.id, project(widget)]));
}

export {
  ANALYSIS_WIDGET_DEFINITIONS,
  ANALYSIS_WIDGET_LIMIT_MAX,
  ANALYSIS_WIDGETS_MAX,
  AnalysisQueryValidationError,
  buildAnalysisWidgets,
  normalizeAnalysisQuery,
  planAnalysisQuery,
};
