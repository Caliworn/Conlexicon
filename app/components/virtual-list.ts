// The browser owns measurement, scroll and animation frames. The view owns
// the keyed rows, all their children and the two spacers. Raw query objects
// never need to be reactive. Only the current projected window reaches Vue.
import { appOverlays } from "../core/overlays.ts";

export interface RangeOf<T> {
  start: number;
  end: number;
  visibleStart: number;
  visibleEnd: number;
  items: T[];
}
export interface VirtualItem<T> { key: string; sizeCacheKey: string; value: T }
export interface ListMessage { title: string; body?: string }
interface Surface<V> {
  view: { rows: VirtualItem<V>[] };
  show<T>(items: VirtualItem<T>[], project: (row: T) => V, before: number, after: number): void;
  clear(message: ListMessage): void;
  update(key: string, project: (row: V) => V): void;
}
interface Item<T> extends VirtualItem<T> { estimatedHeight: number; rawSizeCacheKey: string }
interface State<T, V> {
  surface: Surface<V>;
  container: HTMLElement | null;
  pendingPatch: object | null;
  items: Item<T>[];
  indexByKey: Map<string, number>;
  offsets: number[];
  sizes: Map<string, number>;
  estimatedItemHeight: number;
  resetToken: string;
  renderItem: ((value: T) => V) | null;
  frame: number;
  width: number;
  resizeObserver: ResizeObserver | null;
  viewportObserver: ResizeObserver | null;
  scrollHandler: (() => void) | null;
  lastRenderAt: number;
  renderThrottleTimer: ReturnType<typeof setTimeout> | 0;
  sizeCacheKeys: Map<string, string>;
  heightCache: Map<string, number>;
  onRangeChange: ((range: RangeOf<T>) => void) | null;
}
interface Options<T, V> {
  resetToken: string;
  getKey(value: T): string;
  getSizeCacheKey?(value: T, key: string): string;
  getEstimatedHeight?(value: T): number;
  renderItem(value: T): V;
  onRangeChange?(range: RangeOf<T>): void;
}
interface Scroll {
  maxAttempts?: number;
  attempt?: number;
  isCurrent?: () => boolean;
  alignStart?: boolean;
}
interface Effects {
  afterUpdate(callback: () => void): void;
  scheduleEdgeFade(container: HTMLElement): void;
  updated?(): void;
  empty?(): void;
}
interface Anchor {
  key: string;
  offset: number;
  tail: number;
  bottomOffset: number;
  stickToBottom: boolean;
}

const VIRTUAL_LIST_RESIZE_EPSILON = 0.5;
const VIRTUAL_LIST_RENDER_THROTTLE_MS = 50;
const VIRTUAL_LIST_HEIGHT_CACHE_WIDTH_BUCKET = 24;
const VIRTUAL_LIST_HEIGHT_CACHE_LIMIT = 50000;

function indexAt(offsets: readonly number[], position: number) {
  let low = 0;
  let high = Math.max(0, offsets.length - 2);
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle + 1] <= position) {
      low = middle + 1;
    } else if (offsets[middle] > position) {
      high = middle - 1;
    } else {
      return middle;
    }
  }
  return Math.min(low, Math.max(0, offsets.length - 2));
}

