import type { CorpusReport, DictionaryReport, QualityWindow } from "../../../lib/api-contract.mts";
import { CorpusQualityService } from "../../../lib/corpus-quality-service.mts";
import { normalizeQualityQuery } from "../../../lib/quality-query-model.mts";
import { QualityResultService } from "../../../lib/quality-result-service.mts";
import type { SqliteDictionaryRepository } from "../../../lib/sqlite-dictionary-repository.mts";

export async function checkQualityQueries(repository: SqliteDictionaryRepository, input: unknown) {
  const request = normalizeQualityQuery(input);
  if (request.responseMode === "summary") {
    // @ts-expect-error A summary has no page.
    request.page.limit;
  } else if (request.view.itemKind === "issue") {
    // @ts-expect-error Only the entry list accepts a search.
    request.view.search.text;
  }

  const quality = new QualityResultService({ repository });
  const result: DictionaryReport = await quality.query("dictionary", input);
  const location = await quality.location("dictionary", input);
  const entries: QualityWindow["items"] = location.items;
  // @ts-expect-error A location contains entries with issue arrays, not individual issue rows.
  location.items[0].issue;

  const corpus = await new CorpusQualityService({ repository }).query("dictionary", input);
  const report: CorpusReport = corpus;
  if ("items" in corpus) {
    const itemId: string = corpus.items[0].item.id;
    // @ts-expect-error A corpus item does not identify a dictionary entry.
    corpus.items[0].entry;
    return { result, entries, report, itemId };
  }
  return { result, entries, report };
}
