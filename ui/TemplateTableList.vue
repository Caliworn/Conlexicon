<script setup lang="ts">
import type { DraftTable } from "../lib/morphology-draft-model.mts";
import { useWorkbench } from "./application.ts";

defineProps<{ items: DraftTable[]; selected: string }>();
const { actions: { template: commands }, local } = useWorkbench();
</script>

<template>
  <li v-for="item of items" :key="item.id">
    <button type="button" class="page-side-list-item" :class="{ active: item.id === selected }"
      @click="commands.select(item.id)" :aria-current="item.id === selected">
      <template v-if="item.title">{{ item.title }}</template>
      <span v-else class="morphology-untitled">{{ local('未命名表格', 'Untitled table') }}</span>
    </button>
  </li>
</template>