function create<T, V>(estimatedItemHeight: number, surface: Surface<V>, effects: Effects) {
  const virtualList: State<T, V> = {
    surface,
    container: null,
    pendingPatch: null,
    items: [],
    indexByKey: new Map(),
    offsets: [0],
    sizes: new Map(),
    estimatedItemHeight,
    resetToken: "",
    renderItem: null,
    frame: 0,
    width: 0,
    resizeObserver: null,
    viewportObserver: null,
    scrollHandler: null,
    lastRenderAt: 0,
    renderThrottleTimer: 0,
    sizeCacheKeys: new Map(),
    heightCache: new Map(),
    onRangeChange: null,
  };
  let disposed = false;
  let stabilizationFrame = 0;
  let stabilizingAt = 0;

  // Keep the correction pass in sync with our own anchoring. A native
  // scroll between frames (including middle-click or assistive input)
  // belongs to the reader and ends stabilization.
  function setAnchoredTop(container: HTMLElement, top: number) {
    const owned = stabilizationFrame && container.scrollTop === stabilizingAt;
    container.scrollTop = top;
    if (owned) stabilizingAt = container.scrollTop;
  }

  function dispose() {
    disposed = true;
    const list = virtualList;
    if (list.scrollHandler) list.container?.removeEventListener("scroll", list.scrollHandler);
    list.resizeObserver?.disconnect();
    list.viewportObserver?.disconnect();
    list.pendingPatch = null;
    list.container = list.renderItem = list.onRangeChange = null;
    list.items = [];
    list.offsets = [0];
    list.indexByKey.clear();
    list.sizeCacheKeys.clear();
    list.sizes.clear();
    list.heightCache.clear();
    clearTimeout(list.renderThrottleTimer);
    cancelAnimationFrame(list.frame);
    cancelAnimationFrame(stabilizationFrame);
    surface.clear({ title: "" });
  }

  function clamp() {
    const container = virtualList.container;
    if (!container) {
      return;
    }
    const totalHeight = virtualList.offsets[virtualList.offsets.length - 1] || 0;
    const maxScrollTop = Math.max(0, totalHeight - container.clientHeight);
    if (container.scrollTop > maxScrollTop) {
      setAnchoredTop(container, maxScrollTop);
    }
  }

  function attach(container: HTMLElement) {
    if (virtualList.container === container) {
      return;
    }
    if (virtualList.container && virtualList.scrollHandler) {
      virtualList.container.removeEventListener("scroll", virtualList.scrollHandler);
    }
    virtualList.resizeObserver?.disconnect();
    virtualList.viewportObserver?.disconnect();
    if (virtualList.renderThrottleTimer) {
      clearTimeout(virtualList.renderThrottleTimer);
      virtualList.renderThrottleTimer = 0;
    }
    virtualList.container = container;
    virtualList.scrollHandler = () => scheduleThrottled();
    container.addEventListener("scroll", virtualList.scrollHandler, { passive: true });
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    // A measured height applies at once, also mid-scroll. The observer runs after
    // layout and before paint, so the position corrected for it is the first one
    // painted; holding heights back until scrolling stops made content jump when
    // rows rendered above the viewport differed from their estimates.
    virtualList.resizeObserver = new ResizeObserver((entries) => {
      if (disposed || virtualList.container !== container) return;
      // Read before any size changes: scrollTop still matches the old offsets.
      const anchor = capture();
      let changed = false;
      entries.forEach((entry) => {
        if (!(entry.target instanceof HTMLElement) || !container.contains(entry.target)) return;
        const key = entry.target.dataset.virtualKey;
        if (!key) return;
        const sizeCacheKey = entry.target.dataset.virtualSizeKey || "";
        const item = byKey(key);
        if (!item || (sizeCacheKey && item.sizeCacheKey !== sizeCacheKey)) {
          return;
        }
        const height = entry.borderBoxSize?.[0]?.blockSize || entry.target.getBoundingClientRect().height;
        const current = virtualList.sizes.get(key) || 0;
        if (key && height > 0 && Math.abs(current - height) > VIRTUAL_LIST_RESIZE_EPSILON) {
          rememberHeight(item.sizeCacheKey, height);
          virtualList.sizes.set(key, height);
          changed = true;
        }
      });
      if (!changed) {
        return;
      }
      rebuildOffsets();
      restore(anchor);
      clamp();
      schedule();
    });
    virtualList.viewportObserver = new ResizeObserver((entries) => {
      if (disposed || virtualList.container !== container) return;
      setWidth(Math.round(entries[0]?.contentRect?.width ?? container.clientWidth));
      schedule();
    });
    virtualList.viewportObserver.observe(container);
  }

  function setWidth(width: number) {
    // A hidden page reports zero. Keep the last useful cache and remap
    // measurements only when the visible content box actually changes.
    if (!width || virtualList.width === width) return;
    const pin = capture();
    virtualList.width = width;
    virtualList.sizes.clear();
    refreshCachedSizes();
    rebuildOffsets();
    restore(pin);
    clamp();
  }

  function remeasure() {
    const { container } = virtualList;
    if (!container || container.offsetParent === null) return;
    // Match ResizeObserver.contentRect. The rail reserves padding inside
    // clientWidth. Mixing the two values would briefly change buckets.
    const style = getComputedStyle(container);
    setWidth(Math.round(container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    renderWindow();
  }

  function widthBucket(container = virtualList.container) {
    const width = Math.round(virtualList.width || container?.clientWidth || 0);
    if (!width) {
      return 0;
    }
    return Math.max(0, Math.round(width / VIRTUAL_LIST_HEIGHT_CACHE_WIDTH_BUCKET) * VIRTUAL_LIST_HEIGHT_CACHE_WIDTH_BUCKET);
  }

  function sizeKey(rawKey: string, container = virtualList.container) {
    if (!rawKey) {
      return "";
    }
    return `${widthBucket(container)}|${rawKey}`;
  }

  function byKey(key: string) {
    const index = virtualList.indexByKey.get(key);
    return index === undefined ? null : virtualList.items[index] || null;
  }

  function rememberHeight(sizeCacheKey: string, height: number) {
    if (!sizeCacheKey || !(height > 0)) {
      return;
    }
    if (virtualList.heightCache.has(sizeCacheKey)) {
      virtualList.heightCache.delete(sizeCacheKey);
    }
    virtualList.heightCache.set(sizeCacheKey, height);
    while (virtualList.heightCache.size > VIRTUAL_LIST_HEIGHT_CACHE_LIMIT) {
      const oldestKey = virtualList.heightCache.keys().next().value;
      if (oldestKey === undefined) break;
      virtualList.heightCache.delete(oldestKey);
    }
  }

  function heightFor(sizeCacheKey: string) {
    const height = virtualList.heightCache.get(sizeCacheKey) ?? 0;
    return height > 0 ? height : 0;
  }

  function refreshCachedSizes() {
    virtualList.sizeCacheKeys.clear();
    virtualList.items.forEach((item) => {
      item.sizeCacheKey = sizeKey(item.rawSizeCacheKey);
      if (item.sizeCacheKey) {
        virtualList.sizeCacheKeys.set(item.key, item.sizeCacheKey);
        const cachedHeight = heightFor(item.sizeCacheKey);
        if (cachedHeight) {
          virtualList.sizes.set(item.key, cachedHeight);
        }
      }
    });
  }

  function rebuildOffsets() {
    const offsets = new Array<number>(virtualList.items.length + 1);
    offsets[0] = 0;
    virtualList.items.forEach((item, index) => {
      const height = virtualList.sizes.get(item.key) || item.estimatedHeight || virtualList.estimatedItemHeight;
      offsets[index + 1] = offsets[index] + height;
    });
    virtualList.offsets = offsets;
  }

  function capture() {
    if (!virtualList.container || !virtualList.items.length) {
      return null;
    }
    // "At the bottom" is read from the rendered list, not the offsets: rows not yet
    // measured can make the two differ, and the browser has already clamped
    // scrollTop to the rendered height.
    const container = virtualList.container;
    const renderedBottom = container.scrollHeight - (container.scrollTop + container.clientHeight);
    const stickToBottom = container.scrollHeight > container.clientHeight && renderedBottom <= 2;
    // Pin the row at the readable edge. A card aligned just below the
    // fade leaves the preceding row's gap at scrollTop. During a resize
    // that row's estimate can be smaller than the offset into the gap.
    // Include half a pixel for browsers which round scrollTop.
    const inset = edgeInset();
    const index = indexAt(virtualList.offsets, container.scrollTop + (inset ? inset + 0.5 : 0));
    return {
      key: virtualList.items[index]?.key || "",
      offset: container.scrollTop - virtualList.offsets[index],
      tail: virtualList.offsets[index + 1] - container.scrollTop,
      bottomOffset: Math.max(0, renderedBottom),
      stickToBottom,
    };
  }

  function restore(anchor: Anchor | null) {
    if (!anchor?.key || !virtualList.container) {
      return;
    }
    const container = virtualList.container;
    const max = Math.max(0, virtualList.offsets[virtualList.items.length] - container.clientHeight);
    let top = max - anchor.bottomOffset;
    if (!anchor.stickToBottom) {
      const index = virtualList.indexByKey.get(anchor.key);
      if (index === undefined) return;
      const start = virtualList.offsets[index];
      const height = virtualList.offsets[index + 1] - start;
      // Preserve the nearer edge. If the reader can only see the last
      // lines, the former offset can be taller than a compact card.
      // Keep that tail visible across both estimates and measurements.
      const offset = anchor.offset <= anchor.tail
        ? Math.min(anchor.offset, height / 2)
        : Math.max(0, height - anchor.tail);
      top = start + offset;
    }
    const target = Math.max(0, Math.min(top, max));
    setAnchoredTop(container, target);
    return target;
  }

  function schedule() {
    if (disposed || virtualList.frame) {
      return;
    }
    virtualList.frame = requestAnimationFrame(() => {
      virtualList.frame = 0;
      virtualList.lastRenderAt = performance.now();
      renderWindow();
    });
  }

  function scheduleThrottled() {
    const elapsed = performance.now() - (virtualList.lastRenderAt || 0);
    if (elapsed >= VIRTUAL_LIST_RENDER_THROTTLE_MS) {
      schedule();
      return;
    }
    if (virtualList.renderThrottleTimer) {
      return;
    }
    virtualList.renderThrottleTimer = setTimeout(() => {
      virtualList.renderThrottleTimer = 0;
      schedule();
    }, Math.max(0, VIRTUAL_LIST_RENDER_THROTTLE_MS - elapsed));
  }

  const VIRTUAL_LIST_FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

  function renderWindow(requestedTop?: number) {
    const { container, items, offsets } = virtualList;
    if (!container || !items.length || !virtualList.renderItem) {
      return;
    }
    const top = requestedTop ?? container.scrollTop;
    const viewportHeight = Math.max(container.clientHeight, 1);
    const overscan = Math.max(500, viewportHeight);
    const start = indexAt(offsets, Math.max(0, top - overscan));
    const end = Math.min(items.length, indexAt(offsets, top + viewportHeight + overscan) + 1);
    const focused = container.contains(document.activeElement) ? document.activeElement : null;
    const focusedRow = focused?.closest<HTMLElement>(".virtual-list-row");
    const focusedKey = focusedRow?.dataset.virtualKey;
    const focusedIndex = focused && focusedRow ? [...focusedRow.querySelectorAll(VIRTUAL_LIST_FOCUSABLE)].indexOf(focused) : -1;
    const windowItems = items.slice(start, end);
    const oldRows = surface.view.rows;
    surface.show(windowItems, virtualList.renderItem, offsets[start], Math.max(0, offsets[offsets.length - 1] - offsets[end]));
    if (oldRows !== surface.view.rows) {
      // Vue patches keyed siblings together. Only the most recent window can
      // attach measurements or recover focus lost while moving a retained row.
      const patch = {};
      virtualList.pendingPatch = patch;
      virtualList.resizeObserver?.disconnect();
      effects.afterUpdate(() => {
        if (virtualList.pendingPatch !== patch) return;
        virtualList.pendingPatch = null;
        const rows = [...container.querySelectorAll<HTMLElement>(".virtual-list-row")];
        rows.forEach(row => virtualList.resizeObserver?.observe(row));
        const layer = appOverlays.top();
        if (focusedKey && document.activeElement === document.body && (!layer || layer.element.contains(container))) {
          const row = rows.find(node => node.dataset.virtualKey === focusedKey);
          const targets = row ? [...row.querySelectorAll<HTMLElement>(VIRTUAL_LIST_FOCUSABLE)] : [];
          (targets[focusedIndex] || targets[0])?.focus({ preventScroll: true });
        }
      });
    }
    virtualList.onRangeChange?.({
      start,
      end,
      visibleStart: indexAt(offsets, top),
      visibleEnd: Math.min(items.length, indexAt(offsets, top + viewportHeight) + 1),
      items: windowItems.map((item) => item.value),
    });
    effects.updated?.();
    // The rendered window changes the content height without resizing the list.
    if (container.hasAttribute("data-edge-fade")) {
      effects.scheduleEdgeFade(container);
    }
  }

  // Positioning a virtual list row keeps it clear of the edge fades.
  function edgeInset() {
    const container = virtualList.container;
    if (!container?.hasAttribute("data-edge-fade")) {
      return 0;
    }
    const fade = Number.parseFloat(getComputedStyle(container).getPropertyValue("--edge-fade-size")) || 0;
    return Math.min(fade, container.clientHeight / 4);
  }

  function render(container: HTMLElement, items: T[], options: Options<T, V>) {
    if (disposed) return;
    attach(container);
    // Also while the list is scrolling: rows that change height above the
    // viewport would otherwise move what is on screen.
    const preservedAnchor = virtualList.resetToken === options.resetToken
      ? capture()
      : null;
    if (virtualList.renderThrottleTimer) {
      clearTimeout(virtualList.renderThrottleTimer);
      virtualList.renderThrottleTimer = 0;
    }
    container.classList.add("virtualized-list");
    const resetScroll = virtualList.resetToken !== options.resetToken;
    virtualList.resetToken = options.resetToken;
    virtualList.renderItem = options.renderItem;
    virtualList.onRangeChange = typeof options.onRangeChange === "function" ? options.onRangeChange : null;
    const previousSizeCacheKeys = virtualList.sizeCacheKeys;
    const nextSizeCacheKeys = new Map<string, string>();
    virtualList.items = items.map((value) => {
      const key = String(options.getKey(value));
      const estimatedHeight = options.getEstimatedHeight?.(value) || virtualList.estimatedItemHeight;
      const rawSizeCacheKey = String(options.getSizeCacheKey?.(value, key) || `${options.resetToken}|${key}|${estimatedHeight}`);
      const sizeCacheKey = sizeKey(rawSizeCacheKey, container);
      nextSizeCacheKeys.set(key, sizeCacheKey);
      const previousSizeCacheKey = previousSizeCacheKeys.get(key);
      if (previousSizeCacheKey !== sizeCacheKey) {
        virtualList.sizes.delete(key);
      }
      const cachedHeight = heightFor(sizeCacheKey);
      if (cachedHeight && (!virtualList.sizes.get(key) || previousSizeCacheKey !== sizeCacheKey)) {
        virtualList.sizes.set(key, cachedHeight);
      }
      return {
        key,
        estimatedHeight,
        rawSizeCacheKey,
        sizeCacheKey,
        value,
      };
    });
    // Live measurements have the same lifetime as their row. Measurements
    // for retired row keys survive only in the bounded width-aware cache.
    for (const key of virtualList.sizes.keys()) {
      if (!nextSizeCacheKeys.has(key)) virtualList.sizes.delete(key);
    }
    virtualList.sizeCacheKeys = nextSizeCacheKeys;
    virtualList.indexByKey = new Map(virtualList.items.map((item, index) => [item.key, index]));
    if (resetScroll) {
      virtualList.sizes.clear();
      refreshCachedSizes();
    }
    rebuildOffsets();
    if (resetScroll) {
      container.scrollTop = 0;
    }
    clamp();
    const target = restore(preservedAnchor);
    const applied = container.scrollTop;
    // Growing the list near its end can put the target beyond the OLD
    // spacers. Project the intended rows immediately (avoid a request for
    // an unrelated window), then finish the move after the Vue patch.
    const clipped = target !== undefined && target - applied > VIRTUAL_LIST_RESIZE_EPSILON;
    renderWindow(clipped ? target : undefined);
    if (clipped || preservedAnchor?.stickToBottom) {
      const owner = virtualList.items;
      effects.afterUpdate(() => {
        if (virtualList.items !== owner || virtualList.container !== container || container.scrollTop !== applied) return;
        restore(preservedAnchor);
      });
    }
  }

  function empty(container: HTMLElement, content: ListMessage) {
    if (disposed) return;
    attach(container);
    if (virtualList.renderThrottleTimer) {
      clearTimeout(virtualList.renderThrottleTimer);
      virtualList.renderThrottleTimer = 0;
    }
    virtualList.resizeObserver?.disconnect();
    virtualList.items = [];
    virtualList.onRangeChange = null;
    virtualList.indexByKey.clear();
    virtualList.sizeCacheKeys.clear();
    virtualList.sizes.clear();
    virtualList.renderItem = null;
    virtualList.offsets = [0];
    container.classList.remove("virtualized-list");
    effects.empty?.();
    virtualList.pendingPatch = null;
    virtualList.surface.clear(content);
    if (container.hasAttribute("data-edge-fade")) {
      effects.scheduleEdgeFade(container);
    }
  }

  function scrollTo(key: string, behavior: ScrollBehavior = "smooth") {
    const index = virtualList.indexByKey.get(key);
    const container = virtualList.container;
    if (index === undefined || !container) {
      return false;
    }
    const inset = edgeInset();
    const start = virtualList.offsets[index] - inset;
    const end = virtualList.offsets[index + 1] + inset;
    const viewportStart = container.scrollTop;
    const viewportEnd = viewportStart + container.clientHeight;
    let top = viewportStart;
    if (start < viewportStart) {
      top = Math.max(0, start);
    } else if (end > viewportEnd) {
      top = Math.max(0, end - container.clientHeight);
    }
    if (top !== viewportStart) {
      container.scrollTo({ top, behavior });
    }
    schedule();
    return true;
  }

  function nearestTop(index: number) {
    const container = virtualList.container;
    if (!container) {
      return 0;
    }
    const inset = edgeInset();
    const start = virtualList.offsets[index] - inset;
    const end = virtualList.offsets[index + 1] + inset;
    const viewportStart = container.scrollTop;
    const viewportEnd = viewportStart + container.clientHeight;
    if (start < viewportStart) {
      return Math.max(0, start);
    }
    if (end > viewportEnd) {
      return Math.max(0, end - container.clientHeight);
    }
    return viewportStart;
  }

  function rowForKey(container: HTMLElement, key: string) {
    return [...container.querySelectorAll<HTMLElement>(".virtual-list-row")]
      .find((row) => row.dataset.virtualKey === key) || null;
  }

  function scrollStable(key: string, options: Scroll = {}) {
    const index = virtualList.indexByKey.get(key);
    const container = virtualList.container;
    if (index === undefined || !container) {
      return false;
    }
    const top = nearestTop(index);
    if (Math.abs(container.scrollTop - top) > 0.5) {
      container.scrollTop = top;
    }
    clamp();
    renderWindow();
    stabilize(key, options);
    return true;
  }

  function stabilize(key: string, options: Scroll = {}) {
    const maxAttempts = options.maxAttempts ?? 8;
    const attempt = options.attempt ?? 0;
    if (attempt >= maxAttempts || (options.isCurrent && !options.isCurrent())) {
      return;
    }
    cancelAnimationFrame(stabilizationFrame);
    stabilizingAt = virtualList.container?.scrollTop ?? 0;
    stabilizationFrame = requestAnimationFrame(() => {
      stabilizationFrame = 0;
      if (disposed || (options.isCurrent && !options.isCurrent())) {
        return;
      }
      const container = virtualList.container;
      const index = virtualList.indexByKey.get(key);
      if (!container || index === undefined || container.scrollTop !== stabilizingAt) {
        return;
      }
      const row = rowForKey(container, key);
      if (row) {
        const rowRect = row.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const inset = edgeInset();
        let delta = 0;
        if (options.alignStart || rowRect.top < containerRect.top + inset) {
          delta = rowRect.top - containerRect.top - inset;
        } else if (rowRect.bottom > containerRect.bottom - inset) {
          delta = rowRect.bottom - containerRect.bottom + inset;
        }
        if (Math.abs(delta) > 0.5) {
          container.scrollTop += delta;
          clamp();
        }
      } else {
        const top = nearestTop(index);
        if (Math.abs(container.scrollTop - top) > 0.5) {
          container.scrollTop = top;
          clamp();
        }
      }
      renderWindow();
      stabilize(key, {
        ...options,
        attempt: attempt + 1,
      });
    });
  }

  return Object.assign(virtualList, {
    render, empty, renderWindow, scrollTo, scrollStable, edgeInset, dispose,
    capture, restore, rebuildOffsets, remeasure, clamp, sizeKey, heightFor,
  });
}

export type VirtualController<T, V> = ReturnType<typeof create<T, V>>;
export const VirtualList = { create, indexAt };
