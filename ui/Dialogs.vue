<script setup lang="ts">
import { isCompositionKey } from "../app/core/dom.ts";
import { shallowRef, ref, onMounted, onBeforeUnmount, nextTick, watch } from "vue";
import { answerPrompt, editPrompt, initDialogs, closeInfoDialog, type Info, type Prompt } from "../app/core/dialogs.ts";
import { appOverlays } from "../app/core/overlays.ts";
import { useWorkbench } from "./application.ts";
import { vDraft } from "./native.ts";
import HelpContents from "./HelpContents.vue";
import AppTooltip from "./AppTooltip.vue";
import ContextMenu from "./ContextMenu.vue";

const { actions, tr, views: { measurements: { vEdgeFade } } } = useWorkbench();
const prompt = shallowRef<Prompt | null>(null);
const info = shallowRef<Info | null>(null);
const drawer = shallowRef<HTMLDialogElement | null>(null);
const confirmation = ref<HTMLElement>();
const message = ref<HTMLElement>();
const information = ref<HTMLElement>();
const accept = ref<HTMLButtonElement>();
const close = ref<HTMLButtonElement>();
const input = ref<HTMLInputElement>();
const toast = ref("");
const visible = ref(false);
let timer = 0;
let dispose: (() => void) | undefined;

watch(() => prompt.value?.message, () => {
  if (message.value) message.value.scrollTop = 0;
}, { flush: "post" });

function inputKey(event: KeyboardEvent) {
  if (event.key !== "Enter" || isCompositionKey(event)) return;
  event.preventDefault();
  answerPrompt("accept");
}

onMounted(() => {
  if (!confirmation.value || !information.value) throw new Error("Missing dialog surface");
  dispose = initDialogs({
    confirmElement: confirmation.value,
    infoElement: information.value,
    prompt(view) { prompt.value = view; },
    info(view) { info.value = view; },
    focus(target) {
      const layer = appOverlays.top();
      void nextTick(() => {
        if (!layer || layer !== appOverlays.top()) return;
        if (target === "info") close.value?.focus();
        else if (target === "accept") accept.value?.focus();
        else {
          input.value?.focus();
          if (target === "field") input.value?.select();
        }
      });
    },
    drawer(target) {
      actions.hideAppTooltip();
      drawer.value = target;
    },
    toast(message) {
      window.clearTimeout(timer);
      toast.value = message;
      visible.value = true;
      timer = window.setTimeout(() => { visible.value = false; }, 2200);
    },
  });
});
onBeforeUnmount(() => {
  window.clearTimeout(timer);
  dispose?.();
});
</script>

<template>
  <Teleport :to="drawer || 'body'">
    <section ref="information" class="modal-overlay" id="infoDialog" :hidden="!info" @click.self="closeInfoDialog">
      <article class="modal-panel info-panel" role="dialog" aria-modal="true" aria-labelledby="infoDialogTitle">
        <div class="modal-header">
          <h2 id="infoDialogTitle">{{ info?.title }}</h2>
          <button ref="close" class="secondary-button" id="closeInfoDialogButton" data-control-tone="neutral" type="button" @click="closeInfoDialog">
            {{ tr('close') }}
          </button>
        </div>
        <div class="info-dialog-body" id="infoDialogBody"><HelpContents v-if="info" :body="info.body" /></div>
      </article>
    </section>
    <section ref="confirmation" class="modal-overlay" id="confirmDialog" :hidden="!prompt" @click.self="answerPrompt('cancel')">
      <article class="modal-panel confirm-panel" role="dialog" aria-modal="true" aria-labelledby="confirmDialogTitle"
        aria-describedby="confirmDialogMessage" :aria-busy="prompt?.busy">
        <div class="modal-header"><h2 id="confirmDialogTitle">{{ prompt?.title }}</h2></div>
        <input v-if="prompt?.field" ref="input" :key="prompt.field.identity" v-draft="prompt.field.initial" class="confirm-dialog-input"
          id="confirmDialogInput" type="text" autocomplete="off" spellcheck="false" :aria-label="prompt.field.label"
          :maxlength="prompt.field.maxLength" :disabled="prompt.busy" @input="editPrompt(($event.target as HTMLInputElement).value)" @keydown="inputKey">
        <p ref="message" v-edge-fade data-edge-fade="text" class="confirm-dialog-message" id="confirmDialogMessage"
          :hidden="!prompt?.message" aria-live="polite">{{ prompt?.message }}</p>
        <div class="form-actions confirm-actions">
          <button class="secondary-button" id="confirmCancelButton" data-control-tone="neutral" type="button"
            :hidden="!prompt?.cancel" :disabled="prompt?.busy" @click="answerPrompt('cancel')">{{ prompt?.cancel }}</button>
          <button class="danger-ghost" data-control-tone="danger" data-control-emphasis="tinted" id="confirmAlternateButton"
            type="button" :hidden="!prompt?.alternate" @click="answerPrompt('alternate')">{{ prompt?.alternate }}</button>
          <button ref="accept" class="primary-button" :data-control-tone="prompt?.tone ?? 'accent'" data-control-emphasis="solid"
            id="confirmAcceptButton" type="button" :disabled="prompt?.busy || prompt?.disabled" @click="answerPrompt('accept')">
            {{ prompt?.accept }}
          </button>
        </div>
      </article>
    </section>
    <ContextMenu />
    <AppTooltip />
    <div class="toast" id="toast" role="status" aria-live="polite" :class="{ show: visible }">{{ toast }}</div>
  </Teleport>
</template>
