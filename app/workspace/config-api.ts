// Configuration pages each prepare one snapshot. The manager edits a
// selected dictionary, which need not be the active dictionary.
import type { DictionaryFields, IpaBatch, TemplateSubmission } from "../../lib/api-contract.mts";
import { settingsFields, type SettingsFields } from "../core/setting-fields.ts";
import type { IpaSettings } from "../../lib/ipa-model.mts";
import { morphologyCellKey, normalizeMorphology, type Morphology, type MorphologyTemplateCell } from "../../lib/morphology-model.mts";
import { isPlainRecord } from "../../lib/plain-record.mts";
import { identifies, settingsReceipt, validCount, validCounts, validSavedSettings } from "./receipts.ts";
import { validRegistry } from "./tag-api.ts";
import { prepareRequest } from "../core/api.ts";
import { stableJson } from "../core/values.ts";

// A 2xx without the module would refill the form from the previous
// snapshot. Require the data needed to apply this particular save.
function configWrite<T extends { id: string; updatedAt: string }>(
  id: string,
  request: { path: string; payload: string; send(): Promise<T> },
  hasData: (saved: T) => boolean,
) {
  return {
    ...request,
    async send() {
      const saved = await request.send();
      if (!identifies(saved, id || undefined) || !hasData(saved)) {
        throw new Error("Missing or mismatched configuration receipt");
      }
      return saved;
    },
  };
}

export function prepareSettingsSave(id: string, settings: SettingsFields, signal?: AbortSignal) {
  const request = prepareRequest("PUT /api/dictionaries/:id/settings", { params: { id }, body: settings, signal });
  const accepts = settingsReceipt(settingsFields(settings));
  return configWrite(id, request, saved => accepts(saved.settings));
}

export function prepareIpaSave(id: string, ipa: IpaSettings & { ipaKeyboard: string[] }, signal?: AbortSignal) {
  const request = prepareRequest("PUT /api/dictionaries/:id/settings/ipa", { params: { id }, body: ipa, signal });
  const { ipaKeyboard, ...rules } = ipa;
  const accepts = settingsReceipt({ ipa: rules, ipaKeyboard });
  return configWrite(id, request, saved => accepts(saved.settings));
}

export function prepareIpaBatch(id: string, body: IpaBatch, signal?: AbortSignal) {
  const preview = Boolean(body.dryRun);
  const request = prepareRequest("POST /api/dictionaries/:id/entries/batch", { params: { id }, body, signal });
  return {
    ...request,
    async send() {
      const result = await request.send();
      // A preview or an empty rewrite has no version to publish. A positive
      // write needs the identity, version and counts for exactly this owner.
      if (result?.operation === "generateIpa" && result.dryRun === preview && validCount(result.targetCount)) {
        if (preview || !result.targetCount) {
          if (!("id" in result || "updatedAt" in result || "summary" in result)) return result;
        } else if ("summary" in result && identifies(result, id) && validCounts(result.summary)) return result;
      }
      throw new Error("Missing or mismatched IPA batch " + (preview ? "preview" : "receipt"));
    },
  };
}

// SQLite orders cells by coordinate. Slot, table and axis order is
// significant, but a cell can move in the array without changing the table.
function sameCells(saved: MorphologyTemplateCell[], submitted: MorphologyTemplateCell[]) {
  if (!Array.isArray(saved) || saved.length !== submitted.length) return false;
  const expected = new Map(submitted.map(cell => [morphologyCellKey(cell.rowId, cell.columnId), cell]));
  return saved.every(cell => {
    if (!isPlainRecord(cell)) return false;
    const key = morphologyCellKey(cell.rowId, cell.columnId);
    return stableJson(cell) === stableJson(expected.get(key)) && expected.delete(key);
  });
}

function morphologyReceipt(source: Morphology) {
  // The server trims cell text, omits blank rules and assigns timestamps.
  const expected = normalizeMorphology(source);
  return ({ morphology }: { morphology: Morphology }) => Array.isArray(morphology?.slots)
    && stableJson(morphology.functions) === stableJson(expected.functions)
    && morphology.slots.length === expected.slots.length
    && expected.slots.every((slot, i) => {
      const current = morphology.slots[i];
      return current?.id === slot.id && current.name === slot.name
        && typeof current.createdAt === "string" && typeof current.updatedAt === "string"
        && Array.isArray(current.tables) && current.tables.length === slot.tables.length
        && slot.tables.every((table, j) => {
          const saved = current.tables[j];
          return saved?.id === table.id && saved.title === table.title && saved.notes === table.notes
            && typeof saved.createdAt === "string" && typeof saved.updatedAt === "string"
            && saved.inheritsFrom === table.inheritsFrom
            && stableJson(saved.matchRules) === stableJson(table.matchRules)
            && stableJson(saved.rows) === stableJson(table.rows)
            && stableJson(saved.columns) === stableJson(table.columns)
            && sameCells(saved.cells, table.cells);
        });
    });
}

export function prepareFunctionsSave(id: string, morphology: Morphology, signal?: AbortSignal) {
  const request = prepareRequest("PUT /api/dictionaries/:id/morphology", { params: { id }, body: morphology, signal });
  return configWrite(id, request, morphologyReceipt(morphology));
}

export function prepareTemplateSave(id: string, body: TemplateSubmission, signal: AbortSignal) {
  const request = prepareRequest("PUT /api/dictionaries/:id/morphology", { params: { id }, body, signal });
  return configWrite(id, request, morphologyReceipt(body.morphology));
}

export function previewAssignment(id: string, draft: Morphology, signal: AbortSignal) {
  return prepareRequest("POST /api/dictionaries/:id/morphology/assignment-preview", {
    params: { id }, signal,
    body: {
      slots: draft.slots.map(slot => ({
        id: slot.id,
        tables: slot.tables.map(({ id, matchRules }) => ({ id, matchRules })),
      })),
    },
  }).send();
}

export function prepareDictionarySave(id: string, fields: DictionaryFields & { id?: never }, signal?: AbortSignal) {
  const profile = (saved: DictionaryFields) => typeof saved.name === "string"
    && typeof saved.language === "string" && typeof saved.description === "string";
  if (id) {
    const request = prepareRequest("PUT /api/dictionaries/:id/meta", { params: { id }, body: fields, signal });
    return configWrite(id, request, profile);
  }
  const request = prepareRequest("POST /api/dictionaries", { params: {}, body: fields, signal });
  return configWrite(id, request, (saved) => profile(saved) && validSavedSettings(saved.settings)
    && isPlainRecord(saved.docs) && isPlainRecord(saved.morphology) && validRegistry(saved.tagRegistry));
}
