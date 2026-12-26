
import { shallowRef } from "vue";
import { aText } from "../app/core/i18n.js";
import { normalizeStructuralKey } from "../lib/search-normalization-model.mts";
import * as draft from "../lib/morphology-draft-model.mts";
import type { Morphology } from "../lib/morphology-model.mts";
import { choices, title } from "./morphology.ts";
import { explain, nameOf, describeImpact, type AssignmentTrial, type Impact, type TemplateProblems } from "./template-trial.ts";
import { gridFor, chips, type PickTarget } from "./template-grid.ts";

interface TemplateSession {
  view: "tables" | "structure";
  selectedTableId: string;
  draft: draft.MorphologyDraft;
  saved: Morphology;
  trial: AssignmentTrial;
  formTrial: { lemma: string };
  impact: Impact;
  drawer: { pane: "trial" | "properties" } | null;
  pick: PickTarget | null;
  parentPickerTableId: string;
  saving: boolean;
  undo: { message: string } | null;
}

type Counts = { status: "loading" | "error" } | { status: "ready"; counts: Map<string, number> };
interface Dependencies {
  problems: TemplateProblems;
  counts: Counts;
  usage: Map<string, number> | null;
  serialize(tags: string[]): string;
}

type Coverage = { key: string; coverage: Map<string, draft.SlotCoverage[]> };
interface Identity {
  key: symbol;
  rules: Map<string, symbol[]>;
  coverage: Map<string, Coverage>;
}

function fields(table: draft.DraftTable, identity: Identity, { usage, serialize }: Dependencies) {
  // Rules have no persisted id. Operations copy the draft, append rows or
  // remove just one named row. Carry the corresponding identities with them.
  const keys = identity.rules.get(table.id) ?? [];
  const rules = table.matchRules.length ? table.matchRules : [{ all: [], none: [] }];
  while (keys.length < rules.length) keys.push(Symbol());
  identity.rules.set(table.id, keys);
  const rows = draft.collectRuleRows(table);
  return rules.map((rule, index) => {
    const row = rows[index];
    const unused = usage && row ? [...row.all, ...row.none].filter(tag => !usage.get(normalizeStructuralKey(tag))) : [];
    const feedback = row?.error === "empty_all"
      ? aText("“同时包含”不能为空：只写排除会匹配几乎所有词条。", "“Has all of” cannot be empty: exclusions alone would match almost every entry.")
      : row?.error ? aText("同一个标签不能既要求又排除。", "A tag cannot be both required and excluded.")
        : unused.length ? aText("没有词条使用此标签", "No entry uses this tag") + "：" + unused.join(aText("、", ", ")) : "";
    return {
      key: keys[index], all: rule.allText ?? serialize(rule.all), none: rule.noneText ?? serialize(rule.none),
      error: !!row?.error, feedback,
    };
  });
}

function structureFor(page: TemplateSession, identity: Identity, inputs: Dependencies) {
  const { draft: module, selectedTableId: id } = page;
  const { counts, problems } = inputs;
  const trial = explain(module, page.trial, problems);
  const impact = describeImpact(module, page.saved, page.impact);
  const savedIds = new Set(draft.allTables(page.saved).map(table => table.id));
  const errorTables = new Set(problems.ruleErrors.map(problem => problem.tableId));
  const parents = page.parentPickerTableId ? draft.parentChoices(module, page.parentPickerTableId) : null;
  const labels: Record<draft.ParentChoice, string> = {
    self: aText("正在设置的表", "Table being edited"),
    descendant: aText("当前表的后代", "Descendant of this table"),
    current: aText("当前父表", "Current parent"),
    "different-size": aText("行列数不同", "Different number of rows or columns"),
    "same-chain": aText("共用行列", "Shares rows and columns"),
    "cross-chain": aText("跨链 · 按位置对应", "Different chain · Match by position"),
  };
  const coverage = new Map<string, Coverage>();
  const slots = module.slots.map((slot, index) => {
    const key = JSON.stringify(slot.tables.map(table => [table.id, table.matchRules]));
    const cached = identity.coverage.get(slot.id);
    const item = cached?.key === key ? cached : { key, coverage: draft.slotCoverage(slot) };
    coverage.set(slot.id, item);
    const cards = slot.tables.map(table => {
      const covered = item.coverage.get(table.id) ?? [];
      const names = covered.filter(other => other.full).map(other => "“" + nameOf(module, other.tableId) + "”");
      const partial = covered.filter(other => !other.full).map(other => {
        const numbers = other.rowIndexes.map(n => n + 1);
        return {
          id: other.tableId, title: nameOf(module, other.tableId),
          text: aText(`它的第 ${numbers.join("、")} 行规则`, `its rule rows ${numbers.join(", ")}`),
        };
      });
      const choice = parents?.get(table.id);
      const verdict = trial.verdicts.get(table.id);
      return {
        id: table.id, title: title(table), untitled: !table.title, selected: table.id === id,
        parent: table.inheritsFrom ? nameOf(module, table.inheritsFrom) : "",
        choice, disabled: choice !== "same-chain" && choice !== "cross-chain", label: choice && labels[choice],
        rules: chips(table), covers: names.join(aText("、", ", ")), partial,
        status: savedIds.has(table.id) ? counts.status : "unsaved",
        count: counts.status === "ready" ? counts.counts.get(table.id) ?? 0 : 0,
        gained: impact.gained.get(table.id), lost: impact.lost.get(table.id),
        verdict, trialState: verdict ? verdict.effective ? "effective" : "inactive" : undefined,
        error: errorTables.has(table.id),
      };
    });
    return {
      id: slot.id, name: slot.name, label: slot.name || aText(`槽位 ${index + 1}`, `Slot ${index + 1}`),
      handle: aText(`槽位 ${index + 1}：拖动或按 Alt+方向键调整顺序`, `Slot ${index + 1}: drag or press Alt+arrow keys to reorder`),
      cards,
    };
  });
  identity.coverage = coverage;
  const table = id ? draft.findTable(module, id) : null;
  const selected = table ? {
    table, children: draft.childTableIds(module, id).length,
    parent: table.inheritsFrom ? draft.findTable(module, table.inheritsFrom) : null,
    rules: fields(table, identity, inputs),
  } : null;
  return { trial, slots, selected, impact, picking: !!parents };
}

