<script setup lang="ts">
import { nextTick, ref } from "vue";
import { useWorkbench } from "./application.ts";
import { vField } from "./native.ts";
import type { MorphologyForm } from "./entry-morphology.ts";
import { appOverlays } from "../app/core/overlays.ts";

const props = defineProps<{ form: MorphologyForm }>();
const { tr, screen } = useWorkbench();
const { view } = props.form;
const mode = ref<HTMLButtonElement>();
const list = ref<HTMLSelectElement>();
const local = (zh: string, en: string) => screen.language === "zh" ? zh : en;
async function add() {
  if (!list.value) return;
  props.form.add(list.value.value);
  await nextTick();
  (list.value ?? mode.value)?.focus();
}
async function remove(card?: typeof view.cards[number]) {
  if (await props.form.remove(card)) {
    await nextTick();
    if (!appOverlays.top()) mode.value?.focus();
  }
}
async function move(id: string, delta: number, event: MouseEvent) {
  const button = event.currentTarget;
  props.form.move(id, delta);
  await nextTick();
  if (button instanceof HTMLButtonElement && button.isConnected && !appOverlays.top()) {
    if (button.disabled) button.parentElement?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    else button.focus();
  }
}
</script>
<template>
  <div class="entry-morphology-mode-row">
    <strong>{{ view.mode === 'auto' ? local("自动分配", "Automatic assignment") : local("手动选择", "Manual selection") }}</strong>
    <button ref="mode" class="secondary-button" type="button" data-control-tone="neutral" data-entry-morphology-action="toggle-mode"
      @click="form.toggleMode">{{ view.mode === "auto" ? local("改为手动选择", "Choose manually") : local("恢复自动分配", "Restore automatic assignment") }}</button>
  </div>
  <p v-if="!view.templates" class="field-help">{{ local("这本词典还没有形态表。", "This dictionary has no morphology tables yet.") }}</p>
  <p v-else-if="!view.cards.length" class="field-help">{{ view.mode === "auto"
    ? local("当前没有生效的形态表。", "No morphology tables apply right now.") : local("还没有选择形态表。", "No morphology tables selected.") }}</p>
  <div v-if="view.choices.length" class="entry-morphology-add-row">
    <select ref="list" data-entry-morphology-field="add-table" :aria-label="local('选择形态表', 'Choose a morphology table')">
      <option v-for="choice in view.choices" :key="choice.id" :value="choice.id">{{ choice.label }}</option>
    </select>
    <button class="secondary-button" type="button" data-control-tone="accent" data-control-emphasis="outline"
      data-entry-morphology-action="add" @click="add">{{ local("添加表格", "Add table") }}</button>
  </div>
  <div class="entry-morphology-table-list">
    <article v-for="(card, index) in view.cards" :key="card.id" class="entry-morphology-table-card"
      :class="{ 'is-expanded': card.expanded }" :data-morphology-table-id="card.id">
      <div class="entry-morphology-table-heading">
        <button class="content-disclosure-button" data-control-tone="neutral" data-control-disclosure type="button"
          data-entry-morphology-action="toggle" :aria-expanded="card.expanded" :aria-label="tr(card.expanded ? 'collapse' : 'expand')"
          data-app-tooltip="always" @click="form.toggle(card)">
          <svg class="content-disclosure-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
        </button>
        <strong class="entry-morphology-table-title"><span v-if="card.untitled" class="morphology-untitled">{{ card.title }}</span><template v-else>{{ card.title }}</template></strong>
        <span v-if="card.context" class="entry-morphology-context">{{ card.context }}</span>
        <span v-if="card.content && !card.expanded" class="entry-morphology-content-badge">{{ local("有覆写或备注", "Has overrides or notes") }}</span>
        <div v-if="view.mode === 'manual'" class="entry-morphology-table-actions">
          <button class="secondary-button" type="button" data-control-tone="neutral" data-entry-morphology-action="move-up"
            :disabled="index === 0" @click="move(card.id, -1, $event)">{{ tr("moveUp") }}</button>
          <button class="secondary-button" type="button" data-control-tone="neutral" data-entry-morphology-action="move-down"
            :disabled="index === view.cards.length - 1" @click="move(card.id, 1, $event)">{{ tr("moveDown") }}</button>
          <button v-if="card.content" class="danger-ghost" type="button" data-control-tone="danger"
            data-control-emphasis="tinted" data-entry-morphology-action="remove" @click="remove(card)">{{ tr("delete") }}</button>
          <button v-else class="secondary-button" type="button" data-control-tone="neutral" data-entry-morphology-action="remove"
            @click="remove(card)">{{ local("移除", "Remove") }}</button>
        </div>
      </div>
      <div class="entry-morphology-table-body" :hidden="!card.expanded">
        <label class="entry-morphology-notes"><span>{{ local("词条备注（此表）", "Entry notes for this table") }}</span>
          <textarea v-field="card.notes" rows="2" data-entry-morphology-field="notes" @input="form.notes(card)"></textarea>
        </label>
        <div class="morphology-edit-scroll">
          <table class="morphology-edit-table entry-morphology-override-table">
            <thead><tr><td class="morphology-corner"></td><th v-for="col of card.columns" :key="col.id" scope="col">{{ col.label }}</th></tr></thead>
            <tbody>
              <tr v-for="row of card.rows" :key="row.id">
                <th scope="row">{{ row.label }}</th>
                <td v-for="cell in row.cells" :key="cell.columnId" class="entry-morphology-cell"
                  :class="{ 'is-overridden': cell.overridden, 'is-override-absent': cell.absent }"
                  :data-row-id="cell.rowId" :data-column-id="cell.columnId" @contextmenu="form.menu(card.id, cell, $event)"
                  @keydown="form.menu(card.id, cell, $event)">
                  <div class="morphology-cell-box">
                    <input v-field="cell.field" class="morphology-override-input" :placeholder="cell.placeholder" :aria-label="cell.label"
                      aria-keyshortcuts="Shift+F10" @input="form.edit(card.id, cell)">
                    <button class="morphology-cell-menu-button" type="button" tabindex="-1" data-entry-morphology-action="cell-menu"
                      aria-haspopup="menu" :aria-label="cell.label + local(' 操作', ' actions')" @click="form.menu(card.id, cell, $event)">⋯</button>
                  </div>
                  <small class="entry-morphology-cell-note">{{ cell.note }}</small>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </article>
  </div>
  <div v-if="view.dormant.length" class="entry-morphology-dormant">
    <p>
      <strong>{{ local("未生效的覆写：", "Inactive overrides: ") + view.dormant.length + local(" 张表", " tables") }}</strong>
      <span class="muted-text">{{ local("这个词重新匹配到这些表时会恢复。", "They come back if this entry matches these tables again.") }}</span>
    </p>
    <div class="entry-morphology-dormant-actions">
      <button class="secondary-button" type="button" data-control-tone="neutral" data-entry-morphology-action="toggle-dormant"
        :aria-expanded="view.showDormant" @click="view.showDormant = !view.showDormant">{{ view.showDormant ? local("收起", "Hide") : local("查看", "View") }}</button>
      <button class="danger-ghost" type="button" data-control-tone="danger" data-control-emphasis="tinted"
        data-entry-morphology-action="delete-dormant" @click="remove()">{{ tr("delete") }}</button>
    </div>
    <div v-if="view.showDormant" class="entry-morphology-dormant-list">
      <section v-for="table in view.dormant" :key="table.id" class="entry-morphology-dormant-table">
        <strong><span v-if="table.untitled" class="morphology-untitled">{{ table.title }}</span><template v-else>{{ table.title }}</template></strong>
        <p v-if="table.notes.trim()" class="morphology-display-note">{{ table.notes }}</p>
        <ul v-if="table.overrides.length"><li v-for="cell in table.overrides" :key="cell.id">{{ cell.label }}：{{ cell.value }}</li></ul>
      </section>
    </div>
  </div>
</template>
