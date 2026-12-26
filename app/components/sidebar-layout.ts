// The desktop sticky slot and mobile workspace have different scroll
// containers. Only one frame loop measures them, even during transitions.
import type { VirtualController } from "./virtual-list.ts";

interface LayoutOptions {
  elements(): { workspace: HTMLElement; contentGrid: HTMLElement; entryBrowser: HTMLElement; entryBrowserSlot: HTMLElement };
  mobile(): boolean;
  editor(): boolean;
  scrollTop(): number;
  updatePage(): void;
}

function create<T, V>(entryVirtualList: VirtualController<T, V>, options: LayoutOptions) {
  let disposed = false;
  let frame = 0;
  let until = 0;

  // The slot's resting height keeps the sticky sidebar from lengthening its own scroll container.
  function measure(anchor: HTMLElement, stickyOffset: number, { minHeight = 0, minBottomGap = 20 } = {}) {
    const workspace = options.elements().workspace;
    const scrollsInWorkspace = options.mobile();
    const viewportTop = scrollsInWorkspace ? workspace.getBoundingClientRect().top + workspace.clientTop : 0;
    const viewportHeight = scrollsInWorkspace ? workspace.clientHeight : window.innerHeight;
    const scrollTop = options.scrollTop();
    const top = anchor.getBoundingClientRect().top;
    const bottomPadding = Number.parseFloat(getComputedStyle(workspace).paddingBottom) || 0;
    const bottom = viewportTop + viewportHeight - Math.max(minBottomGap, bottomPadding);
    const stickyTop = viewportTop + stickyOffset;
    const heightAt = (anchorTop: number) => Math.round(Math.max(minHeight, bottom - Math.max(stickyTop, anchorTop)));
    return { height: heightAt(top), restingHeight: heightAt(top + scrollTop) };
  }

  // Classic scrollbars take this much width; overlay scrollbars take none (styles.css keeps some
  // pages' layout steady with it). Browser zoom changes it, and zooming fires resize.
  function measureScrollbarWidth() {
    const probe = document.createElement("div");
    probe.style.cssText = "position: absolute; visibility: hidden; overflow: scroll; width: 100px; height: 100px;";
    document.body.append(probe);
    document.documentElement.style.setProperty("--scrollbar-width", `${probe.offsetWidth - probe.clientWidth}px`);
    probe.remove();
  }

  function updateEntryBrowserHeight() {
    const browser = options.elements().entryBrowser;
    const slot = options.elements().entryBrowserSlot;
    if (browser.hidden || !options.editor() || options.mobile()) {
      clearEntryBrowserLayoutVariables();
      return;
    }
    const { height, restingHeight } = measure(options.elements().contentGrid, 20, { minHeight: 220 });
    const nextHeight = `${height}px`;
    const nextSlotMinHeight = `${restingHeight}px`;
    if (
      browser.style.getPropertyValue("--entry-browser-height") === nextHeight
      && slot.style.getPropertyValue("--entry-browser-slot-min-height") === nextSlotMinHeight
    ) {
      return;
    }
    const scrollPin = capturePin();
    browser.style.setProperty("--entry-browser-height", nextHeight);
    slot.style.setProperty("--entry-browser-slot-min-height", nextSlotMinHeight);
    restorePin(scrollPin);
  }

  function update() {
    updateEntryBrowserHeight();
    options.updatePage();
  }

  function clearEntryBrowserLayoutVariables() {
    const browser = options.elements().entryBrowser;
    const slot = options.elements().entryBrowserSlot;
    browser.style.removeProperty("--entry-browser-height");
    slot.style.removeProperty("--entry-browser-slot-min-height");
  }

  function schedule() {
    if (disposed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (disposed) return;
      update();
      if (performance.now() < until) schedule();
    });
  }

  function duringTransition(duration = 240) {
    until = Math.max(until, performance.now() + duration);
    schedule();
  }

  function remeasure() {
    const container = entryVirtualList.container;
    if (!container || container.offsetParent === null) {
      return;
    }
    const anchor = entryVirtualList.capture();
    const width = Math.round(container.clientWidth);
    if (entryVirtualList.width && width && entryVirtualList.width !== width) {
      entryVirtualList.sizes.clear();
    }
    entryVirtualList.width = width;
    entryVirtualList.rebuildOffsets();
    entryVirtualList.restore(anchor);
    entryVirtualList.clamp();
    entryVirtualList.renderWindow();
  }

  function capturePin() {
    const container = entryVirtualList.container;
    if (!container) {
      return null;
    }
    const totalHeight = entryVirtualList.offsets[entryVirtualList.offsets.length - 1] || 0;
    const maxScrollTop = Math.max(0, totalHeight - container.clientHeight);
    return {
      scrollTop: container.scrollTop,
      wasAtBottom: maxScrollTop > 0 && container.scrollTop >= maxScrollTop - 2,
    };
  }

  function restorePin(scrollPin: ReturnType<typeof capturePin>) {
    const container = entryVirtualList.container;
    if (!container || container.offsetParent === null) return;
    if (scrollPin?.wasAtBottom) {
      container.scrollTop = Math.max(0, (entryVirtualList.offsets[entryVirtualList.offsets.length - 1] || 0) - container.clientHeight);
    } else {
      container.scrollTop = scrollPin?.scrollTop || 0;
    }
    entryVirtualList.clamp();
    entryVirtualList.renderWindow();
  }

  function init(signal: AbortSignal) {
    measureScrollbarWidth();
    window.addEventListener("resize", measureScrollbarWidth, { signal });
    signal.addEventListener("abort", () => {
      disposed = true;
      cancelAnimationFrame(frame);
    }, { once: true });
  }
  return { init, measure, remeasure, schedule, duringTransition, update };
}

export const SidebarLayout = { create };
