// The index contains counts for every dictionary. A workspace read adds
// the editable modules of just one dictionary.
import { isPlainRecord } from "../../lib/plain-record.mts";
import { validRegistry } from "./tag-api.ts";
import { request } from "../core/api.ts";

export function readDictionaryIndex(signal?: AbortSignal) {
  return request("GET /api/state", { params: {}, signal });
}

export async function readDictionaryWorkspace(id: string, signal?: AbortSignal) {
  const workspace = await request("GET /api/dictionaries/:id", { params: { id }, signal });
  // A refresh may be the only way to resolve an unconfirmed save. Do
  // not replace a draft with defaults normalized from a partial response.
  if (workspace?.id !== id || !workspace.updatedAt || !validRegistry(workspace.tagRegistry)
    || !isPlainRecord(workspace.settings)
    || !isPlainRecord(workspace.morphology) || !isPlainRecord(workspace.docs)) {
    throw new Error("Missing or mismatched dictionary workspace");
  }
  return workspace;
}
