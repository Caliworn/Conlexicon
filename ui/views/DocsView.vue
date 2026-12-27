<script setup lang="ts">
import { onMounted, onBeforeUnmount, useTemplateRef } from "vue";
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { docs } } = useWorkbench();
const { display } = docs;
const panel = useTemplateRef<HTMLElement>("panel");
const input = useTemplateRef<HTMLTextAreaElement>("input");
const modeControl = useTemplateRef<HTMLElement>("modeControl");
const preview = useTemplateRef<HTMLElement>("preview");
const mirror = useTemplateRef<HTMLElement>("mirror");
let release: (() => void) | undefined;
onMounted(() => {
  if (!panel.value || !input.value || !modeControl.value || !preview.value || !mirror.value) {
    throw new Error("Missing document pane");
  }
  release = docs.mount({
    panel: panel.value, input: input.value, modeControl: modeControl.value,
    preview: preview.value, mirror: mirror.value,
  });
});
onBeforeUnmount(() => release?.());
const editEvents = docs.composition.edits(actions.docs.edit);

const modes = ["split", "edit", "preview"] as const;
</script>

<template>
  <section :inert="screen.changing" :aria-busy="screen.changing || undefined" class="view docs-view" id="docsView" :class="{ active: state.activeView === 'docs' }" :aria-label="tr('languageDocs')">
    <section class="top-bar">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name :hidden="!screen.hasDictionary">{{ screen.dictionaryName }}</p>
        <h2>{{ tr('languageDocs') }}</h2>
      </div>
      <div class="view-header-tools" id="docsHeaderTools" :hidden="!screen.online || !screen.hasDictionary">
        <div class="top-actions">
          <div class="segmented-control" ref="modeControl" id="docsModeControl" role="radiogroup" :aria-label="tr('docsModeLabel')">
            <button v-for="mode in modes" :key="mode" data-control-tone="neutral" data-control-selection role="radio"
              :class="{ active: display.mode === mode }" :aria-checked="display.mode === mode" :tabindex="display.mode === mode ? 0 : -1"
              :hidden="display.narrow && mode === 'split'" :disabled="display.narrow && mode === 'split'"
              type="button" :data-doc-mode="mode" @click="docs.selectMode(mode)">{{ tr(mode + "Mode") }}</button>
          </div>
          <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="saveDocsButton" :hidden="display.auto" @click="actions.docs.save()" type="button">{{ tr('saveDocs') }}</button>
        </div>
      </div>
    </section>

    <section class="notice-panel" id="docsNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3>{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="docsOpenDictionaryManagerButton" @click="actions.showView('manager')" type="button">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="docs-panel" ref="panel" id="docsPanel" :data-mode="display.mode" :hidden="!screen.online || !screen.hasDictionary">
      <div class="docs-editor-pane">
        <textarea ref="input" id="docsMarkdownInput" :aria-label="tr('languageDocs') + ' · Markdown'" @input="docs.edit" v-on="editEvents" @scroll.passive="docs.scrollEditor" spellcheck="false"></textarea>
        <div class="docs-editor-mirror" ref="mirror" id="docsEditorMirror" aria-hidden="true"></div>
      </div>
      <article class="markdown-preview" ref="preview" id="docsPreview" @scroll.passive="docs.scrollPreview" @load.capture="docs.imageLoaded"></article>
    </section>
  </section>
</template>
