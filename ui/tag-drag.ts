import { onBeforeUnmount, watch } from "vue";
import { firstSlotPast } from "../app/core/ordering.ts";
import type { createTags } from "./tags.ts";

interface Target {
  zone: HTMLElement;
  before?: HTMLElement;
  index: number;
}

// The geometry is read once per drag. Only the zone origin follows scroll.
// A wrap to the next line counts as one slot in the compact presentation.
export function useTagDrag(tags: ReturnType<typeof createTags>) {
  function measure(host: HTMLElement, tag: string) {
    return new Map([...host.querySelectorAll<HTMLElement>("[data-tag-zone]")].map(zone => {
      const origin = zone.getBoundingClientRect();
      const rows = [...zone.querySelectorAll<HTMLElement>("[data-tag]")].filter(row => row.dataset.tag !== tag);
      const slots = rows.map(row => {
        const rect = row.getBoundingClientRect();
        return {
          top: rect.top - origin.top, bottom: rect.bottom - origin.top,
          x: rect.left + rect.width / 2 - origin.left, y: rect.top + rect.height / 2 - origin.top,
        };
      });
      return [zone, { rows, slots }] as const;
    }));
  }
  let drag: { row: HTMLElement; tag: string; zones: ReturnType<typeof measure> } | undefined;
  let target: Target | undefined;
  function mark(next?: Target) {
    if (target?.zone === next?.zone && target?.index === next?.index) return;
    target?.before?.classList.remove("drop-before");
    target?.zone.classList.remove("drop-end");
    target = next;
    if (next?.before) next.before.classList.add("drop-before");
    else next?.zone.classList.add("drop-end");
  }
  function finish() {
    mark();
    drag?.row.classList.remove("dragging");
    drag = undefined;
  }
  function start(event: DragEvent) {
    const handle = event.target instanceof Element && event.target.closest(".tag-drag-handle, .tag-tile");
    const row = handle && handle.closest<HTMLElement>("[data-tag]");
    if (!row || !row.dataset.tag || !event.dataTransfer || tags.ui.query || !tags.zones.value) {
      event.preventDefault();
      return;
    }
    const tag = row.dataset.tag;
    drag = { row, tag, zones: measure(tags.zones.value, tag) };
    row.classList.add("dragging");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-conlexicon-tag", tag);
  }
  function over(event: DragEvent) {
    if (!drag || !event.dataTransfer) return;
    const zone = event.target instanceof Element && event.target.closest<HTMLElement>("[data-tag-zone]");
    const data = zone && drag.zones.get(zone);
    if (!data || !zone) return mark();
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const origin = zone.getBoundingClientRect();
    const x = event.clientX - origin.left, y = event.clientY - origin.top;
    const index = firstSlotPast(data.slots, slot => tags.ui.compact ?
      y < slot.top || (y < slot.bottom && x < slot.x) : y < slot.y);
    mark({ zone, index, before: data.rows[index] });
  }
  function drop(event: DragEvent) {
    if (!drag || !target) return;
    event.preventDefault();
    const { tag } = drag;
    const { zone, index } = target;
    finish();
    void tags.drop(tag, zone.dataset.tagZone === "part", index);
  }
  watch(() => [tags.ui.owner, tags.ui.compact, tags.ui.query, tags.ui.rows], finish);
  onBeforeUnmount(finish);
  return { start, over, drop, finish };
}
