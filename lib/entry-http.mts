// The router matches and decodes each path and reads the bounded body. Infer
// persisted fields from the actual repository, including its nullable lookups.
import apiErrorModule from "./api-error.js";
import { parseEntryWrite } from "./dictionary-write-input.mts";
import type { ApiResponse, EntryWriteResponse } from "./api-contract.mts";
import type { SqliteDictionaryRepository } from "./sqlite-dictionary-repository.js";

const { apiError } = apiErrorModule;
type Repository = Pick<SqliteDictionaryRepository, "getEntry" | "saveEntry">;
type Saved = Awaited<ReturnType<Repository["saveEntry"]>>;

export async function readEntry(
  repository: Repository, id: string, entryId: string,
): Promise<ApiResponse<"GET /api/dictionaries/:id/entries/:entryId">> {
  const entry = await repository.getEntry(id, entryId);
  if (!entry) throw apiError("Entry not found", 404, "entry_not_found");
  return entry;
}

function entryWriteResponse(result: Saved): EntryWriteResponse {
  // The repository reads the row it just wrote before yielding control.
  return {
    entry: result.entry!,
    summary: result.summary,
    ...(result.tagRegistry ? { tagRegistry: result.tagRegistry } : {}),
  };
}

export async function createEntry(
  repository: Repository, id: string, body: unknown,
): Promise<ApiResponse<"POST /api/dictionaries/:id/entries">> {
  const { entry, options } = parseEntryWrite(body, "create");
  return entryWriteResponse(await repository.saveEntry(id, entry, options));
}

export async function updateEntry(
  repository: Repository, id: string, entryId: string, body: unknown,
): Promise<ApiResponse<"PUT /api/dictionaries/:id/entries/:entryId">> {
  const { entry, options } = parseEntryWrite(body, { entryId });
  return entryWriteResponse(await repository.saveEntry(id, entry, options));
}

export async function createSourceEntry(
  repository: Repository, id: string, body: unknown,
): Promise<ApiResponse<"POST /api/dictionaries/:id/entries/create-source">> {
  const { entry, options } = parseEntryWrite(body, "create-source");
  const result = await repository.saveEntry(id, entry, options);
  // A binding that did not update its owner has already thrown and rolled back.
  return { ...entryWriteResponse(result), ownerEntry: result.ownerEntry! };
}
