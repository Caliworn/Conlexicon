import { apiError } from "./api-error.mts";
import { isPlainRecord } from "./plain-record.mts";
import type { EntryQueryPage } from "./entry-query-model.mts";

export interface ResultWindowContext {
  processEpoch: string;
  generation: number;
  descriptorDigest: string;
}
// Entry and root windows use the original cacheGeneration property on the
// wire. Report windows use generation. Read only the key this endpoint issued.
export interface QueryWindowContext {
  processEpoch: string;
  cacheGeneration: number;
  descriptorDigest: string;
}
type WindowContext = ResultWindowContext | QueryWindowContext;


// Versioned window cursors shared by in-process result sessions. A cursor is
// valid only for the process, cache generation and view digest that issued it.
export function resultWindowOffset(page: Pick<EntryQueryPage, "cursor" | "windowOffset">, context: WindowContext) {
  if (!page.cursor) {
    if ((page.windowOffset || 0) > 0) {
      throw apiError("A versioned cursor is required for a non-zero query window", 400, "query_cursor_required");
    }
    return 0;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(page.cursor, "base64url").toString("utf8"));
  } catch {
    throw apiError("Query cursor is stale", 409, "query_cursor_stale", { reason: "invalid" });
  }
  const payload = isPlainRecord(raw) ? raw : null;
  const offset = Number.parseInt(String(payload?.offset), 10);
  const key = "cacheGeneration" in context ? "cacheGeneration" : "generation";
  const expected = "cacheGeneration" in context ? context.cacheGeneration : context.generation;
  const staleReason = !payload || payload.version !== 1 || !Number.isSafeInteger(offset) || offset < 0
    ? "invalid"
    : payload.processEpoch !== context.processEpoch
      ? "process_epoch"
      : Number(payload[key]) !== expected
        ? "cache_generation"
        : payload.descriptorDigest !== context.descriptorDigest
          ? "descriptor"
          : "";
  if (staleReason) {
    throw apiError("Query cursor is stale", 409, "query_cursor_stale", { reason: staleReason });
  }
  return page.windowOffset === null ? offset : page.windowOffset;
}

export function encodeResultWindowCursor(context: WindowContext, offset: number) {
  return Buffer.from(JSON.stringify({
    version: 1,
    ...context,
    offset,
  }), "utf8").toString("base64url");
}
