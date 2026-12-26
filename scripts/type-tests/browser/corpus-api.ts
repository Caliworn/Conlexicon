import { request } from "../../../app/core/api.ts";

export async function corpusReads(id: string, itemId: string) {
  const params = { id, itemId };
  const page = await request("GET /api/dictionaries/:id/corpus/items", { params, query: { offset: "0", limit: "50" } });
  page.items[0].linkCount.toFixed();
  page.pageInfo.windowOffset.toFixed();
  // @ts-expect-error The corpus uses offsets, never entry window cursors.
  await request("GET /api/dictionaries/:id/corpus/items", { params, query: { cursor: "0" } });
  // @ts-expect-error Reading an individual item requires its persistent identity.
  await request("GET /api/dictionaries/:id/corpus/items/:itemId", { params: { id } });
  const result = await request("GET /api/dictionaries/:id/corpus/items/:itemId/links", { params });
  result.links[0].parts.map(tag => tag.toUpperCase());
  // @ts-expect-error The empty group must still be explicit for group ExPex.
  await request("GET /api/dictionaries/:id/corpus/expex", { params });
  const copy = await request("GET /api/dictionaries/:id/corpus/expex", { params, query: { group: "" } });
  return copy.verbatimCount;
}
