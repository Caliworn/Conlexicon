// Structural edits are individually confirmed or queued by the corpus
// page. Saving the current text uses the draft queue and autosave-api.ts.
import type { CorpusLink, CorpusMove, ApiRequest } from "../../lib/api-contract.mts";
import { request } from "../core/api.ts";
import { identifies, nonEmpty, validCorpusItem, validCount } from "./receipts.ts";

function deadline(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(30_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
const validLocation = (position: { group: string; index: number }) =>
  typeof position?.group === "string" && validCount(position.index);

function validLinks(links: CorpusLink[]) {
  return Array.isArray(links) && links.every(link => nonEmpty(link?.entryId) && nonEmpty(link.definitionId)
    && typeof link.lemma === "string" && typeof link.meaning === "string"
    && validCount(link.definitionPosition) && Array.isArray(link.parts) && link.parts.every(part => typeof part === "string"));
}

export async function readCorpusGroups(id: string, signal?: AbortSignal) {
  const result = await request("GET /api/dictionaries/:id/corpus/groups", { params: { id }, signal: deadline(signal) });
  const groups = result?.groups;
  if (!Array.isArray(groups) || groups.some(row => typeof row?.name !== "string" || !validCount(row.count))
    || new Set(groups.map(row => row.name)).size !== groups.length) {
    throw new Error("Invalid corpus group index");
  }
  return result;
}

export async function readCorpusPage(
  id: string, query: ApiRequest<"GET /api/dictionaries/:id/corpus/items">["query"], signal?: AbortSignal,
) {
  const offset = Number(query.offset ?? 0);
  const group = query.group;
  const result = await request("GET /api/dictionaries/:id/corpus/items", { params: { id }, query, signal: deadline(signal) });
  const page = result?.pageInfo;
  const items = result?.items;
  if (!validCount(page?.total) || !validCount(page.limit) || !page.limit || page.windowOffset !== offset
    || !Array.isArray(items) || items.length !== Math.max(0, Math.min(page.limit, page.total - offset))
    || page.hasMore !== (offset + items.length < page.total)
    || items.some(row => !validCorpusItem(row) || (group !== undefined && row.group !== group))
    || new Set(items.map(row => row.id)).size !== items.length) {
    throw new Error("Missing or mismatched corpus window");
  }
  return result;
}

export async function readCorpusItem(id: string, itemId: string, signal = deadline()) {
  const result = await request("GET /api/dictionaries/:id/corpus/items/:itemId", { params: { id, itemId }, signal });
  if (!validCorpusItem(result?.item) || result.item.id !== itemId || !validLocation(result.location)
    || result.location.group !== result.item.group) throw new Error("Missing or mismatched corpus item");
  return result;
}

export async function readCorpusLinks(id: string, itemId: string) {
  const result = await request("GET /api/dictionaries/:id/corpus/items/:itemId/links", {
    params: { id, itemId }, signal: deadline(),
  });
  if (!validLinks(result?.links)) throw new Error("Invalid corpus links");
  return result;
}

export function readCorpusExpex(id: string, group: string) {
  return request("GET /api/dictionaries/:id/corpus/expex", { params: { id }, query: { group }, signal: deadline() });
}

export async function moveCorpusItem(id: string, itemId: string, body: CorpusMove) {
  const result = await request("POST /api/dictionaries/:id/corpus/items/:itemId/move", {
    params: { id, itemId }, body, signal: deadline(),
  });
  if (!identifies(result, id) || !validLocation(result.location)) throw new Error("Missing or mismatched corpus move receipt");
  return result;
}

export async function renameCorpusGroup(id: string, from: string, to: string, merge: boolean) {
  const result = await request("POST /api/dictionaries/:id/corpus/groups/rename", {
    params: { id }, body: { from, to, merge }, signal: deadline(),
  });
  if (!identifies(result, id) || result.group?.name !== to || !validCount(result.group.count)
    || !validCount(result.movedCount) || result.movedCount === 0 || result.group.count < result.movedCount) {
    throw new Error("Missing or mismatched corpus rename receipt");
  }
  return result;
}

export async function unlinkCorpusDefinition(id: string, itemId: string, definitionId: string) {
  const result = await request("DELETE /api/dictionaries/:id/corpus/items/:itemId/links/:definitionId", {
    params: { id, itemId, definitionId }, signal: deadline(),
  });
  if (!identifies(result, id) || !nonEmpty(result.entryId) || !validLinks(result.links)
    || result.links.some(link => link.definitionId === definitionId)) {
    throw new Error("Missing or mismatched corpus unlink receipt");
  }
  return result;
}

export async function deleteCorpusItem(id: string, itemId: string, unlink: boolean) {
  const result = await request("DELETE /api/dictionaries/:id/corpus/items/:itemId", {
    params: { id, itemId }, query: unlink ? { unlink: "true" } : {}, signal: deadline(),
  });
  if (!identifies(result, id) || !Array.isArray(result.entryIds) || !result.entryIds.every(nonEmpty)) {
    throw new Error("Missing or mismatched corpus deletion receipt");
  }
  return result;
}
