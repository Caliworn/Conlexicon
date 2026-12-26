<script setup lang="ts">
import { useWorkbench } from "./application.ts";

const { actions, tr } = useWorkbench();
</script>

<template>
  <section class="modal-overlay" id="infoDialog" hidden>
    <article class="modal-panel info-panel" role="dialog" aria-modal="true" aria-labelledby="infoDialogTitle">
      <div class="modal-header">
        <h2 id="infoDialogTitle"></h2>
        <button class="secondary-button" id="closeInfoDialogButton" data-control-tone="neutral" type="button" data-i18n="close">{{ tr('close') }}</button>
      </div>
      <div class="info-dialog-body" id="infoDialogBody"></div>
    </article>
  </section>

  <section class="modal-overlay" id="confirmDialog" hidden>
    <article class="modal-panel confirm-panel" role="dialog" aria-modal="true" aria-labelledby="confirmDialogTitle">
      <div class="modal-header">
        <h2 id="confirmDialogTitle" data-i18n="confirmTitle">{{ tr('confirmTitle') }}</h2>
      </div>
      <input class="confirm-dialog-input" id="confirmDialogInput" type="text" autocomplete="off" spellcheck="false" hidden>
      <p class="confirm-dialog-message" id="confirmDialogMessage" aria-live="polite"></p>
      <div class="form-actions confirm-actions">
        <button class="secondary-button" id="confirmCancelButton" data-control-tone="neutral" type="button" data-i18n="cancel">{{ tr('cancel') }}</button>
        <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" id="confirmAlternateButton" type="button" hidden>放弃更改</button>
        <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="confirmAcceptButton" type="button" data-i18n="confirm">{{ tr('confirm') }}</button>
      </div>
    </article>
  </section>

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
  <div class="app-tooltip" id="appTooltip" role="tooltip" hidden></div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>
</template>
