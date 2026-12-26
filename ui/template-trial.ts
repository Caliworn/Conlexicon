
import { aText } from "../app/core/i18n.js";
import type { EntryDetail } from "../lib/api-contract.mts";
import * as draft from "../lib/morphology-draft-model.mts";
import * as model from "../lib/morphology-model.mts";
import { parseTagListText } from "../lib/tag-model.mts";
import { contextLabeler, title } from "./morphology.ts";

export interface AssignmentTrial {
  mode: "tags" | "entry";
  tagsText: string;
  entryQuery: string;
  entryStatus: "idle" | "loading" | "error" | "ready";
  entry: EntryDetail | null;
  contextKey: string;
  detailsOpen?: boolean;
}

export interface TemplateProblems {
  cycles: ReturnType<typeof draft.referenceCycles>;
  ruleErrors: ReturnType<typeof draft.ruleRowErrors>;
  cellErrors: Array<model.CellCoordinate & { tableId: string; message: string }>;
}

export function nameOf(module: model.Morphology, id: string): string {
  const table = draft.findTable(module, id);
  return table ? title(table) : id;
}

function verdictFor(module: draft.MorphologyDraft, explanation: model.TableExplanation) {
  switch (explanation.status) {
    case "effective":
      return { effective: true, badge: aText("生效", "Applies"), detail: "" };
    case "coeffective":
      return { effective: true, badge: aText("同时生效", "Applies alongside"), detail: "" };
    case "no_rules":
      return { effective: false, badge: aText("没有匹配规则", "No match rules"), detail: "" };
    case "covered": {
      const names = explanation.coveredByTableIds.map(id => "“" + nameOf(module, id) + "”").join(aText("、", ", "));
      return { effective: false, badge: aText(`被${names}覆盖`, `Covered by ${names}`), detail: "" };
    }
    case "unmatched": {
      const rows = explanation.rules.map(rule => {
        const parts = [];
        if (rule.missingTags.length) parts.push(aText(`缺少 ${rule.missingTags.join("、")}`, `missing ${rule.missingTags.join(", ")}`));
        if (rule.excludedTags.length) parts.push(aText(`带有排除标签 ${rule.excludedTags.join("、")}`, `has excluded ${rule.excludedTags.join(", ")}`));
        const prefix = explanation.rules.length > 1 ? aText(`第 ${rule.row} 行：`, `Row ${rule.row}：`) : "";
        return prefix + parts.join(aText("，", ", "));
      });
      return { effective: false, badge: aText("不满足", "Not matched"), detail: rows.join(aText("；", "; ")) };
    }
  }
}

interface Verdict { effective: boolean; badge: string; detail: string }
interface TrialResult {
  status: "loading" | "error" | "empty" | "ready" | "rule_error";
  error?: { tableId: string; index: number; message: string };
  summary?: string;
  note?: string;
  options?: { key: string; label: string }[];
  selected?: string;
  sources?: { label: string; text: string }[];
  explanations?: { id: string; effective: boolean; title: string; text: string }[];
}

