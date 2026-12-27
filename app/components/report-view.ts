// Pure projection of one analytics response. The DOM never stores the
// authority to activate a filter. Controls receive their own typed actions.
import { aText, t } from "../core/i18n.ts";
import { FilterActions, type FilterTitle, type FilterAction } from "./filter-actions.ts";
import type { AnalysisResult, WidgetFilter } from "../workspace/analysis-api.ts";

type Query<K extends AnalysisResult["kind"]> = Extract<AnalysisResult, { kind: K }>;
type Overview = Query<"overview">["data"];
type Tags = Query<"tags">["data"];
type Field = Query<"orthography">["data"]["initials"][number];
interface Identity { label: string; rawLabel: string }
export interface ReportLabels {
  NO_PART_FILTER_VALUE: string;
  activeTagDisplayIdentity(tag: string): Identity;
  tagIsPart(tag: string): boolean;
}
export type ChartAction = FilterAction | { type: "entry"; entryId: string } | null;
interface Fact { label: string; count: number; action: ChartAction }
interface Row extends Fact { key: string; detail?: string; text?: string; tag?: string; table?: string }
interface Bars {
  heading?: string;
  coverage?: boolean;
  empty?: string;
  rows: (Row & { width: string })[];
}
export type More = "parts" | "tags";
interface Sets {
  kind: More;
  rows: { key: string; labels: (Identity & { part: boolean; tag: string })[]; width: string; count: number; action: ChartAction }[];
  more: number;
  empty: string;
}
interface Composition {
  total: number;
  label: string;
  stats: (Fact & { tone: string; percent: string; width: string })[];
  subsets: (Fact & { note: string })[];
}
export interface ChartCard {
  id: string;
  title: string;
  destination?: string;
  subpage?: string;
  before?: Fact[];
  bars?: Bars[];
  after?: Fact[];
  sets?: Sets;
  composition?: Composition;
}

const { value, structure, feature } = FilterActions;
function action(widget: WidgetFilter, name: string | FilterTitle, other?: WidgetFilter, alternate = "") {
  if (!widget) return null;
  return structure(typeof name === "string" ? { key: name } : name, widget.filter, {
    resultCount: widget.resultCount,
    variants: other ? [{ ...other, titleDescriptor: { key: alternate } }] : [],
  });
}
function fact(label: string, count: number, action: ChartAction = null): Fact { return { label, count, action }; }
function ratio(count: number, total: number) { return total ? count / total : 0; }
function width(ratio: number) { return `${(ratio * 100).toFixed(2)}%`; }
function percent(ratio: number) { return `${Math.round(ratio * 100)}%`; }

function bars(rows: Row[], empty: string, heading?: string): Bars {
  const max = rows.reduce((max, row) => Math.max(max, row.count), 1);
  return { empty, heading, rows: rows.map(row => ({ ...row, width: width(Math.max(0.04, row.count / max)) })) };
}
function coverage(facts: (Fact & { ratio: number; note: string })[]): Bars {
  return {
    coverage: true,
    rows: facts.map(row => ({ ...row, key: row.label, width: width(row.ratio), text: percent(row.ratio), detail: row.note })),
  };
}
function dayBars(activity: Overview["activity"], created: boolean, preview = false) {
  const title = created ? "activeFilterCreatedDate" : "activeFilterUpdatedDate";
  const heading = created ? aText("新增", "Created") : aText("编辑", "Updated");
  const empty = created ? aText("暂无创建记录", "No creation records") : aText("暂无编辑记录", "No edit records");
  const rows = created ? activity.created : activity.updated;
  return bars(rows.map(row => ({
    key: row.day, ...fact(row.day, row.count, action(row.action, value(title, row.day))),
  })), empty, preview ? heading : undefined);
}

