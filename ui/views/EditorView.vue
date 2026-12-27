<script setup lang="ts">
import { vField } from "../native.ts";
import EntryToolbar from "../EntryToolbar.vue";
import EntryMorphology from "../EntryMorphology.vue";
import SourceField from "../SourceField.vue";
import EntryRows from "../EntryRows.vue";
import EntryTags from "../EntryTags.vue";
import EntrySections from "../EntrySections.vue";
import DerivedEntries from "../DerivedEntries.vue";
import PartialEdit from "../PartialEdit.vue";
import DefinitionList from "../DefinitionList.vue";
import IpaKeyboard from "../IpaKeyboard.vue";
import { useWorkbench } from "../application.ts";
import BackendNotice from "../BackendNotice.vue";

const { actions, tr, local, state, screen, views: { measurements: { vEdgeFade }, shell, reading, morphology: { current }, editor, network } } = useWorkbench();
const listRequest = reading.list.view, detailRequest = reading.detail.view;
</script>

<template>
  <section class="view" id="editorView" :class="{ active: state.activeView === 'editor' }" data-steady-scrollbar :aria-label="tr('entryEditor')">
    <section class="top-bar" id="editorTopBar" :hidden="!screen.online || !screen.hasDictionary">
      <div class="dictionary-heading">
        <p class="eyebrow" id="dictionaryMeta">{{ screen.dictionaryMeta }}</p>
        <div class="dictionary-title-row">
          <h2 id="dictionaryTitle">{{ screen.dictionaryName }}</h2>
        </div>
      </div>
    </section>

    <BackendNotice />

    <section class="notice-panel" id="emptyDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3>{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="emptyCreateDictionaryButton" type="button" @click="actions.showView('manager')">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="content-grid" id="editorContentGrid" :ref="shell.contentGrid" data-browser-state="expanded" :hidden="!screen.online || !screen.hasDictionary">
      <div class="entry-browser-slot" id="entryBrowserSlot" :ref="shell.listSlot">
        <section class="entry-browser view-browser" id="entryBrowser" :ref="shell.entries"
          :hidden="shell.ui.mobile && shell.ui.drawer !== 'entries'" :aria-label="tr('entryBrowser')">
          <EntryToolbar />
          <!-- The rail manages a class on this element. A dynamic class
               patch here would erase the rail's reserved width. -->
          <div class="content-update-frame entry-list-update-frame" id="entryListUpdateFrame" :inert="screen.changing" :ref="shell.listFrame"
            :data-updating="listRequest.showing || undefined" :aria-busy="listRequest.pending">
            <div class="entry-list" id="entryList" :ref="shell.entryList" v-edge-fade data-edge-fade data-glass-manual @pointerover="actions.onEntryListPointerover" @scroll.passive="actions.onEntryListScroll"><EntryRows /></div>
            <div class="content-update-overlay entry-list-update-overlay" id="entryListUpdateOverlay" role="status" aria-live="polite" :hidden="!listRequest.showing">
              <span class="content-update-indicator">{{ tr('contentUpdating') }}</span>
            </div>
          </div>
        </section>
      </div>

      <section class="entry-detail-panel" id="entryDetailPanel" :ref="shell.detail"
        :class="{ 'content-updating': detailRequest.showing }" :aria-busy="detailRequest.pending"
        @focusin="actions.editor.rememberFocus" @click.capture="actions.editor.guardEdit"
        @keydown.capture="actions.editor.guardEdit" @dragstart.capture="actions.editor.guardEdit" @drop.capture="actions.editor.guardEdit" tabindex="-1" :aria-label="tr('entryDetail')">
        <article class="entry-display" data-surface="content-shell" id="entryDisplay" :inert="screen.changing || detailRequest.retained" :hidden="!editor.display" @contextmenu="actions.editor.editSection">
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
              <button v-if="editor.failed" type="button" class="secondary-button" data-control-tone="neutral" @click="actions.retryDetail">
                {{ local("重新读取详情", "Retry details") }}
              </button>
              <button class="secondary-button entry-list-focus-button" id="focusEntryListButton" :hidden="!editor.entry" data-control-tone="neutral" type="button" data-app-tooltip="always" :aria-label="tr('focusCurrentEntryInList')" @click="actions.onFocusEntryListButtonClick">
                <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="3"></circle>
                  <path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>
                </svg>
              </button>
              <button class="secondary-button" id="openLexicalNetworkButton" :ref="network.bindTrigger" @click="network.open" :hidden="!editor.entry" data-control-tone="neutral" type="button">{{ tr('lexicalNetwork') }}</button>
              <button class="secondary-button" id="editEntryButton" :ref="editor.editButton" @click="actions.editor.beginEditEntry" :hidden="!editor.entry" data-control-tone="neutral" type="button" aria-keyshortcuts="Control+E Meta+E">{{ tr('editEntry') }}</button>
            </div>
            <PartialEdit v-if="editor.partial?.section === 'basic'" :key="editor.partial.key" />
          </div>
          <EntrySections />
        </article>

        <form class="editor-panel" data-surface="content-shell" id="entryForm" :ref="editor.fullForm" @submit="actions.editor.save" @input="actions.editor.input" autocomplete="off" novalidate :hidden="!editor.full">
          <div class="entry-editor-header">
            <p class="eyebrow" id="entryMode">{{ tr(editor.full?.id ? 'edit' : 'new') }}</p>
            <h3 class="visually-hidden" id="entryFormTitle">{{ editor.full?.id ? editor.full.lemma : tr('entry') }}</h3>
            <label class="entry-editor-lemma">
              <span>{{ tr('lemma') }}</span>
              <textarea class="ipa-single-line" id="lemmaInput" v-field="editor.controls.lemma" :key="editor.controls.key" name="lemma" rows="1" aria-required="true" maxlength="80"></textarea>
            </label>

            <label>
              <span>{{ tr('pronunciation') }}</span>
              <div class="inline-field-action">
                <textarea class="ipa-single-line" id="pronunciationInput" v-field="editor.controls.pronunciation" :key="editor.controls.key" name="pronunciation" rows="1" maxlength="120"></textarea>
                <button class="secondary-button" id="autoIpaButton" @click="actions.editor.autoIpa(editor.controls.pronunciation.input, editor.controls.lemma.input)" data-control-tone="neutral" type="button">{{ tr('autoIpa') }}</button>
              </div>
            </label>
            <IpaKeyboard id="ipaKeyboard" @insert="actions.editor.insertSymbol($event, editor.controls.pronunciation.input)" />

            <label>
              <span>{{ tr('tagsLabel') }}</span>
              <input id="tagsInput" v-field="editor.controls.tags" :key="editor.controls.key" name="tags" maxlength="180">
              <small class="field-help">{{ tr('tagsHelp') }}</small>
            </label>
          </div>

          <template v-for="name in editor.order" :key="name">
            <section v-if="name === 'definitions'" class="display-section entry-editor-section" data-entry-form-section="definitions">
              <div class="section-heading">
                <span>{{ tr('definitions') }}</span>
                <button class="secondary-button additive-button" data-control-tone="accent" data-control-emphasis="outline" id="addDefinitionButton" @click="editor.add" type="button">{{ tr('addDefinition') }}</button>
              </div>
              <DefinitionList v-if="editor.full" id="definitionFormList" />
            </section>

            <section v-if="name === 'etymology'" class="display-section entry-editor-section" data-entry-form-section="etymology">
              <div class="section-heading">
                <span>{{ tr('etymology') }}</span>
              </div>
              <SourceField mode="full" />
              <label>
                <span>{{ tr('etymologyDescription') }}</span>
                <textarea id="etymologyDescriptionInput" v-field="editor.controls.description" :key="editor.controls.key" rows="3"></textarea>
              </label>
            </section>

            <section v-if="name === 'derived'" class="display-section entry-editor-section" id="fullEditDerivedSection" data-entry-form-section="derived" :hidden="!editor.derived.length">
              <div class="section-heading">
                <span>{{ tr('derivedEntries') }}</span>
              </div>
              <DerivedEntries readonly id="fullEditDerived" />
            </section>

            <section v-if="name === 'morphology'" class="display-section entry-editor-section" data-entry-form-section="morphology">
              <div class="section-heading">
                <span>{{ tr('morphologyDisplay') }}</span>
              </div>
              <div class="entry-morphology-controls" id="entryMorphologyControls">
              <EntryMorphology v-if="current.form?.view.kind === 'full'" :key="current.form.view.key" :form="current.form" />
            </div>
            </section>

            <section v-if="name === 'notes'" class="display-section entry-editor-section" data-entry-form-section="notes">
              <div class="section-heading">
                <span id="entryNotesHeading">{{ tr('entryNotes') }}</span>
              </div>
              <textarea id="notesInput" v-field="editor.controls.notes" :key="editor.controls.key" name="notes" rows="4" aria-labelledby="entryNotesHeading"></textarea>
            </section>
          </template>
          <div class="form-actions entry-editor-actions">
            <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" id="deleteEntryButton" :hidden="!editor.full?.id" @click="actions.editor.deleteSelectedEntry" type="button">{{ tr('deleteEntry') }}</button>
            <button class="secondary-button" id="cancelEditButton" @click="actions.editor.cancel" data-control-tone="neutral" type="button">{{ tr('cancel') }}</button>
            <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit">{{ tr('saveEntry') }}</button>
          </div>
        </form>
        <div class="content-update-overlay entry-detail-update-overlay" id="entryDetailUpdateOverlay" role="status" aria-live="polite" :hidden="!detailRequest.showing">
          <span class="content-update-indicator">{{ tr('contentUpdating') }}</span>
        </div>
        <div class="content-update-overlay entry-detail-update-overlay entry-save-status" id="entrySaveStatus" role="status" aria-live="polite" :hidden="!editor.saving">
          <span class="content-update-indicator">{{ tr('savingEntry') }}</span>
        </div>
      </section>
    </section>
  </section>
</template>
