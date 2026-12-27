import type { DictionaryWorkspace } from "../../../lib/api-contract.mts";
import {
  assertUniqueDictionaryEntityIds, normalizeImportedDictionary, type ConvertedDictionary, type DictionarySnapshot,
} from "../../../lib/dictionary-model.mts";
import { migrateLegacyDictionaryPayload } from "../../../lib/legacy-dictionary-migration.mts";
import { createDictionaryConversionService } from "../../../lib/dictionary-conversion-service.mts";

export function checkJsonConversion(input: unknown, workspace: DictionaryWorkspace) {
  const service = createDictionaryConversionService();
  const { dictionary } = migrateLegacyDictionaryPayload(input);
  const converted: ConvertedDictionary = dictionary;
  const result = service.importDictionaryFromJsonPayload(input, { regenerateId: true });
  const snapshot: DictionarySnapshot = result.dictionary;
  // @ts-expect-error Raw input has not been checked by the conversion boundary.
  normalizeImportedDictionary(input);
  // @ts-expect-error A workspace would lose entries and corpus items on export.
  service.exportDictionarySnapshot(workspace);
  // @ts-expect-error The legacy converter alone leaves unvalidated source and morphology fields.
  service.exportDictionarySnapshot(converted);
  return { payload: service.exportDictionarySnapshot(snapshot).payload, report: result.report };
}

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
