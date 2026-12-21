import type { EntryReads } from "../../../app/workspace/entry-reads.ts";
import type { EntryDetail, EntrySummary } from "../../../lib/api-contract.mts";

export async function checkEntryReads(reads: EntryReads, id: string, entry: EntryDetail, preview: EntrySummary) {
  reads.cacheDetail(id, entry);
  const result = await reads.loadSelected();
  const current = reads.selectedDetail();
  const relations = reads.relationState(entry.id);
  if (result?.status === "success") reads.cacheDetail(id, result.entry);
  if (relations.status === "success") reads.loadRelations(relations.relation.entryId);
  // @ts-expect-error List and relation summaries cannot seed a full detail.
  reads.cacheDetail(id, preview);
  // @ts-expect-error A selected entry can still be loading or unavailable.
  reads.selectedEntry().lemma;
  // @ts-expect-error A completed read can be obsolete or have failed.
  result?.entry;
  // @ts-expect-error A pending selection does not have a saved entry.
  current?.entry;
  // @ts-expect-error A view cannot turn a pending read into a success.
  if (current) current.status = "success";
  // @ts-expect-error A network redraw cannot reset the shared relation record.
  relations.status = "idle";
  // @ts-expect-error Sources are available only after a successful relation read.
  relations.relation.sources;
  // @ts-expect-error A network read takes an entry ID, not a loaded object.
  reads.loadRelations(entry);
}
