<script setup lang="ts">
import AppearanceMenu from "./AppearanceMenu.vue";
import Dialogs from "./Dialogs.vue";
import { useWorkbench } from "./application.ts";

const { tr, screen } = useWorkbench();
</script>

<template>
  <Dialogs />

  <AppearanceMenu />
  <div class="content-update-overlay entry-save-status config-save-status" id="configSaveStatus" role="status" aria-live="polite" :hidden="!screen.configStatus">
    <span class="content-update-indicator">{{ tr(screen.configStatus || 'savingConfig') }}</span>
  </div>
</template>
