<script setup lang="ts">
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { forms, manager } } = useWorkbench();
const { draft } = manager;
const { configure, activate, exportDictionary, importData, remove, prepareNewDictionary } = actions.manager;
</script>

<template>
  <section class="view" id="dictionaryManagerView" :class="{ active: state.activeView === 'manager' }" :aria-label="tr('dictionaryManager')">
    <section class="top-bar">
      <div>
      <p class="eyebrow">{{ tr('dictionaryManagerEyebrow') }}</p>
        <h2>{{ tr('dictionaryManager') }}</h2>
      </div>
      <div class="top-actions">
        <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="addDictionaryButton" :disabled="!screen.online || screen.changing" @click="prepareNewDictionary" type="button">{{ tr('newDictionary') }}</button>
        <label class="secondary-button file-trigger" data-control-tone="neutral">
          <span>{{ tr('importJson') }}</span>
          <input id="importInput" :disabled="!screen.online || screen.changing" @change="importData" type="file" accept="application/json,.json" :aria-label="tr('importJson')">
        </label>
      </div>
    </section>

    <section class="notice-panel" id="managerBackendNotice" :hidden="screen.online">
      <p class="eyebrow">{{ tr('backendOffline') }}</p>
      <h3>{{ tr('managerNeedsBackend') }}</h3>
      <p id="managerBackendNoticeText">{{ screen.backendMessage }}</p>
    </section>

    <section class="manager-grid" id="managerGrid" :inert="screen.changing" :hidden="!screen.online">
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

      <section class="editor-panel" :aria-label="tr('dictionaryConfig')">
        <form id="dictionaryForm" :ref="forms.manager" @submit.prevent="actions.manager.submit" autocomplete="off">
          <input id="dictionaryId" :value="draft.id" type="hidden">
          <div class="form-heading">
            <div>
              <p class="eyebrow" id="dictionaryMode">{{ tr(draft.id ? "config" : "new") }}</p>
              <h3 id="dictionaryFormTitle">{{ manager.title || tr("newDictionary") }}</h3>
            </div>
            <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" id="deleteDictionaryButton" :hidden="!draft.id" @click="remove" type="button">{{ tr('deleteDictionary') }}</button>
          </div>
          <label>
            <span>{{ tr('name') }}</span>
            <input id="dictionaryNameInput" v-model="draft.name" required maxlength="80">
          </label>
          <label>
            <span>{{ tr('language') }}</span>
            <input id="dictionaryLanguageInput" v-model="draft.language" maxlength="80">
          </label>
          <label>
            <span>{{ tr('description') }}</span>
            <textarea id="dictionaryDescriptionInput" v-model="draft.description" rows="4"></textarea>
          </label>
          <div class="form-actions">
            <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit">{{ tr('saveConfig') }}</button>
          </div>
        </form>
      </section>
    </section>
  </section>
</template>
