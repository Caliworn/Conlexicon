<script setup lang="ts">
import { nextTick } from "vue";
import { useWorkbench } from "./application.ts";
import { vField, type DefinitionDraft } from "./editor.ts";
import ExampleFields from "./ExampleFields.vue";

defineProps<{ partial?: boolean }>();
const { tr, actions, views: { editor } } = useWorkbench();
async function reveal(row: DefinitionDraft, option: "examples" | "note", event: MouseEvent) {
  const button = event.currentTarget;
  const card = button instanceof HTMLElement && button.closest(".definition-form-card");
  if (option === "examples") row.showExamples = true;
  else row.showNote = true;
  await nextTick();
  if (card && card.isConnected) card.querySelector<HTMLElement>(
    option === "examples" ? "[data-example-search]" : '[data-field="note"]',
  )?.focus();
}
function remove(row: DefinitionDraft) {
  editor.remove(row);
  actions.editor.refreshPreview();
}
</script>

<template>
  <div class="definition-form-list" :data-partial-definitions="partial || undefined">
    <article v-for="(row, index) in editor.definitions" :key="row.key" class="definition-form-card"
      :data-definition-id="row.id">
      <span class="definition-number"><span class="visually-hidden">{{ tr("definitions") }}</span> {{ index + 1 }}</span>
      <div class="definition-form-fields">
        <div class="definition-meaning-row">
          <input v-field="row.tags" data-field="tags" maxlength="180" :placeholder="tr('tagsLabel')"
            :aria-label="tr('definitionTags')">
          <textarea v-field="row.meaning" data-field="meaning" rows="3" :aria-label="tr('meaning')"></textarea>
        </div>
        <div class="definition-optional-fields">
          <ExampleFields v-if="row.showExamples" :row="row" @change="actions.editor.refreshPreview()" />
          <label v-if="row.showNote">
            <span>{{ tr("definitionNote") }}</span>
            <textarea v-field="row.note" data-field="note" rows="2"></textarea>
          </label>
          <div class="definition-optional-actions" v-if="!row.showExamples || !row.showNote">
            <button v-if="!row.showExamples" class="secondary-button additive-button" data-control-tone="accent"
              data-control-emphasis="outline" type="button" data-action="add-definition-optional"
              data-optional-definition-field="example" @click="reveal(row, 'examples', $event)">{{ tr("addExample") }}</button>
            <button v-if="!row.showNote" class="secondary-button additive-button" data-control-tone="accent"
              data-control-emphasis="outline" type="button" data-action="add-definition-optional"
              data-optional-definition-field="note" @click="reveal(row, 'note', $event)">{{ tr("addDefinitionNote") }}</button>
          </div>
        </div>
      </div>
      <button class="danger-ghost definition-remove-button" data-control-tone="danger" data-control-emphasis="tinted"
        type="button" :data-action="partial ? 'remove-partial-definition' : 'remove-definition'"
        data-app-tooltip="always" :aria-label="tr('removeDefinition')" :hidden="editor.definitions.length <= 1"
        @click="remove(row)">
        <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"></path></svg>
      </button>
    </article>
  </div>
</template>
