// Request and response bodies of the HTTP API (docs/API_CONTRACT.md), shared by the server that
// builds them and the pages that read them. Types only: both sides import them with import type,
// so stripping leaves nothing and the browser never loads this file. These are the shapes on the
// wire, kept apart from the domain objects and the SQLite rows even where the fields agree.
import type { AnalysisQuery, AnalysisResponse } from "./analysis-contract.mts";
import type { DictionarySettings, UiDensity, UiSkin } from "./dictionary-data-model.mts";
import type { EntryFilter, EntryQuerySort, EntrySearchQuery } from "./entry-query-model.mts";
import type { EntrySearchValueRecord } from "./entry-search-model.mts";
import type { IpaRule, IpaSyllableSettings } from "./ipa-model.mts";
import type { CoordinateMapping } from "./morphology-draft-model.mts";
import type { EntryMorphologyTable, Morphology, MorphologyMode, MorphologyTable } from "./morphology-model.mts";
import type { SourceReference } from "./source-reference-model.mts";

// Entry details are complete. A saved example always identifies its corpus item.
export interface SavedDefinition {
  id: string;
  meaning: string;
  note: string;
  tags: string[];
  examples: { itemId: string; content: string }[];
}

export interface EntryDetail {
  id: string;
  lemma: string;
  pronunciation: string;
  tags: string[];
  definitions: SavedDefinition[];
  etymology: { sources: SourceReference[]; description: string };
  notes: string;
  morphologyMode: MorphologyMode;
  morphologyTables: EntryMorphologyTable[];
  createdAt: string;
  updatedAt: string;
}

// The list, related entries and source candidates use the same summary.
// Definition previews carry their own parts of speech, without examples.
export interface EntrySummary {
  id: string;
  lemma: string;
  pronunciation: string;
  tags: string[];
  effectiveTags: string[];
  definitionPreviews: { id: string; position: number; meaning: string; parts: string[] }[];
  createdAt: string;
  updatedAt: string;
  parts: string[];
}

export interface EntryRelations {
  entryId: string;
  sources: {
    sourceText: string;
    targetEntryId: string;
    matchedEntryId: string;
    matchedLemma: string;
    matchedEntry: EntrySummary | null;
  }[];
  derivedEntries: EntrySummary[];
}

// Omitted fields get their model defaults, including on a full PUT. The client
// may send the text of an existing example but only the link is authoritative.
export type ExampleWrite =
  | { itemId: string; content?: string }
  | { itemId?: never; content: string };

export interface DefinitionWrite {
  id?: string;
  meaning?: string;
  note?: string;
  tags?: string[];
  examples?: ExampleWrite[];
}

export interface EntryWriteFields {
  lemma?: string;
  pronunciation?: string;
  tags?: string[];
  definitions?: DefinitionWrite[];
  etymology?: { sources?: SourceReference[]; description?: string };
  notes?: string;
  morphologyMode?: MorphologyMode;
  morphologyTables?: (Pick<EntryMorphologyTable, "tableId"> & Partial<EntryMorphologyTable>)[];
  createdAt?: string;
  updatedAt?: string;
}

// Explicit exclusions also apply to objects passed through variables.
export type NewEntry = EntryWriteFields & { id?: never };
export type EntryUpdate = EntryWriteFields & { id?: string };
type DirectOrWrapped<T> = (T & { entry?: never; sourceBinding?: never })
  | { entry: T; id?: never; sourceBinding?: never };

export interface SourceBinding {
  ownerEntryId: string;
  sourcePosition: number;
  expectedUpdatedAt: string;
  expectedSources: SourceReference[];
}

export type EntryPatch = Partial<Pick<EntryDetail, "pronunciation" | "tags">>;

export interface EntryWriteResponse {
  entry: EntryDetail;
  summary: { entryCount: number; rootCount: number };
  tagRegistry?: TagRegistryRow[];
}

export interface CreateSourceResponse extends EntryWriteResponse {
  ownerEntry: EntryDetail;
}

