<script setup lang="ts">
import { vHint } from "./tooltips.ts";
import MorphologyTables from "./MorphologyTables.vue";
import { useWorkbench } from "./application.ts";
import { GlossView } from "../app/components/gloss-view.js";
import DerivedEntries from "./DerivedEntries.vue";
import EntryTags from "./EntryTags.vue";
import PartialEdit from "./PartialEdit.vue";

const { tr, actions, screen, views: { editor } } = useWorkbench();
const sections: Record<string, { id: string; label: string; visible: () => boolean }> = {
  definitions: {
    id: "displayDefinitionsSection", label: "definitions",
    visible: () => editor.showEmpty || editor.visible.length > 0,
  },
  etymology: {
    id: "displayEtymologySection", label: "etymology",
    visible: () => editor.showEmpty || editor.sources.length > 0 || Boolean(editor.entry?.etymology.description),
  },
  derived: { id: "displayDerivedSection", label: "derivedEntries", visible: () => editor.derived.length > 0 },
  morphology: {
    id: "displayMorphologySection", label: "morphologyDisplay",
    visible: () => editor.showEmpty || Boolean(editor.morphology),
  },
  notes: {
    id: "displayEntryNotesSection", label: "displayNotes",
    visible: () => editor.showEmpty || Boolean(editor.entry?.notes),
  },
};
</script>

<template>
  <section v-for="name in editor.order" :key="name" class="display-section" :id="sections[name].id"
    :data-edit-section="name !== 'derived' ? name : undefined" :class="{ 'partial-editing': editor.partial?.section === name }"
    :hidden="!editor.entry || !sections[name].visible()">
    <div class="section-heading">
      <span :id="'partialEditHeading-' + name">{{ tr(sections[name].label) }}</span>
      <span v-if="editor.partial?.section === name" class="partial-edit-status" id="partialEditStatus">{{ tr("partialEditing") }}</span>
    </div>
    <div v-if="name === 'definitions'" class="definition-list" id="displayDefinitions">
      <div v-if="!editor.visible.length && editor.entry" class="empty-state"><strong>{{ tr("missingDefinition") }}</strong></div>
      <article v-for="(row, index) in editor.visible" :key="row.id" class="definition-display-card">
        <div class="definition-number">{{ index + 1 }}</div>
        <div class="definition-content">
          <p class="definition-meaning"><span v-if="row.tags.length" class="definition-tags"><EntryTags :tags="row.tags" /></span>{{ row.meaning }}</p>
          <div v-if="row.examples.length" class="example-box">
            <div class="example-item" v-for="item in row.examples" :key="item.itemId">
              <!-- GlossView renders a restricted grammar and escapes literal text. -->
              <div class="example-item-content" v-html="GlossView.exampleHtml(item.content, actions.dictionarySettings())"></div>
              <button class="example-open-button" type="button" :data-open-example-item="item.itemId" data-app-tooltip="always"
                :aria-label="tr('openCorpusItem')" @click="actions.openCorpusItem(item.itemId)">
                <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"></path></svg>
              </button>
            </div>
          </div>
          <p v-if="row.note" class="definition-note">{{ row.note }}</p>
        </div>
      </article>
    </div>
    <div v-else-if="name === 'etymology'" class="etymology-view" id="displayEtymology">
      <div class="source-row" v-if="editor.sources.length">
        <template v-for="(row, index) in editor.sources" :key="row.id || row.lemma + '-' + index">
          <span v-if="!editor.resolved" class="source-link pending-source">{{ row.lemma }}</span>
          <button v-else-if="row.id" type="button" class="source-link" data-control-tone="accent"
            data-control-emphasis="tinted" :aria-label="row.detail ? row.label : undefined"
            :data-app-tooltip="row.tooltip ? 'always' : undefined" data-app-tooltip-wrap="true"
            data-app-tooltip-variant="rich" :data-app-tooltip-label="row.label" v-hint="row.tooltip"
            @click="actions.switchToEntry(row.id)">{{ row.lemma }}<template v-if="row.detail"> <span
              class="source-reference-detail">{{ row.detail }}</span></template></button>
          <button v-else type="button" class="source-link pending-source" data-control-tone="accent"
            data-control-emphasis="outline" :aria-label="row.label"
            @click="actions.editor.createSource(editor.entry, index)">{{ row.lemma }}</button>
        </template>
      </div>
      <p v-if="editor.entry?.etymology.description">{{ editor.entry.etymology.description }}</p>
    </div>
    <DerivedEntries v-else-if="name === 'derived'" id="displayDerived" />
    <div v-else-if="name === 'morphology'" id="displayMorphology">
      <MorphologyTables v-if="editor.morphology?.manual" :tables="editor.morphology.manual" />
      <div v-else-if="editor.morphology" class="morphology-display-groups">
        <div v-for="group in editor.morphology.groups" :key="group.id" class="morphology-display-group" :class="{ 'is-shared': group.shared }">
          <h4 v-if="group.label" class="morphology-display-group-label">{{ group.label }}</h4>
          <MorphologyTables :tables="group.tables" />
        </div>
      </div>
      <p v-else-if="editor.showEmpty" class="muted-text">{{ screen.language === "zh" ? "没有生效的形态表" : "No morphology tables apply" }}</p>
    </div>
    <p v-else-if="name === 'notes'" class="entry-note-body" id="displayEntryNotes">{{ editor.entry?.notes }}</p>
    <PartialEdit v-if="editor.partial?.section === name" :key="editor.partial.key" />
  </section>
</template>