export type Structure = ReturnType<typeof structureFor>;
export type GridEditor = NonNullable<ReturnType<typeof gridFor>>;

interface Removal {
  targets: { tableId: string; rowId?: string; columnId?: string; label: string; entryCount: number }[];
  references: { entryId: string; lemma?: string }[];
}
export interface RemovalPrompt {
  targets: { key: string; text: string }[];
  samples: Removal["references"];
  note: string;
  finish(answer: { confirmed: boolean; entryId?: string }): void;
}

export function createTemplatePage() {
  const identities = new WeakMap<TemplateSession, Identity>();
  const header = shallowRef<{
    key: symbol; view: TemplateSession["view"]; id: string; parent: string; trial: string;
    options: ReturnType<typeof choices>; slots: draft.DraftSlot[];
  } | null>(null);
  const saving = shallowRef(false);
  const dirty = shallowRef(false);
  const undo = shallowRef("");
  const rail = shallowRef<Structure | null>(null);
  const grid = shallowRef<GridEditor | null>(null);
  const pane = shallowRef<"properties" | "trial" | undefined>(undefined);
  const details = shallowRef(false);
  const removal = shallowRef<RemovalPrompt | null>(null);

  function status(page: TemplateSession, changed: boolean) {
    dirty.value = changed;
    saving.value = page.saving;
    undo.value = page.undo?.message ?? "";
  }
  function drawer(page: TemplateSession, compact: boolean) {
    pane.value = page.drawer?.pane;
    details.value = page.trial.detailsOpen ?? (pane.value === "trial" || !compact);
  }
  function publish(page: TemplateSession, inputs: Dependencies) {
    let identity = identities.get(page);
    if (!identity) {
      identity = { key: Symbol(), rules: new Map(), coverage: new Map() };
      identities.set(page, identity);
    }
    const { selectedTableId: id, draft: module, view } = page;
    rail.value = view === "structure" ? structureFor(page, identity, inputs) : null;
    grid.value = view === "tables" ? gridFor(module, id, inputs.problems, page.pick, page.formTrial.lemma) : null;
    header.value = {
      key: identity.key, view, id, slots: module.slots,
      parent: page.parentPickerTableId ? nameOf(module, page.parentPickerTableId) : "",
      trial: rail.value?.trial.input || "", options: view === "tables" && id ? choices(module) : [],
    };
  }
  function removeRule(page: TemplateSession, index: number) {
    identities.get(page)?.rules.get(page.selectedTableId)?.splice(index, 1);
  }
  function commitRules(page: TemplateSession) {
    const rows = identities.get(page)?.rules;
    if (!rows) return;
    for (const [id, keys] of rows) {
      const table = draft.findTable(page.draft, id);
      if (!table) rows.delete(id);
      else rows.set(id, draft.collectRuleRows(table).filter(row => !row.empty).map(row => keys[row.index]));
    }
  }
  function confirmRemoval(page: TemplateSession, info: Removal, cleared: number) {
    const targets = info.targets.map(target => {
      const name = nameOf(draft.findTable(page.saved, target.tableId) ? page.saved : page.draft, target.tableId);
      const what = target.rowId
        ? aText(`“${name}”的“${target.label}”行`, `row “${target.label}” of “${name}”`)
        : target.columnId
          ? aText(`“${name}”的“${target.label}”列`, `column “${target.label}” of “${name}”`)
          : aText(`表格“${name}”`, `table “${name}”`);
      const text = what + "：" + aText(`${target.entryCount} 个词条`, `${target.entryCount} entries`);
      return { key: JSON.stringify([target.tableId, target.rowId, target.columnId]), text };
    });
    const samples = [...new Map(info.references.map(item => [item.entryId, item])).values()];
    const note = cleared ? aText(`模板里另有 ${cleared} 格引用随删除清除。`, `${cleared} template references are also cleared by the deletions.`) : "";
    return new Promise<{ confirmed: boolean; entryId?: string }>(resolve => {
      removal.value = {
        targets, samples, note, finish(answer) {
          if (removal.value === this) removal.value = null;
          resolve(answer);
        },
      };
    });
  }
  function clear() {
    removal.value?.finish({ confirmed: false });
    header.value = null;
    rail.value = null;
    grid.value = null;
    pane.value = undefined;
    saving.value = false;
  }
  return {
    header, rail, grid, pane, details, dirty, saving, undo, removal,
    title, status, drawer, publish, clear, removeRule, commitRules, confirmRemoval,
    resetRules(page: TemplateSession) { identities.get(page)?.rules.clear(); },
    menuPosition(event: MouseEvent | null, anchor: HTMLElement) {
      if (event && (event.clientX || event.clientY)) return { clientX: event.clientX, clientY: event.clientY };
      const rect = anchor.getBoundingClientRect();
      return { clientX: rect.left, clientY: rect.bottom + 4 };
    },
    isMenuKey(event: KeyboardEvent) { return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"); },
  };
}