// Tag registry (docs/API_CONTRACT.md, tag registry).

export interface TagRegistryRow {
  tag: string;
  partOfSpeech: boolean;
  displayLabel: string;
  color: string;
  displayAmbiguous: boolean;
}

// A row with the number of entries that use the tag, as GET /tag-registry and the change
// endpoint return it.
export interface TagUsageRow extends TagRegistryRow {
  entryCount: number;
}

export interface TagAdd {
  op: "add";
  tag: string;
  partOfSpeech: boolean;
}

// before: the tag in the target zone to go in front of; null is the end of the zone.
export interface TagMove {
  op: "move";
  tag: string;
  partOfSpeech: boolean;
  before: string | null;
}

// Only the fields given change, and at least one is given.
export type TagUpdate =
  | { op: "update"; tag: string; displayLabel: string; color?: string }
  | { op: "update"; tag: string; displayLabel?: string; color: string };

export interface TagDelete {
  op: "delete";
  tag: string;
}

// The body of POST /api/dictionaries/:id/tag-registry/changes.
export type TagRegistryChange = TagAdd | TagMove | TagUpdate | TagDelete;

export interface TagRegistryChangeResponse {
  id: string;
  updatedAt: string;
  tagRegistry: TagUsageRow[];
}

// The editor keeps complete text fields. Missing fields on the wire have
// the same defaults as the ordinary PUTs.
export interface LanguageDocs {
  markdown: string;
}

export interface CorpusText {
  name: string;
  group: string;
  content: string;
}

export interface CorpusItemDetail extends CorpusText {
  id: string;
  linkCount: number;
  createdAt: string;
  updatedAt: string;
}

export type CorpusMove =
  | { beforeItemId: string; afterItemId?: never }
  | { afterItemId: string; beforeItemId?: never };

export interface CorpusLink {
  entryId: string;
  lemma: string;
  definitionId: string;
  definitionPosition: number;
  meaning: string;
  parts: string[];
}

interface DictionaryWrite {
  id: string;
  updatedAt: string;
}

export interface DictionaryFields {
  name: string;
  language: string;
  description: string;
}

interface DictionaryMetadata extends DictionaryWrite, DictionaryFields {
  createdAt: string;
}

export interface DictionaryIndexRow extends DictionaryMetadata {
  summary: EntryWriteResponse["summary"];
}

interface DictionaryModules {
  settings: DictionarySettings;
  tagRegistry: TagRegistryRow[];
  docs: LanguageDocs;
  morphology: Morphology;
}

export type DictionaryWorkspace = DictionaryIndexRow & DictionaryModules;

// The portable form carries example text once in corpus.items. Stored
// settings and docs can omit fields introduced after the dictionary was saved.
type ExportDefinition = Omit<SavedDefinition, "examples"> & { examples: { itemId: string }[] };
type ExportEntry = Omit<EntryDetail, "definitions"> & { definitions: ExportDefinition[] };
type ExportCorpusItem = CorpusText & { id: string; createdAt: string | null; updatedAt: string | null };
export interface DictionaryExport extends DictionaryMetadata {
  settings: Partial<DictionarySettings>;
  docs: Partial<LanguageDocs>;
  morphology: Morphology;
  tagRegistry: Omit<TagRegistryRow, "displayAmbiguous">[];
  corpus: { items: ExportCorpusItem[] };
  entries: ExportEntry[];
}

// The manager sends only the three editable fields. The ID is assigned by
// the server on creation and belongs in the path on an update.
type DictionaryFormBody = DictionaryFields & { id?: never };
type SettingsChange = Partial<DictionarySettings>;
type Symbols = string | string[];
type IpaChange = {
  mappings?: Partial<IpaRule>[];
  syllable?: { [K in keyof IpaSyllableSettings]?: K extends "separator" ? string : Symbols };
  defaultStress?: number | string;
  unstressMonosyllables?: boolean;
};
type IpaBody = ((IpaChange & { ipa?: never }) | { ipa: IpaChange }) & { ipaKeyboard?: Symbols };

