import type { ApiHandlers } from "../../../lib/http-router.mts";
import type { ApiResponse, EntryDetail } from "../../../lib/api-contract.mts";

type ReadEntry = ApiHandlers["GET /api/dictionaries/:id/entries/:entryId"];
type SaveDocs = ApiHandlers["PUT /api/dictionaries/:id/docs"];

export function routeContracts(handlers: ApiHandlers, entry: EntryDetail, read: Parameters<SaveDocs>[0]["read"]) {
  const detail: ReadEntry = async (input) => {
    const { params } = input;
    // @ts-expect-error This GET has no request body.
    await input.read();
    // @ts-expect-error The ID belongs in the path, not a query.
    input.query.get("entryId");
    const ids: string[] = [params.id, params.entryId];
    // @ts-expect-error The entry path does not bind a corpus item.
    ids.push(params.itemId);
    return entry;
  };
  // @ts-expect-error A write receipt cannot replace an entry detail.
  const wrong: ReadEntry = async () => ({ entry, summary: { entryCount: 1, rootCount: 1 } });
  // @ts-expect-error JSON must be checked before accessing the document.
  const markdown: Promise<string> = read().then(value => value.markdown);
  const { "GET /api/export": download, ...partial } = handlers;
  // @ts-expect-error Every shared endpoint must have a server handler.
  partial satisfies ApiHandlers;
  const exported: Promise<ApiResponse<"GET /api/export">> = download({
    params: {}, query: new URLSearchParams(), reply: { status: 200, headers: {} },
  });
  return { detail, wrong, markdown, exported };
}
