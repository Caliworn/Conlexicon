// Native drag positions are relative to the moving container. Reuse the
// measurements during scroll. Only the accepted drop edits the template.
import { firstSlotPast } from "../core/ordering.ts";
import type { MorphologyAxis } from "../../lib/morphology-draft-model.mts";

type Source = { kind: "table" | "slot"; id: string } | { kind: "axis"; id: string; axis: MorphologyAxis };
export type TemplateMove = { kind: "insert"; from: Source; index: number } | { kind: "transfer"; tableId: string; slotId: string };
type Destination =
  | { side: "into"; element: HTMLElement; slotId: string }
  | { side: "before" | "after"; element: HTMLElement; index: number };

function measure(items: HTMLElement[], origin: DOMRect) {
  const positions = items.map(item => {
    const rect = item.getBoundingClientRect();
    return {
      top: rect.top - origin.top, bottom: rect.bottom - origin.top,
      middleX: rect.left + rect.width / 2 - origin.left, middleY: rect.top + rect.height / 2 - origin.top,
    };
  });
  return { width: origin.width, height: origin.height, positions };
}

interface Drag {
  from: Source;
  item: HTMLElement;
  container: HTMLElement;
  selector: string;
  startIndex: number;
  items: HTMLElement[];
  dimensions?: ReturnType<typeof measure>;
  marker?: HTMLElement;
}

function readSource(type: string | undefined, { axis, itemId, tableId, slotId }: DOMStringMap): Source | undefined {
  if (type === "table" && tableId) return { kind: "table", id: tableId };
  if (type === "slot" && slotId) return { kind: "slot", id: slotId };
  if (type === "axis" && itemId && (axis === "rows" || axis === "columns")) return { kind: "axis", id: itemId, axis };
}

function target(drag: Drag, event: DragEvent): Destination | null {
  const { container, from, items } = drag;
  if (!(event.target instanceof Element)) return null;
  if (from.kind === "table") {
    const row = event.target.closest<HTMLElement>(".morphology-card-row");
    if (!row) return null;
    if (row !== container) {
      const slotId = row.closest<HTMLElement>("[data-slot-id]")?.dataset.slotId;
      return slotId ? { slotId, element: row, side: "into" } : null;
    }
  } else if (!container.contains(event.target) || (from.kind === "axis" && !event.target.closest(drag.selector))) {
    return null;
  }
  if (!items.length) return null;
  const origin = container.getBoundingClientRect();
  if (!drag.dimensions || origin.width !== drag.dimensions.width || origin.height !== drag.dimensions.height) {
    drag.dimensions = measure(items, origin);
  }
  const x = event.clientX - origin.left;
  const y = event.clientY - origin.top;
  const index = firstSlotPast(drag.dimensions.positions, position => {
    // Flex cards stretch to the height of their line.
    if (from.kind === "table") return y < position.top || (y < position.bottom && x < position.middleX);
    return from.kind === "axis" && from.axis === "columns" ? x < position.middleX : y < position.middleY;
  });
  return { index, element: items[index] ?? items[items.length - 1], side: index < items.length ? "before" : "after" };
}

function mark(drag: Drag, next: Destination | null) {
  if (drag.marker === next?.element && drag.marker?.dataset.mtpDrop === next?.side) return;
  drag.marker?.removeAttribute("data-mtp-drop");
  if (next) next.element.dataset.mtpDrop = next.side;
  drag.marker = next?.element;
}

function create(accept: (move: TemplateMove) => void) {
  let drag: Drag | undefined;
  function finish() {
    if (!drag) return;
    mark(drag, null);
    drag.item.removeAttribute("data-mtp-dragging");
    drag = undefined;
  }
  const events = {
    dragend: finish,
    dragstart(event: DragEvent) {
      finish();
      if (!(event.target instanceof Element) || !event.dataTransfer) return;
      const source = event.target.closest<HTMLElement>("[data-mtp-drag]");
      const item = source?.closest<HTMLElement>(".morphology-table-card, .morphology-slot, .morphology-axis-header");
      if (!item || !source) return;
      const from = readSource(source.dataset.mtpDrag, item.dataset);
      if (!from) return;
      const container = from.kind === "axis" ? item.closest<HTMLElement>(".morphology-grid") : item.parentElement;
      if (!container) return;
      const selector = from.kind === "axis" ? `.morphology-axis-header[data-axis="${from.axis}"]`
        : from.kind === "table" ? ".morphology-table-card" : ".morphology-slot";
      const siblings = [...container.querySelectorAll<HTMLElement>(selector)];
      const items = siblings.filter(node => node !== item);
      drag = { from, item, container, selector, startIndex: siblings.indexOf(item), items,
        dimensions: measure(items, container.getBoundingClientRect()) };
      item.dataset.mtpDragging = "";
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-conlexicon-morphology", from.kind);
    },
    dragover(event: DragEvent) {
      if (!drag) return;
      const next = target(drag, event);
      mark(drag, next);
      if (!next) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    },
    dragleave(event: DragEvent) {
      if (drag && event.currentTarget instanceof Element
        && (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))) mark(drag, null);
    },
    drop(event: DragEvent) {
      if (!drag) return;
      const { from, startIndex } = drag;
      const next = target(drag, event);
      finish();
      if (!next) return;
      event.preventDefault();
      if (next.side === "into") {
        if (from.kind === "table") accept({ kind: "transfer", tableId: from.id, slotId: next.slotId });
      } else if (next.index !== startIndex) accept({ kind: "insert", from, index: next.index });
    },
  };
  return { events, finish, invalidate() { if (drag) drag.dimensions = undefined; } };
}

export const TemplateDrag = { create };