export interface SettingsSaveResponse extends DictionaryWrite {
  settings: DictionarySettings;
}

export interface MorphologyReferences {
  referenceCount: number;
  targets: { tableId: string; rowId?: string; columnId?: string; entryCount: number }[];
}

export interface TemplateSnapshot {
  morphology: Morphology;
  coordinateMappings: CoordinateMapping[];
}

export type TemplateSubmission = TemplateSnapshot & (
  | { confirmReferenceRemoval?: never; confirmedReferences?: never }
  | { confirmReferenceRemoval: true; confirmedReferences: MorphologyReferences }
);

export interface MorphologySaveResponse extends DictionaryWrite {
  morphology: Morphology;
}

export type IpaBatch = { operation: "generateIpa"; mode: "missing" | "all"; dryRun?: boolean };
type IpaBatchResponse = { operation: "generateIpa" } & (
  | { dryRun: true; targetCount: number }
  | { dryRun: false; targetCount: 0 }
  | (DictionaryWrite & { dryRun: false; targetCount: number; summary: EntryWriteResponse["summary"] })
);

export interface DocsSaveResponse extends DictionaryWrite {
  docs: LanguageDocs;
}

export interface CorpusSaveResponse extends DictionaryWrite {
  item: CorpusItemDetail;
}

type CorpusWrite = Partial<CorpusText> & { id?: never };
type AutosaveParts<D, C> = { docs: D; corpusItem?: C } | { docs?: D; corpusItem: C };
export type AutosaveBody = { updatedAt?: string }
  & AutosaveParts<Partial<LanguageDocs>, Partial<CorpusText> & { id: string }>;
export type AutosaveResponse = DictionaryWrite & AutosaveParts<LanguageDocs, CorpusItemDetail>;

// The entry list. A window holds the results from windowOffset on, and its
// cursor opens any other window of the same query until the dictionary changes.
export type EntryListParams = {
  q?: string;
  filter?: string;
  fields?: string;
  fuzzyFields?: string;
  sort?: EntryQuerySort;
};
// Root mode has no filter.
type RootGroupParams = Omit<EntryListParams, "filter">;
type WindowParams = { limit?: string; cursor?: string; windowOffset?: string };
type WindowPage = { limit: number; cursor?: string; windowOffset?: number };

export interface SearchSummary {
  matchedEntryCount: number;
  fields: { field: string; matching: "strict" | "fuzzy"; entryCount: number }[];
}

// A search adds what it matched in the entry, for the card to show.
export interface ListedEntry extends EntrySummary {
  searchHits?: EntrySearchValueRecord[];
}

export interface WindowResponse<Item> {
  items: Item[];
  pageInfo: { total: number; hasMore: boolean; nextCursor: string; windowCursor: string };
  // Null when the query has no search text.
  searchSummary: SearchSummary | null;
}

export type EntryLocation = { found: true; windowIndex: number; windowOffset: number } | { found: false };
type Located<Response, Location = EntryLocation> = Response & { location: Location };

// Root mode's list. Its windows hold root groups, and the first one tells what
// every window adds up to.
export interface RootGroup {
  root: ListedEntry;
  derivedCount: number;
  matchedDerivedCount: number;
  rootMatches: boolean;
}
export interface RootWindowMetric {
  groupCount: number;
  derivedGroupCount: number;
  derivedCount: number;
  matchedGroupCount: number;
  matchedGroupDerivedCount: number;
}
export interface OverviewSegment {
  key: string;
  start: number;
  count: number;
}
export interface EntryOverview<B extends OverviewSegment = OverviewSegment> {
  total: number;
  sort: EntryQuerySort;
  grain: "" | "year" | "month" | "day";
  buckets: B[];
}
export type RootGroupOverview = EntryOverview<OverviewSegment & Omit<RootWindowMetric, "groupCount">>;
export type RootGroupWindow = WindowResponse<RootGroup> & { pageInfo: { windowMetrics: RootWindowMetric[] } };
// The group the entry was found in: an entry can derive from several roots.
export type RootGroupLocation =
  | { found: true; rootId: string; groupIndex: number; windowIndex: number; windowOffset: number }
  | { found: false };
