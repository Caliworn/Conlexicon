<script setup lang="ts">
import { useWorkbench } from "./application.ts";
import VirtualWindow from "./VirtualWindow.vue";
import CorpusListRow from "./CorpusListRow.vue";

const { views: { corpusRows } } = useWorkbench();
</script>
<template>
  <VirtualWindow :view="corpusRows.view">
    <template #empty="{ title }"><p class="corpus-empty-list">{{ title }}</p></template>
    <template #default="{ row }">
      <CorpusListRow :row="row" />
    </template>
  </VirtualWindow>
</template>
