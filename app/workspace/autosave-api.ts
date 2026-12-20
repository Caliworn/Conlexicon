// The same JSON is measured and sent. Only first creation may specify the
// insertion anchor; a saved item's identity belongs in the path.
import type { CorpusText, LanguageDocs } from "../../lib/api-contract.mts";
import { autosaveBody, type AutosaveFragment } from "../../lib/exit-autosave.mts";
import { prepareRequest } from "../core/api.ts";

export function prepareDocsSave(id: string, docs: LanguageDocs) {
  return prepareRequest("PUT /api/dictionaries/:id/docs", { params: { id }, body: docs });
}

export function prepareCorpusSave(id: string, itemId: string, item: CorpusText, afterItemId: string) {
  return itemId
    ? prepareRequest("PUT /api/dictionaries/:id/corpus/items/:itemId", { params: { id, itemId }, body: { item } })
    : prepareRequest("POST /api/dictionaries/:id/corpus/items", {
      params: { id }, body: afterItemId ? { item, afterItemId } : { item },
    });
}

export function prepareAutosave(id: string, fragments: readonly (AutosaveFragment | null | undefined)[], updatedAt: string) {
  const body = autosaveBody(fragments, updatedAt);
  return body && prepareRequest("POST /api/dictionaries/:id/autosave", { params: { id }, body });
}
