import type { EntryOverview, FeatureSummaries } from "../../../lib/api-contract.mts";
import { buildEntryOverview } from "../../../lib/entry-overview-model.mts";
import { buildIpaDistributionResult } from "../../../lib/ipa-distribution-feature.mts";
import { buildMorphologyAnalysisResult } from "../../../lib/morphology-analysis-feature.mts";
import { createMorphologyMatcher } from "../../../lib/morphology-model.mts";
import type { AnalysisFeatureService } from "../../../lib/analysis-feature-service.mts";
import { normalizeFeatureResultQuery } from "../../../lib/feature-result-query-model.mts";
import { buildAnalysisWidgets, normalizeAnalysisQuery } from "../../../lib/analysis-query-model.mts";
import type { AnalysisQuery } from "../../../lib/analysis-contract.mts";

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

export async function checkFeatureResults(service: AnalysisFeatureService, input: unknown) {
  const request = normalizeFeatureResultQuery(input);
  if (request.responseMode === "summary") {
    // @ts-expect-error Only a window has a page.
    request.page.limit;
  }
  const distribution = service.sourceAdapter({ type: "ipaDistribution" });
  const result = await buildIpaDistributionResult([{ id: "word", pronunciation: "a" }]);
  const record = result.recordsById.get("word")!;
  const feature = distribution.itemFeature(record, { category: "initial", value: "a" });
  // @ts-expect-error Assignment selectors belong to morphology analysis.
  distribution.recordMatches(record, { category: "assignment", value: "assigned" });
  // @ts-expect-error Automatic comparison requires an outcome for the entry.
  service.sourceAdapter({ type: "ipaAutoCompare" }).recordMatches(record, { category: "match" });
  const location = await service.location("dictionary", input);
  return { count: feature.occurrenceCount, entries: location.items.map(item => item.entry.id) };
}

export function checkAnalysisWidgets(input: unknown, tasks: Parameters<typeof buildAnalysisWidgets>[1]) {
  const request = normalizeAnalysisQuery(input);
  const contract: AnalysisQuery = request;
  const limits: number[] = request.widgets.flatMap(widget => widget.type === "activityPreview" ? [widget.limit] : []);
  const widgets = buildAnalysisWidgets(request, tasks);
  const result = widgets.sample;
  if (result.type === "tagSetDistribution") {
    // @ts-expect-error Raw tags are strings, their labels live in the registry.
    result.rows[0].tags[0].displayLabel;
  }
  return { contract, limits };
}