export type DerivedEntry = ListedEntry & { rootGroupMatch: boolean };

type EntryCount<Key extends string> = Record<Key, string> & { entryCount: number };
type Bucket = { value: string | number; occurrenceCount: number; entryCount: number };
type OverrideCounts = {
  entryCount: number; activeEntryCount: number; inactiveEntryCount: number;
  activeCellCount: number; inactiveCellCount: number;
};
type AssignmentCounts = { assignedEntryCount: number; unassignedEntryCount: number };
export interface FeatureSummaries {
  ipaAutoCompare: { inputEntryCount: number; views: EntryCount<"key">[]; outcomes: EntryCount<"key">[] };
  ipaDistribution: {
    dictionaryEntryCount: number;
    ipaEntryCount: number;
    unitOccurrenceCount: number;
    syllableEntryCount: number;
    syllableOccurrenceCount: number;
    averageSyllablesPerIpaEntry: number;
    distributions: Record<"units" | "initials" | "finals" | "syllableCounts", Bucket[]>;
  };
  morphologyAnalysis: {
    inputEntryCount: number;
    assignment: AssignmentCounts;
    modes: (EntryCount<"mode"> & AssignmentCounts)[];
    tables: { tableId: string; slotId: string; title: string; assignedEntryCount: number }[];
    overrides: OverrideCounts & {
      storedCellCount: number;
      topEntries: { entryId: string; lemma: string; storedCellCount: number; activeCellCount: number; inactiveCellCount: number }[];
    };
    overrideTables: (OverrideCounts & { tableId: string; title: string })[];
  };
}
export type FeatureSummary = FeatureSummaries[keyof FeatureSummaries];

export interface QualitySummary {
  affectedEntryCount: number;
  severities: EntryCount<"key">[];
  modules: EntryCount<"key">[];
}
export interface QualityIssue {
  id: string;
  code: string;
  severity: string;
  module: string;
  entryId: string;
  params: Record<string, unknown>;
}
export interface CorpusQualitySummary {
  itemCount: number;
  codes: { key: string; itemCount: number }[];
}

type Source<Name extends string> = { type: Name; version: 1; options: Record<string, never> };
export type FeatureSource = Source<keyof FeatureSummaries>;
export type DictionaryQuality = Source<"dictionaryQuality">;
export type CorpusQuality = Source<"corpusQuality">;
export type ResultSource = FeatureSource | DictionaryQuality;

type SummaryQuery<S> = { source: S; responseMode: "summary"; view?: never; page?: never };
type ResultQuery<S, View> = {
  source: S;
  responseMode?: "items";
  view: View & { search: EntrySearchQuery; sort: EntryQuerySort };
  page: WindowPage;
};
type FeatureQuery = ResultQuery<FeatureSource, { category: string; value?: string; scope?: string }>;
type QualityQuery = ResultQuery<DictionaryQuality, { itemKind: "entry"; selector: { group: string; value?: string } }>;
type IssueQuery = {
  source: DictionaryQuality;
  responseMode?: "items";
  view: { itemKind: "issue"; selector: { group: "all" | "severity" | "module"; value?: string }; search?: never; sort?: never };
  page: WindowPage & { offset?: never };
};
type CorpusQuery = {
  source: CorpusQuality;
  responseMode?: "items";
  view: { itemKind: "corpusItem"; selector: { group: "code" | "all"; value?: string } };
  page: { offset: number; limit: number; cursor?: never; windowOffset?: never };
};
export type QualityReportQuery = SummaryQuery<DictionaryQuality | CorpusQuality> | IssueQuery | CorpusQuery;

