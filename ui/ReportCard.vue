<script setup lang="ts">
import { useWorkbench } from "./application.ts";

defineProps<{ title: string; destination?: string; subpage?: string }>();
const emit = defineEmits<{ go: [destination: string, subpage?: string] }>();
const { local } = useWorkbench();
</script>

<template>
  <article class="analysis-card" data-surface="content-shell">
    <header class="analysis-card-header">
      <h3>{{ title }}</h3>
      <button v-if="destination" type="button" class="analysis-card-navigation" data-control-tone="neutral"
        :data-analysis-destination-page="destination" :data-analysis-destination-subpage="subpage" @click="emit('go', destination, subpage)">
        <span>{{ local("详情", "Details") }}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>
      </button>
      <slot name="actions" />
    </header>
    <slot />
  </article>
</template>
