<script setup lang="ts">
import { computed } from "vue";
import { useWorkbench } from "./application.ts";
import EntrySort from "./EntrySort.vue";
import EntryFilter from "./EntryFilter.vue";
import EntrySearch from "./EntrySearch.vue";

const { actions, tr, local, screen, views: { toolbar: { control } } } = useWorkbench();
const total = computed(() => {
  const count = control.total;
  if (count === null) return "";
  const number = count.toLocaleString();
  if (control.root) {
    const unit = count === 1 ? "group" : "groups";
    return control.searching ? local(`命中 ${number} 个词根组`, `${number} matching root ${unit}`)
      : local(`${number} 个词根组`, `${number} root ${unit}`);
  }
  return control.filtered
    ? local(`${number} 条`, `${number} ${count === 1 ? "entry" : "entries"}`)
    : local(`${number} 条结果`, `${number} ${count === 1 ? "result" : "results"}`);
});
</script>

<template>
  <div class="entry-list-toolbar">
    <EntrySearch />
    <div class="entry-mail-tools" id="entryMailTools">
      <div class="entry-mail-primary-tools" id="entryMailPrimaryTools">
        <EntrySort />
        <EntryFilter />
        <button class="secondary-button" id="rootModeToggleButton" data-control-tone="neutral" data-control-selection :aria-pressed="control.root"
          :aria-disabled="control.filtered || undefined"
          :data-app-tooltip-label="control.filtered ? tr('rootMode') + ' · ' + tr('rootModeNeedsNoFilter') : undefined"
          type="button" data-app-tooltip="always" :aria-label="tr('rootMode')" @click="actions.onRootModeToggleButtonClick"><svg class="nav-icon entry-mail-root-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v7M5 20v-5h14v5M12 11v9"></path><circle cx="12" cy="4" r="2"></circle></svg><span>{{ tr('rootMode') }}</span></button>
        <span class="entry-mail-divider" aria-hidden="true"></span>
        <button class="secondary-button entry-list-new-button" data-control-tone="accent" data-control-emphasis="outline" id="entryListNewEntryButton" :disabled="!screen.online || !screen.hasDictionary" type="button" data-app-tooltip="always" :aria-label="screen.newEntryLabel" :aria-description="screen.shiftHint"
          :data-app-tooltip-label="screen.newEntryLabel + ' · ' + screen.shiftHint" data-app-tooltip-wrap="true" @click="actions.onEntryListNewEntryButtonClick">
          <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14"></path>
          </svg>
        </button>
      </div>
    </div>
    <div class="entry-list-status" id="entryListStatus" :hidden="!control.root && !control.searching && !control.filtered"
      :data-filtered="control.filtered ? '' : undefined">
      <svg class="filter-status-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 5h16l-6 7v5l-4 2v-7L4 5z"></path>
      </svg>
      <span class="active-filter-label" id="activeFilterLabel" data-app-tooltip="overflow" data-app-tooltip-wrap="true" tabindex="0"
        :aria-label="control.title || undefined"><span v-if="control.title" data-tooltip-overflow>{{ control.title }}</span></span>
      <span class="entry-list-status-count" id="entryListStatusCount" aria-live="polite"
        :data-kind="control.root ? 'root' : 'entries'"
        :data-stale="control.total !== null && control.status !== 'success' ? '' : undefined">{{ total }}</span>
      <button class="secondary-button entry-list-status-button" id="expandAllRootsButton" data-control-tone="neutral" type="button" data-app-tooltip="always" :aria-label="tr('expandAll')"
        :hidden="!control.root || control.searching || control.filtered" :disabled="!control.expand"
        @click="actions.onExpandAllRootsButtonClick"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 5 6 6 6-6M6 13l6 6 6-6"></path></svg></button>
      <button class="secondary-button entry-list-status-button" id="collapseAllRootsButton" data-control-tone="neutral" type="button" data-app-tooltip="always" :aria-label="tr('collapseAll')"
        :hidden="!control.root || control.searching || control.filtered" :disabled="!control.collapse"
        @click="actions.onCollapseAllRootsButtonClick"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 11 6-6 6 6M6 19l6-6 6 6"></path></svg></button>
      <button class="secondary-button active-filter-icon-button" data-control-tone="accent" data-control-emphasis="outline" id="activeFilterRefreshButton"
        :hidden="!control.filtered || control.status !== 'error'" type="button" data-app-tooltip="always" :aria-label="tr('retryActiveFilter')" @click="actions.onActiveFilterRefreshButtonClick">
        <svg class="active-filter-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 6v5h-5"></path>
          <path d="M19 11a7 7 0 1 0-2.05 4.95"></path>
        </svg>
      </button>
      <button class="secondary-button active-filter-icon-button" data-control-tone="accent" data-control-emphasis="outline" id="activeFilterCycleButton" type="button" data-app-tooltip="always" :aria-label="tr('cycleActiveFilter')" :hidden="!control.cycle" @click="actions.onActiveFilterCycleButtonClick">
        <svg class="active-filter-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 7h11m0 0-3-3m3 3-3 3"></path>
          <path d="M16 17H5m0 0 3 3m-3-3 3-3"></path>
        </svg>
      </button>
      <button class="secondary-button active-filter-icon-button filter-clear-button" data-control-tone="danger" data-control-emphasis="outline" id="activeFilterExitButton" type="button" data-app-tooltip="always" :aria-label="tr('clearFilter')" @click="actions.onActiveFilterExitButtonClick">
        <svg class="active-filter-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18"></path>
        </svg>
      </button>
    </div>
  </div>
</template>
