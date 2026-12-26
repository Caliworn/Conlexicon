<script setup lang="ts">
import { useWorkbench } from "./application.ts";
import { useToolbarPanel } from "./toolbar-panel.ts";

const { views: { toolbar }, screen, tr } = useWorkbench();
const { control, matches, summary, search } = toolbar;
const popup = useToolbarPanel(toolbar, "search");
const { expanded, navigate } = popup;

function clear() {
  search.value = "";
  void toolbar.focus(false);
}
</script>

<template>
  <div class="entry-search-control" id="entrySearchControl">
    <div class="entry-mail-search-surface" aria-hidden="true"></div>
    <svg class="nav-icon entry-mail-search-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.5"></circle><path d="m16 16 4 4"></path>
    </svg>
    <input id="searchInput" type="search" aria-keyshortcuts="Control+K Meta+K" v-model="search" :ref="toolbar.input"
      :disabled="!screen.hasDictionary" :aria-label="tr('searchPlaceholder')" :placeholder="tr('searchPlaceholder')">
    <button class="secondary-button entry-mail-clear" id="entrySearchClearButton" data-control-tone="neutral" type="button"
      :aria-label="tr('clearSearch')" :hidden="!search" :disabled="!screen.hasDictionary" @click="clear">
      <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"></path></svg>
    </button>
    <button class="secondary-button entry-search-config-button" id="entrySearchConfigButton" data-control-tone="neutral"
      type="button" aria-controls="entrySearchConfigMenu" :aria-expanded="expanded" data-app-tooltip="always"
      :ref="popup.button" :class="{ active: !control.defaults }" :disabled="!screen.hasDictionary" :aria-label="summary"
      @click="toolbar.toggle('search')">
      <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 7h10M18 7h2M14 5v4M4 17h2M10 17h10M10 15v4M4 12h5M13 12h7M9 10v4"></path>
      </svg>
    </button>
  </div>
  <Teleport to="body">
    <div class="entry-search-config-menu entry-workspace-menu" id="entrySearchConfigMenu" role="dialog"
      :aria-label="tr('currentSearchSettings')" :hidden="!expanded" :ref="popup.panel" @keydown="navigate">
      <strong>{{ tr('currentSearchSettings') }}</strong>
      <div class="entry-search-config-header" aria-hidden="true">
        <span>{{ tr('searchField') }}</span>
        <span>{{ tr('searchFieldEnabled') }}</span>
        <span>{{ tr('searchFieldFuzzy') }}</span>
      </div>
      <div class="entry-search-config-fields" id="entrySearchConfigFields">
        <div v-for="row in matches" :key="row.field" class="entry-search-config-field"
          :class="{ 'is-search-disabled': !row.enabled }" :data-runtime-search-field="row.field">
          <span class="entry-search-config-field-name">
            <span>{{ row.label }}</span>
            <small :aria-label="row.title" :title="row.title">{{ row.display }}</small>
          </span>
          <label>
            <span class="visually-hidden">{{ row.label }}: {{ tr('searchFieldEnabled') }}</span>
            <input type="checkbox" :data-runtime-search-enabled="row.field" :checked="row.enabled"
              @change="toolbar.fieldChanged(row.field, 'enabled', $event)">
          </label>
          <label>
            <span class="visually-hidden">{{ row.label }}: {{ tr('searchFieldFuzzy') }}</span>
            <input type="checkbox" :data-runtime-search-fuzzy="row.field" :checked="row.fuzzy" :disabled="!row.enabled"
              @change="toolbar.fieldChanged(row.field, 'fuzzy', $event)">
          </label>
        </div>
      </div>
      <button class="secondary-button entry-search-default-button" id="entrySearchDefaultButton" data-control-tone="neutral"
        :disabled="control.defaults" type="button" @click="toolbar.defaults">{{ tr('restoreSearchDefaults') }}</button>
    </div>
  </Teleport>
</template>
