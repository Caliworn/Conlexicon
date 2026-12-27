<script setup lang="ts">
import { isCompositionKey } from "../app/core/dom.ts";
import { computed } from "vue";
import { useWorkbench } from "./application.ts";
import { useToolbarPanel } from "./toolbar-panel.ts";
import type { EntryQuerySort } from "../lib/entry-query-model.mts";

const { views: { toolbar }, screen, tr } = useWorkbench();
const popup = useToolbarPanel(toolbar, "sort");
const { expanded, navigate } = popup;

const keys = [
  { key: "lemma", label: "sortKeyLemma", short: "sortKeyLemma" },
  { key: "updated", label: "sortKeyUpdated", short: "sortKeyUpdatedShort" },
  { key: "created", label: "sortKeyCreated", short: "sortKeyCreated" },
] as const;
const alphabetical = [
  ["Asc", "sortAToZ", "sortAToZ"],
  ["Desc", "sortZToA", "sortZToA"],
] as const;
const chronological = [
  ["Desc", "sortNewestFirst", "sortNewestFirstShort"],
  ["Asc", "sortOldestFirst", "sortOldestFirstShort"],
] as const;

const sort = computed(() => {
  const value = toolbar.selection.sort;
  const key = keys.find(row => value.startsWith(row.key))!;
  const order = key.key === "lemma" ? alphabetical : chronological;
  const [direction, label, short] = order.find(([suffix]) => value.endsWith(suffix))!;
  return {
    key: key.key,
    full: tr("entrySortLabel") + ": " + tr(key.label) + " · " + tr(label),
    short: tr(key.short) + " · " + tr(short),
    keys: keys.map(row => {
      // Moving between dates preserves order. Otherwise use the new key's default.
      const suffix = row.key === "lemma" ? key.key === "lemma" ? direction : "Asc"
        : key.key === "lemma" ? "Desc" : direction;
      return { ...row, value: `${row.key}${suffix}` as const };
    }),
    orders: order.map(([suffix, title]) => ({
      value: `${key.key}${suffix}` as const, label: title, selected: suffix === direction,
    })),
  };
});
function choose(value: EntryQuerySort) {
  popup.dismiss();
  toolbar.sort(value);
}
function handleKey(event: KeyboardEvent) {
  if (isCompositionKey(event) || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  toolbar.open("sort", event.key === "ArrowUp");
}
</script>

<template>
  <div class="entry-sort-control" id="entrySortControl">
    <button class="secondary-button entry-sort-button" id="entrySortButton" data-control-tone="neutral" type="button"
      aria-haspopup="menu" aria-controls="entrySortMenu" :aria-expanded="expanded" :disabled="!screen.hasDictionary"
      :aria-label="sort.full" :data-app-tooltip="expanded ? 'open' : 'always'" :ref="popup.button"
      @click="toolbar.toggle('sort')" @keydown="handleKey">
      <svg class="nav-icon entry-sort-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/></svg>
      <span class="entry-sort-label">{{ sort.short }}</span>
      <svg class="nav-icon entry-sort-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>
    </button>
  </div>
  <Teleport to="body">
    <div class="entry-search-config-menu entry-sort-menu entry-workspace-menu" id="entrySortMenu" role="menu"
      :aria-label="tr('entrySortLabel')" :hidden="!expanded" :ref="popup.panel" @keydown="navigate">
      <div class="entry-sort-group" role="group" aria-labelledby="entrySortKeyLabel">
        <div class="entry-sort-group-label" id="entrySortKeyLabel">{{ tr('sortGroupKey') }}</div>
        <button v-for="row in sort.keys" :key="row.key" type="button" class="entry-sort-option" role="menuitemradio"
          :aria-checked="row.key === sort.key" tabindex="-1" :data-sort-value="row.value" @click="choose(row.value)">
          <span class="entry-sort-check" aria-hidden="true"></span>
          <svg class="nav-icon entry-sort-key-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path v-if="row.key === 'lemma'" d="M3 18 7.5 6 12 18M4.7 14h5.6M15 15a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M20 12v6"/>
            <path v-else-if="row.key === 'updated'" d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>
            <template v-else><circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/></template>
          </svg>
          <span class="entry-sort-option-label">{{ tr(row.label) }}</span>
        </button>
      </div>
      <div class="entry-sort-group" role="group" aria-labelledby="entrySortOrderLabel">
        <div class="entry-sort-group-label" id="entrySortOrderLabel">{{ tr('sortGroupOrder') }}</div>
        <button v-for="row in sort.orders" :key="row.value" type="button" class="entry-sort-option" role="menuitemradio"
          :aria-checked="row.selected" tabindex="-1" :data-sort-value="row.value" @click="choose(row.value)">
          <span class="entry-sort-check" aria-hidden="true"></span>
          <span class="entry-sort-option-label">{{ tr(row.label) }}</span>
        </button>
      </div>
    </div>
  </Teleport>
</template>
