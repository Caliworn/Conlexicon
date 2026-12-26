<script setup lang="ts">
import { MarkedText } from "./highlights.ts";
import type { Card } from "./list-rows.ts";
defineProps<{ items: Card["meanings"] }>();
</script>
<template>
  <template v-for="(item, i) of items">{{ i ? "  " : "" }}{{ item.number ? item.number + ". " : "" }}<span
    v-if="item.parts" class="definition-summary-parts">{{ item.parts }}</span>{{ item.parts ? " " : "" }}<MarkedText :value="item.text" /></template>
</template>
