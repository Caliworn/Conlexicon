import { request } from "../../../app/core/api.ts";
import type { EntryConditions } from "../../../app/workspace/entry-conditions.ts";
import type { RootGroupQuery } from "../../../app/workspace/root-group-query.ts";
import { readRootGroupLocation, readRootGroupWindow } from "../../../app/workspace/root-group-query-api.ts";
import { QueryPageCache } from "../../../lib/query-page-cache.mts";
import { createRootGroupQuery } from "../../../app/workspace/root-group-query.ts";

export async function checkRootGroupQuery(
  query: RootGroupQuery, conditions: EntryConditions, env: Parameters<typeof createRootGroupQuery>[0],
) {
  const params = { id: "d" };
  const search = { filter: null, search: conditions.search(), sort: conditions.sort() };
  const results = query.current();
  query.show(new Set([0]), { load: true, open: ["r"] });
  query.locate("e", { near: () => 0 });
  const located = await readRootGroupLocation("d", search, { entryId: "e", rootId: "r", near: 0 });
  if (located.location.found) located.location.rootId.trim();
  // @ts-expect-error Conditions that were not asked for yet have no results.
  query.current().windows;
  // @ts-expect-error Only the query changes its state.
  if (results) results.total = 1;
  // @ts-expect-error An entry that is not in the results has no group.
  located.location.rootId;
  // @ts-expect-error A location without a root needs a place to be near to.
  query.locate("e", {});
  // @ts-expect-error Root mode takes no filter.
  await readRootGroupWindow("d", { ...search, filter: { tags: { values: ["n"], mode: "any" } } }, { cursor: "", offset: 0 });
  // @ts-expect-error Nor does its endpoint.
  await request("GET /api/dictionaries/:id/root-groups", { params, query: { filter: "{}" } });
  // @ts-expect-error A group's entries come without windows.
  (await request("GET /api/dictionaries/:id/root-groups/:rootId/entries", { params: { id: "d", rootId: "r" }, query: {} })).pageInfo;
  // @ts-expect-error The cache has to hold what the queries put in it.
  createRootGroupQuery(env, conditions, new QueryPageCache<string>());
}
