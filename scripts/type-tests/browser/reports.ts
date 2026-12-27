// The same endpoint serves several views. Keep ordinary requests and
// prepared requests equally precise, including IDs chosen by the caller.
import { prepareRequest, request } from "../../../app/core/api.ts";

export async function checkReports(id: string) {
  const params = { id };
  const quality = "POST /api/dictionaries/:id/quality/query";
  const features = "POST /api/dictionaries/:id/analysis/features/query";
  const analysis = "POST /api/dictionaries/:id/analysis/query";
  const source = { type: "dictionaryQuality", version: 1, options: {} } as const;
  const corpus = { type: "corpusQuality", version: 1, options: {} } as const;
  const selector = { group: "all" } as const;
  const issues = { itemKind: "issue", selector } as const;
  const items = { itemKind: "corpusItem", selector } as const;
  const page = { cursor: "", limit: 10 };
  const summary = await request(quality, { params, body: { source, responseMode: "summary" } });
  summary.summary.affectedEntryCount.toFixed();
  // @ts-expect-error A summary does not contain a window of issues.
  summary.items;
  // @ts-expect-error A summary request cannot carry a page.
  await request(quality, { params, body: { source, responseMode: "summary", page } });
  const result = await prepareRequest(quality, { params, body: { source, view: issues, page } }).send();
  result.items[0].issue.id.toUpperCase();
  result.items[0].entry?.id.toUpperCase();
  result.pageInfo.nextCursor.toUpperCase();
  // @ts-expect-error A global issue has no primary entry.
  result.items[0].entry.lemma;
  // @ts-expect-error An issue row carries one issue, not the grouped entry list.
  result.items[0].issues;
  // @ts-expect-error The server rejects sorting in issue view.
  await request(quality, { params, body: { source, view: { ...issues, sort: "lemmaAsc" }, page } });
  const data = await request(quality, { params, body: { source: corpus, responseMode: "summary" } });
  data.summary.itemCount.toFixed();
  // @ts-expect-error Corpus summaries count items rather than entries.
  data.summary.affectedEntryCount;
  const offset = { offset: 0, limit: 10 };
  const rows = await request(quality, { params, body: { source: corpus, view: items, page: offset } });
  rows.items[0].item.content.toUpperCase();
  rows.pageInfo.windowOffset.toFixed();
  // @ts-expect-error Corpus windows use offsets.
  rows.pageInfo.nextCursor;
  // @ts-expect-error The page must match the source, including for a variable.
  await request(quality, { params, body: { source: corpus, view: items, page } });
  // @ts-expect-error A dictionary source cannot request corpus items.
  await request(quality, { params, body: { source, view: items, page: offset } });
  const ipa = await request(features, { params, body: {
    source: { type: "ipaDistribution", version: 1, options: {} }, responseMode: "summary",
  } });
  ipa.summary.distributions.units[0].entryCount.toFixed();
  // @ts-expect-error An IPA distribution carries no comparison outcomes.
  ipa.summary.outcomes;
  // @ts-expect-error The quality source has its own endpoint.
  await request(features, { params, body: { source, responseMode: "summary" } });
  const { widgets } = await request(analysis, { params, body: { widgets: [
    { type: "activityPreview", id: "latest", limit: 4 }, { type: "lexiconSummary", id: "counts" },
  ] } });
  widgets.latest.created[0].day.toUpperCase();
  widgets.counts.entryCount.toFixed();
  // @ts-expect-error Widgets are indexed by request ID.
  widgets.activityPreview;
  // @ts-expect-error An activity preview is not a lexicon summary.
  widgets.latest.entryCount;
  // @ts-expect-error Lexicon summaries do not accept a limit.
  await request(analysis, { params, body: { widgets: [{ type: "lexiconSummary", id: "counts", limit: 3 }] } });
}
