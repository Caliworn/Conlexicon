<script setup lang="ts">
import { useWorkbench } from "../application.ts";

import ReportCard from "../ReportCard.vue";
import ReportError from "../ReportError.vue";
import ReportTagLink from "../ReportTagLink.vue";
import QualityCount from "../QualityCount.vue";
import { vMasonry } from "../masonry.ts";

const { actions, tr, local, state, screen, views: { measurements: { vSticky, vEdgeFade }, quality: report } } = useWorkbench();
const commands = actions.quality;
function select(event: Event) {
  if (event.target instanceof HTMLSelectElement) commands.select(event.target.value);
}
</script>

<template>
  <section :inert="screen.editorsLocked" :aria-busy="screen.editorsLocked || undefined" class="view" id="qualityView" :class="{ active: state.activeView === 'quality' }" data-steady-scrollbar :aria-label="tr('qualityCheck')">
    <section class="top-bar" v-sticky data-sticky-header>
      <div>
        <p class="eyebrow dictionary-name-eyebrow" data-active-dictionary-name :hidden="!screen.hasDictionary">{{ screen.dictionaryName }}</p>
        <h2>{{ tr('qualityCheck') }}</h2>
      </div>
      <div class="view-header-tools" id="qualityHeaderTools" :hidden="!screen.online || !screen.hasDictionary">
        <template v-if="report">
          <div class="top-actions quality-page-actions">
            <div class="segmented-control view-header-switch" role="radiogroup" :aria-label="local('检查对象', 'Checked content')">
              <button v-for="source of report.sources" :key="source.key" type="button" role="radio" :class="{ active: source.key === report.active.source }"
                data-control-tone="neutral" data-control-selection :data-quality-source="source.key" :data-focus-key="'source:' + source.key"
                :aria-checked="source.key === report.active.source" :tabindex="source.key === report.active.source ? 0 : -1" @click="commands.source(source.key)">
                {{ source.label }}<QualityCount v-if="source.count != null" class="view-header-switch-count" :count="source.count" :corpus="source.key === 'corpus'" />
              </button>
            </div>
          </div>
          <div class="view-header-row quality-category-select-row">
            <label class="quality-category-select">
              <span class="visually-hidden">{{ local("分类", "Category") }}</span>
              <select data-quality-category data-focus-key="category-select" :value="report.active.key" @change="select">
                <optgroup v-for="group of report.sections" :key="group.label" :label="group.label">
                  <option v-for="category of group.categories" :key="category.key" :value="category.key" :disabled="category.disabled">{{ category.option }}</option>
                </optgroup>
              </select>
            </label>
          </div>
        </template>
      </div>
    </section>

    <section class="notice-panel" id="qualityNoDictionaryNotice" :hidden="!screen.online || screen.hasDictionary">
      <h3>{{ tr('noDictionary') }}</h3>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" id="qualityOpenDictionaryManagerButton" type="button" @click="actions.showView('manager')">{{ tr('openDictionaryManager') }}</button>
    </section>

    <section class="analysis-panel" id="qualityPanel" :hidden="!screen.online || !screen.hasDictionary">
      <div v-if="report" class="quality-layout">
        <nav class="quality-category-rail" v-edge-fade data-edge-fade :aria-label="local('分类', 'Categories')">
          <ul class="page-side-list">
            <li v-for="group of report.sections" :key="group.categories[0].key" class="page-side-list-group">
              <span>{{ group.label }}</span>
              <ul>
                <li v-for="category of group.categories" :key="category.key">
                  <button type="button" class="page-side-list-item" :class="{ active: category.active }" :data-quality-subpage="category.key"
                    :data-focus-key="'category:' + category.key" :aria-current="category.active" :disabled="category.disabled" @click="commands.select(category.key)">
                    <span>{{ category.label }}</span>
                    <QualityCount v-if="category.count != null" class="page-side-list-count" :count="category.count" :corpus="report.isCorpus" />
                  </button>
                </li>
              </ul>
            </li>
          </ul>
        </nav>
        <section class="analysis-page-body">
          <ReportError v-if="report.error" :message="report.error" @retry="commands.retry" />
          <section v-else v-masonry="'report'" class="analysis-detail-grid">
            <ReportCard :title="report.active.label">
              <template v-if="!report.isCorpus" #actions>
                <span class="quality-entry-actions">
                  <button class="secondary-button" data-control-tone="neutral" type="button" data-focus-key="view-entries"
                    :data-active-filter-id="report.filter ? report.active.key : undefined" :disabled="!report.filter" @click="commands.filter(report.filter)">{{ tr("viewQualityEntries") }}</button>
                  <button class="info-button" type="button" data-control-tone="neutral" data-action="quality-filter-info" data-focus-key="filter-info"
                    data-app-tooltip="always" :aria-label="tr('qualityFilterInfo')" @click="commands.info">i</button>
                </span>
              </template>

              <p v-if="report.status === 'loading' || report.status === 'idle'" class="muted-text" role="status">
                {{ report.isCorpus ? local('正在检查语料', 'Checking the corpus') : local('正在检查质量问题', 'Checking quality issues') }}
              </p>
              <p v-else-if="!report.items.length && !report.readError" class="muted-text">{{ local("未发现问题", "No issues found") }}</p>
              <ul v-if="report.items.length" class="analysis-issue-list">
                <li v-for="row of report.items" :key="row.key" class="analysis-issue" :class="row.severity"
                  :data-entry-id="row.entryId" @click="commands.entry(row.entryId)">
                  <span>{{ row.severity }}</span>
                  <div>
                    <button v-if="row.entryId" type="button" :data-entry-id="row.entryId" @click.stop="commands.entry(row.entryId)">{{ row.label }}</button>
                    <button v-if="row.itemId" type="button" :data-corpus-quality-item="row.itemId" @click.stop="commands.item(row.itemId)">{{ row.label }}</button>
                    <template v-for="issue of row.issues" :key="issue.code">
                      <strong>{{ issue.title }}</strong>
                      <small v-if="issue.detail">{{ issue.detail }}</small>
                    </template>
                  </div>
                  <ReportTagLink v-if="row.tags.length" class="quality-tag-link" :tags="row.tags" @open="commands.tags" />
                </li>
              </ul>
              <ReportError v-if="report.readError" :message="report.readError" @retry="commands.retry" />
              <button v-else-if="report.more > 0" type="button" class="secondary-button analysis-tag-set-more" data-control-tone="neutral"
                :data-quality-issues-more="report.isCorpus ? undefined : ''" :data-corpus-quality-more="report.isCorpus ? '' : undefined"
                :disabled="report.status === 'loading-more'" @click="commands.more">{{ local(`再显示 ${report.more} 项`, `Show ${report.more} more`) }}</button>
            </ReportCard>
          </section>
        </section>
      </div>
    </section>
  </section>
</template>
