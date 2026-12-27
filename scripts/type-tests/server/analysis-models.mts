import type { EntryOverview, FeatureSummaries } from "../../../lib/api-contract.mts";
import { buildEntryOverview } from "../../../lib/entry-overview-model.mts";
import { buildIpaDistributionResult } from "../../../lib/ipa-distribution-feature.mts";
import { buildMorphologyAnalysisResult } from "../../../lib/morphology-analysis-feature.mts";
import { createMorphologyMatcher } from "../../../lib/morphology-model.mts";

export async function checkAnalysisModels() {
  const overview: EntryOverview = buildEntryOverview([{ sortKey: "a" }], { sort: "lemmaAsc", timeZone: "UTC" });
  const result = await buildIpaDistributionResult([{ id: "word", pronunciation: "a.i" }]);
  const ipa: FeatureSummaries["ipaDistribution"] = result.summary;
  // @ts-expect-error A pronunciation cannot be recovered from an ID and spelling.
  await buildIpaDistributionResult([{ id: "word", lemma: "a" }]);

  const slots = [{ id: "slot", tables: [{ id: "table", title: "", matchRules: [] }] }];
  const matcher = createMorphologyMatcher(slots);
  const entry = { id: "word", lemma: "a", morphologyTables: [{ tableId: "table", overrideCellCount: 1 }] };
  matcher.entryTableIds({ ...entry, morphologyMode: "manual" });
  // @ts-expect-error A match-only projection has neither axes nor cell contents.
  matcher.templateCells("table");
  const { summary } = await buildMorphologyAnalysisResult({
    dictionary: { id: "dictionary", morphology: { slots } }, entries: [{ ...entry, morphologyMode: "manual" }],
  });
  const analysis: FeatureSummaries["morphologyAnalysis"] = summary;
  return { overview, ipa, analysis };
}
