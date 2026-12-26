// Navigation and scroll belong to a dictionary. Query ownership (including
// invalidation of the same ID on re-import) belongs to the workspace.
import { aText } from "../core/i18n.js";
import { ReportView, type ChartAction, type ChartCard, type More, type ReportLabels } from "../components/report-view.ts";
import type { FilterAction } from "../components/filter-actions.ts";
import type { Dictionary, PageDescriptor } from "../core/page-registry.ts";
import type { createAnalysisQueries, QueryName } from "../workspace/analysis-api.ts";

type Queries = ReturnType<typeof createAnalysisQueries>;
interface AnalysisShell extends ReportLabels {
  activeDictionary(): Dictionary | null;
  analysisQueryStateFor: Queries["state"];
  loadAnalysisQuery: Queries["load"];
  publish(report: AnalysisReport | null): void;
  activateFilter(action: FilterAction): Promise<boolean>;
  navigateToEntryFromReport(id: string): Promise<unknown>;
  openTagManager(tags: string[]): void;
  openTemplateTable(id: string): Promise<unknown>;
  rememberProcessScroll(): void;
  restoreProcessScroll(): void;
}

interface Tab { id: string; label: string; query: QueryName }
interface Section { id: string; label: string; tabs: Tab[] }
export interface AnalysisReport {
  pages: Section[];
  selected: Section;
  subpage: string;
  query: QueryName;
  message: string;
  failed: boolean;
  cards: ChartCard[];
}

function pages(): Section[] {
  return [
    { id: "overview", label: aText("总览", "Overview"), tabs: [] },
    { id: "entries", label: aText("词汇", "Lexicon"), tabs: [
      { id: "tags", label: aText("标签", "Tags"), query: "tags" },
      { id: "forms", label: aText("正写法", "Orthography"), query: "orthography" },
      { id: "roots", label: aText("词根家族", "Root Families"), query: "rootFamilies" },
    ] },
    { id: "ipa", label: "IPA", tabs: [
      { id: "distribution", label: aText("分布", "Distribution"), query: "ipaDistribution" },
      { id: "units", label: aText("音位", "Units"), query: "ipaDistribution" },
      { id: "mismatches", label: aText("自动生成检查", "Auto Checks"), query: "ipaCompare" },
    ] },
    { id: "morphology", label: aText("形态学", "Morphology"), tabs: [
      { id: "usage", label: aText("使用情况", "Usage"), query: "morphology" },
      { id: "overrides", label: aText("覆写", "Overrides"), query: "morphology" },
    ] },
    { id: "activity", label: aText("编辑进度", "Activity"), tabs: [
      { id: "updated", label: aText("编辑日期", "Updated"), query: "activity" },
      { id: "created", label: aText("新增日期", "Created"), query: "activity" },
    ] },
  ];
}
function statusText(query: QueryName, failed: boolean) {
  if (query === "ipaCompare") return failed
    ? aText("无法完成 IPA 自动生成检查", "Could not complete IPA auto checks")
    : aText("正在检查 IPA 自动生成结果", "Checking generated IPA");
  const [zh, en] = {
    overview: ["数据分析", "analysis"], tags: ["标签统计", "tag statistics"], orthography: ["正写法统计", "orthography statistics"],
    rootFamilies: ["词根家族", "root families"], ipaDistribution: ["IPA 分布", "IPA distribution"],
    morphology: ["形态分析", "morphology analysis"], activity: ["编辑日期", "editing dates"],
  }[query];
  return failed ? aText(`无法加载${zh}`, `Could not load ${en}`) : aText(`正在加载${zh}`, `Loading ${en}`);
}

interface History {
  page: string;
  last: Map<string, string>;
  scroll: Map<string, number>;
  limits: Record<More, number>;
  limitsKey: string;
}
export default function createAnalysisPage() {
  let shell: AnalysisShell;
  const history = new Map<string, History>();
  function context() {
    const id = shell.activeDictionary()?.id ?? "";
    let state = history.get(id);
    if (!state) {
      state = { page: "overview", last: new Map(), scroll: new Map(), limits: { parts: 100, tags: 100 }, limitsKey: "" };
      history.set(id, state);
    }
    return state;
  }
  function route() {
    const state = context();
    const all = pages();
    const selected = all.find(page => page.id === state.page) ?? all[0];
    const tab = selected.tabs.find(item => item.id === state.last.get(selected.id)) ?? selected.tabs[0];
    const subpage = tab?.id ?? "";
    return { selected, pages: all, subpage, query: tab?.query ?? "overview", key: `${selected.id}:${subpage}` };
  }
  function render(dictionary: Dictionary | null) {
    if (!dictionary) return shell.publish(null);
    const state = context();
    const active = route();
    const read = shell.analysisQueryStateFor(active.query, dictionary);
    if (active.query === "tags" && state.limitsKey !== read.key) {
      state.limitsKey = read.key;
      state.limits = { parts: 100, tags: 100 };
    }
    const failed = read.status === "error";
    shell.publish({
      ...active, failed, message: read.response ? "" : statusText(active.query, failed),
      cards: read.response ? ReportView.project(shell, read.response, active.subpage, state.limits) : [],
    });
    if (read.status === "idle") void shell.loadAnalysisQuery(active.query, dictionary);
  }
  function select(id: string, subpage?: string) {
    const selected = pages().find(item => item.id === id);
    if (!selected || (subpage && !selected.tabs.some(tab => tab.id === subpage))) return;
    shell.rememberProcessScroll();
    const state = context();
    state.page = id;
    if (subpage) state.last.set(id, subpage);
    render(shell.activeDictionary());
    shell.restoreProcessScroll();
  }
  return {
    id: "analysis",
    init(api: AnalysisShell) { shell = api; },
    render, renderLocale: render, onEntryDeleted: render,
    onOtherPageShown() { shell.publish(null); },
    dispose() { history.clear(); },
    commands: {
      select,
      more(kind: More) { context().limits[kind] += 100; render(shell.activeDictionary()); },
      retry() {
        const dictionary = shell.activeDictionary();
        if (!dictionary) return;
        const { query } = route();
        if (shell.analysisQueryStateFor(query, dictionary).status !== "error") return;
        void shell.loadAnalysisQuery(query, dictionary, { force: true });
        render(dictionary);
      },
      run(action: ChartAction) {
        if (action?.type === "entry") void shell.navigateToEntryFromReport(action.entryId);
        if (action?.type === "active-filter") void shell.activateFilter(action);
      },
      tags(tags: string[]) { shell.openTagManager(tags); },
      table(id: string) { void shell.openTemplateTable(id); },
      queryLoaded(name: QueryName) { if (route().query === name) render(shell.activeDictionary()); },
      rememberScroll(top: number) { context().scroll.set(route().key, top); },
      rememberedScroll() { return context().scroll.get(route().key) ?? 0; },
      forgetViewState(id: string) { history.delete(id); },
    },
  } satisfies PageDescriptor;
}
