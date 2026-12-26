<script setup lang="ts">
import type { Structure } from "./templates.ts";
import { useWorkbench } from "./application.ts";
import { inputValue, vDraft } from "./native.ts";

defineProps<{ selected: Structure["selected"] }>();
const { actions: { template: commands }, local, tr, views: { tables: { saving } } } = useWorkbench();
</script>

<template>
  <section class="morphology-structure-properties" data-mtp-pane="properties"
    aria-labelledby="morphologyPropertiesHeading" :inert="saving">
    <div class="morphology-pane-heading">
      <h3 id="morphologyPropertiesHeading">{{ local('表格属性', 'Table properties') }}</h3>
      <button class="secondary-button morphology-drawer-close" type="button" data-control-tone="neutral" @click="commands.close()" data-mtp-focus="close:morphologyPropertiesHeading">{{ tr('close') }}</button>
    </div>
    <template v-if="selected" :key="selected.table.id">
      <label>
        <span>{{ local('标题', 'Title') }}</span>
        <input v-draft="selected.table.title" @input="commands.edits.property('title', inputValue($event))" data-mtp-focus="prop-title" :placeholder="local('未命名表格', 'Untitled table')">
      </label>
      <label>
        <span>{{ local('备注', 'Notes') }}</span>
        <textarea v-draft="selected.table.notes" rows="2" @input="commands.edits.property('notes', inputValue($event))" data-mtp-focus="prop-notes"></textarea>
      </label>
      <div class="morphology-properties-parent">
        <template v-if="selected.parent">
          <span>{{ local('继承自', 'Inherits from') }}</span>
          <button class="text-link-button" type="button" @click="commands.select(selected.parent.id)">
            <template v-if="selected.parent.title">{{ selected.parent.title }}</template>
            <span v-else class="morphology-untitled">{{ local('未命名表格', 'Untitled table') }}</span>
          </button>
        </template>
        <span v-else class="muted-text">{{ local('独立表格（自带行列）', 'Root table with its own rows and columns') }}</span>
        <span v-if="selected.children" class="muted-text">{{ local(`${selected.children} 张子表继承此表`, `${selected.children} child tables inherit from it`) }}</span>
      </div>
      <fieldset class="morphology-rule-editor">
        <legend>{{ local('匹配规则', 'Match rules') }}</legend>
        <template v-for="(rule, index) of selected.rules" :key="rule.key">
          <p v-if="index" class="morphology-rule-or-line">{{ local('或', 'or') }}</p>
          <div class="morphology-rule-row" :class="{ 'is-invalid': rule.error }">
            <label>
              <span>{{ local('同时包含', 'Has all of') }}</span>
              <input v-draft="rule.all" @input="commands.edits.rule(index, 'allText', inputValue($event))" :data-mtp-focus="`rule:${index}:all`" :aria-invalid="rule.error">
            </label>
            <label>
              <span>{{ local('排除', 'Except') }}</span>
              <input v-draft="rule.none" @input="commands.edits.rule(index, 'noneText', inputValue($event))" :data-mtp-focus="`rule:${index}:none`" :aria-invalid="rule.error">
            </label>
            <button v-if="selected.rules.length > 1" class="secondary-button morphology-rule-remove" type="button" data-control-tone="neutral"
              @click="commands.edits.removeRule(index)" :aria-label="local(`删除第 ${index + 1} 行规则`, `Remove rule row ${index + 1}`)" data-app-tooltip="always">×</button>
            <p class="morphology-rule-feedback" :class="{ 'is-error': rule.error }">{{ rule.feedback }}</p>
          </div>
        </template>
        <button class="secondary-button" type="button" data-control-tone="neutral" @click="commands.edits.addRule()">{{ local('＋ 或者', '+ Or') }}</button>
      </fieldset>
      <button class="secondary-button" type="button" data-control-tone="neutral" @click="commands.editCells()">{{ local('编辑格 →', 'Edit cells →') }}</button>
    </template>
    <p v-else class="muted-text">{{ local('选择一张表来编辑标题、备注和匹配规则。', 'Select a table to edit its title, notes and match rules.') }}</p>
  </section>
</template>
