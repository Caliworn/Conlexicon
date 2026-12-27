import type { DatabaseSync } from "node:sqlite";
import type { ApiResponse, DictionaryIndexRow, DictionaryWorkspace } from "../../../lib/api-contract.mts";
import type { SqliteDictionaryRepository } from "../../../lib/sqlite-dictionary-repository.mts";
import { exportDictionarySnapshot } from "../../../lib/dictionary-conversion-service.mts";
import type { DictionaryFiles } from "../../../lib/dictionary-files.mts";
import { dictionaryMetadata, select } from "../../../lib/sqlite-select.mts";
import { pronunciationRecords, qualityInputRecords } from "../../../lib/sqlite-analysis-input.mts";
import { writeTransaction } from "../../../lib/sqlite-transaction.mts";

export async function checkStoredDictionary(files: DictionaryFiles, db: DatabaseSync, id: string) {
  const index = await files.readIndex();
  await files.requireDictionaryInIndex(id, index);
  // @ts-expect-error Updating a preference must return all registrations too.
  files.updateIndex(() => ({ uiLanguage: "en" }));
  const value: number = writeTransaction(db, () => 1);
  // @ts-expect-error An async callback would commit before its continuation can finish writing.
  writeTransaction(db, async () => value);
  const meta = dictionaryMetadata(db, id);
  // @ts-expect-error A metadata row needs explicit counts to appear in the index.
  meta satisfies DictionaryIndexRow;
  const rows = select<{ id: string; pronunciation: string | null }>(db, "SELECT id, pronunciation FROM entries");
  // @ts-expect-error An unfiltered SQL value can be null even for an existing row.
  rows.all()[0].pronunciation.trim();
  // @ts-expect-error A lookup may miss.
  rows.get().id;
  // @ts-expect-error Nested objects are assembled after reading scalar columns.
  select<{ tags: string[] }>(db, "SELECT tag FROM entry_tags");
  const ipa: string[] = pronunciationRecords(db).map(row => row.pronunciation);
  const records = qualityInputRecords(db);
  // @ts-expect-error The reduced input to quality checks does not load entry notes.
  records[0].notes;
  return { meta, records, ipa };
}

export async function checkRepositoryReads(repository: SqliteDictionaryRepository, id: string) {
  const workspace = await repository.getDictionaryWorkspace(id);
  // @ts-expect-error Old settings and docs require normalization before editing.
  workspace satisfies DictionaryWorkspace;
  const stored = await repository.exportDictionary(id);
  const link: string = stored.entries[0].definitions[0].examples[0].itemId;
  // @ts-expect-error The export stores example text on the corpus item.
  stored.entries[0].definitions[0].examples[0].content;
  // @ts-expect-error A query context has no template cells.
  repository.dictionaryQueryContext(id).morphology.slots;
  const entries: ApiResponse<"GET /api/dictionaries/:id/entries"> = await repository.queryEntries(id);
  const roots: ApiResponse<"GET /api/dictionaries/:id/root-groups"> = await repository.queryRootGroups(id);
  const patch: ApiResponse<"PATCH /api/dictionaries/:id/entries"> = await repository.patchEntries(id, []);
  // @ts-expect-error A corpus move cannot name both neighbours.
  repository.moveCorpusItem(id, "line", { beforeItemId: "a", afterItemId: "b" });
  return { link, workspace, entries, roots, patch, exported: exportDictionarySnapshot(stored).payload };
}
