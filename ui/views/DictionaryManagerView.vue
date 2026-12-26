<script setup lang="ts">
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { manager } } = useWorkbench();
const { draft } = manager;
const { configure, activate, exportDictionary, importData, remove, prepareNewDictionary } = actions.manager;
</script>

<template>
  <section class="view" id="dictionaryManagerView" :class="{ active: state.activeView === 'manager' }" data-i18n-aria-label="dictionaryManager" aria-label="词典管理">
    <section class="top-bar">
      <div>
      <p class="eyebrow" data-i18n="dictionaryManagerEyebrow">{{ tr('dictionaryManagerEyebrow') }}</p>
        <h2 data-i18n="dictionaryManager">{{ tr('dictionaryManager') }}</h2>
      </div>
      <div class="top-actions">
        <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="addDictionaryButton" @click="prepareNewDictionary" type="button" data-i18n="newDictionary">{{ tr('newDictionary') }}</button>
        <label class="secondary-button file-trigger" data-control-tone="neutral">
          <span data-i18n="importJson">{{ tr('importJson') }}</span>
          <input id="importInput" @change="importData" type="file" accept="application/json,.json" data-i18n-aria-label="importJson" aria-label="导入 JSON">
        </label>
      </div>
    </section>

    <section class="notice-panel" id="managerBackendNotice" hidden>
      <p class="eyebrow" data-i18n="backendOffline">{{ tr('backendOffline') }}</p>
      <h3 data-i18n="managerNeedsBackend">{{ tr('managerNeedsBackend') }}</h3>
      <p id="managerBackendNoticeText">请先启动 server.js，然后访问 http://localhost:4173/。</p>
    </section>

    <section class="manager-grid" id="managerGrid" :hidden="!screen.online">
      <div class="manager-list" id="dictionaryManagerList">
        <div v-if="manager.message" class="empty-state"><strong>{{ manager.message }}</strong></div>
        <article v-for="card in manager.cards" :key="card.id" :data-dictionary-id="card.id"
          class="dictionary-manager-card" :class="{ selected: card.id === state.selectedDictionaryConfigId }">
          <div>
            <strong>{{ card.name }}</strong>
            <small>{{ card.stats }}</small>
          </div>
          <p>{{ card.description || tr("noDescription") }}</p>
          <div class="card-actions">
            <button type="button" class="secondary-button" data-control-tone="neutral" data-action="config" @click="configure(card.id)">{{ tr("config") }}</button>
            <button type="button" class="secondary-button" data-control-tone="neutral" data-action="export" @click="exportDictionary(card.id)">{{ tr("exportJson") }}</button>
            <button v-if="card.id === state.activeDictionaryId" type="button" class="primary-button current-dictionary-button"
              data-control-tone="accent" data-control-emphasis="solid" aria-current="true" disabled>{{ tr("current") }}</button>
            <button v-else type="button" class="secondary-button" data-control-tone="neutral" data-action="activate" @click="activate(card.id)">{{ tr("setCurrent") }}</button>
          </div>
        </article>
      </div>

      <section class="editor-panel" data-i18n-aria-label="dictionaryConfig" aria-label="词典配置">
        <form id="dictionaryForm" autocomplete="off">
          <input id="dictionaryId" :value="draft.id" type="hidden">
          <div class="form-heading">
            <div>
              <p class="eyebrow" id="dictionaryMode">{{ tr(draft.id ? "config" : "new") }}</p>
              <h3 id="dictionaryFormTitle">{{ manager.title || tr("newDictionary") }}</h3>
            </div>
            <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" id="deleteDictionaryButton" :hidden="!draft.id" @click="remove" type="button" data-i18n="deleteDictionary">{{ tr('deleteDictionary') }}</button>
          </div>
          <label>
            <span data-i18n="name">{{ tr('name') }}</span>
            <input id="dictionaryNameInput" v-model="draft.name" required maxlength="80">
          </label>
          <label>
            <span data-i18n="language">{{ tr('language') }}</span>
            <input id="dictionaryLanguageInput" v-model="draft.language" maxlength="80">
          </label>
          <label>
            <span data-i18n="description">{{ tr('description') }}</span>
            <textarea id="dictionaryDescriptionInput" v-model="draft.description" rows="4"></textarea>
          </label>
          <div class="form-actions">
            <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit" data-i18n="saveConfig">{{ tr('saveConfig') }}</button>
          </div>
        </form>
      </section>
    </section>
  </section>
</template>
