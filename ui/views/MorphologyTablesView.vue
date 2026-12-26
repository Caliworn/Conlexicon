<script setup lang="ts">
import { useWorkbench } from "../application.ts";
import TemplateGrid from "../TemplateGrid.vue";
import TemplateHeader from "../TemplateHeader.vue";
import TemplateStructure from "../TemplateStructure.vue";
import TemplateRemoval from "../TemplateRemoval.vue";

const { actions, local, tr, state, screen, views: { tables } } = useWorkbench();
const { header, saving, rail, grid, removal } = tables;
const events = actions.template;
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
      <div class="view-header-tools" id="morphologyTablesHeaderTools" :hidden="!screen.online || !screen.hasDictionary"
        :inert="saving" @click="events.click" @keydown="events.keydown" @change="events.change">
        <TemplateHeader />
      </div>
    </section>

    <section class="notice-panel" id="morphologyTablesNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="morphologyTablesOpenDictionaryManagerButton" type="button" data-i18n="openDictionaryManager" @click="actions.onMorphologyTablesOpenDictionaryManagerButtonClick">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="morphology-template-page" id="morphologyTablesPanel" :hidden="!screen.online || !screen.hasDictionary" :inert="saving"
      @click="events.click" @input="events.input" @keydown="events.keydown" @contextmenu="events.contextmenu"
      @dragstart="events.dragstart" @dragover="events.dragover" @dragleave="events.dragleave" @drop="events.drop" @dragend="events.dragend">
      <div v-if="header" :key="header.key" class="morphology-page-body" :data-view="header.view">
        <TemplateStructure v-if="rail" :structure="rail" />
        <TemplateGrid v-else-if="grid" :grid="grid" :groups="header.slots" />
        <div v-else class="morphology-tables-empty">
          <p class="muted-text">{{ local("还没有形态表，先在结构视图里新建。", "No morphology tables yet. Create one in the structure view.") }}</p>
        </div>
      </div>
    </section>
    <TemplateRemoval v-if="removal" :prompt="removal" />
  </section>
</template>
