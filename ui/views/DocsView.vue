<script setup lang="ts">
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { docs } } = useWorkbench();
const modes = ["split", "edit", "preview"] as const;
</script>

<template>
  <section class="view docs-view" id="docsView" :class="{ active: state.activeView === 'docs' }" data-i18n-aria-label="languageDocs" aria-label="语言文档">
    <section class="top-bar">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <h2 data-i18n="languageDocs">{{ tr('languageDocs') }}</h2>
      </div>
      <div class="view-header-tools" id="docsHeaderTools" :hidden="!screen.online || !screen.hasDictionary">
        <div class="top-actions">
          <div class="segmented-control" id="docsModeControl" role="radiogroup" data-i18n-aria-label="docsModeLabel" aria-label="文档模式">
            <button v-for="mode in modes" :key="mode" data-control-tone="neutral" data-control-selection role="radio"
              :class="{ active: docs.mode === mode }" :aria-checked="docs.mode === mode" :tabindex="docs.mode === mode ? 0 : -1"
              :hidden="docs.narrow && mode === 'split'" :disabled="docs.narrow && mode === 'split'"
              type="button" :data-doc-mode="mode" @click="actions.docs.selectMode(mode)">{{ tr(mode + "Mode") }}</button>
          </div>
          <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="saveDocsButton" :hidden="docs.auto" @click="actions.docs.save()" type="button" data-i18n="saveDocs">{{ tr('saveDocs') }}</button>
        </div>
      </div>
    </section>

    <section class="notice-panel" id="docsNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="docsOpenDictionaryManagerButton" @click="actions.showView('manager')" type="button" data-i18n="openDictionaryManager">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="docs-panel" id="docsPanel" :data-mode="docs.mode" :hidden="!screen.online || !screen.hasDictionary">
      <div class="docs-editor-pane">
        <textarea id="docsMarkdownInput" @input="actions.docs.edit" @scroll.passive="actions.docs.scrollEditor" spellcheck="false"></textarea>
        <div class="docs-editor-mirror" id="docsEditorMirror" aria-hidden="true"></div>
      </div>
      <article class="markdown-preview" id="docsPreview" @scroll.passive="actions.docs.scrollPreview" @load.capture="actions.docs.imageLoaded"></article>
    </section>
  </section>
</template>
