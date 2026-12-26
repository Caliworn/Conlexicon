<script setup lang="ts">
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { forms, functions } } = useWorkbench();
</script>

<template>
  <section class="view" id="morphologyFunctionsView" :class="{ active: state.activeView === 'morphology-functions' }" :aria-label="tr('morphologyFunctions')">
    <section class="top-bar">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name :hidden="!screen.hasDictionary">{{ screen.dictionaryName }}</p>
        <h2>{{ tr('morphologyFunctions') }}</h2>
      </div>
    </section>

    <section class="notice-panel" id="morphologyFunctionsNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3>{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="morphologyFunctionsOpenDictionaryManagerButton" @click="actions.showView('manager')"  type="button">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="editor-panel tool-config-panel" id="morphologyFunctionsPanel" :inert="screen.configLocked" :aria-busy="screen.configLocked || undefined" :hidden="!screen.online || !screen.hasDictionary">
      <form id="morphologyFunctionsForm" :ref="forms.functions" @submit.prevent="actions.functions.submit" autocomplete="off">
        <section class="settings-section morphology-function-section" data-surface="content-shell">
          <div class="form-heading compact-heading">
            <div>
              <h3>{{ tr('morphologyFunctionObjects') }}</h3>
            </div>
          </div>
          <label>
            <span>{{ tr('morphologyLeftVObjects') }}</span>
            <input id="morphologyLeftVObjectsInput" v-model="functions.leftV">
          </label>
          <label>
            <span>{{ tr('morphologyRightVObjects') }}</span>
            <input id="morphologyRightVObjectsInput" v-model="functions.rightV">
          </label>
          <p class="field-help">{{ tr('morphologyFunctionObjectsHelp') }}</p>
        </section>
        <div class="form-actions">
          <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit">{{ tr('saveConfig') }}</button>
        </div>
      </form>
    </section>
  </section>
</template>
