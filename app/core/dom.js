// HTML escaping, the save shortcut, keeping focus across a re-render, edge fades and auto-height
// text boxes, shared by every layer.

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function isSaveShortcutEvent(event) {
  return (event.ctrlKey || event.metaKey)
    && !event.altKey
    && !event.shiftKey
    && event.key.toLocaleLowerCase() === "s";
}

// Ctrl/Cmd+S submits a visible configuration form, so its native validation still runs.
export function submitFormFromSaveShortcut(form, event) {
  if (form.hidden) {
    return false;
  }
  event.preventDefault();
  if (!event.repeat && !form.closest("[inert]")) form.requestSubmit();
  return true;
}

// Views that replace their controls on render keep focus on the control with the same key.
export function captureFocusKey(root) {
  return root.contains(document.activeElement) ? document.activeElement.dataset.focusKey || "" : "";
}

export function restoreFocusKey(root, key) {
  if (key) root.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

export const { scheduleEdgeFade, syncEdgeFades, updateEdgeFade, revealCheckedSegment, initEdgeFades } = (() => {
  // A scroller marked data-edge-fade fades its content at an edge only while more is
  // hidden past it. Scrolling is caught for every scroller in the capture phase;
  // syncEdgeFades() watches the size of scrollers a render added and lets go of removed
  // ones. A render that changes a scroller's content height without resizing it calls
  // scheduleEdgeFade() itself.
  const edgeFadeFrames = new Map();
  const edgeFadeTargets = new Set();
  let edgeFadeResizeObserver = null;

  // A scroller marked data-edge-fade="inline" scrolls sideways; its start and end fades reuse the
  // top and bottom ones.
  function updateEdgeFade(element) {
    if (element.dataset.edgeFade === "inline") {
      element.toggleAttribute("data-fade-top", element.scrollLeft > 1);
      element.toggleAttribute("data-fade-bottom", element.scrollLeft + element.clientWidth < element.scrollWidth - 1);
      return;
    }
    element.toggleAttribute("data-fade-top", element.scrollTop > 1);
    element.toggleAttribute("data-fade-bottom", element.scrollTop + element.clientHeight < element.scrollHeight - 1);
  }

  function scheduleEdgeFade(element) {
    if (edgeFadeFrames.has(element)) {
      return;
    }
    edgeFadeFrames.set(element, requestAnimationFrame(() => {
      edgeFadeFrames.delete(element);
      updateEdgeFade(element);
    }));
  }

  // Scrolls a switch just enough to show its current segment clear of the fades. Only the switch
  // scrolls; scrollIntoView() could also move the page.
  function revealCheckedSegment(scroller) {
    const segment = scroller.querySelector('[aria-checked="true"]');
    const fade = Number.parseFloat(getComputedStyle(scroller).getPropertyValue("--edge-fade-size"));
    const box = scroller.getBoundingClientRect();
    const rect = segment.getBoundingClientRect();
    if (rect.left < box.left + fade) {
      scroller.scrollLeft -= box.left + fade - rect.left;
    } else if (rect.right > box.right - fade) {
      scroller.scrollLeft += rect.right - box.right + fade;
    }
  }

  function syncEdgeFades() {
    edgeFadeTargets.forEach((element) => {
      if (!element.isConnected) {
        edgeFadeResizeObserver.unobserve(element);
        edgeFadeTargets.delete(element);
      }
    });
    document.querySelectorAll("[data-edge-fade]").forEach((element) => {
      if (!edgeFadeTargets.has(element)) {
        edgeFadeTargets.add(element);
        // The first observation reports the current size, which sets the initial fades.
        edgeFadeResizeObserver.observe(element);
      }
    });
  }

  // Called once at startup, before the first render.
  function initEdgeFades() {
    edgeFadeResizeObserver = new ResizeObserver((entries) => {
      entries.forEach(({ target }) => {
        if (target.dataset.edgeFade === "inline") {
          revealCheckedSegment(target);
        }
        scheduleEdgeFade(target);
      });
    });
    document.addEventListener("scroll", (event) => {
      if (event.target instanceof Element && event.target.hasAttribute("data-edge-fade")) {
        scheduleEdgeFade(event.target);
      }
    }, { capture: true, passive: true });
  }

  return { scheduleEdgeFade, syncEdgeFades, updateEdgeFade, revealCheckedSegment, initEdgeFades };
})();

export const { observeAutoHeightTextareas, initAutoHeightTextareas } = (() => {
  // Text boxes marked data-auto-height grow with their content between the CSS
  // min-height and max-height, then scroll inside. Wrapping depends on the width,
  // so a box is fitted again whenever its width changes.
  const autoHeightWidths = new WeakMap();
  let autoHeightObserver = null;

  // Fitted at once, so a box opened with long content has its height before the
  // first paint; a box still hidden is fitted by the observer when it shows.
  function observeAutoHeightTextareas(root) {
    root.querySelectorAll("textarea[data-auto-height]").forEach((textarea) => {
      fitAutoHeight(textarea);
      autoHeightObserver.observe(textarea);
    });
  }

  // Measuring needs the box at its natural height for a moment; the scroll
  // positions around it are put back so the page does not jump.
  function fitAutoHeight(textarea) {
    if (!textarea.clientWidth) {
      return;
    }
    const scrolled = [];
    for (let node = textarea.parentElement; node; node = node.parentElement) {
      if (node.scrollTop) {
        scrolled.push([node, node.scrollTop]);
      }
    }
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight}px`;
    scrolled.forEach(([node, top]) => {
      node.scrollTop = top;
    });
  }

  // Called once at startup, before the first render: one observer for every box, and typing
  // refits the box it changed.
  function initAutoHeightTextareas() {
    autoHeightObserver = new ResizeObserver((records) => {
      records.forEach(({ target, contentRect }) => {
        if (!target.isConnected) {
          autoHeightObserver.unobserve(target);
          return;
        }
        if (autoHeightWidths.get(target) === contentRect.width) {
          return;
        }
        autoHeightWidths.set(target, contentRect.width);
        fitAutoHeight(target);
      });
    });
    document.addEventListener("input", (event) => {
      if (event.target.matches?.("textarea[data-auto-height]")) {
        fitAutoHeight(event.target);
      }
    });
  }

  return { observeAutoHeightTextareas, initAutoHeightTextareas };
})();
