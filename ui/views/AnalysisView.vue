<script setup lang="ts">
import { useWorkbench } from "../application.ts";

import { ref, watch } from "vue";
import { revealCheckedSegment, updateEdgeFade } from "../../app/core/dom.js";
import { vMasonry } from "../masonry.ts";
import AnalysisChart from "../AnalysisChart.vue";
import ReportError from "../ReportError.vue";

const { actions, tr, local, state, screen, views: { analysis: report } } = useWorkbench();
const commands = actions.analysis;
const header = ref<HTMLElement>();
watch(report, () => {
  if (header.value) {
    revealCheckedSegment(header.value);
    updateEdgeFade(header.value);
  }
}, { flush: "post" });
</script>

<template>
  <section class="view" id="analysisView" :class="{ active: state.activeView === 'analysis' }" data-steady-scrollbar data-i18n-aria-label="analysis" aria-label="数据分析">
    <section class="top-bar">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <h2 data-i18n="analysis">{{ tr('analysis') }}</h2>
      </div>
      <div class="view-header-tools" id="analysisHeaderTools" :hidden="!screen.online || !screen.hasDictionary">
        <div v-if="report" class="top-actions analysis-page-actions">
          <div class="view-header-scroll" data-edge-fade="inline" ref="header">
            <div class="segmented-control view-header-switch" role="radiogroup" :aria-label="local('分析页面', 'Analysis pages')">
              <button v-for="page in report.pages" :key="page.id" type="button" role="radio" data-control-tone="neutral" data-control-selection
                :aria-checked="page.id === report.selected.id" :class="{ active: page.id === report.selected.id }"
                :data-analysis-page="page.id" :tabindex="page.id === report.selected.id ? 0 : -1" @click="commands.select(page.id)">
                {{ page.label }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="notice-panel" id="analysisNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="analysisOpenDictionaryManagerButton" type="button" data-i18n="openDictionaryManager" @click="actions.onAnalysisOpenDictionaryManagerButtonClick">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="analysis-panel" id="analysisPanel" :hidden="!screen.online || !screen.hasDictionary">
      <template v-if="report">
        <nav v-if="report.subpage" class="analysis-subpage-tabs" role="tablist" :aria-label="local('分类', 'Categories')">
          <button v-for="tab in report.selected.tabs" :key="tab.id" type="button" role="tab" data-control-tone="neutral" data-control-selection
            :id="'analysisPanel-sub-' + tab.id" aria-controls="analysisPanel-sub-panel" :aria-selected="tab.id === report.subpage"
            :class="{ active: tab.id === report.subpage }" :tabindex="tab.id === report.subpage ? 0 : -1"
            :data-analysis-subpage="tab.id" @click="commands.select(report.selected.id, tab.id)">
            {{ tab.label }}
          </button>
        </nav>
        <section class="analysis-page-body" :id="report.subpage ? 'analysisPanel-sub-panel' : undefined"
          :role="report.subpage ? 'tabpanel' : undefined" :tabindex="report.subpage ? 0 : undefined"
          :aria-labelledby="report.subpage ? 'analysisPanel-sub-' + report.subpage : undefined"
          :aria-busy="!report.failed && Boolean(report.message)">
          <ReportError v-if="report.failed" :message="report.message" :query="report.query" @retry="commands.retry" />
          <div v-else-if="report.message" class="empty-state"><strong>{{ report.message }}</strong></div>
          <section v-else-if="!report.subpage" class="analysis-grid analysis-overview-grid">
            <AnalysisChart v-for="card in report.cards" :key="card.id" :card="card" />
          </section>
          <section v-else :key="report.subpage" class="analysis-detail-grid" :class="{ 'analysis-tags-grid': report.query === 'tags' }" v-masonry="'report'">
            <AnalysisChart v-for="card in report.cards" :key="card.id" :card="card" />
          </section>
        </section>
      </template>
    </section>
  </section>
</template>
