import { stronglyConnectedComponents } from "./etymology-graph-model.mts";
import { parseGloss } from "./gloss-model.mts";
import { countPrimaryStressMarks } from "./ipa-model.mts";
import { normalizeText } from "./search-normalization-model.mts";
import { buildDisplayIdentityIndex, definitionTagLayerStates, type TagRegistryEntry } from "./tag-model.mts";
import type { QualityIssue } from "./api-contract.mts";

export interface QualityEntry {
  id: string;
  lemma: string;
  pronunciation: string;
  tags: readonly string[];
  definitions: readonly { id: string; meaning: string; tags: readonly string[] }[];
  sources: readonly { entryId: string; text: string }[];
}

interface QualitySettings { tagRegistry?: readonly TagRegistryEntry[] }
type YieldControl = () => void | Promise<void>;
type CorpusInput = { id: string; content: string };
type IssueCode = keyof typeof QUALITY_ISSUE_DEFINITIONS;
export interface RuleIssue extends Omit<QualityIssue, "id"> {
  code: IssueCode;
  relatedEntryIds?: string[];
}

const QUALITY_SEVERITY_KEYS = Object.freeze(["high", "medium", "low"]);
const QUALITY_MODULE_KEYS = Object.freeze(["lemma", "tags", "ipa", "network", "other"]);
const QUALITY_ISSUE_DEFINITIONS = Object.freeze({
  duplicate_lemma: Object.freeze({ severity: "high", module: "lemma", scope: "entry" }),
  near_duplicate_tags: Object.freeze({ severity: "low", module: "tags", scope: "global" }),
  display_label_conflict: Object.freeze({ severity: "low", module: "tags", scope: "global" }),
  missing_lemma: Object.freeze({ severity: "high", module: "lemma", scope: "entry" }),
  missing_tags: Object.freeze({ severity: "high", module: "tags", scope: "entry" }),
  missing_definition: Object.freeze({ severity: "high", module: "other", scope: "entry" }),
  missing_ipa: Object.freeze({ severity: "low", module: "ipa", scope: "entry" }),
  multiple_primary_stress: Object.freeze({ severity: "medium", module: "ipa", scope: "entry" }),
  tag_too_long: Object.freeze({ severity: "low", module: "tags", scope: "global" }),
  duplicate_definition_tag: Object.freeze({ severity: "low", module: "tags", scope: "entry" }),
  mixed_part_of_speech_levels: Object.freeze({ severity: "medium", module: "tags", scope: "entry" }),
  missing_definition_part_of_speech: Object.freeze({ severity: "medium", module: "tags", scope: "entry" }),
  source_unresolved: Object.freeze({ severity: "medium", module: "network", scope: "entry" }),
  source_cycle: Object.freeze({ severity: "high", module: "network", scope: "entry" }),
});
const QUALITY_TAG_LENGTH_LIMIT = 24;
const QUALITY_BUILD_BATCH_SIZE = 256;

function uniqueStrings(values: readonly string[]) {
  return [...new Set(values.filter(Boolean))];
}

function createQualityIssue(
  code: IssueCode, entryId: string, params: QualityIssue["params"] = {}, relatedEntryIds: readonly string[] | null = null,
): RuleIssue {
  const definition = QUALITY_ISSUE_DEFINITIONS[code];
  if (!definition) {
    throw new TypeError(`Unknown quality issue code: ${code}`);
  }
  return {
    code,
    severity: definition.severity,
    module: definition.module,
    entryId: entryId || "",
    params,
    ...(relatedEntryIds ? { relatedEntryIds: uniqueStrings(relatedEntryIds) } : {}),
  };
}

function qualityIssueAffectedEntryIds(issue: Pick<RuleIssue, "entryId" | "relatedEntryIds">) {
  return uniqueStrings([issue.entryId, ...(issue.relatedEntryIds || [])]);
}

