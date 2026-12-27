<script setup lang="ts">
import { isCompositionKey } from "../app/core/dom.ts";
import { vHint } from "./tooltips.ts";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { useWorkbench } from "./application.ts";
import { formatText } from "../app/core/i18n.ts";
import type { EntrySummary } from "../lib/api-contract.mts";

const props = defineProps<{ mode: "full" | "partial" | "trial"; initial?: string }>();
const emit = defineEmits<{ pick: [entry: EntrySummary]; query: [value: string] }>();
const { tr, local: aText, views: { sources } } = useWorkbench();
const field = sources[props.mode];
const { view } = field;
const trial = props.mode === "trial";
const id = { trial: "morphologyTrialEntryInput", full: "sourceEntryInput", partial: "partialSourceEntryInput" }[props.mode];
const listId = id + "Suggestions";
const input = ref<HTMLInputElement>();
const tokens = ref<HTMLElement>();
const open = computed(field.open);
const status = computed(() => {
  if (view.error) return tr("sourceCandidatesFailed");
  if (view.loading) return tr("sourceCandidatesLoading");
  if (!view.stale && view.total > view.candidates.length) {
    return formatText("sourceCandidatesMore", { total: view.total });
  }
  return "";
});
onMounted(() => { if (input.value) field.connect(input.value, props.initial); });
onBeforeUnmount(() => { if (input.value) field.disconnect(input.value); });
// The impact report can select a different trial entry without opening this
// combobox. Drop any completions for the old input before showing its lemma.
if (trial) watch(() => props.initial, (text = "") => {
  if (!input.value || input.value.value === text) return;
  field.dismiss();
  input.value.value = text;
});

function onInput() {
  field.refresh();
  if (trial && input.value) emit("query", input.value.value);
}

function select(index: number) {
  const summary = field.choose(index);
  if (summary) emit("pick", summary);
}
function keydown(event: KeyboardEvent) {
  if (isCompositionKey(event) || view.composing) return;
  const count = open.value && !view.stale ? view.candidates.length : 0;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!count) return;
    event.preventDefault();
    view.active = event.key === "ArrowDown"
      ? Math.min(count - 1, view.active + 1)
      : view.active < 0 ? count - 1 : Math.max(0, view.active - 1);
    void nextTick(() => {
      if (open.value) document.getElementById(listId + "-" + view.active)?.scrollIntoView({ block: "nearest" });
    });
  } else if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    event.stopPropagation();
    if (count && view.active >= 0) select(view.active);
  } else if (event.key === "Escape" && open.value) {
    event.preventDefault();
    event.stopPropagation();
    field.dismiss();
  }
}
function hover(event: PointerEvent, index: number) {
  if (!view.stale && open.value && field.moved(event)) view.active = index;
}
function focusText(event: MouseEvent) {
  if (event.target instanceof Element && !event.target.closest("button, input, textarea, select, a, label, [role='option'], .source-reference-card")) {
    input.value?.focus();
  }
}
function blur(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && event.currentTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
  field.blur();
}

// Source cards wrap. Find the closest edge across all lines; the provisional
// insertion line has no effect on the ordering until the drop is accepted.
const dragging = ref("");
const insertion = shallowRef<{ index: number; left: string; top: string; height: string }>();
function start(event: DragEvent, key: string) {
  if (!event.dataTransfer) return;
  dragging.value = key;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("application/x-conlexicon-source", key);
}
function locate(event: DragEvent) {
  if (!dragging.value || !event.dataTransfer || !tokens.value) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  const rect = tokens.value.getBoundingClientRect();
  let distance = Infinity;
  tokens.value.querySelectorAll(".source-reference-card").forEach((card, i) => {
    const box = card.getBoundingClientRect();
    const dy = Math.max(box.top - event.clientY, event.clientY - box.bottom, 0);
    for (const [index, x] of [[i, box.left - 4], [i + 1, box.right + 4]]) {
      const current = Math.hypot(event.clientX - x, dy);
      if (current >= distance) continue;
      distance = current;
      insertion.value = { index, left: (x - rect.left) + "px", top: (box.top - rect.top) + "px", height: box.height + "px" };
    }
  });
}
function leave(event: DragEvent) {
  if (event.relatedTarget instanceof Node && tokens.value?.contains(event.relatedTarget)) return;
  insertion.value = undefined;
}
function finish() {
  dragging.value = "";
  insertion.value = undefined;
}
function move(from: number, to: number) {
  if (!field.move(from, to)) return;
  void nextTick(() => tokens.value?.querySelectorAll<HTMLElement>(".source-reference-card")[to]?.focus());
}
function drop(event: DragEvent) {
  locate(event);
  const from = view.sources.findIndex(item => item.entryId === dragging.value);
  const slot = insertion.value?.index;
  if (from >= 0 && slot != null) move(from, slot > from ? slot - 1 : slot);
  finish();
}
function reorder(event: KeyboardEvent, index: number) {
  if (isCompositionKey(event) || !event.altKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  move(index, index + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1));
}
function allowDrag(event: PointerEvent) {
  if (event.currentTarget instanceof HTMLElement && event.target instanceof Element)
    event.currentTarget.draggable = !event.target.closest("button");
}
</script>

