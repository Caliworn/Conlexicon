<script setup lang="ts">
import { ref, useTemplateRef } from "vue";
import TagDisplay from "../TagDisplay.vue";
import { useTagDrag } from "../tag-drag.ts";
import TagZone from "../TagZone.vue";
import { formatText } from "../../app/core/i18n.ts";
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { measurements: { vSticky }, tags: page } } = useWorkbench();
const { ui: tags } = page;
const drag = useTagDrag(page);
const options = useTemplateRef("options");
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const opened = ref(false);
function openOptions() {
  if (!options.value || options.value.wide) return;
  options.value.open();
  opened.value = true;
}
function closeOptions() {
  opened.value = false;
  trigger.value?.focus({ preventScroll: true });
}
</script>

<template>
  <section :inert="screen.changing" :aria-busy="screen.changing || undefined" class="view" id="tagsView" :class="{ active: state.activeView === 'tags' }" data-steady-scrollbar :aria-label="tr('tagManager')">
    <section class="top-bar" v-sticky data-sticky-header>
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name :hidden="!screen.hasDictionary">{{ screen.dictionaryName }}</p>
        <h2>{{ tr('tagManager') }}</h2>
        <p class="tag-manager-summary" id="tagManagerSummary">{{ tags.rows ? formatText("tagManagerSummary", {
          count: tags.rows.length, unused: tags.rows.filter(row => !row.entryCount).length
        }) : "" }}</p>
      </div>
      <div class="top-actions tag-manager-actions">
        <div class="tag-manager-search">
          <div class="tag-manager-search-surface" aria-hidden="true"></div>
          <input id="tagManagerSearchInput" type="search" v-model="tags.query" :disabled="!screen.hasDictionary" :placeholder="tr('tagManagerSearch')" :aria-label="tr('tagManagerSearch')">
        </div>
        <div class="segmented-control" id="tagManagerViewControl" role="radiogroup" :aria-label="tr('tagManagerViewLabel')">
          <button :class="{ active: !tags.compact }" data-control-tone="neutral" data-control-selection role="radio"
            :disabled="!screen.hasDictionary" :aria-checked="!tags.compact" :tabindex="tags.compact ? -1 : 0" @click="tags.compact = false" type="button" data-tag-view="list" data-app-tooltip="always" :aria-label="tr('tagManagerViewList')"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"></path></svg></button>
          <button :class="{ active: tags.compact }" data-control-tone="neutral" data-control-selection role="radio"
            :disabled="!screen.hasDictionary" :aria-checked="tags.compact" :tabindex="tags.compact ? 0 : -1" @click="tags.compact = true" type="button" data-tag-view="compact" data-app-tooltip="always" :aria-label="tr('tagManagerViewCompact')"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="8" height="5" rx="2.5"></rect><rect x="14" y="5" width="7" height="5" rx="2.5"></rect><rect x="3" y="14" width="5" height="5" rx="2.5"></rect><rect x="11" y="14" width="10" height="5" rx="2.5"></rect></svg></button>
        </div>
        <button class="secondary-button tag-manager-display-toggle" id="tagManagerDisplayToggle" data-control-tone="neutral" data-control-disclosure type="button" aria-haspopup="dialog" ref="trigger" @click="openOptions"
          :aria-expanded="opened" :disabled="!screen.hasDictionary" :aria-controls="options?.wide ? 'tagDisplayDock' : 'tagDisplayDrawer'">{{ tr('tagManagerDisplayOptions') }}</button>
        <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="tagManagerAddButton" :disabled="!screen.hasDictionary" @click="page.showAdd" type="button">{{ tr('tagManagerAdd') }}</button>
      </div>
    </section>

    <section class="notice-panel" id="tagsNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3>{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="tagsOpenDictionaryManagerButton" type="button" @click="actions.showView('manager')">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="editor-panel tag-manager-layout tool-config-panel" id="tagsPanel" :hidden="!screen.online || !screen.hasDictionary">
      <div class="tag-manager-main" id="tagManagerZones" :ref="page.zones" @pointerdown.capture="page.holdRow"
        @dragstart="drag.start" @dragover="drag.over" @drop="drag.drop" @dragend="drag.finish">
        <div v-if="tags.error" class="tag-zone-error">
          <p class="muted-text">{{ tr("tagManagerLoadFailed") }}</p>
          <button class="secondary-button" type="button" data-control-tone="neutral" data-tag-retry @click="page.retry">{{ tr("sourceCandidatesRetry") }}</button>
        </div>
        <template v-if="tags.rows" :key="tags.identity">
          <TagZone :part="true" />
          <TagZone :part="false" />
        </template>
      </div>
      <TagDisplay :key="tags.identity" ref="options" @close="closeOptions" />
    </section>
  </section>
</template>
