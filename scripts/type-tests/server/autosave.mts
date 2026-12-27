import { createCorpusItem, saveCorpusItem, saveDocs, saveModules } from "../../../lib/autosave-http.mts";
import type { SqliteDictionaryRepository } from "../../../lib/sqlite-dictionary-repository.mts";
import type { AutosaveResponse, CorpusItemDetail, LanguageDocs } from "../../../lib/api-contract.mts";

export async function checkSavedModules(repository: SqliteDictionaryRepository, id: string, body: unknown) {
  const created = await createCorpusItem(repository, id, body, undefined);
  const saved = await saveCorpusItem(repository, id, created.item.id, body);
  const docs: LanguageDocs = (await saveDocs(repository, id, body)).docs;
  const item: CorpusItemDetail = saved.item;
  const combined = await saveModules(repository, id, docs, item);
  // @ts-expect-error The real combined response does not use item.
  combined.item;
  // @ts-expect-error The result must identify at least one saved module.
  const empty: AutosaveResponse = { id, updatedAt: saved.updatedAt };
  const { linkCount, ...incomplete } = item;
  // @ts-expect-error An item receipt must include the count used to invalidate entry queries.
  const missing: AutosaveResponse = { id, updatedAt: saved.updatedAt, corpusItem: incomplete };
  return { combined, empty, missing };
}
