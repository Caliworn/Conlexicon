import { isCompositionKey } from "../app/core/dom.ts";
import { nextTick, ref, shallowReactive } from "vue";
import { appOverlays } from "../app/core/overlays.ts";

type Drawer = "nav" | "entries";
interface Effects {
  closeMenus(): void;
  layout(): void;
  revealEntries(): void;
}

// A drawer is a temporary view of the existing navigation or virtual list.
// There is only one foreground drawer. Switching layouts never edits the
// user's wide-window preference, closes an edit or reopens its data.
export function createShell(canBrowse: () => boolean) {
  const desktop = matchMedia("(min-width: 800px)");
  const wide = matchMedia("(min-width: 1280px)");
  const ui = shallowReactive({
    mobile: !desktop.matches, wide: wide.matches, collapsed: false,
    drawer: null as Drawer | null,
    get nav(): "drawer" | "expanded" | "rail" {
      return this.mobile ? "drawer" : !this.wide || this.collapsed ? "rail" : "expanded";
    },
  });
  const workspace = ref<HTMLElement>(), detail = ref<HTMLElement>(), bar = ref<HTMLElement>();
  const contentGrid = ref<HTMLElement>(), listFrame = ref<HTMLElement>();
  const listSlot = ref<HTMLElement>(), entryList = ref<HTMLElement>();
  function elements() {
    if (!workspace.value || !listSlot.value || !entries.value || !listFrame.value || !entryList.value || !contentGrid.value) {
      throw new Error("Missing mounted list elements");
    }
    return {
      workspace: workspace.value, entryBrowserSlot: listSlot.value, entryBrowser: entries.value,
      entryListUpdateFrame: listFrame.value, entryList: entryList.value, contentGrid: contentGrid.value,
    };
  }
  const nav = ref<HTMLElement>(), entries = ref<HTMLElement>();
  const navButton = ref<HTMLButtonElement>(), listButton = ref<HTMLButtonElement>();
  let effects: Effects;
  let revision = 0;
  let disposed = false;

  // Make focus eligibility change in this task, before a form lock can
  // synchronously restore a caret after closing the covering drawer.
  function isolate(drawer: Drawer | null) {
    document.body.classList.toggle("mobile-drawer-open", !!drawer);
    if (bar.value) bar.value.inert = !!drawer;
    if (workspace.value) workspace.value.inert = drawer === "nav";
    if (detail.value) detail.value.inert = drawer === "entries";
  }

  function close(restore = false) {
    const drawer = ui.drawer;
    if (!drawer) return false;
    const ticket = ++revision;
    effects.closeMenus();
    ui.drawer = null;
    isolate(null);
    if (restore) void nextTick(() => {
      if (ticket !== revision || disposed || appOverlays.top()) return;
      const button = drawer === "nav" ? navButton : listButton;
      button.value?.focus({ preventScroll: true });
    });
    return true;
  }
  function open(drawer: Drawer, focus = false) {
    if (!ui.mobile || (drawer === "entries" && !canBrowse()) || disposed) return;
    if (ui.drawer !== drawer) effects.closeMenus();
    ui.drawer = drawer;
    isolate(drawer);
    const ticket = ++revision;
    void nextTick(() => {
      if (ticket !== revision || disposed) return;
      if (drawer === "entries") effects.revealEntries();
      if (!focus || appOverlays.top()) return;
      const node = drawer === "nav"
        ? nav.value?.querySelector(".tool-button.active:not([hidden])") ?? nav.value?.querySelector("button:not(:disabled):not([hidden])")
        : entries.value?.querySelector("#searchInput");
      if (node instanceof HTMLElement) node.focus({ preventScroll: true });
    });
  }
  function toggle(drawer: Drawer) {
    if (ui.drawer === drawer) close(true);
    else open(drawer, true);
  }
  function collapse() {
    if (!ui.wide) return;
    ui.collapsed = !ui.collapsed;
    effects.closeMenus();
    effects.layout();
  }
  function resize() {
    if (ui.mobile === !desktop.matches && ui.wide === wide.matches) return;
    ui.mobile = !desktop.matches;
    ui.wide = wide.matches;
    if (!ui.mobile) close();
    effects.closeMenus();
    effects.layout();
  }
  function init(api: Effects, signal: AbortSignal) {
    effects = api;
    for (const media of [desktop, wide]) media.addEventListener("change", resize, { signal });
    window.addEventListener("resize", resize, { signal });
    signal.addEventListener("abort", () => {
      disposed = true;
      ++revision;
      isolate(null);
    }, { once: true });
  }
  function keydown(event: KeyboardEvent) {
    if (!ui.drawer || appOverlays.top() || isCompositionKey(event) || event.defaultPrevented) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      return close(true);
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      return true;
    }
    if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return false;
    const panel = ui.drawer === "nav" ? nav.value : entries.value;
    if (!panel) return false;
    const items = [...panel.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], [tabindex]")]
      .filter(node => node.tabIndex >= 0 && !node.matches(":disabled") && !node.closest("[inert]") && node.getClientRects().length);
    const active = document.activeElement;
    if (panel.contains(active) && active !== (event.shiftKey ? items[0] : items.at(-1))) return false;
    event.preventDefault();
    (event.shiftKey ? items.at(-1) : items[0])?.focus();
    return true;
  }
  function sync() {
    if (ui.drawer === "entries" && !canBrowse()) close();
  }
  return {
    ui, workspace, detail, bar, nav, entries, navButton, listButton,
    contentGrid, listFrame, listSlot, entryList, elements,
    init, open, close, toggle, collapse, keydown, sync, mobile: () => ui.mobile,
  };
}
