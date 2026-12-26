<script setup lang="ts">
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { functions } } = useWorkbench();
</script>

<template>
  <section class="view" id="morphologyFunctionsView" :class="{ active: state.activeView === 'morphology-functions' }" data-i18n-aria-label="morphologyFunctions" aria-label="形态函数">
    <section class="top-bar">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <h2 data-i18n="morphologyFunctions">{{ tr('morphologyFunctions') }}</h2>
      </div>
    </section>

    <section class="notice-panel" id="morphologyFunctionsNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="morphologyFunctionsOpenDictionaryManagerButton" @click="actions.showView('manager')"  type="button" data-i18n="openDictionaryManager">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="editor-panel tool-config-panel" id="morphologyFunctionsPanel" :hidden="!screen.online || !screen.hasDictionary">
      <form id="morphologyFunctionsForm" autocomplete="off">
        <section class="settings-section morphology-function-section" data-surface="content-shell">
          <div class="form-heading compact-heading">
            <div>
              <h3 data-i18n="morphologyFunctionObjects">{{ tr('morphologyFunctionObjects') }}</h3>
            </div>
          </div>
          <label>
            <span data-i18n="morphologyLeftVObjects">{{ tr('morphologyLeftVObjects') }}</span>
            <input id="morphologyLeftVObjectsInput" v-model="functions.leftV">
          </label>
          <label>
            <span data-i18n="morphologyRightVObjects">{{ tr('morphologyRightVObjects') }}</span>
            <input id="morphologyRightVObjectsInput" v-model="functions.rightV">
          </label>
          <p class="field-help" data-i18n="morphologyFunctionObjectsHelp">{{ tr('morphologyFunctionObjectsHelp') }}</p>
        </section>
        <div class="form-actions">
          <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit" data-i18n="saveConfig">{{ tr('saveConfig') }}</button>
        </div>
      </form>
    </section>
  </section>
</template>
