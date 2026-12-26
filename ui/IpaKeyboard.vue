<script setup lang="ts">
import { useWorkbench } from "./application.ts";
import { formatText } from "../app/core/i18n.ts";

const { views: { editor }, tr } = useWorkbench();
const emit = defineEmits<{ insert: [symbol: string] }>();
</script>
<template>
  <div class="ipa-keyboard" :aria-label="tr('ipaKeyboardSettings')">
    <button v-for="symbol in editor.symbols" :key="symbol" type="button" class="ipa-key" data-control-tone="neutral"
      :aria-label="formatText('insertSymbol', { symbol })" @click="emit('insert', symbol)">{{ symbol }}</button>
  </div>
</template>
