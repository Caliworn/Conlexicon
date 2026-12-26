// A destructive template change can only be confirmed against the reference
// counts in a specific rejection. Never repeat an unconfirmed write here.
import { isPlainRecord } from "../../lib/plain-record.mts";
import * as draft from "../../lib/morphology-draft-model.mts";
import type { Morphology } from "../../lib/morphology-model.mts";
import type {
  DictionaryWorkspace, MorphologyReferences, MorphologySaveResponse, TemplateSubmission,
} from "../../lib/api-contract.mts";
import type { DictionaryInstance } from "./entry-writes.ts";
import type { Dictionaries } from "./dictionaries.ts";
import { readDictionaryWorkspace } from "./dictionary-api.ts";
import { prepareTemplateSave } from "./config-api.ts";
import { createConfigSave } from "./config-save.ts";

type Config = Parameters<typeof createConfigSave<MorphologySaveResponse>>[0];
export interface Removal {
  referenceCount: number;
  targets: Array<MorphologyReferences["targets"][number] & { label: string }>;
  references: { entryId: string; lemma: string }[];
}
interface Template {
  draft: draft.MorphologyDraft;
  saved: Morphology;
  lineage: draft.AxisLineage;
}

interface Options extends Pick<Config, "lock" | "unlock" | "saved" | "failed" | "refreshFailed" | "prompt"> {
  page: Template;
  instance(): DictionaryInstance | undefined;
  moduleSaved: Dictionaries["moduleSaved"];
  validate(): boolean;
  apply(dictionary: DictionaryWorkspace): void;
  confirm(info: Removal, cleared: number): Promise<boolean>;
}

function isRemoval(details: unknown): details is Removal {
  const count = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x > 0;
  const id = (x: unknown) => typeof x === "string" && x.length > 0;
  return isPlainRecord(details) && count(details.referenceCount)
    && Array.isArray(details.targets) && details.targets.length > 0
    && details.targets.every((item: unknown) => isPlainRecord(item) && id(item.tableId)
      && (item.rowId === undefined || id(item.rowId)) && (item.columnId === undefined || id(item.columnId))
      && typeof item.label === "string" && count(item.entryCount))
    && Array.isArray(details.references) && details.references.every((row: unknown) => isPlainRecord(row)
      && id(row.entryId) && typeof row.lemma === "string");
}

export function openTemplateSave(options: Options) {
  const { page, instance, lock, unlock, saved, prompt, refreshFailed } = options;
  const owner = instance();
  if (!owner) throw new Error("Missing template owner");
  const target = () => instance() === owner ? owner : undefined;
  const dirty = () => draft.draftIsDirty(page.draft, page.saved, page.lineage);
  let cancelled = false;

  function commit(receipt: MorphologySaveResponse) {
    const current = target();
    const dictionary = current && options.moduleSaved(current, receipt);
    if (!dictionary) throw new Error("Dictionary changed during template save");
    return dictionary;
  }

  return createConfigSave<MorphologySaveResponse>({
    target, dirty, lock, unlock, prompt, saved, refreshFailed,
    prepare(signal, unconfirmed) {
      if (!target() || !options.validate()) return "invalid";
      if (!unconfirmed && !dirty()) return "unchanged";
      const snapshot = {
        morphology: structuredClone(draft.morphologyForSave(page.draft)),
        coordinateMappings: draft.coordinateMappingsForSave(page.draft, page.saved, page.lineage),
      };
      const cleared = draft.clearedTemplateReferenceCount(page.saved, page.draft, page.lineage);
      cancelled = false;
      return {
        async send() {
          let body: TemplateSubmission = snapshot;
          let timeout = signal;
          for (;;) {
            try {
              return await prepareTemplateSave(owner.id, body, timeout).send();
            } catch (error) {
              if (!target() || !isPlainRecord(error) || error.status !== 409
                  || error.code !== "morphology_references_in_use" || !isRemoval(error.details)) throw error;
              const { referenceCount, targets } = error.details;
              if (!await options.confirm(error.details, cleared) || !target()) {
                cancelled = true;
                throw error;
              }
              body = {
                ...snapshot,
                confirmReferenceRemoval: true,
                confirmedReferences: {
                  referenceCount,
                  targets: targets.map(({ tableId, rowId, columnId, entryCount }) => ({ tableId, rowId, columnId, entryCount })),
                },
              };
              // Time in the confirmation dialog is not a network timeout.
              timeout = AbortSignal.timeout(30_000);
            }
          }
        },
      };
    },
    unchanged() {},
    apply(receipt) {
      options.apply(commit(receipt));
    },
    async recover(signal) {
      cancelled = false;
      const { id, updatedAt, morphology } = await readDictionaryWorkspace(owner.id, signal);
      if (!isPlainRecord(morphology.functions) || !Array.isArray(morphology.slots)) throw new Error("Missing template snapshot");
      commit({ id, updatedAt, morphology });
    },
    failed(error, uncertain) {
      if (!cancelled) options.failed(error, uncertain);
      cancelled = false;
    },
  });
}

export type TemplateSave = ReturnType<typeof openTemplateSave>;
