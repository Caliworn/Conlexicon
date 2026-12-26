<script setup lang="ts">
import { useWorkbench } from "../application.ts";

const { actions, tr, state, screen } = useWorkbench();
</script>

<template>
  <section class="view" id="qualityView" :class="{ active: state.activeView === 'quality' }" data-steady-scrollbar data-i18n-aria-label="qualityCheck" aria-label="质量检查">
    <section class="top-bar" data-sticky-header>
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <h2 data-i18n="qualityCheck">{{ tr('qualityCheck') }}</h2>
      </div>
      <div class="view-header-tools" id="qualityHeaderTools" :hidden="!screen.online || !screen.hasDictionary"></div>
    </section>

    <section class="notice-panel" id="qualityNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="qualityOpenDictionaryManagerButton" type="button" data-i18n="openDictionaryManager" @click="actions.onQualityOpenDictionaryManagerButtonClick">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="analysis-panel" id="qualityPanel" :hidden="!screen.online || !screen.hasDictionary"></section>
  </section>
</template>
