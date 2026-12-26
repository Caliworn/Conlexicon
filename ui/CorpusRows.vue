<script setup lang="ts">
import { useWorkbench } from "./application.ts";
import VirtualWindow from "./VirtualWindow.vue";
const { tr, actions: { corpus }, views: { corpusRows } } = useWorkbench();
</script>
<template>
  <VirtualWindow :view="corpusRows.view">
    <template #empty="{ title }"><p class="corpus-empty-list">{{ title }}</p></template>
    <template #default="{ row }">
      <div v-if="row.kind === 'group'" class="corpus-group-header" :data-corpus-group-row="row.name" @contextmenu.prevent="corpus.groupMenu(row.name, $event)">
        <button class="corpus-group-toggle" type="button" :data-corpus-group="row.name" :aria-expanded="!row.collapsed" @click="corpus.toggle(row.name)">
          <svg class="nav-icon corpus-group-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
          <span class="corpus-group-name">{{ row.label }}</span>
          <span class="corpus-group-count">{{ row.count }}</span>
        </button>
        <button class="corpus-group-menu-button" type="button" :data-corpus-group-menu="row.name" aria-haspopup="menu" :aria-label="row.menu" @click="corpus.groupMenu(row.name, $event)">⋯</button>
      </div>
      <div v-else-if="row.kind === 'placeholder'" class="corpus-item-card is-placeholder" aria-hidden="true"></div>
      <button v-else type="button" class="corpus-item-card" :class="{ selected: row.selected, dragging: row.dragging }"
        @click="corpus.select(row.id)" @contextmenu.prevent="corpus.itemMenu(row.id, $event)"
        @keydown="corpus.moveKey(row.id, $event)" :data-corpus-item-id="row.id" :aria-current="row.selected" :draggable="row.draggable || undefined"
        :aria-keyshortcuts="row.draggable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined">
        <span class="corpus-item-label">{{ row.label }}</span>
        <svg v-if="row.issue" class="nav-icon corpus-item-issue" viewBox="0 0 24 24" role="img" :aria-label="tr('corpusItemHasIssue')">
          <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"></path>
        </svg>
        <span v-if="row.links" class="corpus-item-link-count" role="img" :aria-label="row.linkLabel"><svg class="nav-icon"
          viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>{{ row.links }}</span>
      </button>
    </template>
  </VirtualWindow>
</template>
