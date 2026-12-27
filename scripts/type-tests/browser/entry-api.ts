// Compile with the actual browser project, without loading or sending anything.
// Each @ts-expect-error must catch a bad call. A weaker signature makes the
// directive unused, which fails check:types.
import { request } from "../../../app/core/api.ts";
import { prepareEntrySave, readEntry, readEntryRelations } from "../../../app/workspace/entry-api.ts";
import type { EntryDetail, SourceBinding } from "../../../lib/api-contract.mts";

export async function checkEntryEndpoints(id: string, entryId: string, sourceBinding: SourceBinding) {
  const detail = "GET /api/dictionaries/:id/entries/:entryId";
  const create = "POST /api/dictionaries/:id/entries";
  const update = "PUT /api/dictionaries/:id/entries/:entryId";
  const bind = "POST /api/dictionaries/:id/entries/create-source";
  const params = { id, entryId };
  const lookup = "POST /api/dictionaries/:id/source-candidates/query";
  const candidates = await request(lookup, { params: { id }, body: { q: "a", ownerEntryId: entryId } });
  candidates.items[0].definitionPreviews[0].meaning.toUpperCase();
  // @ts-expect-error a candidate is a summary, not an editable detail
  candidates.items[0].definitions;
  // @ts-expect-error exclusion IDs must be sent as an array
  await request(lookup, { params: { id }, body: { q: "a", excludeEntryIds: entryId } });
  const entry = { lemma: "sample", definitions: [{ examples: [{ content: "new" }, { itemId: "linked" }] }] };
  const existing: EntryDetail = await readEntry(id, entryId);
  const relations = await readEntryRelations(id, entryId);
  const parts: string[] = relations.derivedEntries[0].definitionPreviews[0].parts;
  const created = await request(create, { params: { id }, body: entry });
  const updated = await request(update, { params, body: existing });
  const bound = await request(bind, { params: { id }, body: { entry, sourceBinding } });
  const saved = await prepareEntrySave(id, existing, { entryId })();
  const source = await prepareEntrySave(id, existing, { sourceBinding })();
  const owner: EntryDetail = source.ownerEntry;
  const itemId: string = saved.entry.definitions[0].examples[0].itemId;
  await request(detail, { params: { id, entryId: bound.ownerEntry.id } });
  await request(update, { params, body: { entry: created.entry } });

  // @ts-expect-error Entry reads require both path parameters.
  await request(detail, { params: { id } });
  // @ts-expect-error A relation read must identify the entry as well as the dictionary.
  await request("GET /api/dictionaries/:id/entry-relations/:entryId", { params: { id } });
  // @ts-expect-error An unbound source has no matching summary.
  relations.sources[0].matchedEntry.id;
  // @ts-expect-error Previews omit examples, even when the owner has linked corpus items.
  relations.derivedEntries[0].definitionPreviews[0].examples;
  // @ts-expect-error Detail has no request body.
  await request(detail, { params, body: entry });
  // @ts-expect-error The list query is not part of a detail request.
  await request(detail, { params, query: { limit: "50" } });
  // @ts-expect-error Creation requires a body even when all entry fields are omitted.
  await request(create, { params: { id } });
  const withDraftId = { ...entry, id: "local" };
  // @ts-expect-error A variable with an ID must not pass structural typing for creation.
  await request(create, { params: { id }, body: withDraftId });
  // @ts-expect-error The wrapper must not let an ID through either.
  await request(create, { params: { id }, body: { entry: withDraftId } });
  // @ts-expect-error Creating a source has the same server-generated ID rule.
  await request(bind, { params: { id }, body: { entry: withDraftId, sourceBinding } });
  // @ts-expect-error A source binding is required.
  await request(bind, { params: { id }, body: { entry } });
  // @ts-expect-error Only the source endpoint accepts the binding.
  await request(create, { params: { id }, body: { entry, sourceBinding } });
  // @ts-expect-error An example needs a link or new content.
  await request(update, { params, body: { definitions: [{ examples: [{}] }] } });
  // @ts-expect-error A PUT cannot bind another entry.
  prepareEntrySave(id, existing, { entryId, sourceBinding });
  // @ts-expect-error Only creation with a binding returns the updated owner.
  updated.ownerEntry;
  // @ts-expect-error The workspace must preserve the same distinction for prepared writes.
  saved.ownerEntry;
  // @ts-expect-error List summaries cannot supply a full detail.
  await request(update, { params, body: updated.summary });
  // @ts-expect-error Tag usage counts come from the registry endpoint.
  created.tagRegistry?.[0].entryCount;
  // @ts-expect-error A caller cannot choose an unrelated return type.
  await request<EntryDetail>(create, { params: { id }, body: entry });
  // @ts-expect-error The export needs a dictionary ID in the query.
  await request("GET /api/export", { params: {}, query: {} });
  // @ts-expect-error A downloaded snapshot must go through conversion before it is editable.
  const snapshot: EntryDetail = await request("GET /api/export", { params: {}, query: { dictionaryId: id } });
  return { itemId, snapshot, count: updated.summary.entryCount, entryId: created.entry.id, owner, parts };
}
