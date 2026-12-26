<script setup lang="ts">
import EntryRows from "../EntryRows.vue";
import EntryTags from "../EntryTags.vue";
import EntrySections from "../EntrySections.vue";
import DerivedEntries from "../DerivedEntries.vue";
import PartialEdit from "../PartialEdit.vue";
import DefinitionList from "../DefinitionList.vue";
import IpaKeyboard from "../IpaKeyboard.vue";
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { editor, network } } = useWorkbench();
</script>

<template>
  <section class="view" id="editorView" :class="{ active: state.activeView === 'editor' }" data-steady-scrollbar data-i18n-aria-label="entryEditor" aria-label="词条编辑">
    <section class="top-bar" id="editorTopBar" :hidden="!screen.online || !screen.hasDictionary">
      <div class="dictionary-heading">
        <p class="eyebrow" id="dictionaryMeta">0 个词条</p>
        <div class="dictionary-title-row">
          <h2 id="dictionaryTitle">词典</h2>
        </div>
      </div>
    </section>

    <section class="notice-panel" id="backendNotice" hidden>
      <p class="eyebrow" data-i18n="backendOffline">{{ tr('backendOffline') }}</p>
      <h3 data-i18n="openViaServer">{{ tr('openViaServer') }}</h3>
      <p id="backendNoticeText">当前页面无法访问保存词典所需的 API。启动后端后，请访问 http://localhost:4173/。</p>
    </section>

    <section class="notice-panel" id="emptyDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="emptyCreateDictionaryButton" type="button" data-i18n="openDictionaryManager" @click="actions.onEmptyCreateDictionaryButtonClick">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="content-grid" id="editorContentGrid" data-browser-state="expanded" :hidden="!screen.online || !screen.hasDictionary">
      <div class="entry-browser-slot" id="entryBrowserSlot">
        <section class="entry-browser view-browser" id="entryBrowser" data-i18n-aria-label="entryBrowser" aria-label="词条列表">
      <div class="entry-list-toolbar">
          <div class="entry-search-control" id="entrySearchControl">
            <div class="entry-mail-search-surface" aria-hidden="true"></div>
            <svg class="nav-icon entry-mail-search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="m16 16 4 4"></path></svg>
            <input id="searchInput" type="search" aria-keyshortcuts="Control+K Meta+K" data-i18n-placeholder="searchPlaceholder" placeholder="搜索词条" @input="actions.onSearchInputInput">
            <button class="secondary-button entry-mail-clear" id="entrySearchClearButton" data-control-tone="neutral" type="button" data-i18n-aria-label="clearSearch" aria-label="清空搜索" hidden><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"></path></svg></button>
            <button class="secondary-button entry-search-config-button" id="entrySearchConfigButton" data-control-tone="neutral" type="button" aria-controls="entrySearchConfigMenu" aria-expanded="false" data-app-tooltip="always" data-i18n-aria-label="currentSearchSettings" aria-label="当前搜索设置" @click="actions.onEntrySearchConfigButtonClick">
              <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 7h10M18 7h2M14 5v4M4 17h2M10 17h10M10 15v4M4 12h5M13 12h7M9 10v4"></path>
              </svg>
            </button>
          </div>
          <div class="entry-mail-tools" id="entryMailTools">
            <div class="entry-mail-primary-tools" id="entryMailPrimaryTools">
              <div class="entry-sort-control" id="entrySortControl">
                <button class="secondary-button entry-sort-button" id="entrySortButton" data-control-tone="neutral" type="button" aria-haspopup="menu" aria-controls="entrySortMenu" aria-expanded="false"></button>
                <select id="sortSelect" hidden data-i18n-aria-label="entrySortLabel" aria-label="词条排序" @change="actions.onSortSelectChange">
                  <option value="lemmaAsc" data-i18n="sortLemmaAsc">{{ tr('sortLemmaAsc') }}</option>
                  <option value="lemmaDesc" data-i18n="sortLemmaDesc">{{ tr('sortLemmaDesc') }}</option>
                  <option value="updatedAsc" data-i18n="sortUpdatedAsc">{{ tr('sortUpdatedAsc') }}</option>
                  <option value="updatedDesc" data-i18n="sortUpdatedDesc">{{ tr('sortUpdatedDesc') }}</option>
                  <option value="createdAsc" data-i18n="sortCreatedAsc">{{ tr('sortCreatedAsc') }}</option>
                  <option value="createdDesc" data-i18n="sortCreatedDesc">{{ tr('sortCreatedDesc') }}</option>
                </select>
              </div>
              <div class="entry-filter-control" id="entryFilterControl">
                <button class="secondary-button entry-filter-button" id="entryFilterButton" data-control-tone="neutral" type="button" aria-controls="entryFilterMenu" aria-expanded="false" data-app-tooltip="always" data-i18n-aria-label="filterEntries" aria-label="筛选词条" @click="actions.onEntryFilterButtonClick">
                  <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 5h16l-6 7v5l-4 2v-7L4 5z"></path>
                  </svg>
                </button>
              </div>
              <button class="secondary-button" id="rootModeToggleButton" data-control-tone="neutral" data-control-selection aria-pressed="false" type="button" data-app-tooltip="always" data-i18n-aria-label="rootMode" aria-label="词根模式" @click="actions.onRootModeToggleButtonClick"><svg class="nav-icon entry-mail-root-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v7M5 20v-5h14v5M12 11v9"></path><circle cx="12" cy="4" r="2"></circle></svg><span data-i18n="rootMode">{{ tr('rootMode') }}</span></button>
              <span class="entry-mail-divider" aria-hidden="true"></span>
              <button class="secondary-button entry-list-new-button" data-control-tone="accent" data-control-emphasis="outline" id="entryListNewEntryButton" type="button" data-app-tooltip="always" data-i18n-aria-label="quickNewEntryTooltip" aria-label="快速录入" @click="actions.onEntryListNewEntryButtonClick">
                <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14"></path>
                </svg>
              </button>
            </div>
          </div>
          <div class="entry-list-status" id="entryListStatus" hidden>
            <svg class="filter-status-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 5h16l-6 7v5l-4 2v-7L4 5z"></path>
            </svg>
            <span class="active-filter-label" id="activeFilterLabel" data-app-tooltip="overflow" data-app-tooltip-wrap="true" tabindex="0"></span>
            <span class="entry-list-status-count" id="entryListStatusCount" aria-live="polite"></span>
            <button class="secondary-button entry-list-status-button" id="expandAllRootsButton" data-control-tone="neutral" type="button" data-app-tooltip="always" data-i18n-aria-label="expandAll" aria-label="全部展开" hidden @click="actions.onExpandAllRootsButtonClick"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 5 6 6 6-6M6 13l6 6 6-6"></path></svg></button>
            <button class="secondary-button entry-list-status-button" id="collapseAllRootsButton" data-control-tone="neutral" type="button" data-app-tooltip="always" data-i18n-aria-label="collapseAll" aria-label="全部收起" hidden @click="actions.onCollapseAllRootsButtonClick"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 11 6-6 6 6M6 19l6-6 6 6"></path></svg></button>
            <button class="secondary-button active-filter-icon-button" data-control-tone="accent" data-control-emphasis="outline" id="activeFilterRefreshButton" type="button" data-app-tooltip="always" data-i18n-aria-label="retryActiveFilter" @click="actions.onActiveFilterRefreshButtonClick">
              <svg class="active-filter-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20 6v5h-5"></path>
                <path d="M19 11a7 7 0 1 0-2.05 4.95"></path>
              </svg>
            </button>
            <button class="secondary-button active-filter-icon-button" data-control-tone="accent" data-control-emphasis="outline" id="activeFilterCycleButton" type="button" data-app-tooltip="always" data-i18n-aria-label="cycleActiveFilter" hidden @click="actions.onActiveFilterCycleButtonClick">
              <svg class="active-filter-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 7h11m0 0-3-3m3 3-3 3"></path>
                <path d="M16 17H5m0 0 3 3m-3-3 3-3"></path>
              </svg>
            </button>
            <button class="secondary-button active-filter-icon-button filter-clear-button" data-control-tone="danger" data-control-emphasis="outline" id="activeFilterExitButton" type="button" data-app-tooltip="always" data-i18n-aria-label="clearFilter" aria-label="清除筛选" @click="actions.onActiveFilterExitButtonClick">
              <svg class="active-filter-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18"></path>
              </svg>
            </button>
          </div>
        </div>
        <div class="content-update-frame entry-list-update-frame" id="entryListUpdateFrame">
          <div class="entry-list" id="entryList" data-edge-fade @pointerover="actions.onEntryListPointerover" @scroll.passive="actions.onEntryListScroll"><EntryRows /></div>
          <div class="content-update-overlay entry-list-update-overlay" id="entryListUpdateOverlay" role="status" aria-live="polite" hidden>
            <span class="content-update-indicator" data-i18n="contentUpdating">{{ tr('contentUpdating') }}</span>
          </div>
        </div>
        </section>
      </div>

      <section class="entry-detail-panel" id="entryDetailPanel"
        @focusin="actions.editor.rememberFocus" @click.capture="actions.editor.guardEdit"
        @keydown.capture="actions.editor.guardEdit" @dragstart.capture="actions.editor.guardEdit" @drop.capture="actions.editor.guardEdit" tabindex="-1" data-i18n-aria-label="entryDetail" aria-label="词条详情">
        <article class="entry-display" data-surface="content-shell" id="entryDisplay" hidden @contextmenu="actions.editor.editSection">
          <div class="entry-display-header" data-edit-section="basic" :class="{ 'partial-editing': editor.partial?.section === 'basic' }">
            <div>
              <div class="entry-title-row">
                <h3 id="displayLemma">{{ editor.entry?.lemma ?? editor.status }}</h3>
                <span class="pronunciation-pill" id="displayPronunciation" :hidden="!editor.entry?.pronunciation">{{ editor.entry?.pronunciation }}</span>
                <span class="part-badge" id="displayPart" :hidden="!editor.parts.length"><EntryTags :tags="editor.parts" /></span>
              </div>
              <div class="chip-row" id="displayTags"><EntryTags :tags="editor.tags" /></div>
            </div>
            <div class="entry-display-actions">
              <button class="secondary-button entry-list-focus-button" id="focusEntryListButton" :hidden="!editor.entry" data-control-tone="neutral" type="button" data-app-tooltip="always" data-i18n-aria-label="focusCurrentEntryInList" aria-label="在词条列表中定位当前词条" @click="actions.onFocusEntryListButtonClick">
                <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="3"></circle>
                  <path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>
                </svg>
              </button>
              <button class="secondary-button" id="openLexicalNetworkButton" :ref="network.bindTrigger" @click="network.open" :hidden="!editor.entry" data-control-tone="neutral" type="button" data-i18n="lexicalNetwork">{{ tr('lexicalNetwork') }}</button>
              <button class="secondary-button" id="editEntryButton" @click="actions.editor.beginEditEntry" :hidden="!editor.entry" data-control-tone="neutral" type="button" aria-keyshortcuts="Control+E Meta+E" data-i18n="editEntry">{{ tr('editEntry') }}</button>
            </div>
            <PartialEdit v-if="editor.partial?.section === 'basic'" :key="editor.partial.key" />
          </div>
          <EntrySections />
        </article>

        <form class="editor-panel" data-surface="content-shell" id="entryForm" @submit="actions.editor.save" @input="actions.editor.input" autocomplete="off" novalidate hidden>
          <div class="entry-editor-header">
            <p class="eyebrow" id="entryMode">{{ tr(editor.full?.id ? 'edit' : 'new') }}</p>
            <h3 class="visually-hidden" id="entryFormTitle">{{ editor.full?.id ? editor.full.lemma : tr('entry') }}</h3>
            <label class="entry-editor-lemma">
              <span data-i18n="lemma">{{ tr('lemma') }}</span>
              <textarea class="ipa-single-line" id="lemmaInput" name="lemma" rows="1" aria-required="true" maxlength="80"></textarea>
            </label>

            <label>
              <span data-i18n="pronunciation">{{ tr('pronunciation') }}</span>
              <div class="inline-field-action">
                <textarea class="ipa-single-line" id="pronunciationInput" name="pronunciation" rows="1" maxlength="120"></textarea>
                <button class="secondary-button" id="autoIpaButton" @click="actions.editor.autoIpa()" data-control-tone="neutral" type="button" data-i18n="autoIpa">{{ tr('autoIpa') }}</button>
              </div>
            </label>
            <IpaKeyboard id="ipaKeyboard" @insert="actions.editor.insertSymbol($event)" />

            <label>
              <span data-i18n="tagsLabel">{{ tr('tagsLabel') }}</span>
              <input id="tagsInput" name="tags" maxlength="180">
              <small class="field-help" data-i18n="tagsHelp">{{ tr('tagsHelp') }}</small>
            </label>
          </div>

          <template v-for="name in editor.order" :key="name">
            <section v-if="name === 'definitions'" class="display-section entry-editor-section" data-entry-form-section="definitions">
              <div class="section-heading">
                <span data-i18n="definitions">{{ tr('definitions') }}</span>
                <button class="secondary-button additive-button" data-control-tone="accent" data-control-emphasis="outline" id="addDefinitionButton" @click="editor.add" type="button" data-i18n="addDefinition">{{ tr('addDefinition') }}</button>
              </div>
              <DefinitionList v-if="editor.full" id="definitionFormList" />
            </section>

            <section v-if="name === 'etymology'" class="display-section entry-editor-section" data-entry-form-section="etymology">
              <div class="section-heading">
                <span data-i18n="etymology">{{ tr('etymology') }}</span>
              </div>
              <div class="source-reference-field">
                <label for="sourceEntryInput" data-i18n="sourceEntry">{{ tr('sourceEntry') }}</label>
                <input id="sourceEntryInput" maxlength="220">
                <div class="source-suggestions" id="sourceSuggestionBox" hidden></div>
              </div>
              <label>
                <span data-i18n="etymologyDescription">{{ tr('etymologyDescription') }}</span>
                <textarea id="etymologyDescriptionInput" rows="3"></textarea>
              </label>
            </section>

            <section v-if="name === 'derived'" class="display-section entry-editor-section" id="fullEditDerivedSection" data-entry-form-section="derived" :hidden="!editor.derived.length">
              <div class="section-heading">
                <span data-i18n="derivedEntries">{{ tr('derivedEntries') }}</span>
              </div>
              <DerivedEntries readonly id="fullEditDerived" />
            </section>

            <section v-if="name === 'morphology'" class="display-section entry-editor-section" data-entry-form-section="morphology">
              <div class="section-heading">
                <span data-i18n="morphologyDisplay">{{ tr('morphologyDisplay') }}</span>
              </div>
              <div class="entry-morphology-controls" id="entryMorphologyControls"></div>
            </section>

            <section v-if="name === 'notes'" class="display-section entry-editor-section" data-entry-form-section="notes">
              <div class="section-heading">
                <span id="entryNotesHeading" data-i18n="entryNotes">{{ tr('entryNotes') }}</span>
              </div>
              <textarea id="notesInput" name="notes" rows="4" aria-labelledby="entryNotesHeading"></textarea>
            </section>
          </template>
          <div class="form-actions entry-editor-actions">
            <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" id="deleteEntryButton" :hidden="!editor.full?.id" @click="actions.editor.deleteSelectedEntry" type="button" data-i18n="deleteEntry">{{ tr('deleteEntry') }}</button>
            <button class="secondary-button" id="cancelEditButton" @click="actions.editor.cancel" data-control-tone="neutral" type="button" data-i18n="cancel">{{ tr('cancel') }}</button>
            <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit" data-i18n="saveEntry">{{ tr('saveEntry') }}</button>
          </div>
        </form>
        <div class="content-update-overlay entry-detail-update-overlay" id="entryDetailUpdateOverlay" role="status" aria-live="polite" hidden>
          <span class="content-update-indicator" data-i18n="contentUpdating">{{ tr('contentUpdating') }}</span>
        </div>
        <div class="content-update-overlay entry-detail-update-overlay entry-save-status" id="entrySaveStatus" role="status" aria-live="polite" hidden>
          <span class="content-update-indicator" data-i18n="savingEntry">{{ tr('savingEntry') }}</span>
        </div>
      </section>
    </section>
  </section>
</template>
