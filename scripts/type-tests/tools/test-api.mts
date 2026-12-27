// Compile only. Route parameters consume one segment, even when the path
// comes from a template string and an encoded search term follows it.
import type { ApiRequest, EntryDetail, EntryWriteResponse } from "../../../lib/api-contract.mts";
import type { MatchedRoute, requestPath } from "../../test-api.mts";

type Same<A, B> = [A, B] extends [B, A] ? true : false;
type Check<T extends true> = T;
type Entries = `/api/dictionaries/${string}/entries`;
type Detail = typeof requestPath<"GET", `${Entries}/${string}`>;
type Create = typeof requestPath<"POST", Entries>;
type CreationBody = Parameters<Create>[3];

export type RequestPathChecks = [
  Check<Same<MatchedRoute<`GET ${Entries}?q=${string}`>, "GET /api/dictionaries/:id/entries">>,
  Check<Same<MatchedRoute<`GET ${Entries}/${string}/location`>, "GET /api/dictionaries/:id/entries/:entryId/location">>,
  Check<Same<MatchedRoute<`GET ${Entries}/${string}/unknown`>, never>>,
  Check<Same<Parameters<Detail>["length"], 3>>,
  Check<Same<Awaited<ReturnType<Detail>>, EntryDetail>>,
  Check<Same<CreationBody, ApiRequest<"POST /api/dictionaries/:id/entries">["body"]>>,
  Check<{ id: string; lemma: string } extends CreationBody ? false : true>,
  Check<Same<Awaited<ReturnType<Create>>, EntryWriteResponse>>,
];
