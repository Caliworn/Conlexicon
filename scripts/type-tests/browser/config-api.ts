import {
  prepareDictionarySave, prepareFunctionsSave, prepareIpaBatch, prepareIpaSave, prepareSettingsSave, prepareTemplateSave, previewAssignment,
} from "../../../app/workspace/config-api.ts";
import type { DictionarySettings } from "../../../lib/dictionary-data-model.mts";
import type { Morphology } from "../../../lib/morphology-model.mts";

export async function checkConfigRequests(id: string, settings: DictionarySettings, morphology: Morphology) {
  const fields = { name: "Sample", language: "", description: "" };
  const created = await prepareDictionarySave("", fields).send();
  await prepareDictionarySave(created.id, fields).send();
  // @ts-expect-error The identifier must stay out of the three editable fields.
  prepareDictionarySave(id, created);
  const saved = await prepareSettingsSave(id, settings).send();
  const { ipa, ipaKeyboard } = saved.settings;
  await prepareIpaSave(id, { ...ipa, ipaKeyboard }).send();
  // @ts-expect-error The IPA form also submits its keyboard.
  prepareIpaSave(id, ipa);
  // @ts-expect-error A partial preference does not represent the other settings form.
  prepareSettingsSave(id, { searchHighlight: true });
  const signal = new AbortController().signal;
  const body = { morphology, coordinateMappings: [] };
  const draft = await prepareTemplateSave(id, body, signal).send();
  const confirmedReferences = { referenceCount: 2, targets: [{ tableId: "t", rowId: "r", entryCount: 1 }] };
  prepareTemplateSave(id, { ...body, confirmReferenceRemoval: true, confirmedReferences }, signal);
  // @ts-expect-error Removing entry data requires the specific reference counts.
  prepareTemplateSave(id, { ...body, confirmReferenceRemoval: true }, signal);
  // @ts-expect-error The reference counts cannot stand in for consent.
  prepareTemplateSave(id, { ...body, confirmedReferences }, signal);
  // @ts-expect-error Coordinate changes must refer to the saved axes.
  prepareTemplateSave(id, { ...body, coordinateMappings: [{ tableId: "t" }] }, signal);
  const preview = await previewAssignment(id, draft.morphology, signal);
  preview.sampleEntries[0]?.lostTableIds.includes("t");
  // @ts-expect-error A preview has no saved version.
  preview.updatedAt;
  const result = await prepareFunctionsSave(id, morphology).send();
  // @ts-expect-error Function edits must include the template slots.
  prepareFunctionsSave(id, { functions: result.morphology.functions });
  // @ts-expect-error A morphology receipt cannot replace dictionary settings.
  prepareSettingsSave(id, result.settings);
  // @ts-expect-error The user must choose a generation mode.
  prepareIpaBatch(id, { operation: "generateIpa" });
  const batch = await prepareIpaBatch(id, { operation: "generateIpa", mode: "missing" }).send();
  // @ts-expect-error An empty batch or preview has no new dictionary version.
  if (batch.dryRun) return batch.updatedAt;
  return "summary" in batch ? batch.summary.entryCount : 0;
}
