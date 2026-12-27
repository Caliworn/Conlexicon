import type { DatabaseSync } from "node:sqlite";
import type { DictionaryIndexRow } from "../../../lib/api-contract.mts";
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
