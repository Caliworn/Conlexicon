import type { EntryHint } from "./tooltips.ts";
import type { MorphologyDisplay } from "./morphology.ts";
import type { Highlight } from "./highlights.ts";
import { describeEntry, sourceLinks, derivedLinks } from "./detail.ts";
import { shallowReactive, shallowRef } from "vue";
import { normalizeDefinition, uid } from "../lib/dictionary-data-model.mts";
import { definitionHasContent, type Definition, type DefinitionExample } from "../lib/definition-model.mts";
import type { EditFields, EntryDraft } from "../lib/entry-edit-model.mts";
import type { EditorSurface } from "../app/pages/editor-page.ts";
import type { DictionarySettings } from "../lib/dictionary-data-model.mts";
import type { DictionaryInstance } from "../app/workspace/entry-writes.ts";
import type { createEntryMorphology } from "./entry-morphology.ts";
import type { createSources } from "./sources.ts";
import type { DictionaryWorkspace, EntryDetail, EntrySummary, EntryRelations, SavedDefinition } from "../lib/api-contract.mts";

import { normalizeTagList } from "../lib/tag-model.mts";
import { listSegments, savedItems } from "./list-text.ts";
import { field, submittedText, type TextField } from "./native.ts";
export { field, vField } from "./native.ts";

function text(field: TextField): string {
  return field.input ? submittedText(field.initial, field.input.value) : field.initial;
}

function tagField(display = "", items: string[] = []) {
  return { ...field(display), saved: savedItems(items) };
}

function readTags(field: ReturnType<typeof tagField>): string[] {
  if (!field.input || field.input.value === field.initial) return field.saved.map(item => item.text);
  return normalizeTagList(listSegments(field.input.value, field.saved, "tags").map(item => item.text));
}

export function exampleDraft(example: DefinitionExample = { content: "" }) {
  return { key: Symbol(), itemId: example.itemId, content: field(example.content) };
}

export function definitionDraft(definition: EntryDraft["definitions"][number] = normalizeDefinition(), tags = tagField()) {
  return shallowReactive({
    key: Symbol(), id: definition.id || uid("def"),
    meaning: field(definition.meaning), tags, note: field(definition.note),
    showNote: Boolean(definition.note), showExamples: Boolean(definition.examples?.length),
    examples: shallowReactive((definition.examples ?? []).map(item => exampleDraft({ itemId: item.itemId, content: item.content ?? "" }))),
  });
}
export type DefinitionDraft = ReturnType<typeof definitionDraft>;

export interface DetailTag {
  value: string;
  label: string;
  highlighted: Highlight;
  raw?: string;
  part: boolean;
  red: boolean;
  aria: string;
  hint: string;
  state: string;
}
export interface Related {
  id: string;
  lemma: string;
  label: string;
  detail: string;
  tooltip: EntryHint | null;
}
interface PartialEdit {
  key: symbol;
  section: Exclude<keyof EditFields, "full">;
  controls: ReturnType<typeof inputs>;
}
type VisibleDefinition = Omit<SavedDefinition, "tags"> & { tags: DetailTag[] };
type Context = Parameters<typeof describeEntry>[1] & {
  sources: ReturnType<typeof createSources>;
  morphology: ReturnType<typeof createEntryMorphology>;
  activeDictionary(): DictionaryWorkspace | null;
  serializeTagList(tags: string[]): string;
  arrangedTags(tags: string[]): string[];
};

function inputs(entry?: EntryDraft, tags = tagField()) {
  return {
    key: Symbol("entry fields"),
    lemma: field(entry?.lemma), pronunciation: field(entry?.pronunciation), tags,
    notes: field(entry?.notes), description: field(entry?.etymology.description),
  };
}

