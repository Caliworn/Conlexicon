// Configuration pages each prepare one snapshot. The manager edits a
// selected dictionary, which need not be the active dictionary.
import type { DictionaryFields, IpaBatch } from "../../lib/api-contract.mts";
import type { DictionarySettings } from "../../lib/dictionary-data-model.mts";
import type { IpaSettings } from "../../lib/ipa-model.mts";
import type { Morphology } from "../../lib/morphology-model.mts";
import { prepareRequest } from "../core/api.ts";

export function prepareSettingsSave(id: string, settings: DictionarySettings, signal?: AbortSignal) {
  return prepareRequest("PUT /api/dictionaries/:id/settings", { params: { id }, body: settings, signal });
}

export function prepareIpaSave(id: string, ipa: IpaSettings & { ipaKeyboard: string[] }, signal?: AbortSignal) {
  return prepareRequest("PUT /api/dictionaries/:id/settings/ipa", { params: { id }, body: ipa, signal });
}

export function prepareIpaBatch(id: string, body: IpaBatch, signal?: AbortSignal) {
  return prepareRequest("POST /api/dictionaries/:id/entries/batch", { params: { id }, body, signal });
}

export function prepareFunctionsSave(id: string, morphology: Morphology, signal?: AbortSignal) {
  return prepareRequest("PUT /api/dictionaries/:id/morphology", { params: { id }, body: morphology, signal });
}

export function prepareDictionarySave(id: string, fields: DictionaryFields & { id?: never }, signal?: AbortSignal) {
  return id
    ? prepareRequest("PUT /api/dictionaries/:id/meta", { params: { id }, body: fields, signal })
    : prepareRequest("POST /api/dictionaries", { params: {}, body: fields, signal });
}
