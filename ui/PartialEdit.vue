<script setup lang="ts">
import EntryMorphology from "./EntryMorphology.vue";
import SourceField from "./SourceField.vue";
import { useWorkbench } from "./application.ts";
import { field, vField } from "./editor.ts";
import DefinitionList from "./DefinitionList.vue";
import IpaKeyboard from "./IpaKeyboard.vue";

const { actions, tr, views: { morphology: { current }, editor } } = useWorkbench();
const partial = editor.partial;
if (!partial) throw new Error("Missing partial edit session");
const { entry, section } = partial;
const lemma = field(entry.lemma);
const pronunciation = field(entry.pronunciation);
const tags = field(partial.tags);
const description = field(entry.etymology.description);
const notes = field(entry.notes);
</script>

<template>
  <form class="inline-partial-edit-form" autocomplete="off" novalidate @submit="actions.editor.save"
    :aria-labelledby="(section === 'basic' ? 'partialEditTitle' : 'partialEditHeading-' + section) + ' partialEditStatus'">
    <div v-if="section === 'basic'" class="section-heading">
      <span id="partialEditTitle">{{ tr("basicInfo") }}</span>
      <span class="partial-edit-status" id="partialEditStatus">{{ tr("partialEditing") }}</span>
    </div>
    <div class="partial-edit-body">
      <template v-if="section === 'basic'">
        <label class="entry-editor-lemma">
          <span>{{ tr("lemma") }}</span>
          <textarea v-field="lemma" class="ipa-single-line" rows="1" data-field="lemma" aria-required="true" maxlength="80"></textarea>
        </label>
        <label>
          <span>{{ tr("pronunciation") }}</span>
          <div class="inline-field-action">
            <textarea v-field="pronunciation" class="ipa-single-line" rows="1" data-field="pronunciation" maxlength="120"></textarea>
            <button class="secondary-button" type="button" data-control-tone="neutral" data-action="partial-auto-ipa"
              @click="actions.editor.autoIpa(pronunciation.input, lemma.input)">{{ tr("autoIpa") }}</button>
          </div>
        </label>
        <IpaKeyboard class="partial-ipa-keyboard" @insert="actions.editor.insertSymbol($event, pronunciation.input)" />
        <label>
          <span>{{ tr("tagsLabel") }}</span>
          <input v-field="tags" data-field="tags" maxlength="180">
          <small class="field-help">{{ tr("tagsHelp") }}</small>
        </label>
      </template>
      <template v-else-if="section === 'definitions'">
        <DefinitionList partial />
        <button type="button" class="secondary-button additive-button" data-control-tone="accent"
          data-control-emphasis="outline" data-action="add-partial-definition" @click="editor.add">{{ tr("addDefinition") }}</button>
      </template>
      <template v-else-if="section === 'etymology'">
        <SourceField mode="partial" />
        <label>
          <span>{{ tr("etymologyDescription") }}</span>
          <textarea v-field="description" data-field="description" rows="4"></textarea>
        </label>
      </template>
      <div v-else-if="section === 'morphology'" class="entry-morphology-controls partial-morphology-controls">
              <EntryMorphology v-if="current.form?.view.kind === 'partial'" :key="current.form.view.key" :form="current.form" />
            </div>
      <textarea v-else-if="section === 'notes'" v-field="notes" data-field="notes" rows="6"
        aria-labelledby="partialEditHeading-notes"></textarea>
    </div>
    <div class="form-actions">
      <button class="secondary-button" type="button" data-control-tone="neutral" data-action="cancel-partial-edit"
        @click="actions.editor.cancel">{{ tr("cancel") }}</button>
      <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="submit">{{ tr("save") }}</button>
    </div>
  </form>
</template>
