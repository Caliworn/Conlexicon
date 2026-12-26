// Shared between the quality report and issue badges on search results.
// Issue parameters are open JSON. Ignore missing details from unfamiliar
// codes and keep the original code visible instead of losing the whole list.
import { aText } from "../core/i18n.ts";
import { GlossView } from "./gloss-view.ts";
import { isPlainRecord } from "../../lib/plain-record.mts";
import type { QualityIssue } from "../../lib/api-contract.mts";
import type { GlossIssue } from "../../lib/gloss-model.mts";

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
function string(value: unknown) { return typeof value === "string" ? value : ""; }
function glossProblems(value: unknown): GlossIssue[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item: unknown): item is GlossIssue => isPlainRecord(item) && typeof item.line === "number"
    && (item.code === "stray_line" || (item.code === "duplicate_level"
      && ["preamble", "gla", "glb", "glc", "ft"].includes(string(item.level)))));
}

function qualityIssueText(issue: Pick<QualityIssue, "code" | "params">) {
  const titles: Record<string, [string, string]> = {
    gloss_unparsed: ["Gloss 无法完整解析", "Gloss not fully readable"],
    gloss_incomplete: ["Gloss 不完整", "Incomplete gloss"],
    gloss_alignment_mismatch: ["Gloss 对齐数量不一致", "Gloss alignment mismatch"],
    gloss_unknown_command: ["Gloss 中有未识别的命令，已跳过", "Unrecognized commands skipped in gloss"],
    duplicate_lemma: ["重复词形", "Duplicate lemma"],
    near_duplicate_tags: ["近似标签可能不一致", "Near-duplicate tags"],
    display_label_conflict: ["标签显示相同", "Tags shown alike"],
    missing_lemma: ["缺少词形", "Missing lemma"],
    missing_tags: ["缺少标签", "Missing tags"],
    missing_definition: ["缺少释义", "Missing definition"],
    missing_ipa: ["缺少 IPA", "Missing IPA"],
    multiple_primary_stress: ["多个主重音", "Multiple primary stresses"],
    tag_too_long: ["标签过长", "Long tag"],
    duplicate_definition_tag: ["释义标签与词条重复", "Definition tag repeats an entry tag"],
    mixed_part_of_speech_levels: ["词性层级混用", "Parts of speech on both levels"],
    missing_definition_part_of_speech: ["释义缺少词性", "Definition without part of speech"],
    source_unresolved: ["未解析来源", "Unresolved source"],
    source_cycle: ["词源循环引用", "Etymology cycle"],
  };
  const params = issue.params ?? {};
  if (!Object.hasOwn(titles, issue.code)) return { title: issue.code, detail: "" };
  const definitionLabel = () => `${aText("释义", "Definition")} ${typeof params.definitionPosition === "number" ? params.definitionPosition + 1 : ""}`;
  const details: Record<string, () => string> = {
    gloss_unparsed: () => glossProblems(params.problems).map(GlossView.issueText).join("; "),
    gloss_incomplete: () => `${aText("缺少", "Missing")}: ${strings(params.missingFields).map((key) => `\\${key}`).join(", ")}`,
    gloss_alignment_mismatch: () => `\\gla ${params.glaCount} / \\glb ${params.glbCount}`,
    gloss_unknown_command: () => strings(params.commands).join(", "),
    duplicate_lemma: () => strings(params.lemmas).join(", "),
    near_duplicate_tags: () => strings(params.forms).join(", "),
    display_label_conflict: () => `${params.displayLabel}: ${strings(params.forms).join(", ")}`,
    multiple_primary_stress: () => `${aText("主重音数量", "Primary stress count")}: ${params.primaryStressCount}`,
    tag_too_long: () => string(params.tag),
    duplicate_definition_tag: () => `${definitionLabel()}: ${params.tag}`,
    mixed_part_of_speech_levels: () => `${definitionLabel()}: ${params.part}`,
    missing_definition_part_of_speech: definitionLabel,
    source_unresolved: () => string(params.sourceText),
    source_cycle: () => strings(params.cycleLemmas).join(" → "),
  };
  return {
    title: aText(...titles[issue.code]),
    detail: details[issue.code]?.() || "",
  };
}

function qualityIssueModuleLabel(module: string) {
  const labels: Record<string, string> = {
    lemma: aText("词形问题", "Word-form issues"),
    tags: aText("标签问题", "Tag issues"),
    ipa: aText("IPA 问题", "IPA issues"),
    network: aText("词源网络问题", "Etymology network issues"),
    other: aText("其他问题", "Other issues"),
  };
  return Object.hasOwn(labels, module) ? labels[module] : module;
}

function qualityIssueSeverityLabel(severity: string) {
  const labels: Record<string, string> = {
    high: aText("高优先度", "High priority"),
    medium: aText("中优先度", "Medium priority"),
    low: aText("低优先度", "Low priority"),
  };
  return Object.hasOwn(labels, severity) ? labels[severity] : severity;
}

export const QualityLabels = { qualityIssueText, qualityIssueModuleLabel, qualityIssueSeverityLabel };
