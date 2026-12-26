<script setup lang="ts">
import TagZone from "../TagZone.vue";
import { formatText } from "../../app/core/i18n.js";
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { tags } } = useWorkbench();
</script>

<template>
  <section class="view" id="tagsView" :class="{ active: state.activeView === 'tags' }" data-steady-scrollbar data-i18n-aria-label="tagManager" aria-label="标签">
    <section class="top-bar" data-sticky-header>
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <h2 data-i18n="tagManager">{{ tr('tagManager') }}</h2>
        <p class="tag-manager-summary" id="tagManagerSummary">{{ tags.rows ? formatText("tagManagerSummary", {
          count: tags.rows.length, unused: tags.rows.filter(row => !row.entryCount).length
        }) : "" }}</p>
      </div>
      <div class="top-actions tag-manager-actions">
        <div class="tag-manager-search">
          <div class="tag-manager-search-surface" aria-hidden="true"></div>
          <input id="tagManagerSearchInput" type="search" data-i18n-placeholder="tagManagerSearch" data-i18n-aria-label="tagManagerSearch" placeholder="搜索标签" aria-label="搜索标签">
        </div>
        <div class="segmented-control" id="tagManagerViewControl" role="radiogroup" data-i18n-aria-label="tagManagerViewLabel" aria-label="标签视图">
          <button class="active" data-control-tone="neutral" data-control-selection role="radio" aria-checked="true" tabindex="0" type="button" data-tag-view="list" data-app-tooltip="always" data-i18n-aria-label="tagManagerViewList" aria-label="列表"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"></path></svg></button>
          <button data-control-tone="neutral" data-control-selection role="radio" aria-checked="false" tabindex="-1" type="button" data-tag-view="compact" data-app-tooltip="always" data-i18n-aria-label="tagManagerViewCompact" aria-label="压缩"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="8" height="5" rx="2.5"></rect><rect x="14" y="5" width="7" height="5" rx="2.5"></rect><rect x="3" y="14" width="5" height="5" rx="2.5"></rect><rect x="11" y="14" width="10" height="5" rx="2.5"></rect></svg></button>
        </div>
        <button class="secondary-button tag-manager-display-toggle" id="tagManagerDisplayToggle" data-control-tone="neutral" data-control-disclosure type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="tagDisplayDrawer" data-i18n="tagManagerDisplayOptions">{{ tr('tagManagerDisplayOptions') }}</button>
        <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="tagManagerAddButton" type="button" data-i18n="tagManagerAdd">{{ tr('tagManagerAdd') }}</button>
      </div>
    </section>

    <section class="notice-panel" id="tagsNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="tagsOpenDictionaryManagerButton" type="button" data-i18n="openDictionaryManager" @click="actions.onTagsOpenDictionaryManagerButtonClick">{{ tr('openDictionaryManager') }}</button>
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
      <aside class="settings-section tag-display-panel" data-surface="content-shell" id="tagManagerDisplayPanel" data-i18n-aria-label="tagManagerDisplay" aria-label="显示">
        <div class="form-heading compact-heading">
          <div>
            <h3 data-i18n="tagManagerDisplay">{{ tr('tagManagerDisplay') }}</h3>
          </div>
          <button class="secondary-button tag-display-close" id="tagDisplayCloseButton" data-control-tone="neutral" type="button" data-i18n="close">{{ tr('close') }}</button>
        </div>
        <div class="tag-display-group">
          <h4 data-i18n="tagDisplayGroupInput">{{ tr('tagDisplayGroupInput') }}</h4>
          <label>
            <span data-i18n="tagListSeparator">{{ tr('tagListSeparator') }}</span>
            <select id="tagListSeparatorStyleInput" data-tag-pref="tagListSeparatorStyle">
              <option value="commaSpace" data-i18n="tagListSeparatorCommaSpace">{{ tr('tagListSeparatorCommaSpace') }}</option>
              <option value="fullwidthComma" data-i18n="tagListSeparatorFullwidthComma">{{ tr('tagListSeparatorFullwidthComma') }}</option>
              <option value="ideographicComma" data-i18n="tagListSeparatorIdeographicComma">{{ tr('tagListSeparatorIdeographicComma') }}</option>
            </select>
            <small class="field-help" data-i18n="tagListSeparatorHelp">{{ tr('tagListSeparatorHelp') }}</small>
          </label>
        </div>
        <div class="tag-display-group">
          <h4 data-i18n="tagDisplayGroupList">{{ tr('tagDisplayGroupList') }}</h4>
          <label>
            <span data-i18n="tagDisplayLimit">{{ tr('tagDisplayLimit') }}</span>
            <input id="entryListTagDisplayLimitInput" data-tag-pref="entryListTagDisplayLimit" type="text" inputmode="numeric" placeholder="3">
            <small class="field-help" data-i18n="entryListTagDisplayLimitHelp">{{ tr('entryListTagDisplayLimitHelp') }}</small>
            <small class="tag-display-hint" id="entryListTagDisplayLimitHint" role="status" data-i18n="entryListTagDisplayLimitInvalid" hidden>{{ tr('entryListTagDisplayLimitInvalid') }}</small>
          </label>
          <label class="toggle-row">
            <span data-i18n="tagDisplayIncludeParts">{{ tr('tagDisplayIncludeParts') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryListTagsIncludeParts">
          </label>
          <label class="toggle-row">
            <span data-i18n="tagDisplayFiltering">{{ tr('tagDisplayFiltering') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryListTagFiltering">
          </label>
          <label class="toggle-row">
            <span data-i18n="tagDisplayRawTags">{{ tr('tagDisplayRawTags') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryListRawTagDisplay">
          </label>
          <label class="toggle-row">
            <span data-i18n="tagDisplayRawParts">{{ tr('tagDisplayRawParts') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryListRawPartDisplay">
          </label>
        </div>
        <div class="tag-display-group">
          <h4 data-i18n="tagDisplayGroupFilter">{{ tr('tagDisplayGroupFilter') }}</h4>
          <label class="toggle-row">
            <span data-i18n="tagDisplayRaw">{{ tr('tagDisplayRaw') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="filterMenuRawTagDisplay">
          </label>
        </div>
        <div class="tag-display-group">
          <h4 data-i18n="tagDisplayGroupHover">{{ tr('tagDisplayGroupHover') }}</h4>
          <label class="toggle-row">
            <span data-i18n="tagDisplayRaw">{{ tr('tagDisplayRaw') }}</span>
            <input class="switch" type="checkbox" role="switch" data-tag-pref="entryHoverCardRawTagDisplay">
          </label>
        </div>
      </aside>
      <dialog class="side-drawer" id="tagDisplayDrawer" data-i18n-aria-label="tagManagerDisplay" aria-label="显示"></dialog>
    </section>
  </section>
</template>
