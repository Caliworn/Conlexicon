import { isCompositionKey } from "./dom.ts";

// Open modal surfaces form a stack, and only the top one decides what a key does. The shell's
// document keydown handler routes Tab and Escape through handleKeydown(); the global shortcuts
// ask blocksShortcut() before they act. Menus, popovers and tooltips are not layers.
//
// A layer is opened with:
//   element     the surface; Tab cycles inside it when trapFocus is set
//   shortcuts   { newEntry, app, pageSave }, each "run" (the global handler acts as without a
//               layer), "pass" (it does nothing and the event goes on) or "swallow" (it does
//               nothing, and the default and propagation are stopped); omitted kinds are "run"
//   onEscape    closes or cancels the layer; without it a modal layer still keeps Escape from
//               the page underneath but leaves the default, so a modal <dialog> gets its cancel
//   onKeydown   the layer's own keys before Tab and Escape; returns true when it handled one
export type ShortcutKind = "newEntry" | "app" | "pageSave";
export type ShortcutRule = "run" | "pass" | "swallow";

export interface LayerOptions {
  element: HTMLElement;
  trapFocus?: boolean;
  shortcuts?: Partial<Record<ShortcutKind, ShortcutRule>>;
  onEscape?: (() => void) | null;
  onKeydown?: ((event: KeyboardEvent) => boolean) | null;
}

export interface Layer {
  element: HTMLElement;
  trapFocus: boolean;
  shortcuts: Partial<Record<ShortcutKind, ShortcutRule>>;
  onEscape: (() => void) | null;
  onKeydown: ((event: KeyboardEvent) => boolean) | null;
  close(): void;
}

export const appOverlays = (() => {
  const layers: Layer[] = [];
  let generation = 0;

  function focusableElementsWithin(container: HTMLElement): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")]
      .filter((node) => !("disabled" in node && node.disabled) && node.getClientRects().length);
  }

  // Focus on the container itself, such as a panel focused when it opens, counts as outside,
  // so Shift+Tab from it does not leave the surface.
  function trapFocusWithin(container: HTMLElement, event: KeyboardEvent): boolean {
    if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) {
      return false;
    }
    const items = focusableElementsWithin(container);
    if (!items.length) {
      return false;
    }
    const active = document.activeElement;
    const outside = active === container || !container.contains(active);
    const last = items[items.length - 1];
    if (event.shiftKey && (outside || active === items[0])) {
      event.preventDefault();
      last.focus();
      return true;
    }
    if (!event.shiftKey && (outside || active === last)) {
      event.preventDefault();
      items[0].focus();
      return true;
    }
    return false;
  }

  function top(): Layer | null {
    return layers.at(-1) || null;
  }

  return {
    open({ element, trapFocus = false, shortcuts = {}, onEscape = null, onKeydown = null }: LayerOptions): Layer {
      const layer: Layer = {
        element,
        trapFocus,
        shortcuts,
        onEscape,
        onKeydown,
        // A layer may close while another is above it, e.g. a drawer that docks on a resize.
        close() {
          const index = layers.indexOf(layer);
          if (index >= 0) layers.splice(index, 1);
        },
      };
      generation++;
      layers.push(layer);
      return layer;
    },
    top,
    // Closing a layer does not restore an earlier command's right to take focus.
    get generation() { return generation; },
    // Called by a global shortcut handler once the event is its shortcut. True means the
    // handler must not act.
    blocksShortcut(kind: ShortcutKind, event: KeyboardEvent): boolean {
      const rule = top()?.shortcuts[kind] || "run";
      if (rule === "swallow") {
        event.preventDefault();
        event.stopPropagation();
      }
      return rule !== "run";
    },
    // True when the top layer took the key, so the page underneath must not handle it.
    handleKeydown(event: KeyboardEvent): boolean {
      if (isCompositionKey(event)) return false;
      const layer = top();
      if (!layer) {
        return false;
      }
      if (layer.onKeydown?.(event)) {
        return true;
      }
      if (layer.trapFocus && trapFocusWithin(layer.element, event)) {
        return true;
      }
      if (event.key !== "Escape") {
        return false;
      }
      if (layer.onEscape) {
        event.preventDefault();
        event.stopImmediatePropagation();
        layer.onEscape();
        return true;
      }
      return layer.trapFocus;
    },
  };
})();
