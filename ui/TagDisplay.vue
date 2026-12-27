<script setup lang="ts">
import { isCompositionKey } from "../app/core/dom.ts";
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef } from "vue";
import { useWorkbench } from "./application.ts";
import { inlineEdits } from "./tags.ts";
import { usePanelComposition, vDraft } from "./native.ts";
import { hideSideDrawer, showSideDrawer } from "../app/core/dialogs.ts";
import type { SwitchName } from "../app/workspace/tag-api.ts";
import {
  MAX_ENTRY_LIST_TAG_DISPLAY_LIMIT, MIN_ENTRY_LIST_TAG_DISPLAY_LIMIT, normalizeTagListSeparatorStyle,
  type TagListSeparatorStyle,
} from "../lib/tag-model.mts";

const { views: { tags }, tr } = useWorkbench();
const { ui } = tags;
const emit = defineEmits<{ close: [] }>();
const host = useTemplateRef<HTMLDialogElement>("host");
const dismiss = useTemplateRef<HTMLButtonElement>("dismiss");
const media = matchMedia("(min-width: 1025px)");
const wide = ref(media.matches);
const { composing, events } = usePanelComposition(resize);
let opened = false;

const switches = inlineEdits<SwitchName, boolean>();
const separators = inlineEdits<"tagListSeparatorStyle", TagListSeparatorStyle>();
const limits = inlineEdits<"limit", string>();
const limit = computed(() => limits.read("limit", String(ui.settings.entryListTagDisplayLimit)));
const groups: { title: string; options: [SwitchName, string][] }[] = [
  { title: "tagDisplayGroupList", options: [
    ["entryListTagsIncludeParts", "tagDisplayIncludeParts"], ["entryListTagFiltering", "tagDisplayFiltering"],
    ["entryListRawTagDisplay", "tagDisplayRawTags"], ["entryListRawPartDisplay", "tagDisplayRawParts"],
  ] },
  { title: "tagDisplayGroupFilter", options: [["filterMenuRawTagDisplay", "tagDisplayRaw"]] },
  { title: "tagDisplayGroupHover", options: [["entryHoverCardRawTagDisplay", "tagDisplayRaw"]] },
];

function changeSwitch(name: SwitchName, event: Event) {
  if (!(event.currentTarget instanceof HTMLInputElement)) return;
  const value = event.currentTarget.checked;
  void switches.commit(name, value, ui.settings[name], () => tags.preference(name, value));
}
function changeSeparator(event: Event) {
  if (!(event.currentTarget instanceof HTMLSelectElement)) return;
  const value = normalizeTagListSeparatorStyle(event.currentTarget.value);
  void separators.commit("tagListSeparatorStyle", value, ui.settings.tagListSeparatorStyle,
    () => tags.preference("tagListSeparatorStyle", value));
}
function inputLimit(event: Event) {
  if (!(event.currentTarget instanceof HTMLInputElement)) return;
  ui.invalidLimit = false;
  limits.edit("limit", event.currentTarget.value);
}
function submitLimit(event: Event) {
  if (event instanceof KeyboardEvent && isCompositionKey(event)) return;
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement)) return;
  event.preventDefault();
  const raw = input.value.trim(), value = Number(raw);
  ui.invalidLimit = !/^\d+$/.test(raw) || value < MIN_ENTRY_LIST_TAG_DISPLAY_LIMIT || value > MAX_ENTRY_LIST_TAG_DISPLAY_LIMIT;
  if (ui.invalidLimit) limits.discard("limit");
  else void limits.commit("limit", String(value), String(ui.settings.entryListTagDisplayLimit),
    () => tags.preference("entryListTagDisplayLimit", value));
}

