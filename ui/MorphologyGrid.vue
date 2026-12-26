<script setup lang="ts">
import type { ReadGrid } from "./morphology.ts";
import { useWorkbench } from "./application.ts";
defineProps<{ grid: ReadGrid }>();
const { screen } = useWorkbench();
</script>
<template>
  <div class="morphology-table-scroll" tabindex="0" role="group" :aria-label="grid.caption">
    <table :class="grid.merged ? 'visually-hidden' : 'morphology-table'">
      <caption v-if="grid.caption" class="visually-hidden">{{ grid.caption }}</caption>
      <thead><tr><td class="morphology-corner"></td><th v-for="col in grid.columns" :key="col.id" scope="col">{{ col.label }}</th></tr></thead>
      <tbody>
        <tr v-for="row in grid.rows" :key="row.id">
          <th scope="row">{{ row.label }}</th>
          <td v-for="cell in row.cells" :key="cell.id" :class="cell.classes">
            <template v-if="cell.kind === 'absent'">
              <span aria-hidden="true">—</span><span class="visually-hidden">{{ screen.language === "zh" ? "不存在" : "Absent" }}</span>
            </template>
            <template v-else>{{ cell.value }}</template>
            <span v-if="cell.overridden" class="visually-hidden">{{ screen.language === "zh" ? " 已覆写" : " Overridden" }}</span>
          </td>
        </tr>
      </tbody>
    </table>
    <table v-if="grid.merged" class="morphology-table" aria-hidden="true">
      <thead><tr><td class="morphology-corner"></td><th v-for="col in grid.columns" :key="col.id">{{ col.label }}</th></tr></thead>
      <tbody>
        <tr v-for="row in grid.rows" :key="row.id">
          <th>{{ row.label }}</th>
          <template v-for="cell in row.cells" :key="cell.id">
            <td v-if="!cell.covered" :rowspan="cell.rowSpan" :colspan="cell.colSpan" :class="cell.mergedClasses">{{ cell.visual }}</td>
          </template>
        </tr>
      </tbody>
    </table>
  </div>
</template>