function composition(data: Overview): Composition {
  const root = ratio(data.roots, data.entryCount);
  const derived = ratio(data.derived, data.entryCount);
  const isolated = percent(ratio(data.isolated, data.roots));
  const multiple = percent(ratio(data.multiple, data.derived));
  const rootKey = "activeFilterRoots";
  const derivedKey = "activeFilterDerivedEntries";
  return {
    total: data.entryCount,
    label: aText(`词根 ${data.roots}，衍生词 ${data.derived}`, `${data.roots} roots, ${data.derived} derived entries`),
    stats: [
      { ...fact(aText("词根", "Roots"), data.roots, action(data.rootAction, rootKey, data.derivedAction, derivedKey)),
        tone: "root", percent: percent(root), width: width(root) },
      { ...fact(aText("衍生词", "Derived entries"), data.derived, action(data.derivedAction, derivedKey, data.rootAction, rootKey)),
        tone: "derived", percent: percent(derived), width: width(derived) },
    ],
    subsets: [
      { ...fact(aText("其中孤立词根", "Isolated roots"), data.isolated, action(data.isolatedAction, "activeFilterIsolatedRoots")),
        note: aText(`占词根 ${isolated}，无来源也无衍生词`, `${isolated} of roots, no sources and no derived entries`) },
      { ...fact(aText("其中多来源词条", "Multi-source entries"), data.multiple, action(data.multiAction, "activeFilterMultiSourceEntries")),
        note: aText(`占衍生词 ${multiple}`, `${multiple} of derived entries`) },
    ],
  };
}

function overview(labels: ReportLabels, data: Overview): ChartCard[] {
  const fields = [
    ["definition", aText("释义", "Definitions"), "Definitions"], ["example", aText("例句", "Examples"), "Examples"],
    ["ipa", "IPA", "Ipa"], ["entryNote", aText("备注", "Notes"), "Notes"],
  ];
  const breakdown = coverage(fields.flatMap(([field, label, name]) => {
    const row = data.coverage.find(row => row.field === field);
    if (!row) return [];
    const detail = row.items === undefined ? "" : aText(`，共 ${row.items} 项`, `, ${row.items} items`);
    return [{
      ...fact(label, row.count, action(row.action, `activeFilterHas${name}`, row.missing, `activeFilterNo${name}`)),
      ratio: row.ratio, note: `${row.count}/${data.coverageTotal}${detail}`,
    }];
  }));
  return [
    { id: "composition", title: aText("词汇构成", "Lexicon Composition"), composition: composition(data) },
    { id: "coverage", title: aText("资料覆盖", "Data Coverage"), bars: [breakdown] },
    { ...partCard(labels, data.parts, true), destination: "entries", subpage: "tags" },
    { id: "activity", title: aText("编辑活动", "Editing Activity"), destination: "activity", subpage: "updated",
      bars: [dayBars(data.activity, true, true), dayBars(data.activity, false, true)] },
  ];
}

