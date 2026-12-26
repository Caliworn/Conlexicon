<script setup lang="ts">
import Dialogs from "./Dialogs.vue";
import { useWorkbench } from "./application.ts";

const { actions, tr } = useWorkbench();
</script>

<template>
  <Dialogs />

  <div class="entry-search-config-menu entry-workspace-menu" id="entrySearchConfigMenu" role="dialog" data-i18n-aria-label="currentSearchSettings" aria-label="当前搜索设置" hidden>
    <strong data-i18n="currentSearchSettings">{{ tr('currentSearchSettings') }}</strong>
    <div class="entry-search-config-header" aria-hidden="true">
      <span data-i18n="searchField">{{ tr('searchField') }}</span>
      <span data-i18n="searchFieldEnabled">{{ tr('searchFieldEnabled') }}</span>
      <span data-i18n="searchFieldFuzzy">{{ tr('searchFieldFuzzy') }}</span>
    </div>
    <div class="entry-search-config-fields" id="entrySearchConfigFields" @change="actions.onEntrySearchConfigFieldsChange"></div>
    <button class="secondary-button entry-search-default-button" id="entrySearchDefaultButton" data-control-tone="neutral" type="button" data-i18n="restoreSearchDefaults" @click="actions.onEntrySearchDefaultButtonClick">{{ tr('restoreSearchDefaults') }}</button>
  </div>
  <div class="entry-filter-menu entry-workspace-menu" id="entryFilterMenu" role="dialog" data-i18n-aria-label="filterEntries" aria-label="筛选词条" hidden>
    <div class="entry-filter-field">
      <span id="partFilterHeading" data-i18n="activeFilterPartOfSpeech">{{ tr('activeFilterPartOfSpeech') }}</span>
      <div class="entry-filter-part-chips" id="partFilterChips" role="radiogroup" aria-labelledby="partFilterHeading" @click="actions.onPartFilterChipsClick" @keydown="actions.onPartFilterChipsKeydown"></div>
      <select id="partFilter" data-i18n-aria-label="partFilterLabel" aria-label="词性条件" hidden>
        <option value="" data-i18n="filterAny">{{ tr('filterAny') }}</option>
      </select>
    </div>
    <div class="entry-filter-menu-actions">
      <button class="secondary-button" id="entryFilterResetButton" data-control-tone="neutral" type="button" data-i18n="resetFilter" @click="actions.onEntryFilterResetButtonClick">{{ tr('resetFilter') }}</button>
      <span></span>
      <button class="secondary-button" id="entryFilterCancelButton" data-control-tone="neutral" type="button" data-i18n="cancel" @click="actions.onEntryFilterCancelButtonClick">{{ tr('cancel') }}</button>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="entryFilterApplyButton" type="button" data-i18n="applyFilter" @click="actions.onEntryFilterApplyButtonClick">{{ tr('applyFilter') }}</button>
    </div>
  </div>
  <div class="entry-search-config-menu entry-sort-menu entry-workspace-menu" id="entrySortMenu" role="menu" hidden></div>
  <div class="skin-picker-menu" id="skinPickerMenu" role="menu" aria-labelledby="skinToggleButton" hidden @click="actions.onSkinPickerMenuClick" @keydown="actions.onSkinPickerMenuKeydown"></div>
  <div class="content-update-overlay entry-save-status config-save-status" id="configSaveStatus" role="status" aria-live="polite" hidden>
    <span class="content-update-indicator" data-i18n="savingConfig">{{ tr('savingConfig') }}</span>
  </div>
</template>
