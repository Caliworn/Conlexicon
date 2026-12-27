<script setup lang="ts">
import { isCompositionKey } from "../app/core/dom.ts";
import { nextTick, ref, watch } from "vue";
import { useWorkbench } from "./application.ts";
import { skins, densities } from "./appearance.ts";
import type { Preferences } from "../app/workspace/preferences.ts";
import { appOverlays } from "../app/core/overlays.ts";

const { views: { appearance }, tr } = useWorkbench();
const { opened, trigger, current, pickerBusy, close } = appearance;
const menu = ref<HTMLElement>();
const groups = [
  { type: "skin", label: "skinGroup", choices: skins, key: "uiSkin" },
  { type: "density", label: "densityGroup", choices: densities, key: "uiDensity" },
] as const;

watch(opened, (opening, _, cleanup) => {
  const host = menu.value, button = trigger.value;
  if (!opening || !host || !button) return;
  const controller = new AbortController();
  const { signal } = controller;
  cleanup(() => controller.abort());

  // A density change can scroll the trigger into view before the click,
  // with the scroll event delivered only after this menu has opened.
  const { scrollX, scrollY } = window;
  const placedAt = performance.now();
  const target = button.getBoundingClientRect();
  const size = host.getBoundingClientRect();
  const rail = button.closest('[data-nav-state="rail"]');
  const left = rail ? target.right + 8 : target.left;
  let top = rail ? target.bottom - size.height : target.top - size.height - 8;
  if (!rail && top < 12 && target.bottom + 8 + size.height <= innerHeight - 12) top = target.bottom + 8;
  const clamp = (point: number, edge: number) => Math.round(Math.max(12, Math.min(point, edge - 12))) + "px";
  host.style.left = clamp(left, innerWidth - size.width);
  host.style.top = clamp(top, innerHeight - size.height);
  const selected = host.querySelector<HTMLElement>('[aria-checked="true"]');
  host.querySelectorAll("button").forEach(item => { item.tabIndex = item === selected ? 0 : -1; });
  selected?.focus({ preventScroll: true });

  const outside = (event: Event) => {
    if (event.target instanceof Node && !host.contains(event.target) && !button.contains(event.target)) close();
  };
  document.addEventListener("pointerdown", outside, { signal, capture: true });
  document.addEventListener("focusin", outside, { signal });
  document.addEventListener("scroll", event => {
    if (!(event.target instanceof Node) || host.contains(event.target)) return;
    if (event.target === document) {
      if (window.scrollX !== scrollX || window.scrollY !== scrollY) close();
    } else if (event.timeStamp >= placedAt) close();
  }, { capture: true, signal, passive: true });
  window.addEventListener("resize", () => close(), { signal });
  document.addEventListener("visibilitychange", () => { if (document.hidden) close(); }, { signal });
  document.addEventListener("keydown", event => {
    if (event.defaultPrevented || isCompositionKey(event) || appOverlays.top()) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      close(true);
    }
  }, { capture: true, signal });
}, { flush: "post" });

function keydown(event: KeyboardEvent) {
  if (!menu.value || isCompositionKey(event) || event.defaultPrevented) return;
  const items = [...menu.value.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const index = items.findIndex(item => item === document.activeElement);
  if (index < 0) return;
  const next = event.key === "ArrowDown" ? (index + 1) % items.length : event.key === "ArrowUp" ?
    (index + items.length - 1) % items.length : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
  if (next < 0) return;
  event.preventDefault();
  items.forEach((item, i) => { item.tabIndex = i === next ? 0 : -1; });
  items[next].focus();
}

async function choose<K extends "uiDensity" | "uiSkin">(key: K, id: Preferences[K]) {
  const opening = opened.value;
  if (!opening || pickerBusy.value) return;
  const changed = await appearance.change(key, id);
  await nextTick();
  if (opened.value !== opening || appOverlays.top()) return;
  if (changed) close(true);
  else {
    const selector = key === "uiDensity" ? "[data-density-option]" : "[data-skin-option]";
    menu.value?.querySelector<HTMLButtonElement>(selector + '[aria-checked="true"]')?.focus();
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="skin-picker-menu" id="skinPickerMenu" role="menu" ref="menu" aria-labelledby="skinToggleButton"
      :hidden="!opened" @keydown="keydown">
      <template v-for="group in groups" :key="group.key">
        <div v-if="group.key === 'uiDensity'" class="skin-picker-separator" role="separator"></div>
        <div class="skin-picker-group" role="group" :aria-labelledby="group.type + 'GroupLabel'">
          <div class="skin-picker-group-label" :id="group.type + 'GroupLabel'">{{ tr(group.label) }}</div>
          <button v-for="option in group.choices" :key="option.id" class="skin-picker-option" :class="{ 'density-option': group.type === 'density' }"
            type="button" role="menuitemradio" :disabled="pickerBusy"
            :data-skin-option="group.type === 'skin' ? option.id : undefined"
            :data-density-option="group.type === 'density' ? option.id : undefined"
            :aria-checked="current[group.key] === option.id" :tabindex="current.uiSkin === option.id ? 0 : -1"
            @click="choose(group.key, option.id)">
            <span v-if="group.type === 'skin'" class="skin-picker-preview" :class="'skin-picker-preview-' + option.id" aria-hidden="true"></span>
            <span class="skin-picker-option-label">{{ tr(option.name) }}</span>
            <svg class="skin-picker-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"></path></svg>
          </button>
        </div>
      </template>
    </div>
  </Teleport>
</template>