function buildQualitySummary(issues: readonly RuleIssue[], inputEntryCount: number) {
  const summaryRows = (keys: readonly string[], field: "module" | "severity") => keys.map((key) => {
    const matchingIssues = issues.filter((issue) => issue[field] === key);
    return {
      key,
      issueCount: matchingIssues.length,
      entryCount: uniqueStrings(matchingIssues.flatMap(qualityIssueAffectedEntryIds)).length,
    };
  });
  return {
    inputEntryCount,
    issueCount: issues.length,
    affectedEntryCount: uniqueStrings(issues.flatMap(qualityIssueAffectedEntryIds)).length,
    globalIssueCount: issues.filter((issue) => !issue.entryId).length,
    severities: summaryRows(QUALITY_SEVERITY_KEYS, "severity"),
    modules: summaryRows(QUALITY_MODULE_KEYS, "module"),
  };
}

function mapPush<T>(map: Map<string, T[]>, key: string, value: T) {
  const items = map.get(key);
  if (items) items.push(value);
  else map.set(key, [value]);
}

// A cyclic component's witness starts at its smallest member ID and follows
// sources in position order inside the component until an edge returns to
// the start. Strong connectivity guarantees that edge exists.
function componentCycleWitness(
  members: readonly number[], adjacency: readonly (readonly number[])[], componentOf: Int32Array,
  component: number, ids: readonly string[],
) {
  const start = members.reduce((best, member) => (ids[member] < ids[best] ? member : best), members[0]);
  const visited = new Set([start]);
  const path = [start];
  const nextEdge = [0];
  while (path.length) {
    const top = path.length - 1;
    const edges = adjacency[path[top]];
    if (nextEdge[top] >= edges.length) {
      path.pop();
      nextEdge.pop();
      continue;
    }
    const target = edges[nextEdge[top]++];
    if (componentOf[target] !== component) {
      continue;
    }
    if (target === start) {
      return [...path, start];
    }
    if (!visited.has(target)) {
      visited.add(target);
      path.push(target);
      nextEdge.push(0);
    }
  }
  throw new Error("Cyclic component has no closed path through its start member.");
}

// An entry whose source chain reaches a cycle reports the first cycle found
// by following its sources in position order. Components come out of the
// SCC pass with sources before dependents, so one forward pass memoizes it.
// Entries cannot cite themselves, so only multi-member components are cycles.
// Every entry reaching the same cycle shares one params object; callers must
// not mutate issue params.
function sourceCycleParams(records: readonly QualityEntry[], indexById: ReadonlyMap<string, number>) {
  const ids = records.map((record) => record.id);
  const adjacency = records.map((record) => record.sources
    .map((source) => indexById.get(source.entryId))
    .filter((target) => target !== undefined));
  const { components, componentOf } = stronglyConnectedComponents(adjacency);
  type Witness = { cycleEntryIds: string[]; cycleLemmas: string[] };
  const witnessByComponent = new Array<Witness | null>(components.length).fill(null);
  components.forEach((members, component) => {
    if (members.length > 1) {
      const witness = componentCycleWitness(members, adjacency, componentOf, component, ids);
      witnessByComponent[component] = {
        cycleEntryIds: witness.map((member) => ids[member]),
        cycleLemmas: witness.map((member) => records[member].lemma),
      };
      return;
    }
    for (const target of adjacency[members[0]]) {
      const witness = witnessByComponent[componentOf[target]];
      if (witness) {
        witnessByComponent[component] = witness;
        return;
      }
    }
  });
  return ids.map((_, index) => witnessByComponent[componentOf[index]]);
}

