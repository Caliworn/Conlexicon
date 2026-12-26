<script setup lang="ts">
import { useWorkbench } from "../application.ts";
import TemplateGrid from "../TemplateGrid.vue";
import TemplateHeader from "../TemplateHeader.vue";
import TemplateStructure from "../TemplateStructure.vue";
import TemplateRemoval from "../TemplateRemoval.vue";

const { actions, local, tr, state, screen, views: { measurements: { vSticky }, tables } } = useWorkbench();
const { header, saving, rail, grid, removal } = tables;
const events = actions.template;
</script>

<template>
  <section :inert="screen.editorsLocked" :aria-busy="screen.editorsLocked || undefined" class="view" id="morphologyTablesView" :class="{ active: state.activeView === 'morphology-tables' }" data-steady-scrollbar :aria-label="tr('morphologyTables')">
    <section class="top-bar" id="morphologyTablesHeader" :ref="tables.bar" v-sticky data-sticky-header>
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name :hidden="!screen.hasDictionary">{{ screen.dictionaryName }}</p>
        <div class="heading-line morphology-page-title">
          <h2>{{ tr('morphologyTables') }}</h2>
          <button class="info-button" id="morphologyTablesInfoButton" data-control-tone="neutral" type="button" data-app-tooltip="always" :aria-label="tr('morphologyTablesInfo')" @click="actions.onMorphologyTablesInfoButtonClick">i</button>
        </div>
      </div>
      <div class="view-header-tools" id="morphologyTablesHeaderTools" :ref="tables.tools" :hidden="!screen.online || !screen.hasDictionary"
        :inert="saving" :aria-busy="saving" @keydown="events.keydown">
        <TemplateHeader />
      </div>
    </section>

    <section class="notice-panel" id="morphologyTablesNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3>{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="morphologyTablesOpenDictionaryManagerButton" type="button" @click="actions.showView('manager')">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="morphology-template-page" id="morphologyTablesPanel" :ref="tables.panel" :hidden="!screen.online || !screen.hasDictionary" :inert="saving" :aria-busy="saving"
      @keydown="events.keydown" @contextmenu="events.contextmenu"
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
