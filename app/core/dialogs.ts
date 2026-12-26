// One active prompt per app, with typed outcomes for confirm, save/discard
// and text input. A closing layer loses permission before its promise resolves.
import { t } from "./i18n.js";
import { isSaveShortcutEvent } from "./dom.js";
import { appOverlays, type Layer } from "./overlays.ts";

type Choice = "cancel" | "save" | "discard";
type Control = "cancel" | "accept" | "alternate";
type Options = { title?: string; cancelText?: string; confirmText?: string; alert?: boolean; danger?: boolean };
interface TextOptions {
  title: string;
  label: string;
  value?: string;
  maxLength?: number;
  describe(value: string): { message?: string; confirmText: string; disabled?: boolean };
  confirm(value: string): Promise<boolean>;
}
export type InfoBody = { text: string } | { topic: "shortcuts" | "morphology" | "corpus" };
export type Info = { title: string; body: InfoBody };
export interface Prompt {
  title: string;
  message: string;
  tone: "danger" | "accent";
  accept: string;
  cancel?: string;
  alternate?: string;
  field?: { identity: symbol; label: string; maxLength?: number; initial: string };
  busy: boolean;
  disabled: boolean;
}
interface Host {
  confirmElement: HTMLElement;
  infoElement: HTMLElement;
  prompt(view: Prompt | null): void;
  info(view: Info | null): void;
  focus(target: "info" | "field" | "accept" | "retry"): void;
  drawer(drawer: HTMLDialogElement | null): void;
  toast(message: string): void;
}
interface Session {
  view: Prompt;
  layer: Layer;
  finish(control: Control, value: string): void;
  describe?: () => string;
  text?: TextOptions;
  value: string;
}
const shortcuts = { newEntry: "swallow", app: "pass", pageSave: "swallow" } as const;
let host: Host | undefined;
let pending: Session | null = null;
let infoLayer: Layer | null = null;
let infoReturn: HTMLElement | null = null;
const drawers = new Map<HTMLDialogElement, Layer>();

function settle(session: Session, control: Control) {
  if (pending !== session) return;
  pending = null;
  session.layer.close();
  host?.prompt(null);
  session.finish(control, session.value);
}
function display(session: Session) {
  if (session !== pending) return;
  const { view, text } = session;
  const { confirmText, message, disabled } = text?.describe(session.value) ?? {};
  if (text) {
    view.accept = confirmText ?? t("confirm");
    view.message = message ?? "";
    view.disabled = Boolean(disabled);
  } else if (session.describe) {
    view.message = session.describe();
  }
  host?.prompt({ ...view });
}

function open(view: Prompt, finish: (control: Control, value: string) => void, describe?: () => string, text?: TextOptions) {
  if (!host) return finish("cancel", "");
  if (pending) {
    if (pending.view.busy) return finish("cancel", "");
    settle(pending, "cancel");
  }
  const layer = appOverlays.open({
    element: host.confirmElement, trapFocus: true, shortcuts,
    onEscape: () => answerPrompt("cancel"),
    onKeydown(event) {
      if (!isSaveShortcutEvent(event)) return false;
      event.preventDefault();
      if (view.alternate && !event.repeat) answerPrompt("accept");
      return true;
    },
  });
  const session: Session = { layer, view, text, finish, describe, value: text?.value ?? "" };
  pending = session;
  display(session);
  host?.focus(text ? "field" : "accept");
}

export function answerPrompt(control: Control) {
  const session = pending;
  if (!session || session.view.busy || session.layer !== appOverlays.top()) return;
  if (control === "accept" && session.view.disabled) return;
  if (control === "alternate" && !session.view.alternate) return;
  if (control === "accept" && session.text) {
    void submit(session, session.text).catch(error => console.error(error));
    return;
  }
  settle(session, control);
}
export function editPrompt(value: string) {
  if (!pending?.text || pending.view.busy) return;
  pending.value = value;
  display(pending);
}

async function submit(session: Session, text: TextOptions) {
  session.view.busy = true;
  display(session);
  let done = false;
  try {
    done = await text.confirm(session.value);
  } finally {
    if (pending === session) {
      session.view.busy = false;
      if (done) settle(session, "accept");
      else {
        display(session);
        host?.focus("retry");
      }
    }
  }
}

export function appConfirm(message: string | (() => string), options: Options = {}): Promise<boolean> {
  const describe = typeof message === "string" ? () => message : message;
  return new Promise(resolve => open({
    title: options.title || t("confirmTitle"), message: "", tone: options.danger ? "danger" : "accent",
    accept: options.confirmText || t("confirm"), cancel: options.alert ? undefined : options.cancelText || t("cancel"),
    busy: false, disabled: false,
  }, control => resolve(control === "accept"), describe));
}
export function refreshConfirmMessage() {
  if (pending?.describe) display(pending);
}
export function appEditSwitchPrompt(message: string): Promise<Choice> {
  return new Promise(resolve => open({
    title: t("confirmTitle"), message, tone: "accent",
    accept: t("editSwitchSave"), alternate: t("editSwitchDiscard"), cancel: t("cancel"), busy: false, disabled: false,
  }, control => resolve(control === "accept" ? "save" : control === "alternate" ? "discard" : "cancel")));
}
export function appTextPrompt(options: TextOptions): Promise<string | null> {
  return new Promise(resolve => {
    const field = { identity: Symbol(), label: options.label, maxLength: options.maxLength, initial: options.value ?? "" };
    open({
      title: options.title, message: "", field, tone: "accent",
      cancel: t("cancel"), accept: "", busy: false, disabled: false,
    }, (control, value) => resolve(control === "accept" ? value : null), undefined, options);
  });
}

export function closeInfoDialog() {
  if (!infoLayer) return;
  infoLayer.close();
  infoLayer = null;
  host?.info(null);
  const target = infoReturn;
  infoReturn = null;
  const next = appOverlays.top();
  if (target?.isConnected && (!next || next.element.contains(target))) target.focus({ preventScroll: true });
}

export function appInfoDialog(title: string, body: InfoBody) {
  if (!host || pending) return;
  if (!infoLayer) {
    infoReturn = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    infoLayer = appOverlays.open({
      element: host.infoElement, trapFocus: true, shortcuts, onEscape: closeInfoDialog,
    });
  }
  host.info({ title, body });
  host.focus("info");
}

export function showToast(message: string) { host?.toast(message); }

// A native drawer keeps its inputs in place across width changes. Move
// only floating messages onto the browser's top layer.
export function showSideDrawer(drawer: HTMLDialogElement) {
  if (!host || drawers.has(drawer)) return;
  drawer.showModal();
  drawers.set(drawer, appOverlays.open({
    element: drawer, trapFocus: true,
    shortcuts: { newEntry: "swallow", app: "pass", pageSave: "run" },
  }));
  host.drawer(drawer);
}
export function hideSideDrawer(drawer: HTMLDialogElement) {
  const layer = drawers.get(drawer);
  if (!layer) return;
  layer.close();
  drawers.delete(drawer);
  drawer.close();
  host?.drawer([...drawers.keys()].at(-1) ?? null);
}

export function initDialogs(surface: Host) {
  if (host) throw new Error("Dialog host is already mounted");
  host = surface;
  return () => {
    if (surface !== host) return;
    if (pending) settle(pending, "cancel");
    infoLayer?.close();
    infoLayer = null;
    infoReturn = null;
    for (const layer of drawers.values()) layer.close();
    drawers.clear();
    host = undefined;
  };
}
