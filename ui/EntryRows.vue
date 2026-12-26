<script setup lang="ts">
import type { ObjectDirective } from "vue";
import { useWorkbench } from "./application.ts";
import EntryCard from "./EntryCard.vue";
import VirtualWindow from "./VirtualWindow.vue";

const { actions, local, views: { entries, toolbar } } = useWorkbench();
const vGlass: ObjectDirective<HTMLButtonElement> = {
  mounted: button => actions.registerSurface(button),
  beforeUnmount: button => actions.unregisterSurface(button),
};
</script>
<template>
  <VirtualWindow :view="entries.view">
    <template #recovery>
      <button v-if="toolbar.control.status === 'error'" type="button" class="secondary-button" data-control-tone="neutral" @click="actions.retryList">
        {{ local("重新读取列表", "Retry list") }}
      </button>
    </template>
    <template #default="{ row }">
      <EntryCard v-if="row.kind === 'entry'" :card="row.card" />
      <article v-else-if="row.kind === 'root'" class="root-entry-group" :class="{ expanded: row.expanded }" :data-root-id="row.group.root.id">
        <EntryCard :card="row.card" :root-id="row.group.root.id" />
        <button v-if="row.group.derivedCount" v-glass type="button" class="content-disclosure-button root-toggle-button"
          :class="{ expanded: row.expanded }" :disabled="row.disabled" data-control-tone="neutral" data-control-disclosure
          data-app-tooltip="always" :aria-label="row.label" :aria-expanded="row.expanded" @click.stop="actions.toggleRoot(row.group)">
          <svg class="content-disclosure-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
          <span class="root-toggle-count">{{ row.count }}</span>
        </button>
      </article>
      <div v-else-if="row.kind === 'derived'" class="root-derived-list virtual-root-derived-row"
        :class="{ 'is-first': row.first, 'is-last': row.last }" :data-root-id="row.rootId">
        <EntryCard :card="row.card" :root-id="row.rootId" derived />
      </div>
      <div v-else :class="row.kind === 'derived-placeholder' ? 'entry-list-truncation-notice root-derived-placeholder' : 'query-window-placeholder'"
        :style="{ height: row.height + 'px' }" role="status">{{ row.status }}</div>
    </template>
  </VirtualWindow>
</template>
