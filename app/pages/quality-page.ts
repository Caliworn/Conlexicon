// The page owns its selected category and scroll history, the workspace owns
// the two read sessions, and Vue renders only the current projection.
import { t, aText } from "../core/i18n.js";
import { appInfoDialog } from "../core/dialogs.js";
import type { Dictionary, PageDescriptor } from "../core/page-registry.ts";
import type { QualitySummary, ResultSource } from "../../lib/api-contract.mts";
import type { DictionaryInstance } from "../workspace/entry-writes.ts";
import type { FilterVariant } from "../workspace/entry-filters.ts";
import type { Source, QualitySelection, CorpusItem, Issue, createQualityQueries } from "../workspace/quality-api.ts";

type Category = QualitySelection & { key: string; label: string };
type Queries = ReturnType<typeof createQualityQueries>;
type Result = ReturnType<Queries["show"]>;
type Title = { key: string };
interface Variant { key: string; titleDescriptor: Title; category: string; value: string; resultCount: number }
interface Action { type: "active-filter"; variants: FilterVariant[] }
interface QualityShell {
  activeDictionary(): Dictionary | null;
  activeDictionaryInstance(): DictionaryInstance | undefined;
  activeView(): string;
  publish(report: QualityReport | null): void;
  createQueries: typeof createQualityQueries;
  QUALITY_SOURCE: ResultSource;
  qualityIssueText(issue: Issue): { title: string; detail: string };
  qualitySelectorEntryCount(summary: QualitySummary, group: string, value: string): number;
  corpusItemLabel(item: CorpusItem): string;
  featureResultActiveFilterAction(source: ResultSource, variants: Variant[], group: string, value: string): Action | null;
  activateFilter(action: Action): Promise<boolean>;
  navigateToEntryFromReport(id: string): Promise<unknown>;
  openTagManager(tags: string[]): void;
  openCorpusItem(id: string): Promise<unknown>;
  rememberProcessScroll(): void;
  restoreProcessScroll(): void;
}

const titles: Record<string, string> = {
  issues: "activeFilterQualityIssues", high: "activeFilterHighQualityIssues", medium: "activeFilterMediumQualityIssues",
  low: "activeFilterLowQualityIssues", lemma: "activeFilterWordFormIssues", tags: "activeFilterTagIssues",
  ipa: "activeFilterIpaIssues", network: "activeFilterEtymologyIssues", other: "activeFilterOtherIssues",
};

function groups(): { source: Source; label: string; categories: Category[] }[] {
  const priority = (key: string, label: string): Category => ({ key, label, source: "dictionary", group: "severity", value: key });
  const part = (key: string, label: string): Category => ({ key, label, source: "dictionary", group: "module", value: key });
  const gloss = (key: string, label: string, value: string): Category => ({ key, label, source: "corpus", group: "code", value });
  return [
    { source: "dictionary", label: aText("按优先度", "By priority"), categories: [
      { key: "issues", label: aText("全部问题", "All Issues"), source: "dictionary", group: "all", value: "" },
      priority("high", aText("高优先级", "High")), priority("medium", aText("中优先级", "Medium")), priority("low", aText("低优先级", "Low")),
    ] },
    { source: "dictionary", label: aText("按检查模块", "By check module"), categories: [
      part("lemma", aText("词形问题", "Word Forms")), part("tags", aText("标签问题", "Tags")), part("ipa", "IPA"),
      part("network", aText("词源网络", "Etymology")), part("other", aText("其他问题", "Other")),
    ] },
    { source: "corpus", label: aText("语料库", "Corpus"), categories: [
      { key: "corpus", label: aText("全部语料问题", "All Corpus Issues"), source: "corpus", group: "all", value: "" },
      gloss("corpus-unparsed", aText("无法完整解析", "Not Fully Readable"), "gloss_unparsed"),
      gloss("corpus-incomplete", aText("Gloss 不完整", "Incomplete Gloss"), "gloss_incomplete"),
      gloss("corpus-alignment", aText("对齐数量不一致", "Alignment Mismatch"), "gloss_alignment_mismatch"),
      gloss("corpus-unknown-command", aText("未识别的命令", "Unrecognized Commands"), "gloss_unknown_command"),
    ] },
  ];
}

function tagsFor(issue: Issue) {
  const { forms, tag } = issue.params;
  if (Array.isArray(forms) && forms.every((form): form is string => typeof form === "string")) return forms;
  if (issue.code === "tag_too_long" && typeof tag === "string") return [tag];
  return [];
}

