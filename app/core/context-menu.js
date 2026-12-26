// The app's context menu: one open at a time, closed by a click outside, Esc or scrolling.
export const { showContextMenu, closeContextMenu } = (() => {
  let activeMenu = null;

  // An action with `disabledReason` stays in the menu and says why it cannot run.
  // `returnFocus` takes the focus back when Esc closes the menu. The page scrolling closes it, and
  // so do the `scrollContainers` the caller names, such as the list the menu was opened from.
  /** @param {{returnFocus?: HTMLElement | null, scrollContainers?: Element[], onClose?: () => void}} [options] */
  function showContextMenu(event, label, actions, options = {}) {
    const { returnFocus = null, scrollContainers = [], onClose } = options;
    closeContextMenu();
    const menu = document.createElement("div");
    menu.className = "entry-context-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", label);
    actions.forEach((action, index) => {
      if ((action.danger || action.separatorBefore) && index > 0) {
        const separator = document.createElement("div");
        separator.className = "entry-context-menu-separator";
        separator.setAttribute("role", "separator");
        menu.append(separator);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.entryContextAction = action.key;
      button.className = action.danger ? "danger" : "";
      button.setAttribute("role", "menuitem");
      button.textContent = action.label;
      if (action.disabledReason) {
        button.setAttribute("aria-disabled", "true");
        button.dataset.appTooltip = "always";
        button.dataset.appTooltipLabel = action.disabledReason;
      }
      button.addEventListener("click", async () => {
        if (action.disabledReason) {
          return;
        }
        closeContextMenu();
        await action.handler();
      });
      menu.append(button);
    });
    document.body.append(menu);
    positionMenu(menu, event.clientX, event.clientY);

    const closeOnPointerDown = (pointerEvent) => {
      if (!menu.contains(pointerEvent.target)) {
        closeContextMenu();
      }
    };
    const closeOnKeydown = (keyEvent) => {
      if (keyEvent.key === "Escape") {
        closeContextMenu();
        returnFocus?.focus();
        return;
      }
      const items = [...menu.querySelectorAll('[role="menuitem"]')];
      const current = items.indexOf(document.activeElement);
      const next = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: items.length - 1 }[keyEvent.key];
      if (next !== undefined && menu.contains(document.activeElement)) {
        keyEvent.preventDefault();
        items[(next + items.length) % items.length].focus();
      }
    };
    const closeOnScroll = () => closeContextMenu();
    document.addEventListener("pointerdown", closeOnPointerDown, true);
    document.addEventListener("keydown", closeOnKeydown);
    window.addEventListener("scroll", closeOnScroll, { passive: true });
    scrollContainers.forEach((container) => container.addEventListener("scroll", closeOnScroll, { passive: true }));
    activeMenu = {
      element: menu,
      onClose,
      cleanup: [
        () => document.removeEventListener("pointerdown", closeOnPointerDown, true),
        () => document.removeEventListener("keydown", closeOnKeydown),
        () => window.removeEventListener("scroll", closeOnScroll),
        ...scrollContainers.map((container) => () => container.removeEventListener("scroll", closeOnScroll)),
      ],
    };
    menu.querySelector("button")?.focus();
  }

  function closeContextMenu() {
    if (!activeMenu) {
      return;
    }
    const menu = activeMenu;
    activeMenu = null;
    menu.cleanup.forEach((cleanup) => cleanup());
    menu.element.remove();
    menu.onClose?.();
  }

  function positionMenu(menu, x, y) {
    const gap = 8;
    const rect = menu.getBoundingClientRect();
    const left = Math.max(gap, Math.min(window.innerWidth - rect.width - gap, x));
    const top = Math.max(gap, Math.min(window.innerHeight - rect.height - gap, y));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  return { showContextMenu, closeContextMenu };
})();
