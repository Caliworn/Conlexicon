<script setup lang="ts">
import { vHint } from "./tooltips.ts";
import { useWorkbench } from "./application.ts";
defineProps<{ readonly?: boolean }>();
const { actions, views: { editor } } = useWorkbench();
</script>
<template>
  <div class="derived-list">
    <component v-for="row in editor.derived" :key="row.id" :is="readonly ? 'div' : 'button'"
      class="derived-link" :class="{ 'derived-readonly': readonly }" :type="readonly ? undefined : 'button'"
      :tabindex="readonly ? 0 : undefined" data-app-tooltip="always" data-app-tooltip-wrap="true"
      data-app-tooltip-variant="rich" :data-app-tooltip-label="row.label" v-hint="row.tooltip"
      @click="!readonly && actions.switchToEntry(row.id)">
      <strong>{{ row.lemma }}</strong>
      <span v-if="row.detail">{{ row.detail }}</span>
    </component>
  </div>
</template>
