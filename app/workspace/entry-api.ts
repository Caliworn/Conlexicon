// The cache, trial form and editors share these operations. The editors
// pass confirmed writes to entry-writes.ts for their original dictionary.
import { identifies, nonEmpty, validCounts } from "./receipts.ts";
import { validRegistry } from "./tag-api.ts";
import { prepareRequest, readDeadline, request } from "../core/api.ts";
import type {
  CreateSourceResponse, DefinitionWrite, EntryDetail, EntryWriteResponse, SavedDefinition, SourceBinding,
} from "../../lib/api-contract.mts";

// An entry write and any metadata refresh it triggers share this budget.
export const ENTRY_SAVE_TIMEOUT_MS = 30_000;

function validTags(tags: string[]) {
  return Array.isArray(tags) && tags.every(tag => typeof tag === "string");
}

function validDefinition(definition: SavedDefinition) {
  return nonEmpty(definition?.id) && typeof definition.meaning === "string" && typeof definition.note === "string"
    && validTags(definition.tags) && Array.isArray(definition.examples)
    && definition.examples.every(example => nonEmpty(example?.itemId) && typeof example.content === "string");
}

function validMorphologyTable(table: EntryDetail["morphologyTables"][number]) {
  return nonEmpty(table?.tableId) && typeof table.notes === "string" && Array.isArray(table.overrides)
    && table.overrides.every(cell => nonEmpty(cell?.rowId) && nonEmpty(cell.columnId)
      && (cell.kind === "absent" || (cell.kind === "form" && typeof cell.value === "string")));
}

// A successful read must be safe to use as the full baseline of a future
// partial edit. In particular, normalization cannot restore missing links.
function validDetail(entry: EntryDetail) {
  return nonEmpty(entry?.id) && typeof entry.createdAt === "string" && typeof entry.updatedAt === "string"
    && typeof entry.lemma === "string" && typeof entry.pronunciation === "string" && typeof entry.notes === "string"
    && validTags(entry.tags) && Array.isArray(entry.definitions) && entry.definitions.every(validDefinition)
    && typeof entry.etymology?.description === "string" && Array.isArray(entry.etymology.sources)
    && entry.etymology.sources.every(source => typeof source?.entryId === "string" && typeof source.text === "string")
    && (entry.morphologyMode === "auto" || entry.morphologyMode === "manual") && Array.isArray(entry.morphologyTables)
    && entry.morphologyTables.every(validMorphologyTable);
}

export async function readEntry(id: string, entryId: string, signal?: AbortSignal) {
  const entry = await request("GET /api/dictionaries/:id/entries/:entryId", { params: { id, entryId }, signal: readDeadline(signal) });
  if (!validDetail(entry) || entry.id !== entryId) throw new Error("Missing or mismatched entry detail");
  return entry;
}

export async function readEntryRelations(id: string, entryId: string, signal?: AbortSignal) {
  const relations = await request("GET /api/dictionaries/:id/entry-relations/:entryId", { params: { id, entryId }, signal: readDeadline(signal) });
  if (relations?.entryId !== entryId || !Array.isArray(relations.sources) || !Array.isArray(relations.derivedEntries)) {
    throw new Error("Missing or mismatched entry relations");
  }
  return relations;
}

export async function deleteEntry(id: string, entryId: string, signal?: AbortSignal) {
  const result = await request("DELETE /api/dictionaries/:id/entries/:entryId", { params: { id, entryId }, signal });
  if (!nonEmpty(result?.updatedAt) || !validCounts(result.summary)) throw new Error("Missing or mismatched entry deletion receipt");
  return result;
}

// Editors submit a complete entry. New definitions can lack an ID and new
// examples still have text only. A draft's id never determines the operation.
type Submission = Omit<EntryDetail, "definitions"> & { definitions: DefinitionWrite[] };
type EntryTarget = { entryId?: string; sourceBinding?: never };
type SourceTarget = { entryId?: never; sourceBinding: SourceBinding };

// Capture the expected identities along with the serialized payload. Only
// a verified receipt can update the shared detail cache, unlock the editor
// and resume a queued destination. Never guess a generated ID by text.
function checkedWrite<T extends EntryWriteResponse & Partial<Pick<CreateSourceResponse, "ownerEntry">>>(send: () => Promise<T>, draft: Submission, target: EntryTarget | SourceTarget) {
  const entryId = target.entryId;
  const ownerId = target.sourceBinding?.ownerEntryId;
  let newExamples = 0;
  const linked = new Set<string>();
  for (const definition of draft.definitions) {
    for (const example of definition.examples ?? []) {
      if (example.itemId) linked.add(example.itemId);
      else if (example.content?.trim()) newExamples++;
    }
  }
  const createdExamples = (entry: EntryDetail) => new Set(entry.definitions.flatMap(row =>
    row.examples.map(example => example.itemId).filter(id => !linked.has(id)))).size;
  return async () => {
    const saved = await send();
    if (!identifies(saved?.entry, entryId) || !validDetail(saved.entry)
      || !validCounts(saved.summary) || (saved.tagRegistry !== undefined && !validRegistry(saved.tagRegistry))
      || (newExamples > 0 && createdExamples(saved.entry) !== newExamples)) {
      throw new Error("Missing or mismatched entry save receipt");
    }
    if (ownerId !== undefined) {
      const owner = saved.ownerEntry;
      if (!owner || !identifies(owner, ownerId) || owner.id === saved.entry.id || !validDetail(owner)
        || !owner.etymology.sources.some(source => source.entryId === saved.entry.id)) {
        throw new Error("Missing or mismatched entry save receipt");
      }
    } else if ("ownerEntry" in saved) {
      throw new Error("Unexpected source owner in entry save receipt");
    }
    return saved;
  };
}

// Otherwise the inferred common return type loses the owner's detail.
export function prepareEntrySave(id: string, draft: Submission, target: EntryTarget, signal?: AbortSignal): () => Promise<EntryWriteResponse>;
export function prepareEntrySave(id: string, draft: Submission, target: SourceTarget, signal?: AbortSignal): () => Promise<CreateSourceResponse>;
export function prepareEntrySave(id: string, draft: Submission, target: EntryTarget | SourceTarget, signal?: AbortSignal) {
  if (target.entryId !== undefined) {
    return checkedWrite(prepareRequest("PUT /api/dictionaries/:id/entries/:entryId", {
      params: { id, entryId: target.entryId }, body: draft, signal,
    }).send, draft, target);
  }
  const { id: _draftId, ...entry } = draft;
  if (target.sourceBinding) {
    return checkedWrite(prepareRequest("POST /api/dictionaries/:id/entries/create-source", {
      params: { id }, body: { entry, sourceBinding: target.sourceBinding }, signal,
    }).send, draft, target) satisfies () => Promise<CreateSourceResponse>;
  }
  return checkedWrite(prepareRequest("POST /api/dictionaries/:id/entries", { params: { id }, body: entry, signal }).send, draft, target);
}

export function createEntryFromDraft(id: string, draft: Submission, signal?: AbortSignal) {
  const send = prepareEntrySave(id, draft, {}, signal);
  return send();
}
