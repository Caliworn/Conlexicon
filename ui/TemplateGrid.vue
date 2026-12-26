<script setup lang="ts">
import { useWorkbench } from "./application.ts";
import { inputValue, vDraft } from "./native.ts";
import type { GridEditor } from "./templates.ts";
import type { DraftSlot } from "../lib/morphology-draft-model.mts";
import TemplateAxis from "./TemplateAxis.vue";
import TemplateTableList from "./TemplateTableList.vue";
import MorphologyGrid from "./MorphologyGrid.vue";

defineProps<{ grid: GridEditor; groups: DraftSlot[] }>();
const { actions: { template: commands }, local, views: { measurements: { vEdgeFade } } } = useWorkbench();
</script>

<template>
  <div class="morphology-tables">
    <div class="morphology-table-list-slot">
      <nav class="morphology-table-list" v-edge-fade data-edge-fade :aria-label="local('表格列表', 'Tables')">
        <ul class="page-side-list">
          <template v-for="group of groups" :key="group.id">
            <li v-if="group.tables.length > 1" class="page-side-list-group">
              <span>{{ group.name || local('未命名槽位', 'Untitled slot') }}</span>
              <ul><TemplateTableList :items="group.tables" :selected="grid.table.id" /></ul>
            </li>
            <TemplateTableList v-else :items="group.tables" :selected="grid.table.id" />
          </template>
        </ul>
      </nav>
    </div>
    <section class="morphology-table-editor" :data-table-id="grid.table.id">
      <input :key="grid.table.id" v-draft="grid.table.title" class="morphology-table-title-input" @input="commands.edits.property('title', inputValue($event))" data-mtp-focus="table-title"
        :placeholder="local('未命名表格', 'Untitled table')" :aria-label="local('标题', 'Title')">
      <div class="morphology-table-summary">
        <div class="morphology-rule-chips">
          <template v-for="(rule, index) of grid.rules" :key="rule.index">
            <span v-if="index" class="morphology-rule-or">{{ local('或', 'or') }}</span>
            <span class="morphology-rule-chip">{{ rule.label }}</span>
          </template>
          <span v-if="!grid.rules.length" class="muted-text">{{ local('没有匹配规则', 'No match rules') }}</span>
        </div>
        <span class="muted-text">{{ local('槽位', 'Slot') }}：{{ grid.slotName }}</span>
        <span v-if="grid.parent" class="muted-text">{{ local('继承自', 'Inherits from') }} “{{ grid.parent }}”</span>
        <button class="text-link-button" type="button" @click="commands.editStructure()">{{ local('在结构中编辑', 'Edit in structure') }}</button>
        <p v-if="grid.parent" class="field-help morphology-shape-note">
          {{ grid.shapeNote }}
          <button class="text-link-button" type="button" @click="commands.select(grid.shape.id)">{{ local('编辑行列', 'Edit rows and columns') }}</button>
        </p>
      </div>
      <div class="morphology-pick-banner" role="status" :hidden="!grid.banner">{{ grid.banner }}</div>
      <div class="morphology-grid-scroll" :class="{ 'is-picking': grid.banner }" @click.capture="commands.selectReference" tabindex="-1">
        <table :key="grid.table.id" class="morphology-grid">
          <thead>
            <tr>
              <td class="morphology-corner"></td>
              <TemplateAxis v-for="(item, index) of grid.shape.columns" :key="item.id" :item="item" :index="index" axis="columns" :inherited="!!grid.parent" />
              <td v-if="!grid.parent" class="morphology-add-column-cell">
                <button class="secondary-button" type="button" data-control-tone="neutral" @click="commands.edits.append('columns')" :aria-label="local('在末尾添加列', 'Add a column at the end')">{{ local('＋ 列', '+ Column') }}</button>
              </td>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) of grid.rows" :key="row.item.id">
              <TemplateAxis :item="row.item" :index="index" axis="rows" :inherited="!!grid.parent" />
              <td v-for="cell of row.cells" :key="cell.columnId" class="morphology-grid-cell" :data-row-id="cell.rowId" :data-column-id="cell.columnId"
                :data-cell-state="cell.state" :class="{ 'is-invalid': cell.error, 'is-pick-target': cell.target, 'is-pick-source': cell.source }">
                <div class="morphology-cell-box">
                  <button v-if="cell.state === 'refer' || cell.state === 'absent'" class="morphology-cell-state" type="button" @click="commands.contextmenu($event)"
                    :data-mtp-focus="`cell:${cell.rowId}:${cell.columnId}`" aria-haspopup="menu" aria-keyshortcuts="Shift+F10" :aria-label="cell.label">{{ cell.text }}</button>
                  <input v-else v-draft="cell.text" class="morphology-rule-input" @input="commands.edits.cell(cell.rowId, cell.columnId, inputValue($event))" :data-mtp-focus="`cell:${cell.rowId}:${cell.columnId}`"
                    :aria-label="cell.label" :aria-invalid="!!cell.error" aria-keyshortcuts="Shift+F10" spellcheck="false" :placeholder="cell.placeholder">
                  <button class="morphology-cell-menu-button" type="button" tabindex="-1" @click="commands.contextmenu($event)" aria-haspopup="menu" :aria-label="cell.label + local(' 操作', ' actions')">⋯</button>
                </div>
                <small class="morphology-cell-note">{{ cell.error }}</small>
              </td>
              <td v-if="!grid.parent" class="morphology-add-column-cell"></td>
            </tr>
          </tbody>
        </table>
      </div>
      <button v-if="!grid.parent" class="secondary-button morphology-add-row" type="button" data-control-tone="neutral" @click="commands.edits.append('rows')">{{ local('＋ 行', '+ Row') }}</button>
      <section class="morphology-form-trial">
        <label>
          <span>{{ local('词形试算', 'Word-form trial') }}</span>
          <input v-draft="grid.lemma" @input="commands.trial.lemma(inputValue($event))" data-mtp-focus="form-trial" :placeholder="local('输入示例词形', 'Type a sample lemma')">
        </label>
        <div>
          <p v-if="grid.trial.error" class="is-error">{{ grid.trial.error }}</p>
          <MorphologyGrid v-else-if="grid.trial.grid" :grid="grid.trial.grid" />
        </div>
      </section>
    </section>
  </div>
</template>