function open() {
  if (wide.value || opened || !host.value) return;
  showSideDrawer(host.value);
  opened = true;
  dismiss.value?.focus();
}
function close() {
  if (!opened || !host.value) return;
  tags.focusOut();
  ui.invalidLimit = false;
  hideSideDrawer(host.value);
  opened = false;
  emit("close");
}
async function resize() {
  if (composing.value || wide.value === media.matches) return;
  const active = document.activeElement;
  const field = active instanceof HTMLElement && tags.display.value?.contains(active) ? active : null;
  field?.blur();
  close();
  wide.value = media.matches;
  await nextTick();
  if (wide.value && field?.isConnected && field !== dismiss.value) field.focus({ preventScroll: true });
}
media.addEventListener("change", resize);
onBeforeUnmount(() => {
  media.removeEventListener("change", resize);
  if (opened && host.value) hideSideDrawer(host.value);
});
defineExpose({ open, wide });
</script>

<template>
  <!-- Chromium discards native undo on reparenting. Keep this panel and
       promote its host to the top layer only for the narrow layout. -->
  <dialog ref="host" v-on="events" :data-composing="composing || undefined" :open="wide" :id="wide ? 'tagDisplayDock' : 'tagDisplayDrawer'"
    :class="wide ? 'tag-display-dock' : 'side-drawer'" :aria-label="tr('tagManagerDisplay')"
    @click.self="close" @cancel.prevent="!composing && close()">
    <aside class="settings-section tag-display-panel" :ref="tags.display" id="tagManagerDisplayPanel"
      :data-surface="wide ? 'content-shell' : undefined" :aria-label="tr('tagManagerDisplay')">
      <div class="form-heading compact-heading">
        <div><h3>{{ tr('tagManagerDisplay') }}</h3></div>
        <button class="secondary-button tag-display-close" id="tagDisplayCloseButton" data-control-tone="neutral"
          ref="dismiss" type="button" @click="close">{{ tr('close') }}</button>
      </div>
      <div class="tag-display-group">
        <h4>{{ tr('tagDisplayGroupInput') }}</h4>
        <label>
          <span>{{ tr('tagListSeparator') }}</span>
          <select id="tagListSeparatorStyleInput" data-tag-pref="tagListSeparatorStyle" @change="changeSeparator"
            :value="separators.read('tagListSeparatorStyle', ui.settings.tagListSeparatorStyle)">
            <option value="commaSpace">{{ tr('tagListSeparatorCommaSpace') }}</option>
            <option value="fullwidthComma">{{ tr('tagListSeparatorFullwidthComma') }}</option>
            <option value="ideographicComma">{{ tr('tagListSeparatorIdeographicComma') }}</option>
          </select>
          <small class="field-help">{{ tr('tagListSeparatorHelp') }}</small>
        </label>
      </div>
      <div v-for="group in groups" :key="group.title" class="tag-display-group">
        <h4>{{ tr(group.title) }}</h4>
        <label v-if="group.title === 'tagDisplayGroupList'" class="tag-display-limit">
          <span>{{ tr('tagDisplayLimit') }}</span>
          <input id="entryListTagDisplayLimitInput" data-tag-pref="entryListTagDisplayLimit" type="text"
            inputmode="numeric" placeholder="3" v-draft="limit" @input="inputLimit"
            @keydown.enter="submitLimit" @blur="submitLimit">
          <small class="field-help" :aria-hidden="ui.invalidLimit">{{ tr('entryListTagDisplayLimitHelp') }}</small>
          <small class="tag-display-hint" id="entryListTagDisplayLimitHint" role="status" :aria-hidden="!ui.invalidLimit">{{ tr('entryListTagDisplayLimitInvalid') }}</small>
        </label>
        <label v-for="[key, label] in group.options" :key="key" class="toggle-row">
          <span>{{ tr(label) }}</span>
          <input class="switch" type="checkbox" role="switch" :data-tag-pref="key"
            :checked="switches.read(key, ui.settings[key])" @change="changeSwitch(key, $event)">
        </label>
      </div>
    </aside>
  </dialog>
</template>
