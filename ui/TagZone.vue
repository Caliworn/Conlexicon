<script setup lang="ts">
import { vDraft } from "./native.ts";
import { computed } from "vue";
import { formatText } from "../app/core/i18n.ts";
import type { TagUsageRow } from "../lib/api-contract.mts";
import { useWorkbench } from "./application.ts";

const props = defineProps<{ part: boolean }>();
const { tr, views: { tags: page } } = useWorkbench();
const { ui: tags, names, labels, colors } = page;
const zone = computed(() => props.part ? "part" : "general");
const rows = computed(() => page.rowsInZone(props.part));
const selected = computed(() => {
  const active = tags.active[zone.value];
  return rows.value.some(row => row.tag === active) ? active : rows.value[0]?.tag;
});
const adding = computed(() => !props.part && tags.adding);
const empty = computed(() => tags.query ? "tagManagerNoMatch" :
  props.part ? "tagManagerPartZoneEmpty" : "tagManagerGeneralZoneEmpty");
function conflicts(row: TagUsageRow) {
  return row.displayAmbiguous ? names.value.get(row.displayLabel || row.tag)?.filter(tag => tag !== row.tag) : [];
}
function chip(row: TagUsageRow) {
  return { chip: true, "part-chip": row.partOfSpeech, "highlight-tag": row.color === "red" };
}
function flags(row: TagUsageRow) {
  return { "is-unused": !row.entryCount, "is-highlighted": tags.highlighted.has(row.tag) };
}
function tab(tag: string) {
  return selected.value === tag ? undefined : -1;
}

function labelInput(event: Event, row: TagUsageRow) {
  if (event.currentTarget instanceof HTMLInputElement) labels.edit(row.tag, event.currentTarget.value);
}
function labelBlur(event: FocusEvent, row: TagUsageRow) {
  if (event.currentTarget instanceof HTMLInputElement) page.changeLabel(row, event.currentTarget);
}
function colorChange(event: Event, row: TagUsageRow) {
  if (event.currentTarget instanceof HTMLInputElement) page.color(row, event.currentTarget.checked);
}
function addBlur(event: FocusEvent) {
  if (event.currentTarget instanceof HTMLInputElement && !event.currentTarget.value.trim()) page.closeAdd();
}
</script>

<template>
  <section class="settings-section tag-zone" data-surface="content-shell" :data-tag-zone="zone">
    <div class="tag-zone-heading">
      <h3>{{ tr(part ? "tagManagerPartZone" : "tagManagerGeneralZone") }}</h3>
      <p class="field-help">{{ tr(part ? "tagManagerPartZoneHelp" : "tagManagerGeneralZoneHelp") }}</p>
    </div>
    <p v-if="!rows.length && !adding" class="tag-zone-empty">{{ tr(empty) }}</p>
    <ul class="tag-zone-list" :class="{ 'is-compact': tags.compact }">
      <template v-for="(row, index) in rows" :key="row.tag">
        <li v-if="tags.compact" class="tag-tile-item">
          <button class="tag-tile" :class="[chip(row), flags(row)]" type="button" :data-tag="row.tag"
            @keydown="page.rowKey($event, row)" @focusin="page.focusIn(row)" @contextmenu="page.menu($event, row)"
            @click="page.menu($event, row)" data-tag-control="more" :tabindex="row.tag === selected ? 0 : -1" :draggable="!tags.query || undefined"
            aria-haspopup="menu" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
            :aria-label="formatText('tagManagerMoreFor', { tag: row.tag })" data-app-tooltip="overflow" :data-app-tooltip-label="row.tag">
            <span class="chip-label" data-tooltip-overflow>{{ row.tag }}</span>
          </button>
        </li>
        <li v-else class="tag-row" :class="flags(row)" :aria-label="row.tag" :data-tag="row.tag" :tabindex="row.tag === selected ? 0 : -1"
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" @keydown="page.rowKey($event, row)"
          @focusin="page.focusIn(row)" @focusout="page.leaveRow($event, row.tag)" @contextmenu="page.menu($event, row)">
          <button class="ipa-rule-drag-handle tag-drag-handle" type="button" data-tag-control="handle"
            :aria-disabled="!!tags.query || undefined" :draggable="!tags.query || undefined" :tabindex="tab(row.tag)"
            data-app-tooltip="always" :aria-label="tr(tags.query ? 'tagManagerDragDisabled' : 'tagManagerDrag')">⋮⋮</button>
          <span class="tag-row-chip">
            <span :class="chip(row)" data-app-tooltip="overflow" :aria-label="row.tag">
              <span>{{ row.displayLabel || row.tag }}</span>
              <small v-if="row.displayLabel" class="tag-identity-raw">{{ row.tag }}</small>
            </span>
          </span>
          <input v-draft="labels.read(row.tag, row.displayLabel)" @focus="page.editLabel(row.tag, part, index)" @input="labelInput($event, row)"
            @blur="labelBlur($event, row)" @keydown="page.labelKey($event, row)" class="tag-label-input" type="text" data-tag-control="label"
            :placeholder="row.tag" :tabindex="tab(row.tag)" :aria-label="formatText('tagManagerLabelFor', { tag: row.tag })">
          <button class="secondary-button tag-count-button" type="button" data-control-tone="neutral" data-tag-control="count" @click="page.entries(row.tag)"
            :disabled="!row.entryCount" :tabindex="tab(row.tag)"
            :aria-label="formatText('tagManagerCountFor', { tag: row.tag, count: row.entryCount })">{{ row.entryCount }}</button>
          <label class="switch-label tag-color-switch">
            <input class="switch" type="checkbox" role="switch" data-tag-control="color" :checked="colors.read(row.tag, row.color === 'red')" @change="colorChange($event, row)" :tabindex="tab(row.tag)">
            <span>{{ tr("tagManagerRed") }}</span>
          </label>
          <button class="secondary-button icon-button tag-more-button" type="button" data-control-tone="neutral"
            data-tag-control="more" @click="page.menu($event, row)" aria-haspopup="menu" :tabindex="tab(row.tag)" data-app-tooltip="always"
            :aria-label="formatText('tagManagerMoreFor', { tag: row.tag })">⋯</button>
          <p v-if="row.displayAmbiguous" class="tag-row-note">
            <button v-for="other in conflicts(row)" :key="other" type="button" data-tag-control="conflict"
              :data-tag-target="other" @click="page.reveal(other)" :tabindex="tab(row.tag)">{{ formatText("tagManagerSameDisplay", { tag: other }) }}</button>
          </p>
        </li>
      </template>
      <li v-if="adding" class="tag-row tag-add-row">
        <input id="tagManagerAddInput" @input="page.addInput" @keydown="page.addKey" @blur="addBlur" type="text" data-tag-add :placeholder="tr('tagManagerAddPlaceholder')"
          :aria-label="tr('tagManagerAdd')" aria-describedby="tagManagerAddError">
        <p class="tag-row-note" id="tagManagerAddError" role="status">{{ tags.addError ? tr(tags.addError) : "" }}</p>
      </li>
    </ul>
  </section>
</template>
