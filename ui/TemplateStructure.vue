<script setup lang="ts">
import TemplateTrial from "./TemplateTrial.vue";
import TemplateProperties from "./TemplateProperties.vue";
import TemplateImpact from "./TemplateImpact.vue";
import type { Structure } from "./templates.ts";
import { useWorkbench } from "./application.ts";
import { inputValue, usePanelComposition, vDraft } from "./native.ts";

defineProps<{ structure: Structure }>();
const { local, actions: { template: commands }, views: { tables: { pane } } } = useWorkbench();
const { composing, events } = usePanelComposition(commands.dock);
</script>

<template>
  <div class="morphology-structure">
    <!-- Keep the controls in a single nonmodal tool panel. Reparenting an
         input, even with moveBefore, discards Chromium's native undo stack.
         Only the narrow layout promotes this same dialog to the top layer. -->
    <dialog id="morphologyDrawer" v-on="events" :data-composing="composing || undefined" :open="!pane" :inert="structure.picking"
      :class="pane ? 'side-drawer morphology-drawer' : 'morphology-structure-rail'"
      :aria-labelledby="pane === 'trial' ? 'morphologyTrialHeading' : pane === 'properties'
        ? 'morphologyPropertiesHeading' : 'morphologyTrialHeading morphologyPropertiesHeading'"
      @cancel.prevent="!composing && commands.close()" @click.self="commands.close()">
      <TemplateTrial v-show="pane !== 'properties'" :trial="structure.trial" />
      <TemplateProperties v-show="pane !== 'trial'" :selected="structure.selected" />
    </dialog>
    <section class="morphology-structure-slots" :aria-label="local('槽位', 'Slots')">
      <TemplateImpact v-if="!structure.picking" :impact="structure.impact" />
      <ol class="morphology-slot-list">
        <li v-if="!structure.slots.length" class="morphology-slot-empty muted-text">{{ local("还没有形态表。", "No morphology tables yet.") }}</li>
        <li v-for="slot of structure.slots" :key="slot.id" class="morphology-slot" :data-slot-id="structure.picking ? undefined : slot.id"
          :class="{ 'is-competing': slot.cards.length > 1, 'morphology-parent-picker-slot': structure.picking }">
          <span v-if="structure.picking" class="morphology-slot-name">{{ slot.label }}</span>
          <template v-else>
            <button class="morphology-drag-handle" type="button" draggable="true" data-mtp-drag="slot" @click="commands.contextmenu($event)"
              :data-mtp-focus="'slot-handle:' + slot.id" aria-haspopup="menu" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              :aria-label="slot.handle" data-app-tooltip="always">⋮⋮</button>
            <input v-if="slot.cards.length > 1" v-draft="slot.name" class="morphology-slot-name" data-mtp-slot-name @input="commands.edits.slot(slot.id, inputValue($event))"
              :data-mtp-focus="'slot-name:' + slot.id" :placeholder="local('未命名槽位', 'Untitled slot')" :aria-label="local('槽位名称', 'Slot name')">
          </template>
          <div class="morphology-card-row">
            <template v-for="card of slot.cards" :key="card.id">
              <button v-if="card.choice" class="morphology-table-card morphology-parent-choice" :class="{ 'is-selected': card.choice === 'self' }"
                type="button" @click="commands.parent(card.id, card.choice)" :data-parent-choice="card.choice"
                :data-mtp-focus="'parent-choice:' + card.id" :disabled="card.disabled">
                <strong><span v-if="card.untitled" class="morphology-untitled">{{ card.title }}</span><template v-else>{{ card.title }}</template></strong>
                <span class="morphology-parent-choice-label">{{ card.label }}</span>
              </button>
              <article v-else class="morphology-table-card" :class="{ 'is-selected': card.selected }" :data-table-id="card.id"
                tabindex="0" draggable="true" data-mtp-drag="table" @click="commands.selectCard($event, card.id)" :data-mtp-focus="'card:' + card.id" :aria-current="card.selected"
                aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Shift+F10" :aria-label="card.title" :data-trial-state="card.trialState">
                <div class="morphology-table-card-head">
                  <strong><span v-if="card.untitled" class="morphology-untitled">{{ card.title }}</span><template v-else>{{ card.title }}</template></strong>
                  <button class="morphology-cell-menu-button" type="button" tabindex="-1" @click="commands.contextmenu($event)" aria-haspopup="menu" :aria-label="card.title + local(' 操作', ' actions')">⋯</button>
                </div>
                <div class="morphology-table-card-info">
                  <div class="morphology-rule-chips">
                    <template v-for="(rule, index) of card.rules" :key="rule.index">
                      <span v-if="index" class="morphology-rule-or">{{ local('或', 'or') }}</span>
                      <span class="morphology-rule-chip" :class="{ 'is-invalid': rule.error }">{{ rule.label }}</span>
                    </template>
                    <span v-if="!card.rules.length" class="muted-text">{{ local('没有匹配规则，不会自动生效', 'No match rules; never applies automatically') }}</span>
                  </div>
                  <p v-if="card.parent" class="morphology-card-line">{{ local('继承自', 'Inherits from') }} “{{ card.parent }}”</p>
                  <p v-if="card.covers" class="morphology-card-line">{{ local('覆盖', 'Covers') }}：{{ card.covers }}</p>
                  <details v-for="item of card.partial" :key="item.id" class="morphology-card-line morphology-partial-cover">
                    <summary>{{ local('部分覆盖', 'Partly covers') }}：“{{ item.title }}”</summary><span>{{ item.text }}</span>
                  </details>
                  <p class="morphology-card-line morphology-card-count">
                    <span v-if="card.status === 'unsaved'" class="muted-text">{{ local('尚未保存', 'Not saved yet') }}</span>
                    <span v-else-if="card.status === 'loading'" class="muted-text">{{ local('正在统计词条数', 'Counting entries') }}</span>
                    <button v-else-if="card.status === 'error'" class="text-link-button" type="button" @click="commands.retryCounts()"
                      :data-mtp-focus="'retry-counts:' + card.id">{{ local('词条数加载失败，重试', 'Could not count entries. Retry') }}</button>
                    <button v-else-if="card.count" class="text-link-button" type="button" @click="commands.entries(card.id)"
                      :data-mtp-focus="'open-entries:' + card.id">{{ local(`${card.count} 个词条`, `${card.count} entries`) }}</button>
                    <span v-else class="muted-text">{{ local('0 个词条', '0 entries') }}</span>
                    <span v-if="card.gained || card.lost" class="morphology-card-impact">
                      {{ local('保存后', 'After saving') }}
                      <span v-if="card.gained" class="morphology-impact-gained">+{{ card.gained }}</span>
                      <span v-if="card.lost" class="morphology-impact-lost">−{{ card.lost }}</span>
                    </span>
                  </p>
                  <p v-if="card.error" class="morphology-card-line is-error">{{ local('匹配规则有误', 'Match rules have errors') }}</p>
                  <p v-if="card.verdict" class="morphology-trial-verdict">
                    <span class="morphology-trial-badge">{{ card.verdict.badge }}</span><span v-if="card.verdict.detail">{{ card.verdict.detail }}</span>
                  </p>
                </div>
              </article>
            </template>
          </div>
        </li>
      </ol>
      <button v-if="!structure.picking" class="secondary-button additive-button" type="button" data-control-tone="accent"
        data-control-emphasis="outline" @click="commands.create()" data-mtp-focus="new-table">{{ local('新建表格', 'New table') }}</button>
    </section>
  </div>
</template>
