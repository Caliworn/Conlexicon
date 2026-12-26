<script setup lang="ts">
import { useWorkbench } from "./application.ts";

const props = defineProps<{ manager?: boolean }>();
const { actions, screen, tr } = useWorkbench();
const id = props.manager ? "managerBackendNotice" : "backendNotice";
</script>

<template>
  <section class="notice-panel" :id="id" :hidden="screen.online || screen.starting" :aria-busy="screen.connection === 'retrying'">
    <p class="eyebrow">{{ tr("backendOffline") }}</p>
    <h3>{{ tr(props.manager ? "managerNeedsBackend" : "openViaServer") }}</h3>
    <p :id="id + 'Text'" role="status">{{ screen.connection === "retrying" ? tr("connecting") : screen.backendMessage }}</p>
    <button class="primary-button" data-control-tone="accent" data-control-emphasis="solid" type="button"
      :disabled="screen.connection === 'retrying'" @click="actions.reconnect">{{ tr("reconnect") }}</button>
  </section>
</template>