function tagRows(labels: ReportLabels, rows: Tags["tags"], part: boolean, preview: boolean) {
  return rows.map(row => {
    const identity = labels.activeTagDisplayIdentity(row.tag);
    const title = value(part ? "activeFilterPartOfSpeech" : "tags", row.tag, { valueType: "tag" });
    return {
      ...fact(identity.label, row.count, action(row.action, title)), key: row.tag,
      detail: identity.rawLabel, tag: preview ? undefined : row.tag,
    };
  });
}
function partCard(labels: ReportLabels, data: Tags["parts"], preview: boolean): ChartCard {
  const parts = data.rows.filter(row => row.tag !== labels.NO_PART_FILTER_VALUE);
  const noPart = value("activeFilterPartOfSpeech", "", { valueKey: "noPart" });
  const after = [fact(t("noPart"), data.noPartOfSpeechCount, action(data.noPartAction, noPart))];
  if (!preview) after.push(fact(aText("多词性词条", "Multi-POS entries"), data.multiPartEntryCount, action(data.multiPartAction, "activeFilterMultiPartEntries")));
  return {
    id: "parts", title: aText("词性分布", "Part-of-Speech Distribution"),
    before: [fact(aText("词性种类", "Part types"), data.partTypeCount)],
    bars: [bars(tagRows(labels, parts, true, preview), aText("暂无词性标签", "No part-of-speech tags yet"))], after,
  };
}
function combination(labels: ReportLabels, kind: More, all: Tags["tagSets"], limit: number): Sets {
  const max = all.reduce((max, row) => Math.max(max, row.count), 1);
  const part = kind === "parts";
  const rows = all.slice(0, limit).map(row => ({
    key: JSON.stringify(row.tags), count: row.count, width: width(Math.max(0.04, row.count / max)),
    action: action(row.action, {
      key: "activeFilterFieldValue", labelKey: part ? "activeFilterPartCombination" : "activeFilterTagCombination",
      valueType: "tagList", values: row.tags,
    }),
    labels: row.tags.map(tag => ({ ...labels.activeTagDisplayIdentity(tag), tag, part: part || labels.tagIsPart(tag) })),
  }));
  return {
    kind, rows, more: Math.min(100, all.length - rows.length),
    empty: part ? aText("暂无多词性词条", "No multi-POS entries") : aText("暂无组合", "No combinations yet"),
  };
}
function tags(labels: ReportLabels, data: Tags, limits: Record<More, number>): ChartCard[] {
  return [
    partCard(labels, data.parts, false),
    { id: "partSets", title: aText("词性组合", "Part-of-Speech Combinations"),
      before: [fact(aText("组合种类", "Combinations"), data.partSetCount)],
      sets: combination(labels, "parts", data.partSets, limits.parts) },
    { id: "tags", title: aText("其他标签分布", "Other Tag Distribution"),
      bars: [bars(tagRows(labels, data.tags, false, false), aText("暂无其他标签", "No other tags yet"))] },
    { id: "tagSets", title: aText("标签集合分布", "Tag Set Distribution"), before: [
      fact(aText("集合种类", "Tag sets"), data.tagSetCount),
      fact(aText("有标签词条", "Tagged entries"), data.tagged, action(data.taggedAction, "activeFilterHasTags")),
      fact(aText("无标签词条", "Untagged entries"), data.untagged, action(data.untaggedAction, "activeFilterNoTags")),
      fact(aText("多标签词条", "Multi-tag entries"), data.multi, action(data.multiAction, "activeFilterMultiTagEntries")),
    ], sets: combination(labels, "tags", data.tagSets, limits.tags) },
  ];
}

