<script setup lang="ts">
import { useWorkbench } from "./application.ts";
defineProps<{ message: string; query?: string }>();
const emit = defineEmits<{ retry: [] }>();
const { local } = useWorkbench();
</script>

<template>
  <div class="empty-state">
    <strong>{{ message }}</strong><span>{{ local("请稍后重试。", "Try again shortly.") }}</span>
    <button type="button" class="secondary-button" data-control-tone="neutral" :data-quality-retry="query ? undefined : ''"
      :data-analysis-retry="query" @click="emit('retry')">{{ local("重试", "Retry") }}</button>
  </div>
</template>
