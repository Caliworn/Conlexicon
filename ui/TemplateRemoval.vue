
<script setup lang="ts">
import { onMounted, onBeforeUnmount, useTemplateRef } from "vue";
import { appOverlays, type Layer } from "../app/core/overlays.ts";
import type { RemovalPrompt } from "./templates.ts";
import { useWorkbench } from "./application.ts";

const props = defineProps<{ prompt: RemovalPrompt }>();
const { local, tr } = useWorkbench();
const panel = useTemplateRef<HTMLElement>("panel");
const cancel = useTemplateRef<HTMLButtonElement>("cancel");
let layer: Layer | undefined;
const previous = document.activeElement;
onMounted(() => {
  if (!panel.value) return;
  layer = appOverlays.open({
    element: panel.value, trapFocus: true,
    shortcuts: { newEntry: "swallow", app: "pass", pageSave: "swallow" },
    onEscape: () => props.prompt.finish({ confirmed: false }),
  });
  cancel.value?.focus();
});
onBeforeUnmount(() => {
  layer?.close();
  if (previous instanceof HTMLElement && previous.isConnected && !appOverlays.top()) previous.focus();
});
</script>

<template>
  <Teleport to="body">
    <section ref="panel" class="modal-overlay morphology-delete-dialog">
      <article class="modal-panel confirm-panel" role="dialog" aria-modal="true" aria-labelledby="morphologyDeleteTitle">
        <div class="modal-header"><h2 id="morphologyDeleteTitle">{{ local("删除会一并删除词条数据", "Deleting also removes entry data") }}</h2></div>
        <p>{{ local("保存这些删除时，以下位置上的词条手动选择、备注和覆写会一并删除：", "Saving these deletions also removes the entries' manual selections, notes and overrides here:") }}</p>
        <ul class="morphology-delete-targets"><li v-for="target of prompt.targets" :key="target.key">{{ target.text }}</li></ul>
        <p v-if="prompt.note" class="field-help">{{ prompt.note }}</p>
        <div v-if="prompt.samples.length" class="morphology-delete-samples">
          <span>{{ local("示例词条", "Example entries") }}：</span>
          <button v-for="sample of prompt.samples" :key="sample.entryId" class="text-link-button" type="button" :data-entry-id="sample.entryId"
            @click="prompt.finish({ confirmed: false, entryId: sample.entryId })">{{ sample.lemma || sample.entryId }}</button>
        </div>
        <div class="form-actions confirm-actions">
          <button ref="cancel" class="secondary-button" type="button" data-control-tone="neutral" data-answer="cancel"
            @click="prompt.finish({ confirmed: false })">{{ tr("cancel") }}</button>
          <button class="primary-button" type="button" data-control-tone="danger" data-control-emphasis="solid" data-answer="confirm"
            @click="prompt.finish({ confirmed: true })">{{ local("删除并保存", "Delete and save") }}</button>
        </div>
      </article>
    </section>
  </Teleport>
</template>