type Report<S, Summary> = { dictionaryId: string; generation: number; source: S; summary: Summary };
export type FeatureReport<S extends FeatureSource> = Report<S, FeatureSummaries[S["type"]]> & { resultKey: string };
export type DictionaryReport = Report<DictionaryQuality, QualitySummary & {
  issueCount: number; inputEntryCount: number; globalIssueCount: number;
  severities: (EntryCount<"key"> & { issueCount: number })[];
  modules: (EntryCount<"key"> & { issueCount: number })[];
}> & { resultKey: string };
export type CorpusReport = Report<CorpusQuality, CorpusQualitySummary & {
  inputItemCount: number; issueCount: number;
  codes: { key: string; itemCount: number; issueCount: number }[];
}>;
type FeatureWindow<S extends FeatureSource = FeatureSource> = FeatureReport<S> & WindowResponse<{ entry: ListedEntry }>;
export type QualityWindow = DictionaryReport & WindowResponse<{ entry: ListedEntry; issues: QualityIssue[] }>;
export type IssueWindow = DictionaryReport & WindowResponse<{ entry: EntrySummary | null; issue: QualityIssue }>;
export type CorpusWindow = CorpusReport & {
  items: { item: CorpusText & { id: string }; issues: (Pick<QualityIssue, "code" | "severity" | "params"> & { itemId: string })[] }[];
  pageInfo: { total: number; limit: number; windowOffset: number; hasMore: boolean };
};

// The same POST can return a summary, individual issues, or a list of entries
// or corpus items. Only the request body selects the response shape.
interface ReportBodies {
  "POST /api/dictionaries/:id/analysis/query": AnalysisQuery;
  "POST /api/dictionaries/:id/analysis/features/query": FeatureQuery | SummaryQuery<FeatureSource>;
  "POST /api/dictionaries/:id/quality/query": QualityQuery | QualityReportQuery;
}
export type ReportEndpoint = keyof ReportBodies;
type ReportEndpoints = {
  [K in ReportEndpoint]: { body: ReportBodies[K]; response: ReportResponse<ReportBodies[K]> }
};
type QualityReport<S> = S extends DictionaryQuality ? DictionaryReport : S extends CorpusQuality ? CorpusReport : never;
type ReportResponse<B> =
  B extends FeatureQuery ? FeatureWindow<B["source"]> :
  B extends SummaryQuery<infer S extends FeatureSource> ? FeatureReport<S> :
  B extends QualityQuery ? QualityWindow :
  B extends IssueQuery ? IssueWindow :
  B extends CorpusQuery ? CorpusWindow :
  B extends SummaryQuery<infer S> ? QualityReport<S> :
  B extends AnalysisQuery ? AnalysisResponse<B> : never;

export interface Preferences {
  uiLanguage: "zh" | "en";
  uiTheme: "light" | "dark";
  uiSkin: UiSkin;
  uiDensity: UiDensity;
}

