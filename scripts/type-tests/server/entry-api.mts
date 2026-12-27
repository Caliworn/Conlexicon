// Compile only. Exercise the real parsing, projection and response functions
// and the types inferred from the JavaScript repository between them.
import { parseEntryPatches, parseEntryWrite, parseSourceBinding } from "../../../lib/dictionary-write-input.mts";
import { collectEntryDetails } from "../../../lib/entry-details.mts";
import { createEntry, createSourceEntry, readEntry, updateEntry } from "../../../lib/entry-http.mts";
import type { SqliteDictionaryRepository } from "../../../lib/sqlite-dictionary-repository.js";
import type { CreateSourceResponse, EntryDetail, EntryRelations, EntryWriteResponse } from "../../../lib/api-contract.mts";

export async function checkEntryEndpoints(repository: SqliteDictionaryRepository, id: string, entryId: string, body: unknown) {
  const parsed = parseEntryWrite(body, { entryId });
  const patches = parseEntryPatches([{ id: entryId, patch: { tags: ["n"] } }]);
  const patch = patches.get(entryId)!;
  // @ts-expect-error A partial update cannot overwrite the definition list.
  patch.definitions = [];
  // @ts-expect-error A tag must remain text in a stored patch.
  patch.tags = [null];
  const meaning: string | undefined = parsed.entry.definitions?.[0].meaning;
  const binding = parseSourceBinding(body, true);
  const detail = await readEntry(repository, id, entryId);
  const relations = await repository.getEntryRelations(id, entryId);
  const related: EntryRelations = relations;
  const created = await createEntry(repository, id, body);
  const updated = await updateEntry(repository, id, entryId, body);
  const bound = await createSourceEntry(repository, id, body);
  const saved = await repository.saveEntry(id, parsed.entry, parsed.options);
  const owner: EntryDetail = bound.ownerEntry;
  const result: EntryWriteResponse = { entry: detail, summary: saved.summary };

  // @ts-expect-error An unchecked source list cannot be used as parsed source references.
  parsed.entry.etymology?.sources.map(String);
  // @ts-expect-error A checked meaning must not leak any from the raw body.
  parsed.entry.definitions?.[0].meaning?.toFixed();
  // @ts-expect-error Binding positions are numbers.
  binding.sourcePosition.trim();
  // @ts-expect-error A joined example without its item ID would lose the link.
  collectEntryDetails([]).example({ definitionId: "sense", content: "text" });
  // @ts-expect-error The actual repository must not leak any into a saved example.
  saved.entry?.definitions[0].examples[0].itemId.toFixed();
  // @ts-expect-error A repository source may be unbound.
  relations.sources[0].matchedEntry.lemma;
  // @ts-expect-error Related entries carry only summary fields.
  relations.derivedEntries[0].definitions;
  // @ts-expect-error A required summary cannot disappear during response construction.
  const incomplete: EntryWriteResponse = { entry: created.entry };
  // @ts-expect-error A regular update cannot supply a source response.
  const missingOwner: CreateSourceResponse = updated;
  // @ts-expect-error The endpoint returns the entry itself, not an envelope.
  detail.entry;
  return { owner, related, result, meaning, incomplete, missingOwner };
}