function frequencies(rows: Field[], select: (row: Field, label: string) => ChartAction, occurrences: boolean) {
  return rows.map(row => {
    const label = row.value || aText("未命名", "Untitled");
    return {
      ...fact(label, occurrences ? row.occurrences : row.count, select(row, label)), key: row.value,
      text: occurrences ? `${row.occurrences} / ${row.count}` : undefined,
    };
  });
}
function orthography(data: Query<"orthography">["data"]): ChartCard[] {
  const card = (id: "lengths" | "initials" | "characters" | "bigrams", title: string, key: string, count = false): ChartCard => ({
    id, title, bars: [bars(
      frequencies(data[id], (row, label) => action(row.action, value(key, label)), count),
      id === "bigrams" ? aText("暂无组合", "No bigrams yet") : aText("暂无词形", "No lemmas yet"),
    )],
  });
  return [
    card("lengths", aText("词长分布", "Word Length Distribution"), "activeFilterWordLength"),
    card("initials", aText("首字母分布", "Initial Letter Distribution"), "activeFilterInitialLetter"),
    card("characters", aText("正写法字符频率（次数 / 词条）", "Orthographic Character Frequency (Occurrences / Entries)"), "activeFilterOrthographicCharacter", true),
    card("bigrams", aText("正写法双字符频率（次数 / 词条）", "Orthographic Bigram Frequency (Occurrences / Entries)"), "activeFilterOrthographicBigram", true),
  ];
}
function ipaDistribution({ source, data }: Query<"ipaDistribution">, subpage: string): ChartCard[] {
  const card = (rows: Field[], title: string, category: string, key: string): ChartCard => ({
    id: category, title,
    bars: [bars(frequencies(rows, row => feature(source, [{
      category, value: row.value, resultCount: row.count, titleDescriptor: value(key, row.value),
    }], category, row.value), category === "unit"), aText("暂无 IPA", "No IPA yet"))],
  });
  if (subpage === "units") return [
    card(data.units, aText("IPA 音位频率（次数 / 词条）", "IPA Unit Frequency (Occurrences / Entries)"), "unit", "activeFilterIpaUnit"),
    card(data.initials, aText("IPA 首音分布", "IPA Initial Distribution"), "initial", "activeFilterIpaInitial"),
    card(data.finals, aText("IPA 尾音分布", "IPA Final Distribution"), "final", "activeFilterIpaFinal"),
  ];
  const { dictionaryCount: total, ipaCount } = data;
  const presence = (present: boolean) => ({ presence: [{ field: "ipa" as const, present }] });
  const selected = structure({ key: "activeFilterHasIpa" }, presence(true), {
    resultCount: ipaCount,
    variants: [{ titleDescriptor: { key: "activeFilterNoIpa" }, filter: presence(false), resultCount: total - ipaCount }],
  });
  return [
    card(data.syllableCounts, aText("音节数分布", "Syllable Count Distribution"), "syllableCount", "activeFilterSyllableCount"),
    { id: "ipa", title: aText("IPA 覆盖", "IPA Coverage"), bars: [coverage([{
      ...fact("IPA", ipaCount, selected), ratio: ratio(ipaCount, total), note: `${ipaCount}/${total}`,
    }])] },
  ];
}
function ipaCompare({ source, data }: Query<"ipaCompare">): ChartCard[] {
  const variants = [
    ["match", "activeFilterAutoIpaMatches"], ["looseMismatch", "activeFilterAutoIpaLooseMismatches"],
    ["strictMismatch", "activeFilterAutoIpaStrictMismatches"],
  ].map(([category, key]) => ({ category, titleDescriptor: { key }, resultCount: data.views.get(category) ?? 0 }));
  return [{ id: "matches", title: aText("自动生成检查", "Auto Checks"), before: [
    ...variants.map(row => fact(t(row.titleDescriptor.key), row.resultCount, feature(source, variants, row.category))),
    fact(aText("无法生成", "Unavailable"), data.outcomes.get("unavailable") ?? 0),
    fact(aText("生成失败", "Failed"), data.outcomes.get("failed") ?? 0),
  ] }];
}

function entryBars(items: { id: string; lemma: string; count: number }[], empty: string) {
  return bars(items.map(item => ({
    key: item.id, ...fact(item.lemma || aText("无词形", "No lemma"), item.count, { type: "entry", entryId: item.id }),
  })), empty);
}
function overrides({ source, summary }: Query<"morphology">): ChartCard[] {
  const data = summary.overrides;
  const scopes = [
    { scope: "any", label: aText("全部", "All"), key: "count", field: "Morphology" },
    { scope: "active", label: aText("活跃", "Active"), key: "active", field: "MorphologyActive" },
    { scope: "inactive", label: aText("休眠", "Dormant"), key: "inactive", field: "MorphologyInactive" },
  ] as const;
  const variants = scopes.map(item => ({
    category: "override", value: item.scope, resultCount: data[item.key],
    titleDescriptor: { key: `activeFilter${item.field}Overrides` },
  }));
  const open = (scope: string) => feature(source, variants, "override", scope);
  const tables = summary.overrideTables.flatMap(row => {
    const label = row.title || aText("未命名表格", "Untitled table");
    return scopes.filter(item => row[item.key] > 0).map(item => {
      const resultCount = row[item.key];
      const filter = feature(source, [{
        category: "overrideTable", value: row.tableId, scope: item.scope, resultCount,
        titleDescriptor: value(`activeFilter${item.field}OverrideTable`, label),
      }], "overrideTable", row.tableId, item.scope);
      return { key: `${row.tableId}:${item.scope}`, ...fact(`${label} · ${item.label}`, resultCount, filter) };
    });
  });
  return [
    { id: "overrides", title: aText("覆写总览", "Override Overview"), before: [
      fact(aText("有覆写的词条", "Entries with overrides"), data.count, open("any")),
      fact(aText("已保存单元格", "Stored cells"), data.storedCells),
      fact(aText("有活跃覆写的词条", "Entries with active overrides"), data.active, open("active")),
      fact(aText("活跃覆写单元格", "Active override cells"), data.activeCells),
      fact(aText("有休眠覆写的词条", "Entries with dormant overrides"), data.inactive, open("inactive")),
      fact(aText("休眠覆写单元格", "Dormant override cells"), data.inactiveCells),
    ] },
    { id: "entries", title: aText("覆写词条（按单元格数）", "Override Entries by Stored Cells"),
      bars: [entryBars(data.top, aText("暂无已保存覆写", "No stored overrides"))] },
    { id: "tables", title: aText("覆写词条（按表格）", "Override Entries by Table"),
      bars: [bars(tables, aText("暂无表格覆写", "No table overrides"))] },
  ];
}

