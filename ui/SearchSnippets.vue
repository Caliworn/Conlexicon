<script setup lang="ts">
import { MarkedText } from "./highlights.ts";
import type { Snippet } from "./list-rows.ts";
defineProps<{ items: Snippet[] }>();
</script>
<template>
  <div v-if="items.length" class="search-snippets">
    <span v-for="item of items" class="search-snippet"><b>{{ item.label }}</b> <MarkedText :value="item.text" /></span>
  </div>
</template>