export function explain(module: draft.MorphologyDraft, trial: AssignmentTrial, problems: TemplateProblems) {
  const verdicts = new Map<string, Verdict>();
  const result: TrialResult = { status: "empty" };
  const entry = trial.mode === "entry" ? trial.entry : null;
  const output = {
    mode: trial.mode, query: trial.entryQuery, text: trial.tagsText,
    input: trial.mode === "entry" ? entry?.lemma || "" : trial.tagsText.trim(),
    verdicts, result,
  };
  const first = problems.ruleErrors[0];
  if (first) {
    const name = nameOf(module, first.tableId);
    result.status = "rule_error";
    result.error = {
      ...first, message: aText(`“${name}”第 ${first.index + 1} 行规则有误，试算已暂停。`,
        `Rule row ${first.index + 1} of “${name}” has an error; the trial is paused.`),
    };
    return output;
  }
  if (trial.mode === "entry" && !entry) {
    if (trial.entryStatus === "loading" || trial.entryStatus === "error") result.status = trial.entryStatus;
    return output;
  }
  const tags = parseTagListText(trial.tagsText);
  if (!entry && !tags.length) return output;
  const contexts = entry ? model.morphologyMatchContexts(entry) : [{ definitionId: null, tags }];
  const explained = model.explainAutomaticTables(contexts, draft.normalizedDraft(module));
  const label = contextLabeler(entry?.definitions);
  // Contexts with identical labels only use entry tags and have identical results.
  const options = new Map<string, (typeof explained.contexts)[number]>();
  for (const context of explained.contexts) {
    const text = label([context.definitionId]);
    if (!options.has(text)) options.set(text, context);
  }
  const items = [...options].map(([label, context]) => ({ label, key: String(context.definitionId), context }));
  const current = items.length > 1 ? items.find(item => item.key === trial.contextKey) : items[0];
  result.status = "ready";
  if (entry?.morphologyMode === "manual") result.note = aText(
    "这个词条手动选择形态表；这里用它的标签试算自动分配。",
    "This entry selects tables manually; this shows what automatic assignment would give its tags.",
  );
  if (items.length > 1) result.options = [{ key: "merged", label: aText("合并", "Combined") }, ...items];
  result.selected = current?.key ?? "merged";
  if (!current) {
    const byTable = new Map<string, (string | null)[]>();
    for (const context of explained.contexts) for (const id of context.tableIds) {
      const ids = byTable.get(id) ?? [];
      ids.push(context.definitionId);
      byTable.set(id, ids);
    }
    for (const { id } of draft.allTables(module)) {
      const ids = byTable.get(id);
      verdicts.set(id, ids
        ? { effective: true, badge: aText("生效", "Applies"), detail: label(ids) }
        : { effective: false, badge: aText("未生效", "Does not apply"), detail: "" });
    }
    result.explanations = [...byTable].map(([id, ids]) => ({ id, effective: true, title: nameOf(module, id), text: label(ids) }));
  } else {
    if (entry) {
      const own = entry.definitions.find(definition => definition.id === current.context.definitionId)?.tags;
      const join = aText("、", ", ");
      result.sources = [{ label: aText("词条标签", "Entry tags"), text: entry.tags.join(join) }];
      if (own?.length) result.sources.push({ label: aText("释义标签", "Definition tags"), text: own.join(join) });
    }
    result.explanations = current.context.slots.flatMap(slot => slot.tables).map(item => {
      const verdict = verdictFor(module, item);
      verdicts.set(item.tableId, verdict);
      const text = item.status === "coeffective" ? aText("同时生效", "Applies alongside others")
        : verdict.badge + (verdict.detail ? "：" + verdict.detail : "");
      return { id: item.tableId, title: nameOf(module, item.tableId), effective: verdict.effective, text };
    });
  }
  const count = [...verdicts.values()].filter(item => item.effective).length;
  result.summary = aText(`${count} 张表生效 · 判定详情`, `${count} ${count === 1 ? "table applies" : "tables apply"} · Details`);
  return output;
}

interface ImpactResponse {
  key: string;
  changedEntryCount: number;
  gainedByTable: { tableId: string; entryCount: number }[];
  lostByTable: { tableId: string; entryCount: number }[];
  sampleEntries: { entryId: string; lemma: string; gainedTableIds: string[]; lostTableIds: string[] }[];
}

export interface Impact {
  key: string;
  open: boolean;
  status: "idle" | "pending" | "loading" | "ready" | "rule_error" | "error";
  result: ImpactResponse | null;
}

export function describeImpact(module: draft.MorphologyDraft, saved: model.Morphology, state: Impact) {
  // While another snapshot is pending only the old total is meaningful.
  const { open, status, result } = state;
  const current = status === "ready" && result?.key === state.key ? result : null;
  const count = result?.changedEntryCount;
  const summary = count == null ? "" : count
    ? aText(`保存后，自动分配的词条中有 ${count} 个会增减变化表`,
      `After saving, ${count} automatically assigned ${count === 1 ? "entry gains or loses" : "entries gain or lose"} tables`)
    : aText("自动分配的词条不会增减任何变化表", "No automatically assigned entry gains or loses a table");
  const gained = new Map(current?.gainedByTable.map(row => [row.tableId, row.entryCount]));
  const lost = new Map(current?.lostByTable.map(row => [row.tableId, row.entryCount]));
  const label = (id: string) => {
    const table = draft.findTable(module, id);
    if (table) return title(table);
    const old = nameOf(saved, id);
    return aText(`${old}（已删除）`, `${old} (deleted)`);
  };
  const names = (ids: string[]) => ids.map(label).join(aText("、", ", "));
  const details = !!current?.changedEntryCount && open;
  const ids = details ? new Set([...draft.allTables(module).map(({ id }) => id), ...lost.keys()]) : new Set<string>();
  const rows = [...ids].filter(id => gained.has(id) || lost.has(id))
    .map(id => ({ id, title: label(id), gained: gained.get(id), lost: lost.get(id) }));
  const samples = details ? current.sampleEntries.map(item => ({
    id: item.entryId, lemma: item.lemma, gained: names(item.gainedTableIds), lost: names(item.lostTableIds),
  })) : [];
  return { open, status, summary, updating: !current, expandable: !!current?.changedEntryCount, rows, samples, gained, lost };
}