// Records carry only id, lemma, pronunciation, ordered tags, definitions
// (id, meaning, tags) and ordered sources (entryId, text); settings
// carry only tagRegistry. Issue order follows record order and is the stable
// server issue order.
function* qualityIssueSteps(records: readonly QualityEntry[], issues: RuleIssue[], settings: QualitySettings) {
  const duplicateLemmas = new Map<string, QualityEntry[]>();
  const normalizedTagForms = new Map<string, { entryId: string; tag: string }[]>();
  const entryIdsByTag = new Map<string, string[]>();
  const indexById = new Map<string, number>();

  for (let index = 0; index < records.length; index += 1) {
    const entry = records[index];
    indexById.set(entry.id, index);
    const lemmaKey = normalizeText(entry.lemma);
    if (lemmaKey) {
      mapPush(duplicateLemmas, lemmaKey, entry);
    }
    [entry.tags, ...entry.definitions.map((definition) => definition.tags)].forEach((tags) => {
      tags.forEach((tag) => {
        mapPush(entryIdsByTag, tag, entry.id);
        const compact = normalizeText(tag).replace(/[^\p{L}\p{N}]+/gu, "");
        if (compact) {
          mapPush(normalizedTagForms, compact, { entryId: entry.id, tag });
        }
      });
    });
    if (index % QUALITY_BUILD_BATCH_SIZE === QUALITY_BUILD_BATCH_SIZE - 1) {
      yield;
    }
  }

  duplicateLemmas.forEach((items) => {
    if (items.length > 1) {
      const params = {
        lemmas: items.map((item) => item.lemma),
        duplicateEntryCount: items.length,
      };
      items.forEach((entry) => issues.push(createQualityIssue("duplicate_lemma", entry.id, params)));
    }
  });

  normalizedTagForms.forEach((tagRecords) => {
    const forms = uniqueStrings(tagRecords.map((record) => record.tag));
    if (forms.length > 1) {
      issues.push(createQualityIssue(
        "near_duplicate_tags",
        "",
        { forms },
        tagRecords.map((record) => record.entryId),
      ));
    }
  });
  entryIdsByTag.forEach((entryIds, tag) => {
    const codePointLength = Array.from(tag).length;
    if (codePointLength > QUALITY_TAG_LENGTH_LIMIT) {
      issues.push(createQualityIssue(
        "tag_too_long",
        "",
        { tag, codePointLength, limit: QUALITY_TAG_LENGTH_LIMIT },
        entryIds,
      ));
    }
  });
  const rawValuesByLabel = buildDisplayIdentityIndex(
    (settings.tagRegistry || []).map((row) => ({ value: row.tag, displayLabel: row.displayLabel })),
  );
  rawValuesByLabel.forEach((rawValues, displayLabel) => {
    if (rawValues.size > 1) {
      const forms = [...rawValues];
      issues.push(createQualityIssue(
        "display_label_conflict",
        "",
        { displayLabel, forms },
        forms.flatMap((tag) => entryIdsByTag.get(tag) || []),
      ));
    }
  });
  yield;

  const cycleParams = sourceCycleParams(records, indexById);
  yield;

  for (let index = 0; index < records.length; index += 1) {
    const entry = records[index];
    if (!entry.lemma.trim()) {
      issues.push(createQualityIssue("missing_lemma", entry.id));
    }
    if (!entry.tags.length && !entry.definitions.some((definition) => definition.tags.length)) {
      issues.push(createQualityIssue("missing_tags", entry.id));
    }
    if (!entry.definitions.some((definition) => definition.meaning.trim())) {
      issues.push(createQualityIssue("missing_definition", entry.id));
    }
    if (!entry.pronunciation.trim()) {
      issues.push(createQualityIssue("missing_ipa", entry.id));
    } else {
      const primaryStressCount = countPrimaryStressMarks(entry.pronunciation);
      if (primaryStressCount > 1) {
        issues.push(createQualityIssue("multiple_primary_stress", entry.id, { primaryStressCount }));
      }
    }
    definitionTagLayerStates(entry, settings.tagRegistry).forEach((definitionState, definitionPosition) => {
      const location = { definitionId: entry.definitions[definitionPosition].id, definitionPosition };
      definitionState.tags.forEach(({ tag, state }) => {
        if (state === "duplicate") {
          issues.push(createQualityIssue("duplicate_definition_tag", entry.id, { ...location, tag }));
        } else if (state === "mixedPart") {
          issues.push(createQualityIssue("mixed_part_of_speech_levels", entry.id, { ...location, part: tag }));
        }
      });
      if (definitionState.missingPart) {
        issues.push(createQualityIssue("missing_definition_part_of_speech", entry.id, location));
      }
    });
    entry.sources.forEach((source, sourcePosition) => {
      if (!indexById.has(source.entryId)) {
        issues.push(createQualityIssue("source_unresolved", entry.id, {
          sourceText: source.text,
          sourcePosition,
        }));
      }
    });
    const cycle = cycleParams[index];
    if (cycle) issues.push(createQualityIssue("source_cycle", entry.id, cycle));
    if (index % QUALITY_BUILD_BATCH_SIZE === QUALITY_BUILD_BATCH_SIZE - 1) {
      yield;
    }
  }
}

