<script setup lang="ts">
import { activateOnKey } from "../app/core/dom.ts";
import type { ChartCard } from "../app/components/report-view.ts";
import { useWorkbench } from "./application.ts";

defineProps<{ rows: NonNullable<ChartCard["before"]> }>();
const { actions: { analysis } } = useWorkbench();
</script>

<template>
  <dl class="analysis-fact-list">
    <div v-for="row in rows" :key="row.label" :data-active-filter-id="row.action ? row.label : undefined"
      :role="row.action ? 'button' : undefined" :tabindex="row.action ? 0 : undefined"
      @click="analysis.run(row.action)" @keydown="row.action && activateOnKey($event, () => analysis.run(row.action))">
      <dt>{{ row.label }}</dt>
      <dd>{{ row.count }}</dd>
    </div>
  </dl>
</template>
