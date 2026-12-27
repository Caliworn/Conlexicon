import { isCompositionKey } from "../app/core/dom.ts";
import { nextTick, type ObjectDirective } from "vue";
import { useWorkbench } from "./application.ts";

type Move = (from: number, to: number) => void;

interface Drag {
  card: Element;
  midpoints: number[];
  lines: number[];
  index: number | null;
}

// This directive measures a list on dragstart. It never moves the rendered
// rows. Committing a drop and Alt+Arrow both update the owner's keyed array.
export function useSortable(item: string, handle = item): ObjectDirective<HTMLElement, Move> {
  const { actions } = useWorkbench();
  const lifetimes = new WeakMap<HTMLElement, AbortController>();
  return {
    mounted(list, { value: reorder }) {
      const controller = new AbortController();
      lifetimes.set(list, controller);
      const { signal } = controller;
      const marker = document.createElement("div");
      marker.className = "list-drop-marker";
      let drag: Drag | undefined;
      const rows = () => [...list.children].filter(row => row.matches(item));
      function finish() {
        drag?.card.classList.remove("dragging");
        marker.remove();
        drag = undefined;
      }
      signal.addEventListener("abort", finish);
      list.addEventListener("dragstart", event => {
        const card = event.target instanceof Element && event.target.closest(handle)?.closest(item);
        if (!card || card.parentElement !== list || !event.dataTransfer) return;
        const origin = list.getBoundingClientRect();
        const halfGap = (Number.parseFloat(getComputedStyle(list).rowGap) || 0) / 2;
        const slots = rows().filter(row => row !== card).map(row => row.getBoundingClientRect());
        drag = {
          card, index: null,
          midpoints: slots.map(rect => rect.top + rect.height / 2 - origin.top),
          lines: [...slots.map(rect => rect.top - origin.top - halfGap), origin.height + halfGap],
        };
        card.classList.add("dragging");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-conlexicon-list-item", "move");
      }, { signal });
      list.addEventListener("dragover", event => {
        if (!drag || !event.dataTransfer) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const y = event.clientY - list.getBoundingClientRect().top;
        let low = 0, high = drag.midpoints.length;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (y < drag.midpoints[middle]) high = middle;
          else low = middle + 1;
        }
        if (drag.index === low) return;
        drag.index = low;
        marker.style.top = `${drag.lines[low]}px`;
        if (!marker.parentNode) list.append(marker);
      }, { signal });
      list.addEventListener("dragleave", event => {
        if (!drag || event.relatedTarget instanceof Node && list.contains(event.relatedTarget)) return;
        drag.index = null;
        marker.remove();
      }, { signal });
      list.addEventListener("drop", event => {
        if (!drag) return;
        event.preventDefault();
        const { card, index } = drag;
        finish();
        const from = rows().indexOf(card);
        if (from >= 0 && index !== null && from !== index) reorder(from, index);
      }, { signal });
      list.addEventListener("dragend", finish, { signal });
      list.addEventListener("keydown", event => {
        if (isCompositionKey(event)) return;
        const target = event.target;
        if (!(target instanceof HTMLElement) || !target.matches(handle) || !event.altKey
          || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const card = target.closest(item);
        if (!card) return;
        const items = rows();
        const from = items.indexOf(card);
        const to = from + (event.key === "ArrowUp" ? -1 : 1);
        if (from < 0 || !items[to]) return;
        reorder(from, to);
        actions.hideAppTooltip();
        nextTick(() => {
          if (!target.isConnected) return;
          if (document.activeElement === document.body) target.focus({ preventScroll: true });
          if (document.activeElement === target) target.scrollIntoView({ block: "nearest" });
        });
      }, { signal });
    },
    beforeUnmount(list) { lifetimes.get(list)?.abort(); },
  };
}
