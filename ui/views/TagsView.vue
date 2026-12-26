<script setup lang="ts">
import TagZone from "../TagZone.vue";
import { formatText } from "../../app/core/i18n.js";
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { tags } } = useWorkbench();
</script>

<template>
  <section class="view" id="tagsView" :class="{ active: state.activeView === 'tags' }" data-steady-scrollbar :aria-label="tr('tagManager')">
    <section class="top-bar" data-sticky-header>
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
          <input id="tagManagerSearchInput" type="search" :placeholder="tr('tagManagerSearch')" :aria-label="tr('tagManagerSearch')">
        </div>
        <div class="segmented-control" id="tagManagerViewControl" role="radiogroup" :aria-label="tr('tagManagerViewLabel')">
          <button class="active" data-control-tone="neutral" data-control-selection role="radio" aria-checked="true" tabindex="0" type="button" data-tag-view="list" data-app-tooltip="always" :aria-label="tr('tagManagerViewList')"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"></path></svg></button>
          <button data-control-tone="neutral" data-control-selection role="radio" aria-checked="false" tabindex="-1" type="button" data-tag-view="compact" data-app-tooltip="always" :aria-label="tr('tagManagerViewCompact')"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="8" height="5" rx="2.5"></rect><rect x="14" y="5" width="7" height="5" rx="2.5"></rect><rect x="3" y="14" width="5" height="5" rx="2.5"></rect><rect x="11" y="14" width="10" height="5" rx="2.5"></rect></svg></button>
        </div>
        <button class="secondary-button tag-manager-display-toggle" id="tagManagerDisplayToggle" data-control-tone="neutral" data-control-disclosure type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="tagDisplayDrawer">{{ tr('tagManagerDisplayOptions') }}</button>
        <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="tagManagerAddButton" type="button">{{ tr('tagManagerAdd') }}</button>
      </div>
    </section>

    <section class="notice-panel" id="tagsNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3>{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="tagsOpenDictionaryManagerButton" type="button" @click="actions.onTagsOpenDictionaryManagerButtonClick">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="editor-panel tag-manager-layout tool-config-panel" id="tagsPanel" :hidden="!screen.online || !screen.hasDictionary">
      <div class="tag-manager-main" id="tagManagerZones">
        <div v-if="tags.error" class="tag-zone-error">
          <p class="muted-text">{{ tr("tagManagerLoadFailed") }}</p>
          <button class="secondary-button" type="button" data-control-tone="neutral" data-tag-retry>{{ tr("sourceCandidatesRetry") }}</button>
        </div>
        <template v-if="tags.rows" :key="tags.generation">
          <TagZone :part="true" />
          <TagZone :part="false" />
        </template>
      </div>
      <aside class="settings-section tag-display-panel" data-surface="content-shell" id="tagManagerDisplayPanel" :aria-label="tr('tagManagerDisplay')">
        <div class="form-heading compact-heading">
          <div>
            <h3>{{ tr('tagManagerDisplay') }}</h3>
          </div>
          <button class="secondary-button tag-display-close" id="tagDisplayCloseButton" data-control-tone="neutral" type="button">{{ tr('close') }}</button>
        </div>
        <div class="tag-display-group">
          <h4>{{ tr('tagDisplayGroupInput') }}</h4>
          <label>
            <span>{{ tr('tagListSeparator') }}</span>
            <select id="tagListSeparatorStyleInput" data-tag-pref="tagListSeparatorStyle">
              <option value="commaSpace">{{ tr('tagListSeparatorCommaSpace') }}</option>
              <option value="fullwidthComma">{{ tr('tagListSeparatorFullwidthComma') }}</option>
              <option value="ideographicComma">{{ tr('tagListSeparatorIdeographicComma') }}</option>
            </select>
            <small class="field-help">{{ tr('tagListSeparatorHelp') }}</small>
          </label>
        </div>
        <div class="tag-display-group">
          <h4>{{ tr('tagDisplayGroupList') }}</h4>
          <label>
            <span>{{ tr('tagDisplayLimit') }}</span>
            <input id="entryListTagDisplayLimitInput" data-tag-pref="entryListTagDisplayLimit" type="text" inputmode="numeric" placeholder="3">
            <small class="field-help">{{ tr('entryListTagDisplayLimitHelp') }}</small>
            <small class="tag-display-hint" id="entryListTagDisplayLimitHint" role="status" hidden>{{ tr('entryListTagDisplayLimitInvalid') }}</small>
          </label>
          <label class="toggle-row">
            <span>{{ tr('tagDisplayIncludeParts') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryListTagsIncludeParts">
          </label>
          <label class="toggle-row">
            <span>{{ tr('tagDisplayFiltering') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryListTagFiltering">
          </label>
          <label class="toggle-row">
            <span>{{ tr('tagDisplayRawTags') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryListRawTagDisplay">
          </label>
          <label class="toggle-row">
            <span>{{ tr('tagDisplayRawParts') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryListRawPartDisplay">
          </label>
        </div>
        <div class="tag-display-group">
          <h4>{{ tr('tagDisplayGroupFilter') }}</h4>
          <label class="toggle-row">
            <span>{{ tr('tagDisplayRaw') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="filterMenuRawTagDisplay">
          </label>
        </div>
        <div class="tag-display-group">
          <h4>{{ tr('tagDisplayGroupHover') }}</h4>
          <label class="toggle-row">
            <span>{{ tr('tagDisplayRaw') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryHoverCardRawTagDisplay">
          </label>
        </div>
      </aside>
      <dialog class="side-drawer" id="tagDisplayDrawer" :aria-label="tr('tagManagerDisplay')"></dialog>
    </section>
  </section>
</template>
