<script setup lang="ts">
import CorpusRows from "../CorpusRows.vue";
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen } = useWorkbench();
</script>

<template>
  <section class="view" id="corpusView" :class="{ active: state.activeView === 'corpus' }" data-steady-scrollbar data-i18n-aria-label="corpus" aria-label="语料库">
    <section class="top-bar">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <div class="heading-line page-title-with-info">
          <h2 data-i18n="corpus">{{ tr('corpus') }}</h2>
          <button class="info-button" id="corpusSyntaxButton" data-control-tone="neutral" type="button" data-app-tooltip="always" data-i18n-aria-label="corpusSyntaxInfo" aria-label="查看语料格式说明">i</button>
        </div>
      </div>
    </section>

    <section class="notice-panel" id="corpusNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="corpusOpenDictionaryManagerButton" type="button" data-i18n="openDictionaryManager" @click="actions.onCorpusOpenDictionaryManagerButtonClick">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="corpus-panel" id="corpusPanel" :hidden="!screen.online || !screen.hasDictionary">
      <div class="corpus-layout">
        <div class="corpus-browser-slot" id="corpusBrowserSlot">
          <aside class="corpus-browser">
            <div class="corpus-browser-tools">
              <div class="corpus-search">
                <div class="corpus-search-surface" aria-hidden="true"></div>
                <input id="corpusSearchInput" type="search" data-i18n-placeholder="corpusSearchPlaceholder" data-i18n-aria-label="corpusSearchPlaceholder" placeholder="搜索语料" aria-label="搜索语料">
              </div>
              <button class="secondary-button corpus-new-button" data-control-tone="accent" data-control-emphasis="outline" id="newCorpusItemButton" type="button" data-app-tooltip="always" data-i18n-aria-label="newCorpusItem" aria-label="新建语料">
                <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14"></path>
                </svg>
              </button>
            </div>
            <div class="corpus-item-list" id="corpusItemList" data-edge-fade><CorpusRows /></div>
          </aside>
        </div>
        <section class="corpus-editor-panel" data-surface="content-shell" id="corpusEditor"></section>
      </div>
    </section>
  </section>
</template>
