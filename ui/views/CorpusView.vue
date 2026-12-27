<script setup lang="ts">
import CorpusEditor from "../CorpusEditor.vue";
import CorpusRows from "../CorpusRows.vue";
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { measurements: { vEdgeFade }, corpus } } = useWorkbench();
</script>

<template>
  <section :inert="screen.changing" :aria-busy="screen.changing || undefined" class="view" id="corpusView" :class="{ active: state.activeView === 'corpus' }" data-steady-scrollbar :aria-label="tr('corpus')">
    <section class="top-bar">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name :hidden="!screen.hasDictionary">{{ screen.dictionaryName }}</p>
        <div class="heading-line page-title-with-info">
          <h2>{{ tr('corpus') }}</h2>
          <button class="info-button" id="corpusSyntaxButton" @click="actions.corpus.syntax" data-control-tone="neutral" type="button" data-app-tooltip="always" :aria-label="tr('corpusSyntaxInfo')">i</button>
        </div>
      </div>
    </section>

    <section class="notice-panel" id="corpusNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3>{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="corpusOpenDictionaryManagerButton" type="button" @click="actions.showView('manager')">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="corpus-panel" id="corpusPanel" :ref="corpus.panel" :class="{ 'is-empty': corpus.view.listEmpty }" :hidden="!screen.online || !screen.hasDictionary">
      <div class="corpus-layout">
        <div class="corpus-browser-slot" id="corpusBrowserSlot" :ref="corpus.browserSlot">
          <aside class="corpus-browser" :class="{ 'has-error': corpus.view.failed }">
            <div class="corpus-browser-tools">
              <div class="corpus-search">
                <div class="corpus-search-surface" aria-hidden="true"></div>
                <input id="corpusSearchInput" :ref="corpus.searchInput" type="search"
                  @compositionstart="actions.corpus.search" @compositionend="actions.corpus.search" @input="actions.corpus.search"
                  :placeholder="tr('corpusSearchPlaceholder')" :aria-label="tr('corpusSearchPlaceholder')">
              </div>
              <button class="secondary-button corpus-new-button" data-control-tone="accent" data-control-emphasis="outline" id="newCorpusItemButton" @click="actions.corpus.create" type="button" data-app-tooltip="always" :aria-label="tr('newCorpusItem')">
                <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14"></path>
                </svg>
              </button>
            </div>
            <button v-if="corpus.view.failed" type="button" class="secondary-button" data-control-tone="neutral" @click="actions.corpus.retry">
              {{ tr("corpusRetry") }}
            </button>
            <div class="corpus-item-list" id="corpusItemList" :ref="corpus.itemList" v-edge-fade data-edge-fade data-glass-manual
                @dragstart="actions.corpus.dragStart" @dragover="actions.corpus.dragOver"
                @dragleave="actions.corpus.dragLeave" @drop="actions.corpus.drop">
              <CorpusRows />
              <div v-if="corpus.view.marker !== null" class="list-drop-marker" aria-hidden="true" :style="{ top: corpus.view.marker + 'px' }"></div>
            </div>
          </aside>
        </div>
        <section class="corpus-editor-panel" data-surface="content-shell" id="corpusEditor" :ref="corpus.editor"><CorpusEditor /></section>
      </div>
    </section>
  </section>
</template>
