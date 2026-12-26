<script setup lang="ts">
import { useWorkbench } from "./application.ts";
defineProps<{ tags: string[] }>();
const emit = defineEmits<{ open: [tags: string[]] }>();
const { tr } = useWorkbench();
</script>

<template>
  <button type="button" :data-tag-manager-tags="JSON.stringify(tags)" data-app-tooltip="always"
    :aria-label="tr('tagManagerViewInManager')" @click.stop="emit('open', tags)">
    <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4Z"></path>
      <circle cx="7.5" cy="7.5" r="1"></circle>
    </svg>
  </button>
</template>
