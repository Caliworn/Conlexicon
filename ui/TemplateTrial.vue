
<script setup lang="ts">
import SourceField from "./SourceField.vue";
import type { Structure } from "./templates.ts";
import { useWorkbench } from "./application.ts";
import { vDraft } from "./native.ts";

defineProps<{ trial: Structure["trial"] }>();
const { local, tr, actions, views: { tables: { details, saving } } } = useWorkbench();
</script>

<template>
  <section class="morphology-structure-trial" data-mtp-pane="trial" data-mtp-scroll="trial" aria-labelledby="morphologyTrialHeading" :inert="saving">
    <div class="morphology-pane-heading">
      <h3 id="morphologyTrialHeading">{{ local("分配试算", "Assignment trial") }}</h3>
      <button class="secondary-button morphology-drawer-close" type="button" data-control-tone="neutral" data-mtp-action="close-drawer" data-mtp-focus="close:morphologyTrialHeading">{{ tr('close') }}</button>
    </div>
    <div class="segmented-control morphology-trial-mode" role="radiogroup" :aria-label="local('试算输入', 'Trial input')">
      <button v-for="mode of ['tags', 'entry']" :key="mode" type="button" role="radio" data-control-tone="neutral" data-control-selection
        data-mtp-action="trial-mode" :data-trial-mode="mode" :aria-checked="trial.mode === mode" :class="{ active: trial.mode === mode }">
        {{ mode === 'tags' ? local('输入标签', 'Enter tags') : local('选择词条', 'Pick an entry') }}
      </button>
    </div>
    <label v-if="trial.mode === 'tags'" class="morphology-trial-input">
      <span class="visually-hidden">{{ local('试算标签', 'Trial tags') }}</span>
      <input v-draft="trial.text" data-mtp-trial="tags" data-mtp-focus="trial-tags" :placeholder="local('例如：n, 不规则', 'For example: n, irregular')">
    </label>
    <SourceField v-else mode="trial" :initial="trial.query" @pick="actions.template.pick" />
    <div class="morphology-trial-output" data-mtp-region="trial-output" aria-live="polite">
      <template v-if="trial.result.error">
        <p class="is-error">{{ trial.result.error.message }}</p>
        <button class="text-link-button" type="button" data-mtp-action="locate-rule"
          :data-target-table-id="trial.result.error.tableId" :data-rule-index="trial.result.error.index">{{ local('定位', 'Show') }}</button>
      </template>
      <p v-else-if="trial.result.status === 'loading'" class="muted-text">{{ local('正在读取词条', 'Loading entry') }}</p>
      <p v-else-if="trial.result.status === 'error'" class="is-error">{{ local('无法读取词条', 'Could not load the entry') }}</p>
      <template v-else-if="trial.result.status === 'ready'">
        <p v-if="trial.mode === 'entry'" class="morphology-trial-entry-name"><strong>{{ trial.input }}</strong></p>
        <div v-if="trial.result.options" class="morphology-context-switch" role="radiogroup" :aria-label="local('上下文', 'Context')">
          <button v-for="option of trial.result.options" :key="option.key" type="button" role="radio" class="chip-button"
            :class="{ active: trial.result.selected === option.key }" :aria-checked="trial.result.selected === option.key"
            data-mtp-action="trial-context" :data-context-key="option.key">{{ option.label }}</button>
        </div>
      </template>
    </div>
    <div class="morphology-trial-report" data-mtp-scroll="trial-report">
      <details class="morphology-trial-details" :hidden="trial.result.status !== 'ready'" :open="details">
        <summary tabindex="0" data-mtp-action="trial-details" data-mtp-focus="trial-details">{{ trial.result.summary }}</summary>
        <div data-mtp-region="trial-explanations">
          <p v-if="trial.result.note" class="field-help">{{ trial.result.note }}</p>
          <dl v-if="trial.result.sources" class="morphology-trial-tags">
            <div v-for="source of trial.result.sources" :key="source.label">
              <dt>{{ source.label }}</dt>
              <dd><template v-if="source.text">{{ source.text }}</template><span v-else class="muted-text">{{ local('无', 'none') }}</span></dd>
            </div>
          </dl>
          <ul v-if="trial.result.explanations?.length" class="morphology-trial-list">
            <li v-for="item of trial.result.explanations" :key="item.id" :class="{ 'is-effective': item.effective }">
              <strong>{{ item.title }}</strong><span>{{ item.text }}</span>
            </li>
          </ul>
          <p v-else-if="trial.result.selected === 'merged'" class="muted-text">{{ local('没有表生效', 'No table applies') }}</p>
        </div>
      </details>
    </div>
  </section>
</template>
