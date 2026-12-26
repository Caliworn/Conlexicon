<script setup lang="ts" generic="T">
import type { VisibleWindow } from "./virtual.ts";
defineProps<{ view: VisibleWindow<T> }>();
defineSlots<{
  default(props: { row: T }): unknown;
  recovery?(): unknown;
  empty?(props: { title: string; body?: string }): unknown;
}>();
</script>
<template>
  <template v-if="view.empty">
    <slot name="empty" v-bind="view.empty">
      <div class="empty-state">
        <strong>{{ view.empty.title }}</strong>
        <span v-if="view.empty.body">{{ view.empty.body }}</span>
        <slot name="recovery" />
      </div>
    </slot>
  </template>
  <template v-else>
    <div class="virtual-list-spacer" :style="{ height: view.before + 'px' }"></div>
    <!-- Rows with static SVGs need their own component instance. A cached
         subtree in the caller's slot can outlive a removed row and keep
         its detached DOM, data and event handlers in memory. -->
    <div v-for="item in view.rows" :key="item.key" class="virtual-list-row" :data-virtual-key="item.key"
      :data-virtual-size-key="item.sizeCacheKey || undefined">
      <slot :row="item.value" />
    </div>
    <div class="virtual-list-spacer" :style="{ height: view.after + 'px' }"></div>
  </template>
</template>
