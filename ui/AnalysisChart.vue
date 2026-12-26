<script setup lang="ts">
import type { ChartCard } from "../app/components/report-view.ts";
import { useWorkbench } from "./application.ts";
import ReportCard from "./ReportCard.vue";
import ReportTagLink from "./ReportTagLink.vue";
import AnalysisFacts from "./AnalysisFacts.vue";

defineProps<{ card: ChartCard }>();
const { actions: { analysis }, local } = useWorkbench();
</script>

<template>
  <ReportCard :class="{ 'analysis-tag-set-card': card.sets }" :title="card.title" :destination="card.destination"
    :subpage="card.subpage" @go="analysis.select">
    <template v-if="card.composition">
      <div class="analysis-overview-primary">
        <strong>{{ card.composition.total }}</strong><span>{{ local("个词条", "entries") }}</span>
      </div>
      <div class="analysis-composition-stats">
        <component v-for="item in card.composition.stats" :key="item.tone" :is="item.action ? 'button' : 'div'"
          class="analysis-composition-stat" :class="item.tone" :type="item.action ? 'button' : undefined"
          :data-active-filter-id="item.action ? item.tone : undefined" @click="analysis.run(item.action)">
          <span class="analysis-composition-stat-label"><span aria-hidden="true"></span>{{ item.label }}</span>
          <strong>{{ item.count }}</strong><small>{{ item.percent }}</small>
        </component>
      </div>
      <div class="analysis-composition" :aria-label="card.composition.label">
        <span v-for="item in card.composition.stats" :key="item.tone" :class="item.tone" :style="{ width: item.width }"></span>
      </div>
      <component v-for="item in card.composition.subsets" :key="item.label" :is="item.action ? 'button' : 'div'"
        class="analysis-composition-subset" :type="item.action ? 'button' : undefined"
        :data-active-filter-id="item.action ? item.label : undefined" @click="analysis.run(item.action)">
        <span><strong>{{ item.label }}</strong><small>{{ item.note }}</small></span><b>{{ item.count }}</b>
      </component>
    </template>

    <AnalysisFacts v-if="card.before" :rows="card.before" />
    <template v-for="group in card.bars" :key="group.heading || card.id">
      <h4 v-if="group.heading">{{ group.heading }}</h4>
      <p v-if="!group.rows.length" class="muted-text">{{ group.empty }}</p>
      <div v-else class="analysis-bars" :class="{ 'analysis-coverage-list': group.coverage }">
        <div v-for="row in group.rows" :key="row.key" class="analysis-bar-row"
          :class="{ 'analysis-coverage-row': group.coverage, 'has-wide-value': !group.coverage && row.text, 'has-tag-link': row.tag }"
          :data-active-filter-id="row.action?.type === 'active-filter' ? row.key : undefined"
          :data-entry-id="row.action?.type === 'entry' ? row.action.entryId : undefined" @click="analysis.run(row.action)">
          <component :is="row.action ? 'button' : 'span'" class="analysis-bar-label"
            :class="{ 'has-secondary': !group.coverage && row.detail }" :type="row.action ? 'button' : undefined">
            <template v-if="!group.coverage && row.detail"><span>{{ row.label }}</span><small>{{ row.detail }}</small></template>
            <template v-else>{{ row.label }}</template>
          </component>
          <div class="analysis-bar-track"><span :style="{ width: row.width }"></span></div>
          <strong v-if="group.coverage"><span>{{ row.text }}</span><small>{{ row.detail }}</small></strong>
          <strong v-else>{{ row.text ?? row.count }}</strong>
          <ReportTagLink v-if="row.tag" class="analysis-tag-link" :tags="[row.tag]" @open="analysis.tags" />
          <button v-if="row.table" type="button" class="text-link-button analysis-template-link"
            :data-morphology-template-table="row.table" @click.stop="analysis.table(row.table)">
            {{ local("编辑模板", "Edit template") }}
          </button>
        </div>
      </div>
    </template>
    <AnalysisFacts v-if="card.after" :rows="card.after" />

    <template v-if="card.sets">
      <div v-if="card.sets.rows.length" class="analysis-tag-set-list">
        <button v-for="row in card.sets.rows" :key="row.key" type="button" class="analysis-tag-set-row"
          :data-active-filter-id="row.action ? row.key : undefined" @click="analysis.run(row.action)">
          <span class="analysis-tag-set-label">
            <span v-for="item in row.labels" :key="item.tag" class="analysis-tag-set-chip" :class="{ 'is-part': item.part }">
              <span>{{ item.label }}</span><small v-if="item.rawLabel">{{ item.rawLabel }}</small>
            </span>
          </span>
          <span class="analysis-bar-track" aria-hidden="true"><span :style="{ width: row.width }"></span></span>
          <strong>{{ row.count }}</strong>
        </button>
      </div>
      <p v-else class="muted-text">{{ card.sets.empty }}</p>
      <button v-if="card.sets.more" type="button" class="secondary-button analysis-tag-set-more" data-control-tone="neutral"
        :data-analysis-tag-sets-more="card.sets.kind === 'tags' ? '' : undefined"
        :data-analysis-part-sets-more="card.sets.kind === 'parts' ? '' : undefined" @click="analysis.more(card.sets.kind)">
        {{ local(`再显示 ${card.sets.more} 项`, `Show ${card.sets.more} more`) }}
      </button>
    </template>
  </ReportCard>
</template>