// Request and success types only. Routing and decoding stay on the server.
export interface ApiEndpoints extends ReportEndpoints {
  "GET /api/state": {
    response: Preferences & { activeDictionaryId: string; dictionaries: DictionaryIndexRow[] };
  };
  "PUT /api/preferences": {
    body: Partial<Preferences>;
    response: Preferences;
  };
  "GET /api/dictionaries/:id": {
    // The workspace loader normalizes fields omitted by earlier versions.
    response: Omit<DictionaryWorkspace, "settings" | "docs"> & {
      settings: Partial<DictionarySettings>; docs: Partial<LanguageDocs>;
    };
  };
  "POST /api/dictionaries/:id/activate": {
    response: ApiEndpoints["GET /api/state"]["response"];
  };
  "DELETE /api/dictionaries/:id": {
    response: ApiEndpoints["GET /api/state"]["response"];
  };
  "GET /api/export": {
    query: { dictionaryId: string; format?: "json"; profile?: "legacy-json" };
    response: DictionaryExport;
  };
  "POST /api/import": {
    // A JSON object or a legacy collection. Validation belongs to the conversion service.
    body: Record<string, unknown>;
    query: { overwrite?: "true"; regenerateId?: "true" };
    response: ApiEndpoints["GET /api/state"]["response"];
  };
  "POST /api/dictionaries": {
    body: DictionaryFormBody;
    // The manager can adopt the new workspace before refreshing the list.
    response: DictionaryMetadata & DictionaryModules;
  };
  "PUT /api/dictionaries/:id/meta": {
    body: DictionaryFormBody;
    response: DictionaryMetadata;
  };
  "PUT /api/dictionaries/:id/settings": {
    body: SettingsChange | { settings: SettingsChange };
    response: SettingsSaveResponse;
  };
  "PUT /api/dictionaries/:id/settings/ipa": {
    body: IpaBody;
    response: SettingsSaveResponse;
  };
  "PUT /api/dictionaries/:id/morphology": {
    // The functions page submits the whole module. The template editor
    // uses a separate envelope for coordinate mappings and confirmations.
    body: Morphology | TemplateSubmission;
    response: MorphologySaveResponse;
  };
  "POST /api/dictionaries/:id/morphology/assignment-preview": {
    body: { slots: { id: string; tables: Pick<MorphologyTable, "id" | "matchRules">[] }[] };
    response: {
      changedEntryCount: number;
      gainedByTable: { tableId: string; entryCount: number }[];
      lostByTable: { tableId: string; entryCount: number }[];
      sampleEntries: { entryId: string; lemma: string; gainedTableIds: string[]; lostTableIds: string[] }[];
    };
  };
  "POST /api/dictionaries/:id/entries/batch": {
    body: IpaBatch;
    response: IpaBatchResponse;
  };
  "PUT /api/dictionaries/:id/docs": {
    body: Partial<LanguageDocs> | { docs: Partial<LanguageDocs> };
    response: DocsSaveResponse;
  };
  "GET /api/dictionaries/:id/corpus/groups": {
    response: { groups: { name: string; count: number }[] };
  };
  "GET /api/dictionaries/:id/corpus/items": {
    query: { q?: string; group?: string; offset?: string; limit?: string };
    response: {
      items: CorpusItemDetail[];
      pageInfo: { total: number; limit: number; windowOffset: number; hasMore: boolean };
    };
  };
  "GET /api/dictionaries/:id/corpus/items/:itemId": {
    response: { item: CorpusItemDetail; location: { group: string; index: number } };
  };
  "GET /api/dictionaries/:id/corpus/items/:itemId/links": {
    response: { links: CorpusLink[] };
  };
  "GET /api/dictionaries/:id/corpus/expex": {
    query: { group: string };
    response: { text: string; count: number; verbatimCount: number; emptyCount: number };
  };
  "POST /api/dictionaries/:id/corpus/items": {
    body: { item: CorpusWrite; afterItemId?: string };
    response: CorpusSaveResponse;
  };
  "PUT /api/dictionaries/:id/corpus/items/:itemId": {
    body: { item: CorpusWrite; afterItemId?: never };
    response: CorpusSaveResponse;
  };
  "POST /api/dictionaries/:id/corpus/items/:itemId/move": {
    body: CorpusMove;
    response: DictionaryWrite & { location: { group: string; index: number } };
  };
  "POST /api/dictionaries/:id/corpus/groups/rename": {
    body: { from: string; to: string; merge: boolean };
    response: DictionaryWrite & { group: { name: string; count: number }; movedCount: number };
  };
  "DELETE /api/dictionaries/:id/corpus/items/:itemId/links/:definitionId": {
    response: DictionaryWrite & { entryId: string; links: CorpusLink[] };
  };
  "DELETE /api/dictionaries/:id/corpus/items/:itemId": {
    query: { unlink?: "true" };
    response: DictionaryWrite & { entryIds: string[] };
  };
  "POST /api/dictionaries/:id/autosave": {
    body: AutosaveBody;
    response: AutosaveResponse;
  };
  "GET /api/dictionaries/:id/entry-overview": {
    query: EntryListParams & { tz?: string };
    response: EntryOverview;
  };
  "GET /api/dictionaries/:id/root-group-overview": {
    query: RootGroupParams & { tz?: string };
    response: RootGroupOverview;
  };
  "GET /api/dictionaries/:id/entries": {
    query: EntryListParams & WindowParams;
    response: WindowResponse<ListedEntry>;
  };
  "PATCH /api/dictionaries/:id/entries": {
    body: { updates: { id: string; patch: EntryPatch }[]; settings?: SettingsChange };
    response: DictionaryWrite & { entries: EntryDetail[]; settings?: SettingsChange; tagRegistry?: TagRegistryRow[] };
  };
  "GET /api/dictionaries/:id/entries/:entryId/location": {
    query: EntryListParams & { limit?: string };
    response: Located<WindowResponse<ListedEntry>>;
  };
  "GET /api/dictionaries/:id/root-groups": {
    query: RootGroupParams & WindowParams;
    response: RootGroupWindow;
  };
  "GET /api/dictionaries/:id/root-groups/location": {
    query: RootGroupParams & { entryId: string; limit?: string; preferredRootId?: string; nearGroupIndex?: string };
    response: Located<RootGroupWindow, RootGroupLocation>;
  };
  "GET /api/dictionaries/:id/root-groups/:rootId/entries": {
    query: RootGroupParams;
    response: { items: DerivedEntry[] };
  };
  "POST /api/dictionaries/:id/source-candidates/query": {
    body: { q: string; ownerEntryId?: string; excludeEntryIds?: string[]; limit?: number };
    response: { items: EntrySummary[]; total: number; limit: number };
  };
  "POST /api/dictionaries/:id/entries/filter-facts": {
    body: { filters: { id: string; filter: EntryFilter }[] };
    response: { facts: Record<string, { available: boolean }> };
  };
  "POST /api/dictionaries/:id/analysis/features/location": {
    body: FeatureQuery & { entryId: string };
    response: Located<FeatureWindow>;
  };
  "POST /api/dictionaries/:id/quality/location": {
    body: QualityQuery & { entryId: string };
    response: Located<QualityWindow>;
  };
  "GET /api/dictionaries/:id/entries/:entryId": {
    response: EntryDetail;
  };
  "GET /api/dictionaries/:id/entry-relations/:entryId": {
    response: EntryRelations;
  };
  "POST /api/dictionaries/:id/entries": {
    body: DirectOrWrapped<NewEntry>;
    response: EntryWriteResponse;
  };
  "PUT /api/dictionaries/:id/entries/:entryId": {
    body: DirectOrWrapped<EntryUpdate>;
    response: EntryWriteResponse;
  };
  "DELETE /api/dictionaries/:id/entries/:entryId": {
    response: { updatedAt: string; summary: EntryWriteResponse["summary"] };
  };
  "POST /api/dictionaries/:id/entries/create-source": {
    body: { entry: NewEntry; sourceBinding: SourceBinding };
    response: CreateSourceResponse;
  };
  "GET /api/dictionaries/:id/tag-registry": {
    response: { id: string; generation: number; tags: TagUsageRow[] };
  };
  "POST /api/dictionaries/:id/tag-registry/changes": {
    body: TagRegistryChange;
    response: TagRegistryChangeResponse;
  };
}

export type ApiEndpoint = keyof ApiEndpoints;
type PathKeys<Path extends string> = Path extends `${string}:${infer Key}/${infer Tail}`
  ? Key | PathKeys<Tail>
  : Path extends `${string}:${infer Key}` ? Key : never;

export type ApiParams<K extends ApiEndpoint> = Record<PathKeys<K>, string>;
export type ApiRequest<K extends ApiEndpoint> =
  { params: ApiParams<K> }
  & (ApiEndpoints[K] extends { body: infer B } ? { body: B } : { body?: never })
  & (ApiEndpoints[K] extends { query: infer Q extends Record<string, string> } ? { query: Q } : { query?: never });

export type ApiResponse<K extends ApiEndpoint, B extends ApiRequest<K>["body"] = ApiRequest<K>["body"]> =
  K extends ReportEndpoint ? ReportResponse<B> : ApiEndpoints[K]["response"];
