<script setup lang="ts">
import { useWorkbench } from "./application.ts";
defineProps<{ count: number; corpus: boolean }>();
const { local } = useWorkbench();
</script>
<template>
  <span>{{ count }}<span class="visually-hidden">{{ corpus
    ? local(" 条语料", count === 1 ? " corpus item" : " corpus items")
    : local(" 个词条", count === 1 ? " entry" : " entries") }}</span></span>
</template>
