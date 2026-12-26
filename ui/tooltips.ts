import { shallowRef, nextTick, type ObjectDirective } from "vue";
import { appOverlays } from "../app/core/overlays.ts";

export type EntryHint = {
  kind: "entry"; lemma: string; pronunciation: string; parts: string;
  meanings: { number: number; parts: string; meaning: string }[];
};
type Chip = { classes: string; label: string; rawLabel?: string };
export type TagHint = { kind: "tag"; classes: string; raw: string; replacement: string };
export type ChipHint = { kind: "chips"; chips: Chip[] };
type Hint = EntryHint | TagHint | ChipHint;
type Surface = HTMLElement | SVGElement;
type Display = { target: Surface; label: string; wrap: boolean; content?: Hint };

// Rich hints stay in memory, keyed by their actual targets. Neither dictionary
// data nor HTML-shaped data attributes are ever parsed as markup.
const hints = new WeakMap<Surface, Hint>();
const listeners = new WeakMap<Surface, () => void>();
export function bindHint(element: Surface, hint: Hint | null | undefined) {
  if (hint) hints.set(element, hint);
  else hints.delete(element);
  listeners.get(element)?.();
}
export const vHint: ObjectDirective<Surface, Hint | null | undefined> = {
  mounted(element, { value }) { bindHint(element, value); },
  updated(element, { value, oldValue }) { if (oldValue !== value) bindHint(element, value); },
  beforeUnmount(element) {
    hints.delete(element);
    listeners.get(element)?.();
    listeners.delete(element);
  },
};

function visible(element: Surface) {
  return element.isConnected && !element.hasAttribute("hidden") && element.getClientRects().length > 0;
}
function enabled(target: Surface) {
  const layer = appOverlays.top();
  if (layer && !layer.element.contains(target)) return false;
  if (target.dataset.appTooltip === "always") return true;
  if (target.dataset.appTooltip === "overflow") {
    const content = target.querySelector("[data-tooltip-overflow]") || target;
    return content.scrollWidth > content.clientWidth + 1 || content.scrollHeight > content.clientHeight + 1;
  }
  if (!target.closest("#appNav")) return false;
  const label = target.querySelector(".utility-label");
  return Boolean(target.closest('[data-nav-state="rail"]')) || target.classList.contains("icon-button")
    || Boolean(label && !label.getClientRects().length);
}
function focused(target: Surface) {
  return document.activeElement === target && target.matches(":focus-visible");
}
function from(event: Event) {
  return event.target instanceof Element ? event.target.closest<Surface>("#appNav button, [data-app-tooltip]") : null;
}

function position(target: Surface, host: HTMLElement) {
  const rect = target.getBoundingClientRect();
  const { width, height } = host.getBoundingClientRect();
  let left = rect.left + (rect.width - width) / 2;
  let top = rect.bottom + 8;
  if (target.closest("#appNav")) {
    left = rect.right + 10;
    top = rect.top + (rect.height - height) / 2;
  } else if (top + height > window.innerHeight - 8) {
    top = rect.top - height - 8;
  }
  host.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, left)) + "px";
  host.style.top = Math.max(8, Math.min(window.innerHeight - height - 8, top)) + "px";
}

export function createTooltips() {
  const active = shallowRef<Display | null>(null);
  let host: HTMLElement | null = null;
  let previous: string | null = null;
  let observer: ResizeObserver | null = null;

  function hide() {
    const target = active.value?.target;
    if (!target) return;
    if (previous) target.setAttribute("aria-describedby", previous);
    else target.removeAttribute("aria-describedby");
    listeners.delete(target);
    observer?.disconnect();
    active.value = null;
  }
  function place() {
    const target = active.value?.target;
    if (!target || !host) return;
    if (!visible(target) || !enabled(target)) hide();
    else position(target, host);
  }
  function sync() {
    const target = active.value?.target;
    if (target && (!visible(target) || !enabled(target) || (!target.matches(":hover") && !focused(target)))) hide();
  }
  function show(target: Surface | null) {
    if (!target || target === active.value?.target || !enabled(target)) return;
    const label = target.dataset.appTooltipLabel || target.getAttribute("aria-label");
    if (!label || !visible(target)) return;
    hide();
    previous = target.getAttribute("aria-describedby");
    target.setAttribute("aria-describedby", [previous, "appTooltip"].filter(Boolean).join(" "));
    active.value = { target, label, content: hints.get(target), wrap: target.dataset.appTooltipWrap === "true" };
    listeners.set(target, () => {
      if (!hints.has(target)) hide();
      else if (active.value?.target === target) {
        active.value = { ...active.value, content: hints.get(target) };
        void nextTick(place);
      }
    });
    observer?.observe(target);
    if (host) observer?.observe(host);
    void nextTick(place);
  }

  function mount(element: HTMLElement) {
    host = element;
    observer = new ResizeObserver(place);
    const controller = new AbortController();
    const { signal } = controller;
    document.addEventListener("pointerover", event => show(from(event)), { signal });
    document.addEventListener("pointerout", event => {
      const target = from(event);
      if (!target || target !== active.value?.target || (event.relatedTarget instanceof Node && target.contains(event.relatedTarget))) return;
      if (!focused(target)) hide();
    }, { signal });
    document.addEventListener("pointermove", sync, { passive: true, signal });
    document.addEventListener("focusin", event => show(from(event)), { signal });
    document.addEventListener("focusout", event => {
      const target = from(event);
      if (target && active.value?.target === target && !target.matches(":hover")) hide();
    }, { signal });
    document.addEventListener("pointercancel", hide, { signal });
    document.addEventListener("mouseleave", hide, { signal });
    document.addEventListener("visibilitychange", () => { if (document.hidden) hide(); }, { signal });
    window.addEventListener("blur", hide, { signal });
    window.addEventListener("resize", hide, { signal });
    window.addEventListener("scroll", hide, { signal, passive: true });
    return () => {
      controller.abort();
      hide();
      observer?.disconnect();
      observer = host = null;
    };
  }
  return { active, hide, sync, mount, bindHint };
}
