<script setup lang="ts">
import { computed } from "vue";
import type { EntryDetail, EntrySummary } from "../lib/api-contract.mts";
import { useWorkbench } from "./application.ts";

const props = defineProps<{ entry: EntryDetail | EntrySummary }>();
const { views: { quick } } = useWorkbench();
const summary = computed(() => quick.present(props.entry));
</script>
<template>
  <button class="quick-entry-recent-item" type="button" :data-quick-entry-open="entry.id" @click="quick.visit(entry.id)">
    <span class="quick-entry-recent-line">
      <strong>{{ entry.lemma }}</strong>
      <small v-if="summary.parts">{{ summary.parts }}</small>
    </span>
    <span v-if="summary.meanings.length" class="quick-entry-recent-meaning">
      <template v-for="(row, index) in summary.meanings" :key="row.number">{{ index ? "  " : "" }}{{ row.number ? row.number + ". " : "" }}<span
        v-if="row.parts" class="definition-summary-parts">{{ row.parts }}</span>{{ row.parts ? " " : "" }}{{ row.meaning }}</template>
    </span>
  </button>
</template>
