<script setup lang="ts">
import AppearanceMenu from "./AppearanceMenu.vue";
import Dialogs from "./Dialogs.vue";
import { useWorkbench } from "./application.ts";

const { actions, tr, screen } = useWorkbench();
</script>

<template>
  <Dialogs />

  <div class="entry-search-config-menu entry-workspace-menu" id="entrySearchConfigMenu" role="dialog" :aria-label="tr('currentSearchSettings')" hidden>
    <strong>{{ tr('currentSearchSettings') }}</strong>
    <div class="entry-search-config-header" aria-hidden="true">
      <span>{{ tr('searchField') }}</span>
      <span>{{ tr('searchFieldEnabled') }}</span>
      <span>{{ tr('searchFieldFuzzy') }}</span>
    </div>
    <div class="entry-search-config-fields" id="entrySearchConfigFields" @change="actions.onEntrySearchConfigFieldsChange"></div>
    <button class="secondary-button entry-search-default-button" id="entrySearchDefaultButton" data-control-tone="neutral" type="button" @click="actions.onEntrySearchDefaultButtonClick">{{ tr('restoreSearchDefaults') }}</button>
  </div>
  <div class="entry-filter-menu entry-workspace-menu" id="entryFilterMenu" role="dialog" :aria-label="tr('filterEntries')" hidden>
    <div class="entry-filter-field">
      <span id="partFilterHeading">{{ tr('activeFilterPartOfSpeech') }}</span>
      <div class="entry-filter-part-chips" id="partFilterChips" role="radiogroup" aria-labelledby="partFilterHeading" @click="actions.onPartFilterChipsClick" @keydown="actions.onPartFilterChipsKeydown"></div>
      <select id="partFilter" :aria-label="tr('partFilterLabel')" hidden>
        <option value="">{{ tr('filterAny') }}</option>
      </select>
    </div>
    <div class="entry-filter-menu-actions">
      <button class="secondary-button" id="entryFilterResetButton" data-control-tone="neutral" type="button" @click="actions.onEntryFilterResetButtonClick">{{ tr('resetFilter') }}</button>
      <span></span>
      <button class="secondary-button" id="entryFilterCancelButton" data-control-tone="neutral" type="button" @click="actions.onEntryFilterCancelButtonClick">{{ tr('cancel') }}</button>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="entryFilterApplyButton" type="button" @click="actions.onEntryFilterApplyButtonClick">{{ tr('applyFilter') }}</button>
    </div>
  </div>
  <div class="entry-search-config-menu entry-sort-menu entry-workspace-menu" id="entrySortMenu" role="menu" hidden></div>
  <AppearanceMenu />
  <div class="content-update-overlay entry-save-status config-save-status" id="configSaveStatus" role="status" aria-live="polite" :hidden="!screen.configStatus">
    <span class="content-update-indicator">{{ tr(screen.configStatus || 'savingConfig') }}</span>
  </div>
</template>