function project(shell: QualityShell, active: Category, result: Result) {
  const sources: { key: Source; label: string; count?: number }[] = [
    { key: "dictionary", label: aText("词典", "Dictionary"), count: result.dictionary.value?.affectedEntryCount },
    { key: "corpus", label: aText("语料库", "Corpus"), count: result.corpus.value?.itemCount },
  ];
  const summary = result.dictionary.value;
  const corpus = result.corpus.value;
  const countFor = (item: Category) => {
    if (item.source === "corpus") {
      return item.value ? corpus?.codes.find(row => row.key === item.value)?.itemCount : corpus?.itemCount;
    }
    return summary ? shell.qualitySelectorEntryCount(summary, item.group, item.value) : undefined;
  };
  const sections = groups().filter(group => group.source === active.source).map(group => ({
    label: group.label,
    categories: group.categories.map(item => {
      const count = countFor(item);
      const option = count === undefined ? item.label : aText(`${item.label}（${count}）`, `${item.label} (${count})`);
      return { ...item, count, option, active: item.key === active.key, disabled: count === 0 && item.key !== active.key };
    }),
  }));
  const isCorpus = active.source === "corpus";
  let filter: Action | null = null;
  if (!isCorpus && summary) {
    // Cycle within the selected severity or module group in the entry list.
    const group = sections.find(section => section.categories.some(row => row.active));
    const variants = group?.categories.map(row => ({
      key: row.key, category: row.group, value: row.value, resultCount: row.count ?? 0, titleDescriptor: { key: titles[row.key] },
    })) ?? [];
    filter = shell.featureResultActiveFilterAction(shell.QUALITY_SOURCE, variants, active.group, active.value);
  }
  const { status, rows } = result.rows;
  const items = rows.map(row => ({
    key: row.key, entryId: row.entry?.id, itemId: row.item?.id,
    label: row.item ? shell.corpusItemLabel(row.item) : row.entry?.lemma || aText("无词形", "No lemma"),
    severity: row.item ? row.issues.some(issue => issue.severity === "medium") ? "medium" : "low" : row.issues[0].severity,
    issues: row.issues.map(issue => ({ code: issue.code, ...shell.qualityIssueText(issue) })),
    tags: row.item ? [] : tagsFor(row.issues[0]),
  }));
  const error = result[active.source].status === "error"
    ? isCorpus ? aText("无法加载语料质量检查", "Could not load corpus quality checks") : aText("无法加载质量检查", "Could not load quality checks")
    : "";
  const readError = status === "error"
    ? items.length ? aText("无法加载更多问题", "Could not load more issues")
      : isCorpus ? aText("无法加载语料问题", "Could not load corpus issues") : aText("无法加载问题列表", "Could not load the issue list")
    : "";
  return { active, isCorpus, filter, sources, sections, items, error, readError, status, more: result.more };
}

export type QualityReport = ReturnType<typeof project>;

export default (() => {
  let shell: QualityShell;
  let queries: Queries;
  const history = new Map<string, { key: string; last: Map<Source, string>; scroll: Map<string, number> }>();
  function context() {
    const id = shell.activeDictionaryInstance()?.id ?? "";
    let value = history.get(id);
    if (!value) {
      value = { key: "issues", last: new Map(), scroll: new Map() };
      history.set(id, value);
    }
    return value;
  }
  function display(dictionary: Dictionary | null, operation: "resume" | "retry" | "more" = "resume") {
    const owner = shell.activeDictionaryInstance();
    if (!owner || !dictionary || owner.id !== dictionary.id) return shell.publish(null);
    const key = context().key;
    const all = groups().flatMap(group => group.categories);
    const active = all.find(category => category.key === key) ?? all[0];
    const result = queries.show(owner, dictionary.updatedAt, active, operation);
    shell.publish(project(shell, active, result));
  }
  function render(dictionary: Dictionary | null) { display(dictionary); }
  function select(key: string) {
    const category = groups().flatMap(group => group.categories).find(item => item.key === key);
    if (!category || context().key === key) return;
    shell.rememberProcessScroll();
    context().key = key;
    context().last.set(category.source, key);
    render(shell.activeDictionary());
    shell.restoreProcessScroll();
  }
  return {
    id: "quality",
    init(api: QualityShell) {
      shell = api;
      queries = shell.createQueries(() => { if (shell.activeView() === "quality") render(shell.activeDictionary()); });
    },
    render, renderLocale: render, onEntryDeleted: render,
    onOtherPageShown() { shell.publish(null); },
    commands: {
      select,
      source(source: Source) { select(context().last.get(source) ?? (source === "corpus" ? "corpus" : "issues")); },
      retry() { display(shell.activeDictionary(), "retry"); },
      more() { display(shell.activeDictionary(), "more"); },
      info() { appInfoDialog(t("qualityFilterInfoTitle"), { text: t("qualityFilterInfoBody") }); },
      entry(id: string | undefined) { if (id) void shell.navigateToEntryFromReport(id); },
      item(id: string) { void shell.openCorpusItem(id).catch(error => console.error(error)); },
      tags(tags: string[]) { shell.openTagManager(tags); },
      filter(action: Action | null) { if (action) void shell.activateFilter(action); },
      rememberScroll(top: number) { const state = context(); state.scroll.set(state.key, top); },
      rememberedScroll() { const state = context(); return state.scroll.get(state.key) ?? 0; },
      forgetViewState(id: string) { history.delete(id); queries.forget(id); },
      dispose() { queries.forget(); history.clear(); },
    },
  } satisfies PageDescriptor;
})();
