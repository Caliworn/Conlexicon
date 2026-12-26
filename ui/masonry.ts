import type { ObjectDirective } from "vue";

// Measure each card at its intrinsic height; CSS Grid fills in the columns.
// There is one observer per mounted grid. A class change or a new result
// updates its set of children instead of creating another observer.
type Mode = "settings" | "report";
interface Layout { observe(): void; dispose(): void }
const mounted = new WeakMap<HTMLElement, Layout>();

function layout(container: HTMLElement, mode: Mode): Layout {
  const selector = mode === "settings" ? ".settings-section, .form-actions" : ".analysis-card";
  const gap = mode === "settings" ? 18 : 14;
  let items = new Set<HTMLElement>();
  let frame = 0;
  let active = true;
  function fit() {
    frame = 0;
    if (!active || !container.getClientRects().length) return;
    const style = getComputedStyle(container);
    const step = parseFloat(style.gridAutoRows) + (parseFloat(style.rowGap) || 0);
    if (!Number.isFinite(step) || step <= 0) return;
    const spans = [...items].map(item => ({ item, rows: Math.max(1, Math.ceil((item.getBoundingClientRect().height + gap) / step)) }));
    for (const { item, rows } of spans) {
      const end = "span " + rows;
      if (item.style.gridRowEnd !== end) item.style.gridRowEnd = end;
    }
  }
  const observer = new ResizeObserver(() => {
    if (!frame && active) frame = requestAnimationFrame(fit);
  });
  observer.observe(container);
  container.classList.add("masonry-layout");
  return {
    observe() {
      const next = new Set([...container.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child.matches(selector)));
      for (const item of items) if (!next.has(item)) observer.unobserve(item);
      for (const item of next) {
        item.classList.add("masonry-item");
        if (!items.has(item)) observer.observe(item);
      }
      items = next;
      // The next animation frame may already contain scroll restoration.
      // Establish the page height now, then track fonts and resizes.
      if (frame) cancelAnimationFrame(frame);
      fit();
    },
    dispose() {
      active = false;
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    },
  };
}

export const vMasonry: ObjectDirective<HTMLElement, Mode> = {
  mounted(element, { value }) {
    const grid = layout(element, value);
    mounted.set(element, grid);
    grid.observe();
  },
  updated(element) { mounted.get(element)?.observe(); },
  beforeUnmount(element) { mounted.get(element)?.dispose(); mounted.delete(element); },
};
