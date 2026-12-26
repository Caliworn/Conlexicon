<script setup lang="ts">
import type { Structure } from "./templates.ts";
import { useWorkbench } from "./application.ts";

defineProps<{ impact: Structure["impact"] }>();
const { actions: { template: commands }, local } = useWorkbench();
</script>

<template>
  <div class="morphology-impact" :hidden="impact.status === 'idle'">
    <p v-if="impact.status === 'rule_error'" class="morphology-impact-summary muted-text" role="status">{{ local('匹配规则有误，修正后再计算影响', 'Fix the match rules to see the impact') }}</p>
    <p v-else-if="impact.status === 'error'" class="morphology-impact-summary">
      <button class="text-link-button" type="button" @click="commands.trial.retryImpact()" data-mtp-focus="impact-retry">{{ local('影响计算失败，重试', 'Could not calculate the impact. Retry') }}</button>
    </p>
    <p v-else-if="impact.status !== 'idle' && !impact.summary" class="morphology-impact-summary muted-text" role="status">{{ local('正在计算影响…', 'Calculating impact…') }}</p>
    <p v-else-if="impact.status !== 'idle'" class="morphology-impact-summary" role="status">
      <span>{{ impact.summary }}</span>
      <span v-if="impact.updating" class="morphology-impact-updating">{{ local('正在更新', 'Updating') }}</span>
      <button v-else-if="impact.expandable" class="text-link-button" type="button" @click="commands.trial.toggleImpact()" data-mtp-focus="impact-toggle"
        :aria-expanded="impact.open" aria-controls="morphologyImpactDetails">{{ impact.open ? local('收起', 'Hide details') : local('查看详情', 'Show details') }}</button>
    </p>
    <div v-if="impact.expandable && impact.open" class="morphology-impact-details" id="morphologyImpactDetails">
      <ul class="morphology-impact-tables">
        <li v-for="row of impact.rows" :key="row.id">
          <span>{{ row.title }}</span>
          <span v-if="row.gained" class="morphology-impact-gained">+{{ row.gained }}</span>
          <span v-if="row.lost" class="morphology-impact-lost">−{{ row.lost }}</span>
        </li>
      </ul>
      <p class="morphology-impact-heading">{{ local('示例词条', 'Example entries') }}</p>
      <ul class="morphology-impact-samples">
        <li v-for="sample of impact.samples" :key="sample.id">
          <button class="morphology-impact-sample" type="button" @click="commands.trial.sample(sample)" :data-entry-id="sample.id" :data-lemma="sample.lemma" :data-mtp-focus="'impact-sample:' + sample.id">
            <span class="morphology-impact-lemma">{{ sample.lemma }}</span>
            <span v-if="sample.gained" class="morphology-impact-gained">+{{ sample.gained }}</span>
            <span v-if="sample.lost" class="morphology-impact-lost">−{{ sample.lost }}</span>
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>
