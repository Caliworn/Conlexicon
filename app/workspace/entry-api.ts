// The cache, trial form and editors share these operations. The editors
// pass confirmed writes to entry-writes.ts for their original dictionary.
import { prepareRequest, request } from "../core/api.ts";
import type {
  CreateSourceResponse, DefinitionWrite, EntryDetail, EntryWriteResponse, SourceBinding,
} from "../../lib/api-contract.mts";

// An entry write and any metadata refresh it triggers share this budget.
export const ENTRY_SAVE_TIMEOUT_MS = 30_000;

export function readEntry(id: string, entryId: string) {
  return request("GET /api/dictionaries/:id/entries/:entryId", { params: { id, entryId } });
}

export function readEntryRelations(id: string, entryId: string) {
  return request("GET /api/dictionaries/:id/entry-relations/:entryId", { params: { id, entryId } });
}

export function deleteEntry(id: string, entryId: string) {
  return request("DELETE /api/dictionaries/:id/entries/:entryId", { params: { id, entryId } });
}

// Editors submit a complete entry. New definitions can lack an ID and new
// examples still have text only. A draft's id never determines the operation.
type Submission = Omit<EntryDetail, "definitions"> & { definitions: DefinitionWrite[] };
type EntryTarget = { entryId?: string; sourceBinding?: never };
type SourceTarget = { entryId?: never; sourceBinding: SourceBinding };

// Otherwise the inferred common return type loses the owner's detail.
export function prepareEntrySave(id: string, draft: Submission, target: EntryTarget, signal?: AbortSignal): () => Promise<EntryWriteResponse>;
export function prepareEntrySave(id: string, draft: Submission, target: SourceTarget, signal?: AbortSignal): () => Promise<CreateSourceResponse>;
export function prepareEntrySave(id: string, draft: Submission, target: EntryTarget | SourceTarget, signal?: AbortSignal) {
  if (target.entryId !== undefined) {
    return prepareRequest("PUT /api/dictionaries/:id/entries/:entryId", {
      params: { id, entryId: target.entryId }, body: draft, signal,
    }).send;
  }
  const { id: _draftId, ...entry } = draft;
  if (target.sourceBinding) {
    return prepareRequest("POST /api/dictionaries/:id/entries/create-source", {
      params: { id }, body: { entry, sourceBinding: target.sourceBinding }, signal,
    }).send satisfies () => Promise<CreateSourceResponse>;
  }
  return prepareRequest("POST /api/dictionaries/:id/entries", { params: { id }, body: entry, signal }).send;
}

export function createEntryFromDraft(id: string, draft: Submission, signal?: AbortSignal) {
  const send = prepareEntrySave(id, draft, {}, signal);
  return send();
}
