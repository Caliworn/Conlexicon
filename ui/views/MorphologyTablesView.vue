<script setup lang="ts">
import MorphologyGrid from "../MorphologyGrid.vue";
import SourceField from "../SourceField.vue";
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen, views: { trial, tables: { result } } } = useWorkbench();
</script>

<template>
  <section class="view" id="morphologyTablesView" :class="{ active: state.activeView === 'morphology-tables' }" data-steady-scrollbar data-i18n-aria-label="morphologyTables" aria-label="形态表格">
    <section class="top-bar" id="morphologyTablesHeader" data-sticky-header>
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <div class="heading-line morphology-page-title">
          <h2 data-i18n="morphologyTables">{{ tr('morphologyTables') }}</h2>
          <button class="info-button" id="morphologyTablesInfoButton" data-control-tone="neutral" type="button" data-app-tooltip="always" data-i18n-aria-label="morphologyTablesInfo" aria-label="查看形态表格说明" @click="actions.onMorphologyTablesInfoButtonClick">i</button>
        </div>
      </div>
      <div class="view-header-tools" id="morphologyTablesHeaderTools" :hidden="!screen.online || !screen.hasDictionary"></div>
    </section>

    <section class="notice-panel" id="morphologyTablesNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="morphologyTablesOpenDictionaryManagerButton" type="button" data-i18n="openDictionaryManager" @click="actions.onMorphologyTablesOpenDictionaryManagerButtonClick">{{ tr('openDictionaryManager') }}</button>
    </section>

    <Teleport v-if="result" :to="result.host"><MorphologyGrid :grid="result.grid" /></Teleport>
    <Teleport v-if="trial" :key="trial.key" :to="trial.host">
      <SourceField mode="trial" :initial="trial.initial" @pick="trial.pick" />
    </Teleport>
    <section class="morphology-template-page" id="morphologyTablesPanel" :hidden="!screen.online || !screen.hasDictionary"></section>
  </section>
</template>
