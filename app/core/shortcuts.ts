// Bind once per mounted workbench. The shell decides which commands are
// available now. Pages own their forms and the modal stack owns key priority.
import { closeContextMenu } from "./context-menu.ts";
import { appInfoDialog } from "./dialogs.ts";
import { isSaveShortcutEvent, singleLineField } from "./dom.ts";
import { t } from "./i18n.ts";
import { appOverlays } from "./overlays.ts";

type Action = () => void | Promise<unknown>;
interface Controls {
  editor: {
    isSaving(): boolean;
    editFormAt(target: EventTarget | null): HTMLFormElement | null;
    handleEscape(event: KeyboardEvent): boolean;
  };
  readonly drawerOpen: boolean;
  readonly changing: boolean;
  readonly search: Action | undefined;
  readonly edit: Action | undefined;
  drawerKeydown(event: KeyboardEvent): boolean;
  newEntry(full: boolean): Promise<void>;
  savePage(event: KeyboardEvent): void;
}

function editable(target: EventTarget | null) {
  return target instanceof Element && target.closest(
    "input, textarea, select, [contenteditable='true'], [contenteditable=''], [role='textbox']",
  );
}

function appAction(event: KeyboardEvent, controls: Controls): Action | undefined {
  const modifier = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  const letter = modifier ? event.key.toLocaleLowerCase() : "";
  // Search can move focus from a text field. Edit and help cannot.
  if (letter === "k") return controls.search;
  if (editable(event.target)) return;
  if (letter === "e") return controls.edit;
  if (event.key === "?" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    return () => appInfoDialog(t("shortcutHelpTitle"), { topic: "shortcuts" });
  }
}

export function bindAppShortcuts(signal: AbortSignal, controls: Controls) {
  // Ctrl/Cmd+Enter is decided once, before a local handler can change the
  // active form or the top layer. Quick entry receives the key via "pass".
  function handleNewEntryShortcut(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229 || event.key !== "Enter"
      || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (appOverlays.blocksShortcut("newEntry", event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || (controls.drawerOpen && !appOverlays.top())) return;
    if (!event.shiftKey) {
      // The focused form can become inert while a write is in flight.
      if (controls.editor.isSaving()) return;
      const form = controls.editor.editFormAt(event.target);
      if (form) {
        form.requestSubmit();
        return;
      }
    }
    if (!editable(event.target)) void controls.newEntry(event.shiftKey).catch(error => console.error(error));
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (appOverlays.handleKeydown(event)) return;
    const save = isSaveShortcutEvent(event);
    const layer = appOverlays.top();
    if (layer && !save && (!(event.target instanceof Node) || !layer.element.contains(event.target))) return;

    if (event.key === "Enter" && singleLineField(event.target)) {
      event.preventDefault();
      event.target.form?.requestSubmit();
      return;
    }
    if (controls.drawerKeydown(event)) return;
    if (event.key === "Escape" && controls.editor.handleEscape(event)) return;
    if (save) {
      if (controls.changing) event.preventDefault();
      else if (!appOverlays.blocksShortcut("pageSave", event)) controls.savePage(event);
      return;
    }

    const action = appAction(event, controls);
    if (!action || appOverlays.blocksShortcut("app", event)) return;
    event.preventDefault();
    if (!event.repeat) {
      closeContextMenu();
      Promise.resolve(action()).catch(error => console.error(error));
    }
  }

  window.addEventListener("keydown", handleNewEntryShortcut, { signal, capture: true });
  document.addEventListener("keydown", handleKeydown, { signal });
}