<template>
  <div class="source-reference-field" :class="{ 'morphology-trial-entry': trial }" @click="focusText" @focusout="blur">
    <label :for="id" :class="{ 'visually-hidden': trial }">{{ trial ? aText("搜索词条", "Search entries") : tr("sourceEntry") }}</label>
    <span v-if="!trial" ref="tokens" class="source-reference-tokens" data-source-reference-tokens="true" role="list"
      @dragover="locate" @dragenter="locate" @dragleave="leave" @drop="drop">
      <span class="source-reference-insertion" :hidden="!insertion" aria-hidden="true"
        :style="insertion && { left: insertion.left, top: insertion.top, height: insertion.height }"></span>
      <span v-for="(card, i) in view.cards" :key="card.id" class="source-reference-card" :class="{ dragging: dragging === card.id }"
        data-control-tone="accent" data-control-emphasis="tinted" role="listitem" tabindex="0" draggable="true"
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" :aria-label="card.label"
        :data-app-tooltip="card.tooltip ? 'always' : undefined" :data-app-tooltip-wrap="card.tooltip ? 'true' : undefined"
        :data-app-tooltip-variant="card.tooltip ? 'rich' : undefined" :data-app-tooltip-label="card.label"
        v-hint="card.tooltip || undefined" @keydown.self="reorder($event, i)" @pointerdown="allowDrag"
        @dragstart="start($event, card.id)" @dragend="finish">
        <span class="source-reference-label">{{ card.lemma }}<template v-if="card.detail"> <span
          class="source-reference-detail">{{ card.detail }}</span></template></span>
        <button type="button" class="source-reference-remove" :aria-label="tr('removeSource') + ': ' + card.label"
          @click.stop="field.remove(card.id)">
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 4 8 8M12 4l-8 8" /></svg>
        </button>
      </span>
    </span>
    <input :id="id" ref="input" :data-field="mode === 'partial' ? 'sources' : undefined"
      :data-source-reference-input="trial ? undefined : 'true'" :data-mtp-trial="trial ? 'entry' : undefined"
      :data-mtp-focus="trial ? 'trial-entry' : undefined" role="combobox" aria-autocomplete="list"
      :aria-expanded="open" :aria-controls="listId"
      :aria-activedescendant="view.active >= 0 && open ? listId + '-' + view.active : undefined"
      :aria-label="trial ? undefined : tr('sourceEntry')" :aria-description="trial ? undefined : tr('sourceReferenceHint')"
      :placeholder="trial ? aText('输入词形查找词条', 'Type a lemma to find an entry') : tr('addSource')"
      @focus="field.focus" @input="onInput" @click="field.refresh" @keydown="keydown"
      @keyup.left.right.home.end="field.refresh" @compositionstart="field.compose(true)" @compositionend="field.compose(false)">
    <div class="source-suggestions" :id="mode === 'full' ? 'sourceSuggestionBox' : undefined"
      :data-source-suggestions="mode === 'full' ? undefined : ''" :hidden="!open" :class="{ 'is-stale': view.stale }">
      <div :id="listId" class="source-suggestion-list" role="listbox" :aria-label="trial ? aText('词条', 'Entries') : tr('sourceEntry')">
        <div v-for="(item, i) in view.candidates" :key="item.id" class="source-suggestion" :id="listId + '-' + i"
          :data-index="i" role="option" :aria-selected="view.active === i" @pointermove="hover($event, i)"
          @pointerdown.prevent @click="select(i)">
          <span class="source-suggestion-lemma">{{ item.lemma || item.id }}</span>
          <span class="source-suggestion-part">{{ field.parts(item) }}</span>
          <span class="source-suggestion-gloss">{{ field.gloss(item) }}</span>
        </div>
      </div>
      <div class="source-suggestion-status" :hidden="!status">{{ status }}<button v-if="view.error" type="button"
        class="secondary-button" data-control-tone="neutral" @click="field.retry">{{ tr("sourceCandidatesRetry") }}</button></div>
    </div>
    <small v-if="!trial" class="source-reference-hint" aria-hidden="true">{{ tr("sourceReferenceHintShort") }}</small>
  </div>
</template>
