import type { ApiResponse, DictionaryWorkspace, SettingsSaveResponse, TagUsageRow } from "../../../lib/api-contract.mts";
import type { Dictionaries } from "../../../app/workspace/dictionaries.ts";

export async function checkWriteBack(data: Dictionaries, saved: DictionaryWorkspace, settings: SettingsSaveResponse,
  rows: TagUsageRow[], removed: ApiResponse<"DELETE /api/dictionaries/:id/entries/:entryId">) {
  const token = data.instance(saved.id);
  if (!token) return;
  data.moduleSaved(token, settings)?.settings.searchHighlight;
  data.tagsChanged(token, { ...settings, tagRegistry: rows });
  data.beginIpaBatch(token)({ operation: "generateIpa", dryRun: true, targetCount: 1 });
  await data.entries.beginDeletion(token)(removed);
  // @ts-expect-error A listed dictionary may be just an index row.
  data.get(saved.id)?.settings;
  // @ts-expect-error A replaceable snapshot cannot identify a loaded instance.
  data.entries.begin(saved);
  // @ts-expect-error A deletion has no saved entry to cache.
  await data.entries.begin(token)(removed);
  // @ts-expect-error An item write needs the item or a specific corpus operation.
  data.corpusChanged(token, settings);
  // @ts-expect-error Tag changes need the counts to refresh the active page.
  data.tagsChanged(token, saved);
  // @ts-expect-error A nonempty rewrite must return the dictionary version and counts.
  data.beginIpaBatch(token)({ operation: "generateIpa", dryRun: false, targetCount: 1 });
}
