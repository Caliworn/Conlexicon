import type { DictionaryWorkspace } from "../../../lib/api-contract.mts";
import {
  assertUniqueDictionaryEntityIds, normalizeImportedDictionary, type ConvertedDictionary, type DictionarySnapshot,
} from "../../../lib/dictionary-model.mts";

export function checkDictionarySnapshots(converted: ConvertedDictionary, workspace: DictionaryWorkspace) {
  // @ts-expect-error A workspace has neither all the entries nor the corpus objects for global validation.
  assertUniqueDictionaryEntityIds(workspace);
  // @ts-expect-error Conversion alone has not checked coordinates or supplied all missing IDs.
  converted satisfies DictionarySnapshot;
  const snapshot: DictionarySnapshot = normalizeImportedDictionary(converted);
  assertUniqueDictionaryEntityIds(snapshot);
  const links: string[] = snapshot.entries.flatMap(entry => entry.etymology.sources.map(source => source.entryId));
  return { links, items: snapshot.corpus.items };
}
