import { createMorphologyMatcher } from "./morphology-model.mts";
import type { AssignmentTable, MorphologyMatchSource, MorphologyMode } from "./morphology-model.mts";
import type { FeatureSummaries } from "./api-contract.mts";

type Summary = FeatureSummaries["morphologyAnalysis"];
type TopEntry = Summary["overrides"]["topEntries"][number];

export interface MorphologyAnalysisInput {
  dictionary: { id: string; morphology: {
    slots: readonly { id: string; tables: readonly (AssignmentTable & { title: string })[] }[];
  } };
  entries: readonly (MorphologyMatchSource & {
    id: string;
    lemma: string;
    morphologyMode: MorphologyMode;
    morphologyTables: readonly { tableId: string; overrideCellCount: number }[];
  })[];
}

export interface MorphologyAnalysisRecord {
  mode: MorphologyMode;
  assignedTableIds: string[];
  activeOverrideCellCount: number;
  inactiveOverrideCellCount: number;
  overrideTableScopes: Map<string, "active" | "inactive">;
}

const TOP_ENTRY_LIMIT = 12;

function emptyOverrideCounts() {
  return { entryCount: 0, activeEntryCount: 0, activeCellCount: 0, inactiveEntryCount: 0, inactiveCellCount: 0 };
}

function compareTopEntries(left: TopEntry, right: TopEntry) {
  return right.storedCellCount - left.storedCellCount
    || left.lemma.localeCompare(right.lemma, "zh-CN")
    || left.entryId.localeCompare(right.entryId, "zh-CN");
}

async function buildMorphologyAnalysisResult(
  { dictionary, entries }: MorphologyAnalysisInput,
  { yieldControl }: { yieldControl?: () => void | Promise<void> } = {},
): Promise<{ recordsById: Map<string, MorphologyAnalysisRecord>; tableIds: Set<string>; summary: Summary }> {
  const { morphology } = dictionary;
  const resolver = createMorphologyMatcher(morphology.slots);
  const tables = new Map<string, Summary["tables"][number]>();
  const overrideTables = new Map<string, Summary["overrideTables"][number]>();
  morphology.slots.forEach((slot) => slot.tables.forEach((table) => {
    tables.set(table.id, { tableId: table.id, slotId: slot.id, title: table.title, assignedEntryCount: 0 });
    overrideTables.set(table.id, { tableId: table.id, title: table.title, ...emptyOverrideCounts() });
  }));

  const recordsById = new Map<string, MorphologyAnalysisRecord>();
  const modes = {
    auto: { mode: "auto", entryCount: 0, assignedEntryCount: 0, unassignedEntryCount: 0 },
    manual: { mode: "manual", entryCount: 0, assignedEntryCount: 0, unassignedEntryCount: 0 },
  };
  const overrides = emptyOverrideCounts();
  const topEntries: TopEntry[] = [];
  let assignedEntryCount = 0;

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const mode = entry.morphologyMode;
    const assignedTableIds = resolver.entryTableIds(entry);
    const assigned = new Set(assignedTableIds);
    modes[mode].entryCount += 1;
    modes[mode][assigned.size ? "assignedEntryCount" : "unassignedEntryCount"] += 1;
    if (assigned.size) assignedEntryCount += 1;
    assigned.forEach((tableId) => { tables.get(tableId)!.assignedEntryCount += 1; });

    const overrideTableScopes: MorphologyAnalysisRecord["overrideTableScopes"] = new Map();
    let activeOverrideCellCount = 0;
    let inactiveOverrideCellCount = 0;
    entry.morphologyTables.forEach(({ tableId, overrideCellCount }) => {
      if (!overrideCellCount) return;
      const active = assigned.has(tableId);
      overrideTableScopes.set(tableId, active ? "active" : "inactive");
      const table = overrideTables.get(tableId)!;
      table.entryCount += 1;
      if (active) {
        activeOverrideCellCount += overrideCellCount;
        table.activeEntryCount += 1;
        table.activeCellCount += overrideCellCount;
      } else {
        inactiveOverrideCellCount += overrideCellCount;
        table.inactiveEntryCount += 1;
        table.inactiveCellCount += overrideCellCount;
      }
    });
    const storedCellCount = activeOverrideCellCount + inactiveOverrideCellCount;
    if (storedCellCount) {
      overrides.entryCount += 1;
      topEntries.push({
        entryId: entry.id, lemma: entry.lemma, storedCellCount,
        activeCellCount: activeOverrideCellCount, inactiveCellCount: inactiveOverrideCellCount,
      });
    }
    if (activeOverrideCellCount) {
      overrides.activeEntryCount += 1;
      overrides.activeCellCount += activeOverrideCellCount;
    }
    if (inactiveOverrideCellCount) {
      overrides.inactiveEntryCount += 1;
      overrides.inactiveCellCount += inactiveOverrideCellCount;
    }
    recordsById.set(entry.id, { mode, assignedTableIds, activeOverrideCellCount, inactiveOverrideCellCount, overrideTableScopes });
    if (yieldControl && index > 0 && index % 128 === 0) await yieldControl();
  }

  return {
    recordsById,
    tableIds: new Set(tables.keys()),
    summary: {
      inputEntryCount: entries.length,
      assignment: { assignedEntryCount, unassignedEntryCount: entries.length - assignedEntryCount },
      modes: [modes.auto, modes.manual],
      tables: [...tables.values()],
      overrides: {
        ...overrides,
        storedCellCount: overrides.activeCellCount + overrides.inactiveCellCount,
        topEntries: topEntries.sort(compareTopEntries).slice(0, TOP_ENTRY_LIMIT),
      },
      overrideTables: [...overrideTables.values()],
    },
  };
}

function morphologyAnalysisRecordMatches(
  record: MorphologyAnalysisRecord | undefined, view: { category: string; value: string; scope?: string },
) {
  if (!record) return false;
  if (view.category === "assignment") return (record.assignedTableIds.length > 0) === (view.value === "assigned");
  if (view.category === "mode") return record.mode === view.value;
  if (view.category === "table") return record.assignedTableIds.includes(view.value);
  if (view.category === "override") {
    if (view.value === "active") return record.activeOverrideCellCount > 0;
    if (view.value === "inactive") return record.inactiveOverrideCellCount > 0;
    return record.activeOverrideCellCount + record.inactiveOverrideCellCount > 0;
  }
  const scope = record.overrideTableScopes.get(view.value);
  return Boolean(scope && (view.scope === "any" || view.scope === scope));
}

function morphologyAnalysisItemFeature({
  mode, assignedTableIds, activeOverrideCellCount, inactiveOverrideCellCount,
}: MorphologyAnalysisRecord) {
  return { mode, assignedTableIds, activeOverrideCellCount, inactiveOverrideCellCount };
}

export {
  buildMorphologyAnalysisResult,
  morphologyAnalysisItemFeature,
  morphologyAnalysisRecordMatches,
};
