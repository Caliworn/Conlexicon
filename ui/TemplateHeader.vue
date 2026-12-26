<script setup lang="ts">
import { inputValue } from "./native.ts";
import { useWorkbench } from "./application.ts";
const { actions: { template: commands }, tr, local, views: { tables: { header, dirty, saving, pane, undo } } } = useWorkbench();
const tabs = ["structure", "tables"] as const;
</script>

<template>
  <template v-if="header">
    <div class="top-actions morphology-page-actions">
      <div class="segmented-control view-header-switch" role="radiogroup" :aria-label="local('视图', 'View')">
        <button v-for="view of tabs" :key="view" :class="{ active: header.view === view }"
          type="button" role="radio" data-control-tone="neutral" data-control-selection @click="commands.switchView(view)"
          :data-mtp-focus="'view:' + view" :aria-checked="header.view === view" :tabindex="header.view === view ? 0 : -1">
          {{ view === 'structure' ? local('结构', 'Structure') : local('表格', 'Tables') }}
        </button>
      </div>
      <span class="morphology-dirty-status" role="status">
        {{ saving ? local('正在保存', 'Saving') : dirty ? local('未保存', 'Unsaved') : local('已保存', 'Saved') }}
      </span>
      <button class="secondary-button" type="button" data-control-tone="neutral" @click="commands.discard()" data-mtp-focus="discard" :disabled="saving || !dirty">{{ tr('editSwitchDiscard') }}</button>
      <button class="primary-button" type="button" data-control-tone="accent" data-control-emphasis="solid" @click="commands.save()" data-mtp-focus="save" :disabled="saving || !dirty">{{ tr('save') }}</button>
    </div>
    <div v-if="header.view === 'structure'" class="view-header-row morphology-header-drawers">
      <button class="secondary-button" type="button" data-control-tone="neutral" data-pane="trial" @click="commands.open('trial')"
        data-mtp-focus="drawer:trial" aria-haspopup="dialog" aria-controls="morphologyDrawer" :aria-expanded="pane === 'trial'" :disabled="!!header.parent">
        <span>{{ local('试算', 'Trial') }}</span><span class="morphology-header-trial-summary" :hidden="!header.trial">{{ header.trial }}</span>
      </button>
      <button class="secondary-button" type="button" data-control-tone="neutral" data-pane="properties" @click="commands.open('properties')"
        data-mtp-focus="drawer:properties" aria-haspopup="dialog" aria-controls="morphologyDrawer" :aria-expanded="pane === 'properties'"
        :disabled="!!header.parent || !header.id">{{ local('属性', 'Properties') }}</button>
    </div>
    <div v-else class="view-header-row morphology-header-table-select">
      <label v-if="header.id" class="morphology-table-select">
        <span class="visually-hidden">{{ local('选择表格', 'Choose table') }}</span>
        <select @change="commands.select(inputValue($event), 'table-select')" data-mtp-focus="table-select" :value="header.id">
          <option v-for="option of header.options" :key="option.id" :value="option.id">{{ option.label }}</option>
        </select>
      </label>
    </div>
    <div class="view-header-row morphology-undo-notice" :hidden="!undo">
      <span class="morphology-undo-message" role="status">{{ undo }}</span>
      <button class="secondary-button" type="button" data-control-tone="neutral" @click="commands.undo()" data-mtp-focus="undo">{{ local('撤销', 'Undo') }}</button>
    </div>
    <div v-if="header.parent" class="view-header-row morphology-parent-picker-notice">
      <span role="status">{{ local(`为“${header.parent}”选择父表`, `Choose a parent for “${header.parent}”`) }}</span>
      <button class="secondary-button" type="button" data-control-tone="neutral" @click="commands.cancelParent()" data-mtp-focus="parent-picker-cancel">{{ tr('cancel') }}</button>
    </div>
  </template>
</template>
