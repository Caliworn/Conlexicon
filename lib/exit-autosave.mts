// The page shares one keepalive allowance between first corpus creations
// and combined /autosave requests. Count the exact JSON, including wrappers.
import type { AutosaveBody, AutosaveResponse, CorpusText, LanguageDocs } from "./api-contract.mts";

export type AutosaveFragment =
  | { docs: LanguageDocs }
  | { corpusItem: CorpusText & { id: string } };

export function autosaveBody(
  fragments: readonly (AutosaveFragment | null | undefined)[],
  updatedAt: string,
): AutosaveBody | null {
  let docs;
  let corpusItem;
  for (const fragment of fragments) {
    if (!fragment) continue;
    if ("docs" in fragment) docs = fragment.docs;
    else corpusItem = fragment.corpusItem;
  }
  if (docs) return { updatedAt, docs, corpusItem };
  return corpusItem ? { updatedAt, corpusItem } : null;
}

export interface ExitCapabilities {
  keepalive: boolean;
  sendBeacon?: (url: string, data: Blob) => boolean;
}

interface Prepared<R> {
  path: string;
  payload: string;
  send(keepalive: boolean): Promise<R>;
}

export type Transfer<R> =
  | { kind: "fetch"; keepalive: boolean; response: Promise<R> }
  | { kind: "beacon" }
  | { kind: "refused"; error: unknown };

// Every participating queue observes the same promise. A null transfer
// means the body did not fit; the queue must use its ordinary endpoint.
export interface ExitSave {
  fragment: AutosaveFragment;
  accept(transfer: Transfer<AutosaveResponse> | null, combined: boolean): void;
}

const KEEPALIVE_LIMIT = 64 * 1024;

export function createSaveTransport(capabilities: ExitCapabilities) {
  let reserved = 0;

  function dispatch<R>(request: Prepared<R>, bytes: number): Transfer<R> {
    reserved += bytes;
    try {
      const response = request.send(bytes > 0);
      return {
        kind: "fetch", keepalive: bytes > 0,
        response: bytes ? response.finally(() => { reserved -= bytes; }) : response,
      };
    } catch (error) {
      reserved -= bytes;
      return { kind: "refused", error };
    }
  }

  function ordinary<R>(request: Prepared<R>, firstAutosave = false) {
    const bytes = firstAutosave && capabilities.keepalive ? new Blob([request.payload]).size : 0;
    return dispatch(request, reserved + bytes <= KEEPALIVE_LIMIT ? bytes : 0);
  }

  function exit(request: Prepared<AutosaveResponse>): Transfer<AutosaveResponse> | null {
    const blob = new Blob([request.payload], { type: "application/json" });
    if (reserved + blob.size > KEEPALIVE_LIMIT) return null;
    if (capabilities.keepalive) return dispatch(request, blob.size);
    // A beacon cannot confirm the write. Never replay a failed fetch with
    // a beacon or retry a refused beacon through a parallel transport.
    try {
      if (capabilities.sendBeacon?.(request.path, blob)) return { kind: "beacon" };
      return { kind: "refused", error: new Error("Browser refused the autosave beacon") };
    } catch (error) {
      return { kind: "refused", error };
    }
  }

  return { ordinary, exit };
}
