// Shape of the JSON returned by the analysis endpoints, before the pages
// turn it into view models. Widget IDs belong to the request.
import type { CountRange, EntryFilter } from "./entry-query-model.mts";

type RangeField = "partCount" | "sourceCount" | "tagCount";
export interface FilterAction {
  type: "entryFilter";
  filter: Partial<Omit<EntryFilter, RangeField>> & Partial<Record<RangeField, Partial<CountRange>>>;
  resultCount: number;
}
type Row = { entryCount: number; action?: FilterAction };
type Activity = { created: (Row & { day: string })[]; updated: (Row & { day: string })[] };
type OrthographyRow = Row & { value: string; occurrenceCount?: number };
type OpenEditor = { type: "view"; target: "editor" };

export interface WidgetData {
  entryCount: { value: number; action?: OpenEditor };
  lexiconSummary: {
    entryCount: number;
    rootEntryCount: number;
    derivedEntryCount: number;
    multiSourceEntryCount: number;
    isolatedRootEntryCount: number;
    action?: OpenEditor;
    rootAction?: FilterAction;
    derivedAction?: FilterAction;
    multiSourceAction?: FilterAction;
    isolatedRootAction?: FilterAction;
  };
  coverageBreakdown: {
    entryTotal: number;
    rows: {
      field: "definition" | "example" | "entryNote" | "ipa";
      coveredEntryCount: number;
      missingEntryCount: number;
      ratio: number;
      itemCount?: number;
      action?: FilterAction;
      missingAction?: FilterAction;
    }[];
  };
  partDistribution: {
    partTypeCount: number;
    noPartOfSpeechCount: number;
    multiPartEntryCount: number;
    noPartAction?: FilterAction;
    multiPartAction?: FilterAction;
    rows: (Row & { part: string })[];
  };
  partSetDistribution: { partSetCount: number; multiPartEntryCount: number; rows: (Row & { parts: string[] })[] };
  tagFrequency: { tagTypeCount: number; rows: (Row & { tag: string })[] };
  tagSetDistribution: {
    tagSetCount: number;
    taggedEntryCount: number;
    untaggedEntryCount: number;
    multiTagEntryCount: number;
    taggedAction?: FilterAction;
    untaggedAction?: FilterAction;
    multiTagAction?: FilterAction;
    rows: (Row & { tags: string[] })[];
  };
  orthographyDistribution: {
    lemmaEntryCount: number;
    wordLengths: OrthographyRow[];
    initials: OrthographyRow[];
    characters: OrthographyRow[];
    bigrams: OrthographyRow[];
  };
  activityPreview: Activity;
  activityDistribution: Activity;
  rootFamilyRanking: {
    familyCount: number;
    rows: { rootId: string; lemma: string; derivedEntryCount: number; action?: { type: "entry"; entryId: string } }[];
  };
}

export type LimitedWidget = "partDistribution" | "partSetDistribution" | "tagFrequency" | "tagSetDistribution" | "activityPreview";
type Widget = { id: string } & (
  | { type: LimitedWidget; limit?: number }
  | { type: Exclude<keyof WidgetData, LimitedWidget>; limit?: never }
);
export interface AnalysisQuery {
  widgets: readonly Widget[];
  source?: never;
  options?: { includeActions?: boolean };
}

export type AnalysisResponse<Q extends AnalysisQuery> = {
  dictionaryId: string;
  generation: number;
  cacheKey: string;
  widgets: { [W in Q["widgets"][number] as W["id"]]: { type: W["type"] } & WidgetData[W["type"]] };
  diagnostics: { computedTasks: string[]; elapsedMs: number };
};
