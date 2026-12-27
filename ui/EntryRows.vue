<script setup lang="ts">
import { useWorkbench } from "./application.ts";
import EntryCard from "./EntryCard.vue";
import RootEntryGroup from "./RootEntryGroup.vue";
import VirtualWindow from "./VirtualWindow.vue";

const { actions, local, views: { entries, toolbar, appearance: { vGlass } } } = useWorkbench();
</script>
<template>
  <VirtualWindow :view="entries.view">
    <template #recovery>
      <button v-if="toolbar.control.status === 'error'" v-glass type="button" class="secondary-button" data-control-tone="neutral" @click="actions.retryList">
        {{ local("重新读取列表", "Retry list") }}
      </button>
    </template>
    <template #default="{ row }">
      <EntryCard v-if="row.kind === 'entry'" :card="row.card" />
      <RootEntryGroup v-else-if="row.kind === 'root'" :row="row" />
      <div v-else-if="row.kind === 'derived'" class="root-derived-list virtual-root-derived-row"
        :class="{ 'is-first': row.first, 'is-last': row.last }" :data-root-id="row.rootId">
        <EntryCard :card="row.card" :root-id="row.rootId" derived />
      </div>
      <div v-else :class="row.kind === 'derived-placeholder' ? 'entry-list-truncation-notice root-derived-placeholder' : 'query-window-placeholder'"
        :style="{ height: row.height + 'px' }" role="status">{{ row.status }}</div>
    </template>
  </VirtualWindow>
</template>
