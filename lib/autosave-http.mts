// Shared by ordinary saves and the page's combined /autosave. Keep the
// existing transaction boundaries: a corpus error may follow a docs commit.
import apiErrorModule from "./api-error.js";
import { isPlainRecord } from "./plain-record.mts";
import type { ApiResponse, CorpusText } from "./api-contract.mts";
import type { SqliteDictionaryRepository } from "./sqlite-dictionary-repository.js";

const { apiError } = apiErrorModule;
type Repository = Pick<SqliteDictionaryRepository, "saveDocs" | "saveCorpusItem" | "createCorpusItem">;

function corpusText(item: unknown): CorpusText {
  if (isPlainRecord(item)) {
    const { name = "", group = "", content = "" } = item;
    if (typeof name === "string" && typeof group === "string" && typeof content === "string") {
      return { name, group, content };
    }
  }
  throw apiError("Invalid corpus item payload", 400, "invalid_corpus_payload");
}

export async function saveDocs(
  repository: Repository, id: string, docs: unknown,
): Promise<ApiResponse<"PUT /api/dictionaries/:id/docs">> {
  if (!isPlainRecord(docs) || (docs.markdown !== undefined && typeof docs.markdown !== "string")) {
    throw apiError("Invalid docs payload", 400, "invalid_docs_payload");
  }
  const saved = await repository.saveDocs(id, docs);
  return { id: saved.id, updatedAt: saved.updatedAt || "", docs: saved.docs };
}

export function createCorpusItem(
  repository: Repository, id: string, item: unknown, afterItemId: unknown,
): Promise<ApiResponse<"POST /api/dictionaries/:id/corpus/items">> {
  const text = corpusText(item);
  if (afterItemId !== undefined && typeof afterItemId !== "string") {
    throw apiError("Invalid corpus item payload", 400, "invalid_corpus_payload");
  }
  return repository.createCorpusItem(id, text, { afterItemId: afterItemId || "" });
}

export function saveCorpusItem(
  repository: Repository, id: string, itemId: string, item: unknown,
): Promise<ApiResponse<"PUT /api/dictionaries/:id/corpus/items/:itemId">> {
  return repository.saveCorpusItem(id, itemId, corpusText(item));
}

export async function saveModules(
  repository: Repository, id: string, docs: unknown, corpusItem: unknown,
): Promise<ApiResponse<"POST /api/dictionaries/:id/autosave">> {
  const first = isPlainRecord(docs) ? await saveDocs(repository, id, docs) : null;
  if (isPlainRecord(corpusItem) && typeof corpusItem.id === "string" && corpusItem.id.trim()) {
    const saved = await saveCorpusItem(repository, id, corpusItem.id.trim(), corpusItem);
    return { ...first, id: saved.id, updatedAt: saved.updatedAt || "", corpusItem: saved.item };
  }
  if (first) return first;
  throw apiError("Autosave payload must include docs or a corpus item", 400, "invalid_autosave_payload");
}
