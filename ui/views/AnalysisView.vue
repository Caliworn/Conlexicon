<script setup lang="ts">
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen } = useWorkbench();
</script>

<template>
  <section class="view" id="analysisView" :class="{ active: state.activeView === 'analysis' }" data-steady-scrollbar data-i18n-aria-label="analysis" aria-label="数据分析">
    <section class="top-bar">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <h2 data-i18n="analysis">{{ tr('analysis') }}</h2>
      </div>
      <div class="view-header-tools" id="analysisHeaderTools" :hidden="!screen.online || !screen.hasDictionary"></div>
    </section>

    <section class="notice-panel" id="analysisNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="analysisOpenDictionaryManagerButton" type="button" data-i18n="openDictionaryManager" @click="actions.onAnalysisOpenDictionaryManagerButtonClick">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="analysis-panel" id="analysisPanel" :hidden="!screen.online || !screen.hasDictionary"></section>
  </section>
</template>
