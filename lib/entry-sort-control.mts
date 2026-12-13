/* Entry sort menu shared by every skin. The hidden #sortSelect stays
   the single source of the six sort values; this control only presents them as
   "sort key" and "order" groups and writes the chosen value back. */
export type SortKey = "lemma" | "updated" | "created";
export type SortDirection = "Asc" | "Desc";

interface SortState {
  key: SortKey;
  direction: SortDirection;
}

export interface EntrySortControl {
  sync(): void;
  open(last?: boolean): void;
  close(focus?: boolean): void;
}

export interface EntrySortControlOptions {
  translate?: (key: string) => string;
  onMenuOpen?: () => void;
  positionMenu?: (menu: HTMLElement, trigger: HTMLElement) => void;
}

const KEYS = Object.freeze([
  Object.freeze({ key: "lemma", label: "sortKeyLemma", short: "sortKeyLemma", glyph: '<path d="M3 18 7.5 6 12 18M4.7 14h5.6M15 15a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M20 12v6"/>' }),
  Object.freeze({ key: "updated", label: "sortKeyUpdated", short: "sortKeyUpdatedShort", glyph: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>' }),
  Object.freeze({ key: "created", label: "sortKeyCreated", short: "sortKeyCreated", glyph: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>' }),
] as const);
// Order labels say what comes first; times default to newest first. The third
// label is the trigger's shorter form; menus, tooltip and screen readers keep
// the full wording.
type OrderLabels = readonly (readonly [SortDirection, string, string])[];
const ORDERS: Readonly<Record<"lemma" | "time", OrderLabels>> = Object.freeze({
  lemma: Object.freeze([["Asc", "sortAToZ", "sortAToZ"], ["Desc", "sortZToA", "sortZToA"]] as const),
  time: Object.freeze([["Desc", "sortNewestFirst", "sortNewestFirstShort"], ["Asc", "sortOldestFirst", "sortOldestFirstShort"]] as const),
});
const SORT_ICON = '<path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/>';
const CHEVRON = '<path d="m7 10 5 5 5-5"/>';

const parse = (value: string): SortState => {
  const match = /^(lemma|updated|created)(Asc|Desc)$/.exec(value || "");
  // The pattern admits only the key and direction names.
  return match ? { key: match[1] as SortKey, direction: match[2] as SortDirection } : { key: "lemma", direction: "Asc" };
};
const ordersFor = (key: SortKey) => (key === "lemma" ? ORDERS.lemma : ORDERS.time);
const icon = (paths: string, className: string) => `<svg class="nav-icon ${className}" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;

// A node the page's markup provides; a missing or different node is a broken page.
function requiredElement<T extends Element>(doc: Document, id: string, type: { new (): T; prototype: T }): T {
  const node = doc.getElementById(id);
  if (!(node instanceof type)) throw new Error(`#${id} is not a ${type.name}`);
  return node;
}

export function createEntrySortControl(doc: Document = document, {
  translate = (key) => key,
  onMenuOpen = () => {},
  positionMenu = () => {},
}: EntrySortControlOptions = {}): EntrySortControl {
  const control = requiredElement(doc, "entrySortControl", HTMLElement);
  const trigger = requiredElement(doc, "entrySortButton", HTMLButtonElement);
  const menu = requiredElement(doc, "entrySortMenu", HTMLElement);
  const select = requiredElement(doc, "sortSelect", HTMLSelectElement);
  const search = requiredElement(doc, "searchInput", HTMLInputElement);
  const items = () => [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
  // The select names the sort in its markup.
  const sortLabel = () => select.getAttribute("aria-label")!;

  // parse() only returns states that KEYS and ORDERS list.
  const stateLabel = ({ key, direction }: SortState, short = false) => {
    const keyLabel = translate(KEYS.find((item) => item.key === key)![short ? "short" : "label"]);
    const orderLabel = translate(ordersFor(key).find(([value]) => value === direction)![short ? 2 : 1]);
    return `${keyLabel} · ${orderLabel}`;
  };

  const option = (value: string, label: string, checked: boolean, glyph = "") => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "entry-sort-option";
    button.setAttribute("role", "menuitemradio");
    button.setAttribute("aria-checked", String(checked));
    button.tabIndex = -1;
    button.dataset.sortValue = value;
    button.innerHTML = `<span class="entry-sort-check" aria-hidden="true"></span>${glyph}<span class="entry-sort-option-label"></span>`;
    // Written just above.
    button.querySelector(".entry-sort-option-label")!.textContent = label;
    return button;
  };

  const group = (id: string, title: string, children: HTMLElement[]) => {
    const wrapper = doc.createElement("div");
    wrapper.className = "entry-sort-group";
    wrapper.setAttribute("role", "group");
    wrapper.setAttribute("aria-labelledby", id);
    const heading = doc.createElement("div");
    heading.className = "entry-sort-group-label";
    heading.id = id;
    heading.textContent = title;
    wrapper.append(heading, ...children);
    return wrapper;
  };

  const sync = () => {
    const state = parse(select.value);
    const label = stateLabel(state);
    trigger.disabled = search.disabled;
    trigger.innerHTML = `${icon(SORT_ICON, "entry-sort-icon")}<span class="entry-sort-label"></span>${icon(CHEVRON, "entry-sort-chevron")}`;
    trigger.querySelector(".entry-sort-label")!.textContent = stateLabel(state, true); // written just above
    trigger.setAttribute("aria-label", `${sortLabel()}: ${label}`);
    // The list header may truncate the state; its tooltip gives it in full.
    trigger.dataset.appTooltip = menu.hidden ? "always" : "open";
    menu.setAttribute("aria-label", sortLabel());
    const active = doc.activeElement;
    const focusedValue = active instanceof HTMLElement ? active.dataset.sortValue : undefined;
    menu.replaceChildren(
      group("entrySortKeyLabel", translate("sortGroupKey"), KEYS.map(({ key, label, glyph }) => {
        // Switching key keeps the order for the two times and resets it otherwise.
        const direction = key === state.key || (key !== "lemma" && state.key !== "lemma")
          ? state.direction
          : ordersFor(key)[0][0];
        return option(`${key}${direction}`, translate(label), key === state.key, icon(glyph, "entry-sort-key-icon"));
      })),
      group("entrySortOrderLabel", translate("sortGroupOrder"), ordersFor(state.key).map(([direction, label]) => (
        option(`${state.key}${direction}`, translate(label), direction === state.direction)
      ))),
    );
    if (focusedValue && !menu.hidden) {
      items().find((item) => item.dataset.sortValue === focusedValue && item.getAttribute("aria-checked") === "true")?.focus();
    }
    positionMenu(menu, trigger);
  };

  const close = (focus = false) => {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    trigger.dataset.appTooltip = "always";
    if (focus) trigger.focus();
  };

  const open = (last = false) => {
    if (trigger.disabled) return;
    onMenuOpen();
    sync();
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    trigger.dataset.appTooltip = "open";
    positionMenu(menu, trigger);
    const list = items();
    (last ? list.at(-1) : list.find((item) => item.getAttribute("aria-checked") === "true") || list[0])?.focus();
  };

  trigger.addEventListener("click", () => (menu.hidden ? open() : close()));
  trigger.addEventListener("keydown", (event) => {
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      open(event.key === "ArrowUp");
    }
  });
  menu.addEventListener("click", (event) => {
    // Clicks in the menu start at its own elements.
    const item = (event.target as HTMLElement).closest<HTMLElement>("[data-sort-value]");
    if (!item) return;
    const value = item.dataset.sortValue!; // matched by the selector
    if (select.value !== value) {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    close(true);
    sync();
  });
  menu.addEventListener("keydown", (event) => {
    const list = items();
    const index = list.findIndex((item) => item === doc.activeElement);
    const target = event.key === "Home" ? 0 : event.key === "End" ? list.length - 1
      : event.key === "ArrowDown" ? (index + 1) % list.length
        : event.key === "ArrowUp" ? (index - 1 + list.length) % list.length : -1;
    if (target >= 0) {
      event.preventDefault();
      list[target].focus();
    }
    if (event.key === "Tab") {
      close();
      trigger.focus();
      if (event.shiftKey) event.preventDefault();
    }
  });
  doc.addEventListener("pointerdown", (event) => {
    // Pointer events target nodes.
    const target = event.target as Node | null;
    if (!control.contains(target) && !menu.contains(target)) close();
  }, true);
  doc.addEventListener("keydown", (event) => {
    if (!menu.hidden && event.key === "Escape") {
      event.preventDefault();
      close(true);
    }
  }, true);

  return { sync, open, close };
}
