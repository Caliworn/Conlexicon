<script setup lang="ts">
import type { DisplayTable } from "./morphology.ts";
import MorphologyGrid from "./MorphologyGrid.vue";
defineProps<{ tables: DisplayTable[] }>();
</script>
<template>
  <div class="morphology-display-table-grid">
    <section v-for="table of tables" :key="table.id" class="morphology-display-table">
      <h5 v-if="table.title">{{ table.title }}</h5>
      <p v-if="table.notes" class="morphology-display-note">{{ table.notes }}</p>
      <MorphologyGrid :grid="table.grid" />
    </section>
  </div>
</template>
