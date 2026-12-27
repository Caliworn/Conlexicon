import type {
  DictionaryWorkspace, EntryDetail, EntrySummary, SavedDefinition,
} from "../lib/api-contract.mts";
import { normalizeDictionarySettings } from "../lib/dictionary-data-model.mts";
import { normalizeMorphology } from "../lib/morphology-model.mts";

// Controller tests start with a complete DTO, then set the fields the scenario cares about.
export function workspace(
  { settings, ...fields }: Partial<Omit<DictionaryWorkspace, "settings">> & {
    settings?: Partial<DictionaryWorkspace["settings"]>;
  } = {},
): DictionaryWorkspace {
  return {
    id: "dict", name: "", description: "", language: "", createdAt: "", updatedAt: "",
    summary: { entryCount: 0, rootCount: 0 }, settings: normalizeDictionarySettings(settings),
    tagRegistry: [], docs: { markdown: "" }, morphology: normalizeMorphology(), ...fields,
  };
}

export function detail(
  { definitions = [], ...fields }: Partial<Omit<EntryDetail, "definitions">> & {
    definitions?: Partial<SavedDefinition>[];
  } = {},
): EntryDetail {
  return {
    id: "entry", lemma: "", pronunciation: "", tags: [], notes: "", createdAt: "", updatedAt: "",
    etymology: { description: "", sources: [] }, morphologyMode: "auto", morphologyTables: [],
    definitions: definitions.map((definition, index) => ({
      id: `def-${index}`, meaning: "", note: "", examples: [], tags: [], ...definition,
    })),
    ...fields,
  };
}

export function summary(fields: Partial<EntrySummary> = {}): EntrySummary {
  return {
    id: "entry", lemma: "", pronunciation: "", tags: [], parts: [], effectiveTags: [],
    definitionPreviews: [], createdAt: "", updatedAt: "", ...fields,
  };
}

// Node controller tests deliver synthetic events and geometry. Keep the
// DOM boundary here so each stand-in can describe the fields it implements.
export function element(target: EventTarget): HTMLElement {
  return target as HTMLElement;
}

// Retain the argument tuple and response type of the real transport. Each
// test controls settlement order independently of abort and cache lifetimes.
export function heldRead<F extends (...args: never[]) => Promise<unknown>>() {
  type Reply = Awaited<ReturnType<F>>;
  const calls: (PromiseWithResolvers<Reply> & { args: Parameters<F> })[] = [];
  function send(...args: Parameters<F>) {
    const gate = Promise.withResolvers<Reply>();
    calls.push({ ...gate, args });
    return gate.promise;
  }
  return { send, calls };
}
