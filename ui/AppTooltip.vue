<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import { useWorkbench } from "./application.ts";

const { tr, views: { tooltips } } = useWorkbench();
const display = tooltips.active;
const host = ref<HTMLElement>();
let dispose: (() => void) | undefined;
onMounted(() => { if (host.value) dispose = tooltips.mount(host.value); });
onBeforeUnmount(() => dispose?.());
</script>

<template>
  <div ref="host" class="app-tooltip" id="appTooltip" role="tooltip" :hidden="!display" :class="{
    wrap: display?.wrap, 'rich-tooltip': display?.content?.kind === 'entry',
    'chip-list-tooltip': display?.content?.kind === 'chips', 'tag-info-tooltip': display?.content?.kind === 'tag',
  }">
    <div v-if="display?.content?.kind === 'entry'" class="network-tooltip-content">
      <b>{{ display.content.lemma }}</b>
      <span v-if="display.content.pronunciation">{{ display.content.pronunciation }}</span>
      <span v-if="display.content.parts">{{ display.content.parts }}</span>
      <div v-if="display.content.meanings.length" class="network-definition-list">
        <p v-for="row in display.content.meanings" :key="row.number">{{ row.number ? row.number + '. ' : '' }}<span
          v-if="row.parts" class="definition-summary-parts">{{ row.parts }}</span>{{ row.parts ? ' ' : '' }}{{ row.meaning }}</p>
      </div>
    </div>
    <span v-else-if="display?.content?.kind === 'chips'" class="app-tooltip-chip-list">
      <span v-for="item in display.content.chips" :key="item.rawLabel || item.label" :class="item.classes">
        <span>{{ item.label }}</span><small v-if="item.rawLabel" class="tag-identity-raw">{{ item.rawLabel }}</small>
      </span>
    </span>
    <span v-else-if="display?.content?.kind === 'tag'" class="app-tooltip-tag-info">
      <span class="tag-tooltip-row">
        <span class="tag-tooltip-label">{{ tr("tagTooltipRawTag") }}</span>
        <span :class="display.content.classes">{{ display.content.raw }}</span>
      </span>
      <span v-if="display.content.replacement !== display.content.raw" class="tag-tooltip-row">
        <span class="tag-tooltip-label">{{ tr("tagTooltipDisplayReplacement") }}</span>
        <span :class="display.content.classes">{{ display.content.replacement }}</span>
      </span>
    </span>
    <template v-else>{{ display?.label }}</template>
  </div>
</template>
