<script setup lang="ts">
import { useWorkbench } from "./application.ts";
import type { DetailTag } from "./editor.ts";

defineProps<{ tags: DetailTag[] }>();
const { actions } = useWorkbench();
</script>
<template>
  <span v-for="(tag, index) in tags" :key="tag.value"
    :class="[tag.part ? 'part-badge-item' : 'outline-chip', {
      'tag-state': tag.state, 'tag-state-source': tag.state === 'definition',
      'tag-state-problem': tag.state && tag.state !== 'definition', 'highlight-tag': tag.red,
    }]" :data-entry-tag-index="index" :data-entry-tag-value="tag.value" :aria-label="tag.aria"
    :data-app-tooltip="tag.hint ? 'always' : undefined" :data-app-tooltip-label="tag.hint || undefined"
    @click.stop.prevent="actions.editor.filterTag(tag.value)">
    <!-- Search highlighting splits escaped text and adds only match marks. -->
    <span v-if="tag.highlighted" v-html="tag.highlighted"></span><span v-else>{{ tag.label }}</span><small
      v-if="tag.raw" class="tag-identity-raw">{{ tag.raw }}</small>
  </span>
</template>
