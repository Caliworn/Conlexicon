<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef } from "vue";
import { api } from "../app/core/api.ts";
import { observeAutoHeightTextareas } from "../app/core/dom.js";
import { GlossView } from "../app/components/gloss-view.js";
import { isPlainRecord } from "../lib/plain-record.mts";
import type { CorpusText } from "../lib/api-contract.mts";
import { useWorkbench } from "./application.ts";
import { exampleDraft, vField, type DefinitionDraft } from "./editor.ts";
import { useSortable } from "./sortable.ts";

const { actions, tr, state } = useWorkbench();
const { row } = defineProps<{ row: DefinitionDraft }>();
const emit = defineEmits<{ change: [] }>();
const search = ref<HTMLInputElement>();
const list = ref<HTMLOListElement>();
const vSortable = useSortable(".definition-example", ".definition-example-handle");
type Candidate = CorpusText & { id: string };
const results = shallowRef<Candidate[]>();
const error = ref(false);
let timer: number | undefined;
let pending: AbortController | undefined;

function cancel() {
  clearTimeout(timer);
  pending?.abort();
  pending = undefined;
}
onBeforeUnmount(cancel);

function candidate(value: unknown): value is Candidate {
  return isPlainRecord(value) && typeof value.id === "string" && typeof value.name === "string"
    && typeof value.content === "string" && typeof value.group === "string";
}
function schedule(immediate = false) {
  cancel();
  error.value = false;
  results.value = undefined;
  const query = search.value?.value.trim();
  const dictionary = actions.activeDictionaryInstance();
  if (!query || !dictionary) return;
  const id = encodeURIComponent(state.activeDictionaryId);
  const controller = new AbortController();
  pending = controller;
  const owns = () => controller === pending && dictionary === actions.activeDictionaryInstance()
    && query === search.value?.value.trim();
  async function load() {
    if (!owns() || !query) return;
    try {
      const params = new URLSearchParams({ q: query, limit: "8" });
      const response = await api(`/api/dictionaries/${id}/corpus/items?${params}`, { signal: controller.signal });
      if (!owns()) return;
      if (!isPlainRecord(response) || !Array.isArray(response.items) || !response.items.every(candidate)) {
        throw new Error("Invalid corpus items response");
      }
      results.value = response.items;
    } catch (reason) {
      if (!owns()) return;
      error.value = true;
      console.error(reason);
    }
  }
  if (immediate) void load();
  else timer = window.setTimeout(load, 250);
}
function fillLemma(event: KeyboardEvent) {
  const input = search.value;
  if (!input || input.value || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  const full = input.form?.querySelector<HTMLTextAreaElement>("#lemmaInput");
  const lemma = (full?.value ?? actions.selectedEntryLemma()).trim();
  if (!lemma) return;
  event.preventDefault();
  input.value = lemma;
  schedule(true);
}
function linked(id: string) { return row.examples.some(item => item.itemId === id); }
function link(item: Candidate) {
  if (linked(item.id) || !search.value) return;
  row.examples.push(exampleDraft({ itemId: item.id, content: item.content }));
  search.value.value = "";
  schedule();
  search.value.focus();
  emit("change");
}
async function add() {
  const item = exampleDraft();
  row.examples.push(item);
  emit("change");
  await nextTick();
  if (list.value) observeAutoHeightTextareas(list.value);
  item.content.input?.focus();
}
function reorder(from: number, to: number) {
  row.examples.splice(to, 0, ...row.examples.splice(from, 1));
  emit("change");
}
function remove(index: number) {
  row.examples.splice(index, 1);
  emit("change");
}
</script>

<template>
  <div class="definition-examples" data-definition-examples>
    <span class="definition-examples-label">{{ tr("example") }}</span>
    <ol ref="list" class="definition-example-list" v-sortable="reorder">
      <li v-for="(item, index) in row.examples" :key="item.key" class="definition-example"
        :class="{ 'definition-example-new': !item.itemId }" data-definition-example
        :data-item-id="item.itemId" :data-example-content="item.itemId && item.content.initial">
        <button class="definition-example-handle" type="button" draggable="true"
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" data-app-tooltip="always"
          :aria-label="tr('reorderExample')">⋮⋮</button>
        <!-- The gloss renderer escapes each text node and whitelists inline styles. -->
        <div v-if="item.itemId" class="definition-example-render"
          v-html="GlossView.exampleHtml(item.content.initial, actions.dictionarySettings())"></div>
        <textarea v-else v-field="item.content" data-field="example-new" data-gloss-format data-auto-height rows="2"
          spellcheck="false" :placeholder="tr('newExamplePlaceholder')" :aria-label="tr('writeNewExample')"></textarea>
        <div class="definition-example-actions">
          <button v-if="item.itemId" class="secondary-button" data-control-tone="neutral" type="button"
            data-action="open-example-item" @click="actions.openCorpusItem(item.itemId)">{{ tr("openCorpusItem") }}</button>
          <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button"
            :data-action="item.itemId ? 'unlink-example' : 'remove-new-example'" data-app-tooltip="always"
            :aria-label="tr(item.itemId ? 'unlinkExample' : 'removeNewExample')" @click="remove(index)">
            <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path v-if="item.itemId" d="m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71M8 2v3M2 8h3M16 19v3M19 16h3"></path>
              <path v-else d="M18 6 6 18M6 6l12 12"></path>
            </svg>
          </button>
        </div>
      </li>
    </ol>
    <div class="definition-example-search">
      <input ref="search" type="search" data-example-search :placeholder="tr('exampleSearchPlaceholder')"
        :aria-label="tr('exampleSearchLabel')" @input="schedule()" @keydown.tab="fillLemma">
      <div class="definition-example-results" data-example-results>
        <p v-if="error" class="muted-text">{{ tr("corpusLoadFailed") }}</p>
        <p v-else-if="results && !results.length" class="muted-text">{{ tr("noExampleMatches") }}</p>
        <button v-for="item in results" :key="item.id" type="button" class="definition-example-result"
          data-control-tone="neutral" data-action="link-example" :data-item-id="item.id"
          :data-example-content="item.content" :aria-disabled="linked(item.id) || undefined" @click="link(item)">
          <span class="definition-example-result-label">{{ actions.corpusItemLabel(item) }}</span>
          <small>{{ linked(item.id) ? tr("exampleAlreadyLinked") : actions.corpusGroupLabel(item.group) }}</small>
        </button>
      </div>
    </div>
    <button class="secondary-button additive-button" data-control-tone="accent" data-control-emphasis="outline"
      type="button" data-action="write-new-example" @click="add">{{ tr("writeNewExample") }}</button>
  </div>
</template>