export function createEditor() {
  let context: Context;
  const fullForm = shallowRef<HTMLFormElement>();
  const editButton = shallowRef<HTMLButtonElement>();
  const definitions = shallowReactive<DefinitionDraft[]>([]);
  function format(tags: string[]) {
    const items = context.arrangedTags(tags);
    return tagField(context.serializeTagList(items), items);
  }
  function open(items: EntryDraft["definitions"]) {
    definitions.splice(0, definitions.length, ...(items.length ? items : [normalizeDefinition()])
      .map(item => definitionDraft(item, format(item.tags))));
  }
  function collect(): Definition[] {
    return definitions.map(row => ({
      id: row.id, meaning: text(row.meaning), tags: readTags(row.tags), note: text(row.note),
      examples: row.examples.map(({ itemId, content }) => itemId
        ? { itemId, content: content.initial }
        : { content: text(content) }).filter(item => item.itemId || item.content),
    })).filter(definitionHasContent);
  }
  function add() { definitions.push(definitionDraft()); }
  function remove(row: DefinitionDraft) {
    const index = definitions.indexOf(row);
    if (index >= 0 && definitions.length > 1) definitions.splice(index, 1);
  }

  // All sections read the live fields of the current opening. Replacing the
  // opening retires those refs, without ever patching a live input's value.
  function basic() {
    const { lemma, pronunciation, tags } = view.partial?.controls ?? view.controls;
    return { lemma: text(lemma), pronunciation: text(pronunciation), tags: readTags(tags) };
  }
  function etymology() {
    const { description } = view.partial?.controls ?? view.controls;
    const source = view.partial ? context.sources.partial : context.sources.full;
    return { etymology: { sources: source.collect(), description: text(description) } };
  }
  function notes() {
    return { notes: text((view.partial?.controls ?? view.controls).notes) };
  }
  function morphology() {
    const form = context.morphology.current.form;
    if (!form) throw new Error("Missing morphology edit");
    return form.collect();
  }
  function preview() { return { ...basic(), definitions: collect() }; }
  const fields: EditorSurface["fields"] = {
    basic: { section: "basic", read: basic },
    definitions: { section: "definitions", read: () => ({ definitions: collect() }) },
    etymology: { section: "etymology", read: etymology },
    notes: { section: "notes", read: notes },
    morphology: { section: "morphology", read: morphology },
    full: { section: "full", read: () => ({ ...preview(), ...etymology(), ...notes(), ...morphology() }) },
  };
  function active() {
    const dictionary = context.activeDictionary();
    if (!dictionary) throw new Error("Missing editing dictionary");
    return dictionary;
  }

  const view = shallowReactive({
    init(value: Context) { context = value; },
    fullForm, editButton, fields, add, remove, definitions,
    entry: null as EntryDetail | null,
    partial: null as PartialEdit | null,
    full: null as Pick<EntryDetail, "lemma" | "id"> | null,
    display: false, saving: false, status: "", failed: false, symbols: [] as string[],
    parts: [] as DetailTag[], tags: [] as DetailTag[],
    visible: [] as VisibleDefinition[], showEmpty: false, morphology: null as MorphologyDisplay,
    sources: [] as Related[], resolved: false, derived: [] as Related[],
    order: ["definitions", "etymology", "derived", "morphology", "notes"],
    controls: inputs(),
    statusOnly(status: string, failed = false) {
      Object.assign(view, { entry: null, status, failed, tags: [], parts: [], visible: [], sources: [], derived: [], morphology: null });
    },
    describe(entry: EntryDetail, settings: DictionarySettings, dictionary: DictionaryWorkspace) {
      Object.assign(view, describeEntry(entry, context), {
        failed: false,
        order: settings.entrySectionOrder, showEmpty: settings.showEmptyEntrySections,
        morphology: context.morphology.display(entry, dictionary.morphology),
      });
    },
    showSources(entry: EntryDetail, result?: EntryRelations) {
      view.resolved = Boolean(result);
      view.sources = sourceLinks(entry, result, context);
    },
    showDerived(derived: EntrySummary[]) { view.derived = derivedLinks(derived, context); },
    addSummaries(summaries: EntrySummary[]) {
      if (view.full) context.sources.full.addSummaries(summaries);
      if (view.partial?.section === "etymology") context.sources.partial.addSummaries(summaries);
    },
    openFull(entry: EntryDraft, settings: DictionarySettings, summaries: EntrySummary[], instance: DictionaryInstance) {
      view.full = entry;
      view.partial = null;
      view.controls = inputs(entry, format(entry.tags));
      view.order = settings.entrySectionOrder;
      view.symbols = settings.ipaKeyboard;
      open(entry.definitions);
      context.sources.full.setReferences(entry, summaries);
      context.morphology.open("full", entry, preview, active().morphology, instance);
    },
    showPartial(section: PartialEdit["section"], entry: EntryDetail) {
      const key = Symbol("partial");
      if (section === "definitions") open(entry.definitions);
      if (section === "basic") view.symbols = active().settings.ipaKeyboard;
      view.partial = { section, controls: inputs(entry, format(entry.tags)), key };
      return key;
    },
    ownsPartial(key: symbol): boolean { return view.partial?.key === key; },
    attachPartial(entry: EntryDetail, known: EntrySummary[], instance: DictionaryInstance) {
      if (view.partial?.section === "etymology") context.sources.partial.setReferences(entry, known);
      if (view.partial?.section === "morphology") context.morphology.open("partial", entry, () => entry, active().morphology, instance);
    },
    close() {
      context.morphology.close();
      definitions.splice(0);
      if (view.full) {
        context.sources.full.reset();
        view.controls = inputs();
        view.full = null;
      }
      if (view.partial) {
        context.sources.partial.reset();
        view.partial = null;
      }
    },
    refreshMorphology() { context.morphology.current.form?.refresh(); },
    focusLemma() { view.controls.lemma.input?.focus(); },
    focusEditButton() { editButton.value?.focus({ preventScroll: true }); },
    form() {
      if (!fullForm.value) throw new Error("Missing full edit form");
      return fullForm.value;
    },
  });
  return view satisfies EditorSurface;
}
