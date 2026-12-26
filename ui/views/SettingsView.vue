<script setup lang="ts">
import { vMasonry } from "../masonry.ts";
import { useSortable } from "../sortable.ts";
import { useWorkbench } from "../application.ts";

import { nextTick, ref } from "vue";
import { ENTRY_SEARCH_FIELD_KEYS } from "../../lib/entry-search-model.mts";
import { labels } from "../application.ts";

const { actions, tr, state, screen, views: { settings } } = useWorkbench();
const vSortable = useSortable(".tool-order-card");
const { fields, rules, tools, sections } = settings;
const glossKeys = ["preamble", "gla", "glb", "glc", "ft"] as const;
const ruleList = ref<HTMLElement>();
const sectionLabels: Record<string, string> = {
  definitions: "definitions", etymology: "etymology", derived: "derivedEntries",
  morphology: "morphologyDisplay", notes: "entryNotes",
};
const toolLabels: Record<string, string> = labels;
async function addRule() {
  settings.add();
  await nextTick();
  ruleList.value?.querySelector<HTMLInputElement>(":scope > :last-child [data-search-rule-canonical]")?.focus();
}
</script>

<template>
  <section class="view" id="settingsView" :class="{ active: state.activeView === 'settings' }" data-i18n-aria-label="otherSettings" aria-label="其他设置">
    <section class="top-bar">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <h2 data-i18n="otherSettings">{{ tr('otherSettings') }}</h2>
      </div>
    </section>

    <section class="notice-panel" id="settingsNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="settingsOpenDictionaryManagerButton" @click="actions.showView('manager')"  type="button" data-i18n="openDictionaryManager">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="editor-panel tool-config-panel" id="settingsPanel" :hidden="!screen.online || !screen.hasDictionary">
      <form v-masonry="'settings'" id="settingsForm" autocomplete="off" novalidate>
        <section class="settings-section" data-surface="content-shell">
          <div class="form-heading compact-heading">
            <div>
              <p class="eyebrow" data-i18n="corpus">{{ tr('corpus') }}</p>
              <h3 data-i18n="corpusRendering">{{ tr('corpusRendering') }}</h3>
            </div>
          </div>
          <div class="gloss-style-list">
            <div class="gloss-style-row" v-for="key in glossKeys" :key="key" :data-gloss-style="key">
              <code>\{{ key === "preamble" ? "glpreamble" : key }}</code>
              <select :name="`gloss-${key}-font`" v-model="fields.glossStyles[key].fontFamily" data-gloss-style-font data-app-tooltip="always" data-i18n-aria-label="glossFontFamily">
                <option value="serif" data-i18n="fontSerif">{{ tr('fontSerif') }}</option>
                <option value="sans" data-i18n="fontSans">{{ tr('fontSans') }}</option>
                <option value="mono" data-i18n="fontMono">{{ tr('fontMono') }}</option>
              </select>
              <select :name="`gloss-${key}-size`" v-model="fields.glossStyles[key].fontSize" data-gloss-style-size data-app-tooltip="always" data-i18n-aria-label="glossFontSize">
                <option value="small" data-i18n="fontSizeSmall">{{ tr('fontSizeSmall') }}</option>
                <option value="medium" data-i18n="fontSizeMedium">{{ tr('fontSizeMedium') }}</option>
                <option value="large" data-i18n="fontSizeLarge">{{ tr('fontSizeLarge') }}</option>
              </select>
              <label class="gloss-style-toggle" data-control-tone="neutral" data-control-selection data-app-tooltip="always" data-i18n-aria-label="glossStyleBold"><input :name="`gloss-${key}-bold`" v-model="fields.glossStyles[key].bold" type="checkbox" data-gloss-style-bold><strong aria-hidden="true">B</strong></label>
              <label class="gloss-style-toggle" data-control-tone="neutral" data-control-selection data-app-tooltip="always" data-i18n-aria-label="glossStyleItalic"><input :name="`gloss-${key}-italic`" v-model="fields.glossStyles[key].italic" type="checkbox" data-gloss-style-italic><em aria-hidden="true">I</em></label>
            </div>
          </div>
        </section>
        <section class="settings-section" data-surface="content-shell">
          <div class="form-heading compact-heading">
            <div>
              <p class="eyebrow" data-i18n="displaySettings">{{ tr('displaySettings') }}</p>
              <h3 data-i18n="emptyEntrySections">{{ tr('emptyEntrySections') }}</h3>
            </div>
          </div>
          <label class="toggle-row">
            <span data-i18n="showEmptyEntrySections">{{ tr('showEmptyEntrySections') }}</span>
            <input id="showEmptyEntrySectionsInput" v-model="fields.showEmptyEntrySections" type="checkbox">
          </label>
          <div class="subsection-title">
            <h3 data-i18n="entrySectionOrder">{{ tr('entrySectionOrder') }}</h3>
          </div>
          <p class="muted-text" data-i18n="entrySectionOrderHelp">{{ tr('entrySectionOrderHelp') }}</p>
          <div class="tool-order-list" id="entrySectionOrderList" v-sortable="sections.reorder" role="list">
            <article v-for="item in sections.items" :key="item" :data-entry-section="item" class="tool-order-card" role="listitem"
              draggable="true" tabindex="0" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">
              <span class="tool-order-handle" aria-hidden="true">⋮⋮</span>
              <strong>{{ tr(sectionLabels[item] || item) }}</strong>
            </article>
          </div>
          <button class="secondary-button tool-order-reset" data-control-tone="neutral" id="entrySectionOrderResetButton" :disabled="sections.isDefault" @click="sections.reset()" type="button" data-i18n="restoreDefaultOrder">{{ tr('restoreDefaultOrder') }}</button>
          <div class="subsection-title">
            <h3 data-i18n="toolNavigationOrder">{{ tr('toolNavigationOrder') }}</h3>
          </div>
          <p class="muted-text" data-i18n="toolNavigationOrderHelp">{{ tr('toolNavigationOrderHelp') }}</p>
          <div class="tool-order-list" id="toolNavOrderList" v-sortable="tools.reorder" role="list">
            <article v-for="item in tools.items" :key="item" :data-view="item" class="tool-order-card" role="listitem"
              draggable="true" tabindex="0" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">
              <span class="tool-order-handle" aria-hidden="true">⋮⋮</span>
              <strong>{{ tr(toolLabels[item] || item) }}</strong>
            </article>
          </div>
          <button class="secondary-button tool-order-reset" data-control-tone="neutral" id="toolNavOrderResetButton" :disabled="tools.isDefault" @click="tools.reset()" type="button" data-i18n="restoreDefaultOrder">{{ tr('restoreDefaultOrder') }}</button>
        </section>
        <section class="settings-section" data-surface="content-shell">
          <div class="form-heading compact-heading">
            <div>
              <p class="eyebrow" data-i18n="searchSettings">{{ tr('searchSettings') }}</p>
            </div>
          </div>
          <div class="subsection-title">
            <h3 data-i18n="defaultSearchFields">{{ tr('defaultSearchFields') }}</h3>
          </div>
          <p class="muted-text" data-i18n="searchDefaultsHelp">{{ tr('searchDefaultsHelp') }}</p>
          <div class="search-field-settings" role="group" data-i18n-aria-label="searchFields">
            <div class="search-field-settings-header" aria-hidden="true">
              <span data-i18n="searchField">{{ tr('searchField') }}</span>
              <span data-i18n="searchFieldEnabled">{{ tr('searchFieldEnabled') }}</span>
              <span data-i18n="searchFieldFuzzy">{{ tr('searchFieldFuzzy') }}</span>
            </div>
            <div v-for="field in ENTRY_SEARCH_FIELD_KEYS" :key="field" class="search-field-setting"
              :data-search-field="field" :class="{ 'is-search-disabled': !fields.search.fields[field].enabled }">
              <span>{{ tr("searchField" + field[0].toUpperCase() + field.slice(1)) }}</span>
              <label>
                <span class="visually-hidden">{{ tr("searchFieldEnabled") }}</span>
                <input type="checkbox" v-model="fields.search.fields[field].enabled" :name="'search-' + field + '-enabled'"
                  :data-search-enabled="field" :aria-label="tr('searchFieldEnabled')">
              </label>
              <label>
                <span class="visually-hidden">{{ tr("searchFieldFuzzy") }}</span>
                <input type="checkbox" v-model="fields.search.fields[field].fuzzy" :name="'search-' + field + '-fuzzy'"
                  :data-search-fuzzy="field" :aria-label="tr('searchFieldFuzzy')" :disabled="!fields.search.fields[field].enabled">
              </label>
            </div>
          </div>
          <p class="muted-text" data-i18n="searchFieldMorphologyHelp">{{ tr('searchFieldMorphologyHelp') }}</p>
          <div class="subsection-title">
            <h3 data-i18n="searchNormalization">{{ tr('searchNormalization') }}</h3>
          </div>
          <label class="toggle-row">
            <span data-i18n="searchNfcHelp">{{ tr('searchNfcHelp') }}</span>
            <input id="searchNfcInput" v-model="fields.search.normalization.unicodeNormalization" true-value="nfc" false-value="none" type="checkbox">
          </label>
          <label class="toggle-row">
            <span data-i18n="searchCaseFoldingHelp">{{ tr('searchCaseFoldingHelp') }}</span>
            <input id="searchCaseFoldingInput" v-model="fields.search.normalization.caseFolding" type="checkbox">
          </label>
          <div class="subsection-title">
            <h3 data-i18n="searchCustomRules">{{ tr('searchCustomRules') }}</h3>
          </div>
          <p class="muted-text" data-i18n="searchCustomRulesHelp">{{ tr('searchCustomRulesHelp') }}</p>
          <div class="search-normalization-rule-list" id="searchNormalizationRuleList" ref="ruleList">
            <div v-for="(rule, index) in rules" :key="rule.key" class="search-normalization-rule-card">
              <label><span>{{ tr("searchCanonical") }}</span><input type="text" data-search-rule-canonical v-model="rule.canonical"></label>
              <label><span>{{ tr("searchVariants") }}</span><textarea data-search-rule-variants v-model="rule.variants"></textarea></label>
              <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button"
                data-action="remove-search-normalization-rule" @click="rules.splice(index, 1)">{{ tr("removeSearchNormalizationRule") }}</button>
            </div>
          </div>
          <button class="secondary-button additive-button" data-control-tone="accent" data-control-emphasis="outline" id="addSearchNormalizationRuleButton" @click="addRule" type="button" data-i18n="addSearchNormalizationRule">{{ tr('addSearchNormalizationRule') }}</button>
          <div class="subsection-title">
            <h3 data-i18n="etymologyAutocomplete">{{ tr('etymologyAutocomplete') }}</h3>
          </div>
          <label class="toggle-row">
            <span data-i18n="sourceFuzzyHelp">{{ tr('sourceFuzzyHelp') }}</span>
            <input id="sourceFuzzyInput" v-model="fields.search.etymologyAutocomplete.fuzzy" type="checkbox">
          </label>
          <div class="subsection-title">
            <h3 data-i18n="searchDisplay">{{ tr('searchDisplay') }}</h3>
          </div>
          <label class="toggle-row">
            <span data-i18n="searchHighlightHelp">{{ tr('searchHighlightHelp') }}</span>
            <input id="searchHighlightInput" v-model="fields.searchHighlight" type="checkbox">
          </label>
        </section>
        <section class="settings-section" data-surface="content-shell">
          <div class="form-heading compact-heading">
            <div>
              <p class="eyebrow" data-i18n="save">{{ tr('save') }}</p>
              <h3 data-i18n="switchEntrySettings">{{ tr('switchEntrySettings') }}</h3>
            </div>
          </div>
          <label>
            <span data-i18n="savePartialOnSwitch">{{ tr('savePartialOnSwitch') }}</span>
            <select id="savePartialOnSwitchInput" v-model="fields.partialEditPageSwitchAction">
              <option value="save" data-i18n="editSwitchSave">{{ tr('editSwitchSave') }}</option>
              <option value="discard" data-i18n="editSwitchDiscard">{{ tr('editSwitchDiscard') }}</option>
              <option value="prompt" data-i18n="editSwitchPrompt">{{ tr('editSwitchPrompt') }}</option>
            </select>
          </label>
          <label>
            <span data-i18n="saveFullOnSwitch">{{ tr('saveFullOnSwitch') }}</span>
            <select id="saveFullOnSwitchInput" v-model="fields.fullEditPageSwitchAction">
              <option value="save" data-i18n="editSwitchSave">{{ tr('editSwitchSave') }}</option>
              <option value="discard" data-i18n="editSwitchDiscard">{{ tr('editSwitchDiscard') }}</option>
              <option value="prompt" data-i18n="editSwitchPrompt">{{ tr('editSwitchPrompt') }}</option>
            </select>
          </label>
          <div class="subsection-title">
            <h3 data-i18n="editEntrySettings">{{ tr('editEntrySettings') }}</h3>
          </div>
          <label>
            <span data-i18n="newEntryButtonAction">{{ tr('newEntryButtonAction') }}</span>
            <select id="newEntryButtonActionInput" v-model="fields.newEntryButtonAction">
              <option value="quick" data-i18n="quickNewEntryTooltip">{{ tr('quickNewEntryTooltip') }}</option>
              <option value="full" data-i18n="quickEntryFullEdit">{{ tr('quickEntryFullEdit') }}</option>
            </select>
          </label>
          <label class="toggle-row">
            <span data-i18n="allowEmptyPronunciation">{{ tr('allowEmptyPronunciation') }}</span>
            <input id="allowEmptyPronunciationInput" v-model="fields.allowEmptyPronunciation" type="checkbox">
          </label>
          <label class="toggle-row">
            <span data-i18n="allowEmptyTags">{{ tr('allowEmptyTags') }}</span>
            <input id="allowEmptyTagsInput" v-model="fields.allowEmptyTags" type="checkbox">
          </label>
          <label class="toggle-row">
            <span data-i18n="allowEmptyDefinitions">{{ tr('allowEmptyDefinitions') }}</span>
            <input id="allowEmptyDefinitionsInput" v-model="fields.allowEmptyDefinitions" type="checkbox">
          </label>
          <div class="subsection-title">
            <h3 data-i18n="autoSaveSettings">{{ tr('autoSaveSettings') }}</h3>
          </div>
          <label class="toggle-row">
            <span data-i18n="corpusAutoSave">{{ tr('corpusAutoSave') }}</span>
            <input id="corpusAutoSaveInput" v-model="fields.corpusAutoSave" type="checkbox">
          </label>
          <label class="toggle-row">
            <span data-i18n="docsAutoSave">{{ tr('docsAutoSave') }}</span>
            <input id="docsAutoSaveInput" v-model="fields.docsAutoSave" type="checkbox">
          </label>
        </section>
        <div class="form-actions">
          <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit" data-i18n="saveConfig">{{ tr('saveConfig') }}</button>
        </div>
      </form>
    </section>
  </section>
</template>