function buildQualityIssues(records: readonly QualityEntry[], settings: QualitySettings = {}) {
  const issues: RuleIssue[] = [];
  const steps = qualityIssueSteps(records, issues, settings);
  while (!steps.next().done) {
    // Synchronous callers run every batch back to back.
  }
  return issues;
}

async function buildQualityIssuesAsync(
  records: readonly QualityEntry[], settings: QualitySettings, yieldControl: YieldControl,
) {
  const issues: RuleIssue[] = [];
  const steps = qualityIssueSteps(records, issues, settings);
  while (!steps.next().done) {
    await yieldControl();
  }
  return issues;
}

// Gloss checks run on corpus items, one issue per item however many
// definitions link to it. Plain text has no levels to check. Commands the
// reader skips are only a low notice: rendering is unaffected, but a
// misspelled marker such as \gbl shows up here.
const CORPUS_QUALITY_CODES = Object.freeze([
  "gloss_unparsed",
  "gloss_incomplete",
  "gloss_alignment_mismatch",
  "gloss_unknown_command",
] as const);
const CORPUS_QUALITY_SEVERITY = Object.freeze({
  gloss_unparsed: "medium",
  gloss_incomplete: "medium",
  gloss_alignment_mismatch: "medium",
  gloss_unknown_command: "low",
});

export type CorpusIssueCode = typeof CORPUS_QUALITY_CODES[number];
export type CorpusQualityIssue = ReturnType<typeof corpusIssue>;

function corpusIssue(code: CorpusIssueCode, itemId: string, params: QualityIssue["params"]) {
  return { code, severity: CORPUS_QUALITY_SEVERITY[code], itemId, params };
}

function corpusItemQualityIssues(item: CorpusInput) {
  const parsed = parseGloss(item.content);
  const issues: CorpusQualityIssue[] = [];
  if (parsed.issues.length) {
    issues.push(corpusIssue("gloss_unparsed", item.id, { problems: parsed.issues }));
  }
  if (parsed.kind === "gloss") {
    const { gloss } = parsed;
    const missingFields = (["gla", "glb", "ft"] as const).filter((key) => (key === "ft" ? !gloss.ft : !gloss[key].length));
    // \nogloss items on \gla have nothing below them, as in ExPex.
    const glaCount = gloss.gla.length - gloss.glaLayout.nogloss.length;
    if (missingFields.length) {
      issues.push(corpusIssue("gloss_incomplete", item.id, { missingFields }));
    } else if (glaCount !== gloss.glb.length) {
      issues.push(corpusIssue("gloss_alignment_mismatch", item.id, { glaCount, glbCount: gloss.glb.length }));
    }
  }
  if (parsed.notices.length) {
    issues.push(corpusIssue("gloss_unknown_command", item.id, {
      commands: [...new Set(parsed.notices.map((notice) => notice.command))],
    }));
  }
  return issues;
}

async function buildCorpusQualityIssuesAsync(items: readonly CorpusInput[], yieldControl: YieldControl) {
  const issues: CorpusQualityIssue[] = [];
  for (let index = 0; index < items.length; index += 1) {
    issues.push(...corpusItemQualityIssues(items[index]));
    if (index % QUALITY_BUILD_BATCH_SIZE === QUALITY_BUILD_BATCH_SIZE - 1) {
      await yieldControl();
    }
  }
  return issues;
}

function buildCorpusQualitySummary(issues: readonly CorpusQualityIssue[], inputItemCount: number) {
  return {
    inputItemCount,
    issueCount: issues.length,
    itemCount: uniqueStrings(issues.map((issue) => issue.itemId)).length,
    codes: CORPUS_QUALITY_CODES.map((key) => {
      const matching = issues.filter((issue) => issue.code === key);
      return { key, issueCount: matching.length, itemCount: uniqueStrings(matching.map((issue) => issue.itemId)).length };
    }),
  };
}

export {
  CORPUS_QUALITY_CODES,
  QUALITY_ISSUE_DEFINITIONS,
  QUALITY_MODULE_KEYS,
  QUALITY_SEVERITY_KEYS,
  buildCorpusQualityIssuesAsync,
  buildCorpusQualitySummary,
  buildQualityIssues,
  buildQualityIssuesAsync,
  buildQualitySummary,
  corpusItemQualityIssues,
  createQualityIssue,
  qualityIssueAffectedEntryIds,
};
