// Check the production request builders and the data available to write-back.
import { request } from "../../../app/core/api.ts";
import { changeDictionary, readDictionaryIndex, readDictionaryWorkspace } from "../../../app/workspace/dictionary-api.ts";
import { deleteEntry } from "../../../app/workspace/entry-api.ts";
import { deleteCorpusItem, moveCorpusItem, renameCorpusGroup, unlinkCorpusDefinition } from "../../../app/workspace/corpus-api.ts";

export async function checkDictionaryRequests(id: string, itemId: string, definitionId: string) {
  const index = await readDictionaryIndex();
  const dictionary = await readDictionaryWorkspace(index.activeDictionaryId);
  dictionary.settings.searchHighlight;
  index.dictionaries[0].summary.entryCount;
  // @ts-expect-error The list does not include editable modules.
  index.dictionaries[0].settings;
  // @ts-expect-error The workspace does not load every entry.
  dictionary.entries;
  const signal = AbortSignal.timeout(30_000);
  await changeDictionary({ kind: "activate", id }, signal);
  await changeDictionary({ kind: "import", id, mode: "overwrite", body: { id } }, signal);
  // @ts-expect-error Deleting a profile cannot overwrite another one.
  await changeDictionary({ kind: "delete", id, mode: "overwrite" }, signal);
  // @ts-expect-error An import requires an explicit ID handling choice.
  await changeDictionary({ kind: "import", id, body: { id } }, signal);
  const imported = await request("POST /api/import", { params: {}, query: { overwrite: "true" }, body: { id } });
  imported.dictionaries[0].summary.rootCount;
  // @ts-expect-error Overwriting is an explicit URL flag, not a boolean.
  await request("POST /api/import", { params: {}, query: { overwrite: true }, body: { id } });
  // @ts-expect-error Import sends a JSON object, not the serialized text.
  await request("POST /api/import", { params: {}, query: {}, body: "{}" });
  await request("POST /api/dictionaries/:id/activate", { params: { id } });
  // @ts-expect-error Activation needs an explicit target.
  await request("POST /api/dictionaries/:id/activate", { params: {} });
  // @ts-expect-error Dictionary deletion accepts no payload.
  await request("DELETE /api/dictionaries/:id", { params: { id }, body: {} });
  const tags = await request("GET /api/dictionaries/:id/tag-registry", { params: { id } });
  tags.tags[0].entryCount;
  // @ts-expect-error A read does not include a change receipt's registry and timestamp.
  tags.tagRegistry;
  const removed = await deleteEntry(id, "old");
  removed.summary.rootCount;
  // @ts-expect-error A deletion has no detail to cache.
  removed.entry;
  const move = await moveCorpusItem(id, itemId, { afterItemId: "anchor" });
  move.location.index;
  // @ts-expect-error Moving requires exactly one neighbor.
  await moveCorpusItem(id, itemId, {});
  const both = { afterItemId: "a", beforeItemId: "b" };
  // @ts-expect-error Passing a variable cannot bypass the exclusive target.
  await moveCorpusItem(id, itemId, both);
  const rename = await renameCorpusGroup(id, "old", "new", false);
  rename.group.count;
  const unlinked = await unlinkCorpusDefinition(id, itemId, definitionId);
  unlinked.links[0].definitionId;
  // @ts-expect-error A definition link belongs to one entry.
  unlinked.entryIds;
  const deleted = await deleteCorpusItem(id, itemId, true);
  deleted.entryIds;
  // @ts-expect-error The optional unlink flag is sent in the URL.
  await request("DELETE /api/dictionaries/:id/corpus/items/:itemId", { params: { id, itemId }, body: { unlink: true } });
  // @ts-expect-error Unlinking requires a definition ID in the path.
  await request("DELETE /api/dictionaries/:id/corpus/items/:itemId/links/:definitionId", { params: { id, itemId } });
}
