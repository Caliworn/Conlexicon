import { nextTick, shallowReactive } from "vue";
import type { CorpusText } from "../lib/api-contract.mts";
import { appOverlays } from "../app/core/overlays.ts";
import { field } from "./editor.ts";

function openFields(text: CorpusText) {
  return {
    key: Symbol("corpus editing session"),
    name: field(text.name), group: field(text.group), content: field(text.content),
  };
}
interface Link {
  entryId: string;
  lemma: string;
  definitionId: string;
  summary: { number: number; parts: string; text: string };
}

export function createCorpusEditor() {
  const view = shallowReactive({
    fields: null as ReturnType<typeof openFields> | null,
    id: "", empty: "", group: "", groups: [] as string[], autoSave: false,
    preview: "", linkStatus: "", links: [] as Link[], listEmpty: false,
  });
  // An ID is assigned *during* editing on first POST. A language change or
  // save only publishes metadata, leaving these uncontrolled nodes intact.
  function open(text: CorpusText) {
    view.fields = openFields(text);
    return view.fields.key;
  }
  function close(message = "") {
    view.fields = null;
    view.empty = message;
    view.links = [];
    view.preview = "";
  }
  function read(key: symbol): CorpusText | null {
    const fields = view.fields;
    if (fields?.key !== key) return null;
    return {
      name: fields.name.input?.value ?? fields.name.initial,
      group: fields.group.input?.value ?? fields.group.initial,
      content: fields.content.input?.value ?? fields.content.initial,
    };
  }
  function rename(key: symbol, from: string, to: string) {
    const fields = view.fields;
    if (fields?.key !== key || read(key)?.group.trim() !== from) return;
    fields.group.initial = to;
    if (fields.group.input) fields.group.input.value = to;
  }
  async function focus(key: symbol) {
    await nextTick();
    if (view.fields?.key !== key || appOverlays.top()) return;
    view.fields.content.input?.focus();
  }
  return { view, open, close, read, rename, focus };
}