function morphology({ source, summary }: Query<"morphology">): ChartCard[] {
  const { total, assigned, unassigned } = summary;
  const variants = [
    { category: "assignment", value: "assigned", resultCount: assigned, titleDescriptor: { key: "activeFilterMorphologyAssigned" } },
    { category: "assignment", value: "unassigned", resultCount: unassigned, titleDescriptor: { key: "activeFilterMorphologyUnassigned" } },
  ];
  const assignment = variants.map(row => {
    const label = row.value === "assigned" ? aText("已分配形态表", "Assigned to a morphology table") : aText("未分配形态表", "No morphology table assigned");
    return { ...fact(label, row.resultCount, feature(source, variants, "assignment", row.value)),
      ratio: ratio(row.resultCount, total), note: `${row.resultCount}/${total}` };
  });
  const modes = summary.modes.map(row => ({
    category: "mode", value: row.mode, resultCount: row.count,
    titleDescriptor: { key: row.mode === "manual" ? "activeFilterMorphologyManual" : "activeFilterMorphologyAuto" },
  }));
  const tables = summary.tables.map(row => {
    const label = row.title || aText("未命名表格", "Untitled table");
    const filter = feature(source, [{
      category: "table", value: row.tableId, titleDescriptor: value("activeFilterMorphologyTable", label), resultCount: row.assignedEntryCount,
    }], "table", row.tableId);
    return { key: row.tableId, table: row.tableId, ...fact(label, row.assignedEntryCount, filter) };
  });
  return [
    { id: "assignment", title: aText("模板分配", "Template Assignment"), bars: [coverage(assignment)] },
    { id: "modes", title: aText("分配模式", "Assignment Mode"),
      before: modes.map(row => fact(row.value === "manual" ? aText("手动", "Manual") : aText("自动", "Automatic"),
        row.resultCount, feature(source, modes, "mode", row.value))) },
    { id: "tables", title: aText("形态表使用", "Morphology Table Usage"), bars: [bars(tables, aText("暂无形态表格", "No morphology tables"))] },
  ];
}

function project(labels: ReportLabels, result: AnalysisResult, subpage: string, limits: Record<More, number>): ChartCard[] {
  switch (result.kind) {
    case "overview": return overview(labels, result.data);
    case "tags": return tags(labels, result.data, limits);
    case "orthography": return orthography(result.data);
    case "rootFamilies": return [{
      id: "families", title: aText("词根家族（按衍生词数）", "Root Families by Derived Entries"),
      bars: [entryBars(result.data, aText("暂无衍生关系", "No derivation links yet"))],
    }];
    case "ipaDistribution": return ipaDistribution(result, subpage);
    case "ipaCompare": return ipaCompare(result);
    case "morphology": return subpage === "overrides" ? overrides(result) : morphology(result);
    case "activity": return [{
      id: subpage,
      title: subpage === "created" ? aText("新增词条（按日期）", "Entries by Creation Date") : aText("编辑词条（按日期）", "Entries by Update Date"),
      bars: [dayBars(result.data, subpage === "created")],
    }];
  }
}
export const ReportView = { project };
