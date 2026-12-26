// The menu is transient. A later opening or navigation revokes every action
// on the previous menu, even if Vue hasn't removed its nodes yet.
import { appOverlays } from "./overlays.ts";

type Position = { clientX: number; clientY: number };
export interface MenuAction {
  key: string;
  label: string;
  danger?: boolean;
  separatorBefore?: boolean;
  disabledReason?: string;
  handler(): unknown;
}
interface Options {
  returnFocus?: HTMLElement | null;
  scrollContainers?: Element[];
  onClose?: () => void;
}
export interface ContextMenu extends Options, Position {
  label: string;
  actions: MenuAction[];
  identity: symbol;
  owner: ReturnType<typeof appOverlays.top>;
}
let active: ContextMenu | null = null;
let publish: ((menu: ContextMenu | null) => void) | undefined;

export function showContextMenu(position: Position, label: string, actions: MenuAction[], options: Options = {}) {
  closeContextMenu();
  const owner = appOverlays.top();
  if (!publish || !actions.length || (owner && (!options.returnFocus || !owner.element.contains(options.returnFocus)))) return;
  active = { ...options, clientX: position.clientX, clientY: position.clientY, label, actions, owner, identity: Symbol() };
  publish(active);
}

export function closeContextMenu() {
  const previous = active;
  if (!previous) return;
  active = null;
  publish?.(null);
  previous.onClose?.();
}

export function cancelMenu(menu: ContextMenu) {
  if (menu !== active) return;
  closeContextMenu();
  if (menu.owner === appOverlays.top()) menu.returnFocus?.focus({ preventScroll: true });
}

export async function activateMenuItem(menu: ContextMenu, item: MenuAction) {
  if (menu !== active || !menu.actions.includes(item) || item.disabledReason) return;
  closeContextMenu();
  if (menu.owner === appOverlays.top()) await item.handler();
}

export function initContextMenu(display: (menu: ContextMenu | null) => void) {
  if (publish) throw new Error("Context menu is already mounted");
  publish = display;
  return () => {
    closeContextMenu();
    publish = undefined;
  };
}
