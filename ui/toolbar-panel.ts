import { isCompositionKey } from "../app/core/dom.ts";
import { computed, onUpdated, ref, watch } from "vue";
import type { Menu, createToolbar } from "./toolbar.ts";
import { appOverlays } from "../app/core/overlays.ts";

// Each popup shares one opening identity, lives directly under the body
// and only owns document listeners while it is actually on screen.
export function useToolbarPanel(toolbar: ReturnType<typeof createToolbar>, type: Menu) {
  const panel = ref<HTMLElement>();
  const button = ref<HTMLButtonElement>();
  const opening = computed(() => toolbar.menu.value?.type === type ? toolbar.menu.value : undefined);
  const expanded = computed(() => Boolean(opening.value));
  function position() {
    const host = panel.value, target = button.value;
    if (!expanded.value || !host || !target) return;
    if (!target.getClientRects().length) {
      toolbar.close();
      return;
    }
    const anchor = target.getBoundingClientRect();
    const box = host.getBoundingClientRect();
    const margin = 12;
    const clamp = (point: number, end: number) => Math.max(margin, Math.min(point, end - margin)) + "px";
    const below = anchor.bottom + 8;
    host.style.left = clamp(anchor.left, document.documentElement.clientWidth - box.width);
    host.style.top = clamp(below + box.height <= innerHeight - margin ? below : anchor.top - box.height - 8,
      innerHeight - box.height);
  }
  function dismiss() {
    toolbar.close();
    if (!appOverlays.top()) button.value?.focus({ preventScroll: true });
  }
  onUpdated(position);
  watch(opening, (ticket, _, cleanup) => {
    const host = panel.value, target = button.value;
    if (!ticket || !host || !target) return;
    position();
    if (!expanded.value) return;
    const controller = new AbortController();
    const { signal } = controller;
    cleanup(() => controller.abort());
    window.addEventListener("resize", position, { signal });
    document.addEventListener("scroll", event => {
      if (!(event.target instanceof Node && host.contains(event.target))) position();
    }, { signal, passive: true, capture: true });
    document.addEventListener("pointerdown", event => {
      if (event.target instanceof Node && !host.contains(event.target) && !target.contains(event.target)) toolbar.close();
    }, { signal, capture: true });
    document.addEventListener("keydown", event => {
      if (isCompositionKey(event) || event.defaultPrevented || appOverlays.top()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        dismiss();
      }
    }, { signal, capture: true });
    const first = type === "search" ? host.querySelector("input:not(:disabled)")
      : ticket.last ? [...host.querySelectorAll("button")].at(-1) : host.querySelector('[aria-checked="true"]');
    if (first instanceof HTMLElement && !appOverlays.top()) first.focus({ preventScroll: true });
  }, { flush: "post" });

  function navigate(event: KeyboardEvent) {
    const host = panel.value;
    if (!host || event.defaultPrevented || isCompositionKey(event)) return;
    if (event.key === "Tab") {
      if (type !== "sort") {
        const items = [...host.querySelectorAll<HTMLElement>("button, input")]
          .filter(item => item.tabIndex >= 0 && !item.matches(":disabled") && item.getClientRects().length);
        if (document.activeElement !== (event.shiftKey ? items[0] : items.at(-1))) {
          // Teleport places the panel outside the drawer's DOM subtree.
          // Let native Tab advance inside it before the drawer wraps focus.
          event.stopPropagation();
          return;
        }
      } else toolbar.close();
      // Continue from the trigger in the toolbar's visual order.
      button.value?.focus({ preventScroll: true });
      if (event.shiftKey) event.preventDefault();
      return;
    }
    const items = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"], [role="menuitemradio"]')];
    const index = items.findIndex(item => item === document.activeElement);
    if (index < 0) return;
    const key = event.key;
    const next = key === "ArrowDown" || (type === "filter" && key === "ArrowRight") ? index + 1
      : key === "ArrowUp" || (type === "filter" && key === "ArrowLeft") ? index - 1
        : key === "Home" ? 0 : key === "End" ? items.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const destination = items[(next + items.length) % items.length];
    if (type === "filter") toolbar.draft.value = destination.dataset.partValue ?? "";
    destination.focus();
  }
  return { button, panel, expanded, dismiss, navigate };
}
