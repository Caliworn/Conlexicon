// The index contains counts for every dictionary. A workspace read adds
// the editable modules of just one dictionary.
import { isPlainRecord } from "../../lib/plain-record.mts";
import { identifies, validCounts } from "./receipts.ts";
import { validRegistry } from "./tag-api.ts";
import { request } from "../core/api.ts";
import type { ApiResponse, DictionaryIndexRow } from "../../lib/api-contract.mts";

type Index = ApiResponse<"GET /api/state">;

function validProfile(row: DictionaryIndexRow) {
  return identifies(row)
    && typeof row.createdAt === "string" && typeof row.name === "string"
    && typeof row.language === "string" && typeof row.description === "string"
    && validCounts(row.summary);
}

// A lost active ID must not turn a nonempty index into an empty editor,
// or release the unsaved profile of a dictionary that was never deleted.
function checkedIndex(index: Index) {
  if (Array.isArray(index?.dictionaries) && index.dictionaries.every(validProfile)) {
    const ids = new Set(index.dictionaries.map(row => row.id));
    if (ids.size === index.dictionaries.length && (ids.size ? ids.has(index.activeDictionaryId) : index.activeDictionaryId === "")) {
      return index;
    }
  }
  throw new Error("Missing or mismatched dictionary index");
}

export async function readDictionaryIndex(signal?: AbortSignal) {
  return checkedIndex(await request("GET /api/state", { params: {}, signal }));
}

export type DictionaryChange =
  | { kind: "delete" | "activate"; id: string }
  | { kind: "import"; id: string; body: Record<string, unknown>; mode: "create" | "overwrite" | "regenerate" };

// Never infer a successful write from a name. The API returns the index
// after the transaction. Check the requested effect, including the target
// when a file supplies its own ID. Navigation retries only the separate GET.
export async function changeDictionary(change: DictionaryChange, signal: AbortSignal) {
  const { id } = change;
  const index = checkedIndex(change.kind === "import"
    ? await request("POST /api/import", {
      params: {}, body: change.body, signal,
      query: change.mode === "overwrite" ? { overwrite: "true" } : change.mode === "regenerate" ? { regenerateId: "true" } : {},
    })
    : change.kind === "delete"
      ? await request("DELETE /api/dictionaries/:id", { params: { id }, signal })
      : await request("POST /api/dictionaries/:id/activate", { params: { id }, signal }));
  const applied = change.kind === "delete" ? !index.dictionaries.some(row => row.id === id)
    : change.kind === "import" && (change.mode === "regenerate" || !id)
      ? Boolean(index.activeDictionaryId) && index.activeDictionaryId !== id
      : index.activeDictionaryId === id;
  if (!applied) throw new Error("Missing or mismatched dictionary change");
}

export async function readDictionaryWorkspace(id: string, signal?: AbortSignal) {
  const workspace = await request("GET /api/dictionaries/:id", { params: { id }, signal });
  // A refresh may be the only way to resolve an unconfirmed save. Do
  // not replace a draft with defaults normalized from a partial response.
  if (workspace?.id !== id || !validProfile(workspace) || !validRegistry(workspace.tagRegistry)
    || !isPlainRecord(workspace.settings)
    || !isPlainRecord(workspace.morphology) || !isPlainRecord(workspace.docs)) {
    throw new Error("Missing or mismatched dictionary workspace");
  }
  return workspace;
}
