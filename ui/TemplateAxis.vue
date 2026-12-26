<script setup lang="ts">
import type { MorphologyAxisItem } from "../lib/morphology-model.mts";
import type { MorphologyAxis } from "../lib/morphology-draft-model.mts";
import { useWorkbench } from "./application.ts";
import { inputValue, vDraft } from "./native.ts";

defineProps<{ item: MorphologyAxisItem; index: number; axis: MorphologyAxis; inherited: boolean }>();
const { actions: { template: commands }, local } = useWorkbench();
</script>

<template>
  <th :scope="axis === 'rows' ? 'row' : 'col'" class="morphology-axis-header" :data-axis="axis" :data-item-id="item.id">
    <div class="morphology-axis-head">
      <span v-if="inherited" class="morphology-axis-text">{{ item.label || index + 1 }}</span>
      <template v-else>
        <button class="morphology-drag-handle morphology-axis-handle" type="button" draggable="true" tabindex="-1" data-mtp-drag="axis" aria-hidden="true">⋮⋮</button>
        <input v-draft="item.label" class="morphology-axis-input" data-mtp-axis-label @input="commands.edits.axis(axis, item.id, inputValue($event))" :data-mtp-focus="`axis:${axis}:${item.id}`" :placeholder="String(index + 1)"
          :aria-label="axis === 'rows' ? local(`第 ${index + 1} 行标签`, `Row ${index + 1} label`) : local(`第 ${index + 1} 列标签`, `Column ${index + 1} label`)"
          :aria-keyshortcuts="axis === 'rows' ? 'Alt+ArrowUp Alt+ArrowDown Shift+F10' : 'Alt+ArrowLeft Alt+ArrowRight Shift+F10'">
      </template>
      <button class="morphology-cell-menu-button" :class="{ 'is-focusable': inherited }" type="button" :tabindex="inherited ? undefined : -1"
        @click="commands.contextmenu($event)" :data-mtp-focus="inherited ? `axis:${axis}:${item.id}` : undefined" aria-haspopup="menu"
        :aria-label="(item.label || index + 1) + local(' 操作', ' actions')">⋯</button>
    </div>
  </th>
</template>
