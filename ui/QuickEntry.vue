<script setup lang="ts">
import { useWorkbench } from "./application.ts";

const { tr } = useWorkbench();
</script>

<template>
  <section class="modal-overlay" id="quickEntryDialog" hidden>
    <article class="modal-panel quick-entry-panel" id="quickEntryPanel" role="dialog" aria-modal="true" aria-labelledby="quickEntryTitle">
      <div class="modal-header">
        <h2 id="quickEntryTitle" data-i18n="quickEntryTitle">{{ tr('quickEntryTitle') }}</h2>
        <button class="secondary-button" id="closeQuickEntryButton" data-control-tone="neutral" type="button" data-i18n="close">{{ tr('close') }}</button>
      </div>
      <div class="quick-entry-body">
        <div class="quick-entry-main">
          <div class="quick-entry-fields" id="quickEntryFields"></div>
          <p class="quick-entry-message" id="quickEntryMessage" role="status"></p>
          <div class="quick-entry-footer">
            <label class="switch-label">
              <input id="quickEntryDefinitionTagsInput" class="switch" type="checkbox" role="switch" aria-keyshortcuts="Control+/ Meta+/">
              <span data-i18n="definitionTags">{{ tr('definitionTags') }}</span>
              <kbd class="quick-entry-shortcut">Ctrl /</kbd>
            </label>
            <p class="quick-entry-keys">
              <span><kbd>Enter</kbd> <span data-i18n="quickEntryKeyNext">{{ tr('quickEntryKeyNext') }}</span></span>
              <span><kbd>↑</kbd><kbd>↓</kbd> <span data-i18n="quickEntryKeyMove">{{ tr('quickEntryKeyMove') }}</span></span>
              <span><kbd>Tab</kbd> <span data-i18n="quickEntryKeySuggest">{{ tr('quickEntryKeySuggest') }}</span></span>
            </p>
            <div class="quick-entry-actions">
              <button class="secondary-button" id="quickEntryFullEditButton" data-control-tone="neutral" type="button" aria-keyshortcuts="Control+Shift+Enter Meta+Shift+Enter"><span data-i18n="quickEntryFullEdit">{{ tr('quickEntryFullEdit') }}</span><kbd class="quick-entry-shortcut">Ctrl Shift Enter</kbd></button>
              <button class="secondary-button" id="quickEntrySubmitButton" data-control-tone="accent" data-control-emphasis="solid" type="button" aria-keyshortcuts="Control+Enter Meta+Enter"><span data-i18n="quickEntrySubmit">{{ tr('quickEntrySubmit') }}</span><kbd class="quick-entry-shortcut">Ctrl Enter</kbd></button>
            </div>
          </div>
        </div>
        <section class="quick-entry-recent" id="quickEntryRecent" aria-labelledby="quickEntryRecentHeading">
          <h3 class="quick-entry-recent-heading" id="quickEntryRecentHeading" data-i18n="quickEntryRecentTitle">{{ tr('quickEntryRecentTitle') }}</h3>
          <button class="quick-entry-recent-toggle" id="quickEntryRecentToggle" type="button" aria-expanded="false" aria-controls="quickEntryRecentScroller">
            <svg class="nav-icon quick-entry-recent-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
            <span data-i18n="quickEntryRecentTitle">{{ tr('quickEntryRecentTitle') }}</span>
            <span class="quick-entry-recent-summary" id="quickEntryRecentSummary"></span>
          </button>
          <div class="quick-entry-recent-scroller" id="quickEntryRecentScroller">
            <div class="quick-entry-recent-list" id="quickEntryRecentList"></div>
            <div class="quick-entry-recent-status" id="quickEntryRecentStatus"></div>
          </div>
        </section>
      </div>
      <p class="visually-hidden" id="quickEntryAnnouncement" aria-live="polite"></p>
    </article>
  </section>
</template>
