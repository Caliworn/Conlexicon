<script setup lang="ts">
import type { ObjectDirective } from "vue";
import type { RootCard } from "./list-rows.ts";
import { useWorkbench } from "./application.ts";
import EntryCard from "./EntryCard.vue";

defineProps<{ row: RootCard }>();
const { actions } = useWorkbench();
const vGlass: ObjectDirective<HTMLButtonElement> = {
  mounted: button => actions.registerSurface(button),
  beforeUnmount: button => actions.unregisterSurface(button),
};
</script>

<template>
  <article class="root-entry-group" :class="{ expanded: row.expanded }" :data-root-id="row.group.root.id">
    <EntryCard :card="row.card" :root-id="row.group.root.id" />
    <button v-if="row.group.derivedCount" v-glass type="button" class="content-disclosure-button root-toggle-button"
      :class="{ expanded: row.expanded }" :disabled="row.disabled" data-control-tone="neutral" data-control-disclosure
      data-app-tooltip="always" :aria-label="row.label" :aria-expanded="row.expanded" @click.stop="actions.toggleRoot(row.group)">
      <svg class="content-disclosure-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
      <span class="root-toggle-count">{{ row.count }}</span>
    </button>
  </article>
</template>
