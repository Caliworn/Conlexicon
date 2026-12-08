// HTML escaping, the save shortcut, keeping focus across a re-render and edge fades, shared by
// every layer.

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function isSaveShortcutEvent(event) {
  return (event.ctrlKey || event.metaKey)
    && !event.altKey
    && !event.shiftKey
    && event.key.toLocaleLowerCase() === "s";
}

// Ctrl/Cmd+S submits a visible configuration form, so its native validation still runs.
function submitFormFromSaveShortcut(form, event) {
  if (form.hidden) {
    return false;
  }
  event.preventDefault();
  form.requestSubmit();
  return true;
}

// Views that replace their controls on render keep focus on the control with the same key.
function captureFocusKey(root) {
  return root.contains(document.activeElement) ? document.activeElement.dataset.focusKey || "" : "";
}

function restoreFocusKey(root, key) {
  if (key) root.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

const { scheduleEdgeFade, syncEdgeFades, updateEdgeFade, revealCheckedSegment, initEdgeFades } = (() => {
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
