<script setup lang="ts">
import { useWorkbench } from "./application.ts";

import { vQuickInput } from "./quick-entry.ts";
import { formatText } from "../app/core/i18n.js";
import QuickRecent from "./QuickRecent.vue";

const { tr, views: { quick } } = useWorkbench();
const { active, panel, scroller, fields, locked, showTags } = quick;
function bindPanel(node: unknown) { panel.value = node instanceof HTMLElement ? node : undefined; }
function bindScroller(node: unknown) { scroller.value = node instanceof HTMLElement ? node : undefined; }
</script>

<template>
  <section class="modal-overlay" id="quickEntryDialog" :hidden="!active">
    <article class="modal-panel quick-entry-panel" id="quickEntryPanel" :ref="bindPanel" @keydown="quick.keydown" role="dialog" aria-modal="true" aria-labelledby="quickEntryTitle">
      <div class="modal-header">
        <h2 id="quickEntryTitle" data-i18n="quickEntryTitle">{{ tr('quickEntryTitle') }}</h2>
        <button class="secondary-button" id="closeQuickEntryButton" @click="quick.close" data-control-tone="neutral" type="button" data-i18n="close">{{ tr('close') }}</button>
      </div>
      <div class="quick-entry-body">
        <div class="quick-entry-main">
          <div class="quick-entry-fields" id="quickEntryFields">
            <label v-for="(row, index) in fields" :key="row.input.key" class="quick-entry-row"
              :class="{ 'is-current': row.input === active?.current }">
              <span class="quick-entry-label">{{ row.label }}</span>
              <textarea class="ipa-single-line quick-entry-input" rows="1" autocomplete="off" spellcheck="false"
                v-quick-input="row.input" v-model="row.input.text" :maxlength="row.input.max"
                :data-quick-entry-index="index" :aria-required="row.required || undefined"
                :placeholder="row.required ? tr('quickEntryRequiredPlaceholder') : ''"
                @input="quick.edited(row.input)" @compositionstart="active?.submitted?.delete(row.input)"
                @focus="active && quick.select(active, row.input)"></textarea>
              <span class="quick-entry-hint" aria-hidden="true">{{ quick.hint(row) }}</span>
            </label>
          </div>
          <p class="quick-entry-message" id="quickEntryMessage" role="status">{{ active?.message }}</p>
          <div class="quick-entry-footer">
            <label class="switch-label">
              <input id="quickEntryDefinitionTagsInput" :checked="showTags" :aria-disabled="locked || undefined"
                :data-app-tooltip="locked ? 'always' : undefined"
                :data-app-tooltip-label="locked ? tr('quickEntryDefinitionTagsLocked') : undefined"
                @click="locked && $event.preventDefault()" @change="quick.toggle()" class="switch" type="checkbox" role="switch" aria-keyshortcuts="Control+/ Meta+/">
              <span data-i18n="definitionTags">{{ tr('definitionTags') }}</span>
              <kbd class="quick-entry-shortcut">Ctrl /</kbd>
            </label>
            <p class="quick-entry-keys">
              <span><kbd>Enter</kbd> <span data-i18n="quickEntryKeyNext">{{ tr('quickEntryKeyNext') }}</span></span>
              <span><kbd>↑</kbd><kbd>↓</kbd> <span data-i18n="quickEntryKeyMove">{{ tr('quickEntryKeyMove') }}</span></span>
              <span><kbd>Tab</kbd> <span data-i18n="quickEntryKeySuggest">{{ tr('quickEntryKeySuggest') }}</span></span>
            </p>
            <div class="quick-entry-actions">
              <button class="secondary-button" id="quickEntryFullEditButton" @click="quick.transfer" data-control-tone="neutral" type="button" aria-keyshortcuts="Control+Shift+Enter Meta+Shift+Enter"><span data-i18n="quickEntryFullEdit">{{ tr('quickEntryFullEdit') }}</span><kbd class="quick-entry-shortcut">Ctrl Shift Enter</kbd></button>
              <button class="secondary-button" id="quickEntrySubmitButton" :aria-busy="active?.submitted ? true : undefined" @click="quick.submit()" data-control-tone="accent" data-control-emphasis="solid" type="button" aria-keyshortcuts="Control+Enter Meta+Enter"><span data-i18n="quickEntrySubmit">{{ tr('quickEntrySubmit') }}</span><kbd class="quick-entry-shortcut">Ctrl Enter</kbd></button>
            </div>
          </div>
        </div>
        <section class="quick-entry-recent" id="quickEntryRecent" aria-labelledby="quickEntryRecentHeading">
          <h3 class="quick-entry-recent-heading" id="quickEntryRecentHeading" data-i18n="quickEntryRecentTitle">{{ tr('quickEntryRecentTitle') }}</h3>
          <button class="quick-entry-recent-toggle" id="quickEntryRecentToggle" type="button" :aria-expanded="active?.expanded ?? false" @click="quick.toggleRecent" aria-controls="quickEntryRecentScroller">
            <svg class="nav-icon quick-entry-recent-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
            <span data-i18n="quickEntryRecentTitle">{{ tr('quickEntryRecentTitle') }}</span>
            <span class="quick-entry-recent-summary" id="quickEntryRecentSummary">
              <template v-if="active?.created.length">
                <strong>{{ active.created[0].lemma }}</strong>
                <span>· {{ formatText("quickEntryRecentSessionCount", { count: active.created.length }) }}</span>
              </template>
            </span>
          </button>
          <div class="quick-entry-recent-scroller" id="quickEntryRecentScroller" :ref="bindScroller" @scroll.passive="quick.nearEnd">
            <div class="quick-entry-recent-list" id="quickEntryRecentList">
              <template v-if="active">
                <div data-quick-entry-recent-section="session" :hidden="!active.created.length">
                  <p class="quick-entry-recent-group">{{ tr("quickEntryRecentThisSession") }}</p>
                  <QuickRecent v-for="row in active.created" :key="row.id" :entry="row" />
                </div>
                <div data-quick-entry-recent-section="earlier">
                  <p class="quick-entry-recent-group is-earlier" :hidden="!active.created.length || !active.earlier.length">{{ tr("quickEntryRecentEarlier") }}</p>
                  <QuickRecent v-for="row in active.earlier" :key="row.id" :entry="row" />
                </div>
              </template>
            </div>
            <div class="quick-entry-recent-status" id="quickEntryRecentStatus">
              <template v-if="active?.status === 'loading'">{{ tr("loading") }}</template>
              <template v-else-if="active?.status === 'error'">
                <span>{{ active.error }}</span>
                <button class="secondary-button" data-control-tone="neutral" type="button" data-quick-entry-recent-retry
                  @click="quick.loadEarlier(!active.count)">{{ tr("quickEntryRecentRetry") }}</button>
              </template>
              <template v-else-if="active?.status === 'ready' && !active.created.length && !active.earlier.length">{{ tr("quickEntryRecentEmpty") }}</template>
            </div>
          </div>
        </section>
      </div>
      <p class="visually-hidden" id="quickEntryAnnouncement" aria-live="polite">{{ active?.announcement }}</p>
    </article>
  </section>
</template>
