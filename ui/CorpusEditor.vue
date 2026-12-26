<script setup lang="ts">
import { type ObjectDirective } from "vue";
import { useWorkbench } from "./application.ts";
import { vField } from "./editor.ts";
import MeaningSummary from "./MeaningSummary.vue";
import { observeAutoHeightTextareas } from "../app/core/dom.js";
import { GlossView } from "../app/components/gloss-view.js";
import { glossSourceStart } from "../lib/gloss-model.mts";

const { actions: { corpus }, tr, views: { corpus: { view } } } = useWorkbench();
const vFit: ObjectDirective<HTMLFormElement> = {
  mounted(form) { observeAutoHeightTextareas(form); },
};
function format(command: string) {
  const box = view.fields?.content.input;
  if (box) GlossView.applyInlineMark(box, command);
}
function jump(event: MouseEvent) {
  if (!(event.ctrlKey || event.metaKey) || !(event.target instanceof Element)) return;
  const mark = event.target.closest<HTMLElement>("[data-gloss-source]");
  const input = view.fields?.content.input;
  if (!input || !mark) return;
  const { glossSource: area, glossIndex: index, glossLine: line } = mark.dataset;
  if (area !== "plain" && area !== "raw" && area !== "preamble" && area !== "gla"
    && area !== "glb" && area !== "glc" && area !== "ft") return;
  const start = glossSourceStart(input.value, { area, index: Number(index), line: Number(line) });
  if (start < 0) return;
  input.setSelectionRange(start, start);
  input.focus();
}
</script>
<template>
  <form v-if="view.fields" v-fit :key="view.fields.key" class="corpus-form" :data-corpus-item-id="view.id"
    autocomplete="off" @submit.prevent="corpus.save" @input="corpus.edited">
    <div class="form-heading compact-heading">
      <div>
        <p class="eyebrow" data-i18n="corpusItem">{{ tr("corpusItem") }}</p>
        <p class="corpus-item-meta" data-corpus-meta>{{ view.group }}</p>
      </div>
      <div class="corpus-item-actions" data-corpus-saved-actions :hidden="!view.id">
        <button class="secondary-button" data-control-tone="neutral" type="button" data-action="copy-corpus-expex"
          @click="corpus.copy">{{ tr("copyExpex") }}</button>
        <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-action="delete-corpus-item"
          @click="corpus.remove">{{ tr("deleteCorpusItem") }}</button>
      </div>
    </div>
    <!-- GlossView escapes every source token, including invalid source and parse hints.
         Only its fixed alignment markup and numeric source positions become HTML. -->
    <div class="corpus-rendered" data-corpus-preview @click="jump" v-html="view.preview"></div>
    <div class="form-grid">
      <label><span>{{ tr("corpusItemName") }}</span><input v-field="view.fields.name" data-field="name" maxlength="160"></label>
      <label><span>{{ tr("corpusItemGroup") }}</span><input v-field="view.fields.group" data-field="group" maxlength="160" list="corpusGroupOptions"></label>
    </div>
    <datalist id="corpusGroupOptions"><option v-for="name in view.groups" :key="name" :value="name"></option></datalist>
    <div class="corpus-content-field">
      <div class="corpus-content-head">
        <label for="corpusContentInput">{{ tr("corpusItemContent") }}</label>
        <div class="gloss-format-tools" role="toolbar" :aria-label="tr('glossFormatTools')">
          <button v-for="tool in GlossView.formatCommands" :key="tool.command" type="button" data-control-tone="neutral"
            class="secondary-button gloss-format-button" :data-gloss-command="tool.command" :aria-label="tr(tool.label)"
            :aria-keyshortcuts="'Control+' + tool.key.toUpperCase() + ' Meta+' + tool.key.toUpperCase()"
            data-app-tooltip="always" :data-app-tooltip-label="tr(tool.label) + '  Ctrl ' + tool.key.toUpperCase()"
            @mousedown.prevent @click="format(tool.command)">
            <b v-if="tool.command === 'textbf'" aria-hidden="true">B</b>
            <i v-else-if="tool.command === 'textit'" aria-hidden="true">I</i>
            <span v-else class="gloss-format-small-caps" aria-hidden="true">Sc</span>
          </button>
        </div>
      </div>
      <textarea v-field="view.fields.content" id="corpusContentInput" data-field="content" data-gloss-format
        data-auto-height rows="7" spellcheck="false"></textarea>
    </div>
    <div class="form-actions" data-corpus-save-actions :hidden="view.autoSave">
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="button"
        data-action="save-corpus-item" @click="corpus.save">{{ tr("saveCorpus") }}</button>
    </div>
    <section class="corpus-subsection">
      <div class="subsection-title"><h3>{{ tr("corpusItemLinks") }}</h3></div>
      <div class="corpus-link-list" data-corpus-links>
        <p v-if="view.linkStatus" class="muted-text">{{ tr(view.linkStatus) }}</p>
        <ul v-else>
          <li v-for="link in view.links" :key="link.definitionId">
            <span class="corpus-link-text"><strong>{{ link.lemma }}</strong> <MeaningSummary :items="[link.summary]" /></span>
            <span class="corpus-link-actions">
              <button class="secondary-button" data-control-tone="neutral" type="button" :data-corpus-open-entry="link.entryId"
                @click="corpus.openEntry(link.entryId)">{{ tr("openEntry") }}</button>
              <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" type="button"
                :data-corpus-unlink="link.definitionId" data-app-tooltip="always" :aria-label="tr('unlinkExample')"
                @click="corpus.unlink(link.definitionId)">
                <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71M8 2v3M2 8h3M16 19v3M19 16h3"></path></svg>
              </button>
            </span>
          </li>
        </ul>
      </div>
    </section>
  </form>
  <p v-else class="corpus-empty-editor">{{ view.empty }}</p>
</template>
