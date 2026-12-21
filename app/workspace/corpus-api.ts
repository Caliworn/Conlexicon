// Structural edits are individually confirmed or queued by the corpus
// page. Saving the current text uses the draft queue and autosave-api.ts.
import type { CorpusMove } from "../../lib/api-contract.mts";
import { request } from "../core/api.ts";

export function moveCorpusItem(id: string, itemId: string, body: CorpusMove) {
  return request("POST /api/dictionaries/:id/corpus/items/:itemId/move", { params: { id, itemId }, body });
}

export function renameCorpusGroup(id: string, from: string, to: string, merge: boolean) {
  return request("POST /api/dictionaries/:id/corpus/groups/rename", { params: { id }, body: { from, to, merge } });
}

export function unlinkCorpusDefinition(id: string, itemId: string, definitionId: string) {
  return request("DELETE /api/dictionaries/:id/corpus/items/:itemId/links/:definitionId", {
    params: { id, itemId, definitionId },
  });
}

export function deleteCorpusItem(id: string, itemId: string, unlink: boolean) {
  return request("DELETE /api/dictionaries/:id/corpus/items/:itemId", {
    params: { id, itemId }, query: unlink ? { unlink: "true" } : {},
  });
}
