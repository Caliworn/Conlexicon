<script setup lang="ts">
import { nextTick } from "vue";
import { useWorkbench } from "./application.ts";
import { useToolbarPanel } from "./toolbar-panel.ts";
import { vHint } from "./tooltips.ts";

const { views: { toolbar }, screen, tr } = useWorkbench();
const { control, draft } = toolbar;
const popup = useToolbarPanel(toolbar, "filter");
const { expanded, navigate, dismiss } = popup;
async function reset() {
  draft.value = "";
  await nextTick();
  popup.panel.value?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
}
</script>

<template>
  <div class="entry-filter-control" id="entryFilterControl">
    <button class="secondary-button entry-filter-button" id="entryFilterButton" data-control-tone="neutral"
      type="button" aria-controls="entryFilterMenu" :aria-expanded="expanded" data-app-tooltip="always" :ref="popup.button"
      :disabled="!screen.hasDictionary" :class="{ active: control.filtered }"
      :aria-label="tr('filterEntries') + (control.title ? ': ' + control.title : '')" @click="toolbar.toggle('filter')">
      <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 5h16l-6 7v5l-4 2v-7L4 5z"></path>
      </svg>
    </button>
  </div>
  <Teleport to="body">
    <div class="entry-filter-menu entry-workspace-menu" id="entryFilterMenu" role="dialog"
      :aria-label="tr('filterEntries')" :hidden="!expanded" :ref="popup.panel" @keydown="navigate">
      <div class="entry-filter-field">
        <span id="partFilterHeading">{{ tr('activeFilterPartOfSpeech') }}</span>
        <div class="entry-filter-part-chips" id="partFilterChips" role="radiogroup" aria-labelledby="partFilterHeading">
          <button v-for="row in control.parts" :key="row.value" class="entry-filter-part-chip" type="button" role="radio"
            :disabled="!screen.hasDictionary" :data-part-value="row.value" :aria-checked="draft === row.value"
            :tabindex="draft === row.value ? 0 : -1" v-hint="row.hint" :data-app-tooltip="row.hint && 'always'"
            :data-app-tooltip-wrap="row.hint && 'true'" :data-app-tooltip-variant="row.hint && 'tag-info'"
            :data-app-tooltip-label="row.hint && row.label" @click="draft = row.value">{{ row.label }}</button>
        </div>
      </div>
      <div class="entry-filter-menu-actions">
        <button class="secondary-button" id="entryFilterResetButton" data-control-tone="neutral" type="button" @click="reset">{{ tr('resetFilter') }}</button>
        <span></span>
        <button class="secondary-button" id="entryFilterCancelButton" data-control-tone="neutral" type="button" @click="dismiss">{{ tr('cancel') }}</button>
        <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="entryFilterApplyButton" type="button" @click="toolbar.apply">{{ tr('applyFilter') }}</button>
      </div>
    </div>
  </Teleport>
</template>
