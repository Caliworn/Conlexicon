import type { Highlight } from "./highlights.ts";
import { describeEntry, sourceLinks, derivedLinks } from "./detail.ts";
import { shallowReactive, type ObjectDirective } from "vue";
import { definitionHasContent, normalizeDefinition, uid, type Definition, type DefinitionExample } from "../lib/dictionary-data-model.mts";
import type { EntryDraft } from "../lib/entry-edit-model.mts";
import type { EntryDetail, SavedDefinition } from "../lib/api-contract.mts";

// The browser owns text, IME composition, selection and the undo stack. A
// session reads the live input at submit (also covers native replacement and
// programmatic insertion). Before the first patch, read the opening value.
interface TextField {
  initial: string;
  input?: HTMLInputElement | HTMLTextAreaElement;
}
export function field(initial = ""): TextField { return { initial }; }
export const vField: ObjectDirective<NonNullable<TextField["input"]>, TextField> = {
  mounted(input, { value }) {
    input.value = value.initial;
    value.input = input;
  },
  beforeUnmount(input, { value }) {
    if (value.input === input) delete value.input;
  },
};
function text(field: TextField): string { return (field.input?.value ?? field.initial).trim(); }

export function exampleDraft(example: DefinitionExample = { content: "" }) {
  return { key: Symbol(), itemId: example.itemId, content: field(example.content) };
}

export function definitionDraft(definition: EntryDraft["definitions"][number] = normalizeDefinition(), tags = "") {
  return shallowReactive({
    key: Symbol(), id: definition.id || uid("def"),
    meaning: field(definition.meaning), tags: field(tags), note: field(definition.note),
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
  tooltip: string;
}
interface PartialEdit {
  key: symbol;
  entry: EntryDetail;
  section: "basic" | "notes" | "morphology" | "etymology" | "definitions";
  tags: string;
}
type VisibleDefinition = Omit<SavedDefinition, "tags"> & { tags: DetailTag[] };

export function createEditor() {
  const definitions = shallowReactive<DefinitionDraft[]>([]);
  function open(items: EntryDraft["definitions"], format: (tags: string[]) => string) {
    definitions.splice(0, definitions.length, ...(items.length ? items : [normalizeDefinition()])
      .map(item => definitionDraft(item, format(item.tags))));
  }
  function collect(parse: (tags: string) => string[]): Definition[] {
    return definitions.map(row => ({
      id: row.id, meaning: text(row.meaning), tags: parse(text(row.tags)), note: text(row.note),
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
  return shallowReactive({
    open, collect, add, remove, definitions, describeEntry, sourceLinks, derivedLinks,
    entry: null as EntryDetail | null,
    partial: null as PartialEdit | null,
    full: null as Pick<EntryDetail, "lemma" | "id"> | null,
    status: "", symbols: [] as string[],
    parts: [] as DetailTag[], tags: [] as DetailTag[],
    visible: [] as VisibleDefinition[], showEmpty: false, morphology: "",
    sources: [] as Related[], resolved: false, derived: [] as Related[],
    order: ["definitions", "etymology", "derived", "morphology", "notes"],
  });
}
