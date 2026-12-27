import type { ObjectDirective } from "vue";

// Measure after mounting the actual field, never an old copy left behind by a
// page refresh. Keep the surrounding scroll positions while height is auto.
function fit(textarea: HTMLTextAreaElement) {
  if (!textarea.clientWidth) return;
  const scrolled: [HTMLElement, number][] = [];
  for (let node = textarea.parentElement; node; node = node.parentElement) {
    if (node.scrollTop) scrolled.push([node, node.scrollTop]);
  }
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight}px`;
  for (const [node, top] of scrolled) node.scrollTop = top;
}

// A sideways switch scrolls only far enough to clear the fades. Using
// scrollIntoView here would also move the page.
function revealSegment(scroller: HTMLElement) {
  const segment = scroller.querySelector('[aria-checked="true"]');
  if (!segment) return;
  const fade = Number.parseFloat(getComputedStyle(scroller).getPropertyValue("--edge-fade-size"));
  const box = scroller.getBoundingClientRect();
  const rect = segment.getBoundingClientRect();
  if (rect.left < box.left + fade) scroller.scrollLeft -= box.left + fade - rect.left;
  else if (rect.right > box.right - fade) scroller.scrollLeft += rect.right - box.right + fade;
}

function update(element: HTMLElement) {
  const inline = element.dataset.edgeFade === "inline";
  const offset = inline ? element.scrollLeft : element.scrollTop;
  const size = inline ? element.clientWidth : element.clientHeight;
  const extent = inline ? element.scrollWidth : element.scrollHeight;
  element.toggleAttribute("data-fade-top", offset > 1);
  element.toggleAttribute("data-fade-bottom", offset + size < extent - 1);
  // Plain text needs its own stop in a modal's Tab loop only when it scrolls.
  if (element.dataset.edgeFade === "text") {
    if (extent <= size + 1) element.removeAttribute("tabindex");
    else if (element.tabIndex !== 0) element.tabIndex = 0;
  }
}

// Sticky view headers (styles.css): when the controls wrap below the title, the title scrolls
// away and only the controls stick. Publishes the stuck height for sidebars below the header.
function measureStickyViewHeader(header: HTMLElement) {
  if (!header.getClientRects().length || !header.firstElementChild || !header.parentElement) return;
  const top = header.getBoundingClientRect().top;
  const title = header.firstElementChild.getBoundingClientRect();
  // A view that renders its tools may not have rendered them yet.
  const actions = header.querySelector(".top-actions");
  // A row marked data-sticky-keep is all that stays; otherwise the wrapped controls do.
  const kept = header.querySelector("[data-sticky-keep]");
  let hidden = actions && actions.getBoundingClientRect().top >= title.bottom ? title.bottom - top : 0;
  if (kept) {
    hidden = kept.getClientRects().length
      ? kept.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(header).rowGap) - top
      : 0;
  }
  header.style.setProperty("--sticky-header-offset", `${-hidden}px`);
  header.parentElement.style.setProperty("--sticky-header-height", `${header.offsetHeight - hidden}px`);
}

export function createMeasurements() {
  const headers = new ResizeObserver(entries => {
    for (const { target } of entries) if (target instanceof HTMLElement) measureStickyViewHeader(target);
  });
  function unstick(header: HTMLElement) {
    headers.unobserve(header);
    header.style.removeProperty("--sticky-header-offset");
    header.parentElement?.style.removeProperty("--sticky-header-height");
  }
  const vSticky: ObjectDirective<HTMLElement, boolean | undefined> = {
    mounted(header, { value }) { if (value !== false) headers.observe(header); },
    updated(header, { value, oldValue }) {
      if (value === oldValue) return;
      if (value === false) unstick(header);
      else headers.observe(header);
    },
    beforeUnmount: unstick,
  };
  const frames = new Map<HTMLElement, number>();
  const widths = new WeakMap<HTMLTextAreaElement, number>();
  const scrollers = new WeakSet<HTMLElement>();
  function scheduleEdgeFade(element: HTMLElement) {
    if (frames.has(element) || !scrollers.has(element)) return;
    frames.set(element, requestAnimationFrame(() => {
      frames.delete(element);
      update(element);
    }));
  }
  function contentChanged(element: HTMLElement) {
    if (element.dataset.edgeFade === "inline") revealSegment(element);
    scheduleEdgeFade(element);
  }
  const sizes = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      if (target instanceof HTMLTextAreaElement) {
        if (widths.get(target) === contentRect.width) continue;
        widths.set(target, contentRect.width);
        fit(target);
      } else if (target instanceof HTMLElement) contentChanged(target);
    }
  });
  function scroll(this: HTMLElement) { scheduleEdgeFade(this); }
  const vEdgeFade: ObjectDirective<HTMLElement> = {
    mounted(element) {
      scrollers.add(element);
      element.addEventListener("scroll", scroll, { passive: true });
      sizes.observe(element);
    },
    updated: contentChanged,
    beforeUnmount(element) {
      element.removeEventListener("scroll", scroll);
      sizes.unobserve(element);
      scrollers.delete(element);
      const frame = frames.get(element);
      if (frame !== undefined) cancelAnimationFrame(frame);
      frames.delete(element);
    },
  };
  function input(this: HTMLTextAreaElement) { fit(this); }
  const vAutoHeight: ObjectDirective<HTMLTextAreaElement> = {
    mounted(element) {
      fit(element);
      element.addEventListener("input", input);
      sizes.observe(element);
    },
    beforeUnmount(element) {
      element.removeEventListener("input", input);
      sizes.unobserve(element);
      widths.delete(element);
    },
  };
  function dispose() {
    headers.disconnect();
    sizes.disconnect();
    for (const frame of frames.values()) cancelAnimationFrame(frame);
    frames.clear();
  }
  return { vSticky, measureStickyViewHeader, vEdgeFade, scheduleEdgeFade, vAutoHeight, dispose };
}
