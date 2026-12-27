<script setup lang="ts">
import { isCompositionKey } from "../app/core/dom.ts";
import { onMounted, onBeforeUnmount, shallowRef, ref, watch } from "vue";
import { initContextMenu, closeContextMenu, cancelMenu, activateMenuItem, type ContextMenu } from "../app/core/context-menu.ts";
import { appOverlays } from "../app/core/overlays.ts";
import { useWorkbench } from "./application.ts";

const { actions } = useWorkbench();
const current = shallowRef<ContextMenu | null>(null);
const menu = ref<HTMLElement>();
let dispose: (() => void) | undefined;
onMounted(() => {
  dispose = initContextMenu(next => {
    if (current.value) actions.hideAppTooltip();
    current.value = next;
  });
});
onBeforeUnmount(() => dispose?.());

// Measure after the buttons exist. Keep listeners exactly for this opening.
watch(current, (session, _, cleanup) => {
  const host = menu.value;
  if (!host || !session) return;
  const controller = new AbortController();
  const { signal } = controller;
  cleanup(() => controller.abort());
  const place = () => {
    const rect = host.getBoundingClientRect();
    const clamp = (size: number, extent: number, point: number) => Math.max(8, Math.min(size - extent - 8, point)) + "px";
    host.style.left = clamp(window.innerWidth, rect.width, session.clientX);
    host.style.top = clamp(window.innerHeight, rect.height, session.clientY);
  };
  place();
  document.addEventListener("pointerdown", event => {
    if (event.target instanceof Node && !host.contains(event.target)) closeContextMenu();
  }, { signal, capture: true });
  document.addEventListener("keydown", event => {
    if (session.owner !== appOverlays.top() || isCompositionKey(event) || event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelMenu(session);
      return;
    }
    const items = [...host.querySelectorAll("button")];
    const index = items.findIndex(item => item === document.activeElement);
    const moves: Record<string, number> = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: items.length - 1 };
    const position = moves[event.key];
    if (index >= 0 && typeof position === "number") {
      event.preventDefault();
      items[(position + items.length) % items.length].focus({ preventScroll: true });
    }
  }, { signal, capture: true });
  // Focus can scroll synchronously and deliver the event after placement.
  // Only a move from the position we used actually detaches this menu.
  function dismissOnMove(scroller: Element) {
    const { scrollLeft, scrollTop } = scroller;
    return () => {
      if (scroller.scrollLeft !== scrollLeft || scroller.scrollTop !== scrollTop) closeContextMenu();
    };
  }
  window.addEventListener("scroll", dismissOnMove(document.documentElement), { signal, passive: true });
  for (const list of session.scrollContainers ?? []) {
    list.addEventListener("scroll", dismissOnMove(list), { signal, passive: true });
  }
  window.addEventListener("resize", place, { signal, passive: true });
  host.querySelector("button")?.focus({ preventScroll: true });
}, { flush: "post" });
</script>

<template>
  <div v-if="current" :key="current.identity" ref="menu" class="entry-context-menu" role="menu" :aria-label="current.label">
    <template v-for="(item, index) in current.actions" :key="item.key">
      <div v-if="index && (item.danger || item.separatorBefore)" class="entry-context-menu-separator" role="separator"></div>
      <button type="button" :data-entry-context-action="item.key" :class="{ danger: item.danger }" role="menuitem"
        :aria-disabled="item.disabledReason ? 'true' : undefined" :data-app-tooltip="item.disabledReason ? 'always' : undefined"
        :data-app-tooltip-label="item.disabledReason || undefined" @click="activateMenuItem(current, item)">{{ item.label }}</button>
    </template>
  </div>
</template>
