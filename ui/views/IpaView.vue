<script setup lang="ts">
import { useSortable } from "../sortable.ts";
import { useWorkbench } from "../application.ts";

import { nextTick, ref } from "vue";
import { ruleFields } from "../ipa.ts";

const { actions, tr, state, screen, views: { ipa } } = useWorkbench();
const vSortable = useSortable(".ipa-rule-card", ".ipa-rule-drag-handle");
const { fields, preview } = ipa;
const list = ref<HTMLElement>();
async function add() {
  ipa.add();
  await nextTick();
  list.value?.querySelector<HTMLTextAreaElement>('.ipa-rule-card:last-child [data-field="from"]')?.focus();
}
</script>

<template>
  <section class="view" id="ipaView" :class="{ active: state.activeView === 'ipa' }" data-i18n-aria-label="ipaConfig" aria-label="IPA">
    <section class="top-bar" id="ipaHeader">
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name></p>
        <h2 data-i18n="ipaConfig">{{ tr('ipaConfig') }}</h2>
      </div>
      <div class="top-actions">
        <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="batchIpaMissingButton" @click="actions.ipa.batchGenerateIpa('missing')" type="button" data-i18n="batchIpaMissing">{{ tr('batchIpaMissing') }}</button>
        <button class="danger-button" data-control-tone="danger" data-control-emphasis="solid" id="batchIpaAllButton" @click="actions.ipa.batchGenerateIpa('all')" type="button" data-i18n="batchIpaAll">{{ tr('batchIpaAll') }}</button>
      </div>
      <div class="view-header-tools"><div class="view-header-row" id="ipaSandboxRow" data-sticky-keep :hidden="!screen.online || !screen.hasDictionary"></div></div>
    </section>

    <section class="notice-panel" id="ipaNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3 data-i18n="noDictionary">{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="ipaOpenDictionaryManagerButton" @click="actions.showView('manager')" type="button" data-i18n="openDictionaryManager">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="editor-panel ipa-layout tool-config-panel" id="ipaPanel" :hidden="!screen.online || !screen.hasDictionary">
      <div class="ipa-config-column">
        <form id="ipaForm" autocomplete="off" novalidate>
        <section class="settings-section" data-surface="content-shell">
          <div class="form-heading compact-heading">
            <div>
              <div class="heading-line">
                <h3 data-i18n="mappingRules">{{ tr('mappingRules') }}</h3>
                <button class="info-button" id="ipaMappingHelpButton" @click="actions.ipa.help('ipaMapping')" data-control-tone="neutral" type="button" data-app-tooltip="always" data-i18n-aria-label="ipaMappingHelpInfo" aria-label="查看映射规则说明">i</button>
              </div>
            </div>
            <button class="secondary-button" data-control-tone="accent" data-control-emphasis="outline" id="addIpaMappingButton" @click="add" type="button" data-i18n="addMapping">{{ tr('addMapping') }}</button>
          </div>
          <div class="ipa-rule-header" aria-hidden="true">
            <span></span>
            <span data-i18n="ruleFrom">{{ tr('ruleFrom') }}</span>
            <span data-i18n="ruleTo">{{ tr('ruleTo') }}</span>
            <span data-i18n="ruleBefore">{{ tr('ruleBefore') }}</span>
            <span data-i18n="ruleAfter">{{ tr('ruleAfter') }}</span>
            <span></span>
          </div>
          <div class="ipa-rule-list" id="ipaMappingList" v-sortable="ipa.reorder" ref="list">
            <article v-for="(row, index) in fields.mappings" :key="row.key" class="ipa-rule-card">
              <div class="ipa-rule-grid">
                <button class="ipa-rule-drag-handle" type="button" draggable="true" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  data-app-tooltip="always" :aria-label="tr('reorderIpaRule')">⋮⋮</button>
                <textarea v-for="[field, label] in ruleFields" :key="field" v-model="row[field]" class="ipa-single-line"
                  rows="1" :data-field="field" :aria-label="tr(label)" :placeholder="tr(label)"></textarea>
                <button class="icon-danger-button" data-control-tone="danger" data-control-emphasis="tinted" type="button"
                  data-action="remove-ipa-rule" data-app-tooltip="always" :aria-label="tr('removeRule')"
                  @click="fields.mappings.splice(index, 1)">🗑</button>
              </div>
            </article>
          </div>
        </section>

        <section class="settings-section" data-surface="content-shell">
          <div class="form-heading compact-heading">
            <div>
              <div class="heading-line">
                <h3 data-i18n="syllableRules">{{ tr('syllableRules') }}</h3>
                <button class="info-button" id="ipaSyllableHelpButton" @click="actions.ipa.help('ipaSyllable')" data-control-tone="neutral" type="button" data-app-tooltip="always" data-i18n-aria-label="ipaSyllableHelpInfo" aria-label="音节划分逻辑">i</button>
              </div>
            </div>
          </div>
          <div class="form-grid">
            <label>
              <span data-i18n="vowels">{{ tr('vowels') }}</span>
              <textarea class="ipa-single-line" id="ipaVowelsInput" v-model="fields.vowels" @blur="ipa.normalize('vowels', $event)" rows="1" maxlength="220"></textarea>
            </label>
            <label>
              <span data-i18n="syllableSeparator">{{ tr('syllableSeparator') }}</span>
              <textarea class="ipa-single-line" id="ipaSyllableSeparatorInput" v-model="fields.separator" rows="1" maxlength="4"></textarea>
            </label>
            <label>
              <span data-i18n="onsetClusters">{{ tr('onsetClusters') }}</span>
              <textarea class="ipa-single-line" id="ipaOnsetClustersInput" v-model="fields.onsetClusters" @blur="ipa.normalize('onsetClusters', $event)" rows="1" maxlength="220"></textarea>
            </label>
            <label>
              <span data-i18n="codaClusters">{{ tr('codaClusters') }}</span>
              <textarea class="ipa-single-line" id="ipaCodaClustersInput" v-model="fields.codaClusters" @blur="ipa.normalize('codaClusters', $event)" rows="1" maxlength="220"></textarea>
            </label>
            <label>
              <span data-i18n="complexPhonemes">{{ tr('complexPhonemes') }}</span>
              <textarea class="ipa-single-line" id="ipaComplexPhonemesInput" v-model="fields.complexPhonemes" @blur="ipa.normalize('complexPhonemes', $event)" rows="1" maxlength="220"></textarea>
            </label>
          </div>
        </section>

        <div class="ipa-compact-sections">
          <section class="settings-section" data-surface="content-shell">
            <div class="form-heading compact-heading">
              <div>
                <h3 data-i18n="stressRules">{{ tr('stressRules') }}</h3>
              </div>
            </div>
            <label>
              <span data-i18n="defaultStressPosition">{{ tr('defaultStressPosition') }}</span>
              <input id="ipaDefaultStressInput" v-model="fields.stress" type="text" inputmode="numeric" aria-describedby="ipaDefaultStressHelp">
            </label>
            <p class="field-help" id="ipaDefaultStressHelp" data-i18n="defaultStressHelp">{{ tr('defaultStressHelp') }}</p>
            <label class="toggle-row">
              <span data-i18n="unstressMonosyllables">{{ tr('unstressMonosyllables') }}</span>
              <input id="ipaUnstressMonosyllablesInput" v-model="fields.unstress" type="checkbox">
            </label>
          </section>
          <section class="settings-section" data-surface="content-shell">
            <div class="form-heading compact-heading">
              <div>
                <h3 data-i18n="ipaKeyboardSettings">{{ tr('ipaKeyboardSettings') }}</h3>
              </div>
            </div>
            <textarea id="ipaKeyboardInput" v-model="fields.keyboard" rows="3" data-i18n-aria-label="ipaKeyboardSymbols" aria-label="键盘符号" aria-describedby="ipaKeyboardHelp"></textarea>
            <p class="field-help" id="ipaKeyboardHelp" data-i18n="ipaKeyboardHelp">{{ tr('ipaKeyboardHelp') }}</p>
          </section>
        </div>

        <div class="form-actions">
          <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit" data-i18n="saveConfig">{{ tr('saveConfig') }}</button>
        </div>
        </form>
      </div>
      <aside class="settings-section ipa-sandbox-panel" id="ipaSandboxPanel" data-surface="content-shell" data-i18n-aria-label="ipaSandbox" aria-label="IPA 沙盒">
        <div class="form-heading compact-heading">
          <div>
            <h3 data-i18n="ipaSandbox">{{ tr('ipaSandbox') }}</h3>
          </div>
        </div>
        <label>
          <span data-i18n="ipaSandboxInput">{{ tr('ipaSandboxInput') }}</span>
          <textarea class="ipa-single-line" id="ipaSandboxInput" v-model="fields.example" rows="1" maxlength="160"></textarea>
        </label>
        <div class="ipa-sandbox-steps" id="ipaSandboxSteps">
          <div class="ipa-sandbox-output">
            <span data-i18n="ipaSandboxMapped">{{ tr('ipaSandboxMapped') }}</span>
            <output id="ipaSandboxMapped">{{ preview.mapped || "—" }}</output>
          </div>
          <div class="ipa-sandbox-output">
            <span data-i18n="ipaSandboxSyllables">{{ tr('ipaSandboxSyllables') }}</span>
            <output id="ipaSandboxSyllables">{{ preview.syllables || "—" }}</output>
          </div>
        </div>
        <div class="ipa-sandbox-output ipa-sandbox-final">
          <span data-i18n="ipaSandboxFinal">{{ tr('ipaSandboxFinal') }}</span>
          <output id="ipaSandboxFinal">{{ preview.final || "—" }}</output>
        </div>
        <button class="secondary-button ipa-sandbox-toggle" id="ipaSandboxToggle" @click="fields.expanded = !fields.expanded" data-control-tone="neutral" data-control-disclosure type="button" :aria-expanded="fields.expanded" aria-controls="ipaSandboxSteps" data-app-tooltip="always" data-i18n-aria-label="ipaSandboxStepsToggle" aria-label="映射和音节划分">
          <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
        </button>
      </aside>
    </section>
  </section>
</template>
