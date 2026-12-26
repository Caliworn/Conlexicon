export function isSaveShortcutEvent(event: KeyboardEvent) {
  return (event.ctrlKey || event.metaKey)
    && !event.altKey
    && !event.shiftKey
    && event.key.toLocaleLowerCase() === "s";
}

// Ctrl/Cmd+S submits a visible configuration form, so its native validation still runs.
export function submitFormFromSaveShortcut(form: HTMLFormElement, event: KeyboardEvent) {
  if (form.hidden) {
    return false;
  }
  event.preventDefault();
  if (!event.repeat && !form.closest("[inert]")) form.requestSubmit();
  return true;
}

interface TextEdit {
  start: number;
  end: number;
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

// The edit goes through execCommand so that it joins the box's undo history
// and fires input like typing does; assigning the value would do neither.
// An edit that replaces nothing with nothing only moves the caret.
export function applyTextEdit(textarea: HTMLTextAreaElement | HTMLInputElement, edit: TextEdit) {
  if (textarea.disabled || textarea.readOnly || textarea.closest("[inert]")) return;
  textarea.focus();
  if (document.activeElement !== textarea) return;
  if (edit.text || edit.start !== edit.end) {
    textarea.setSelectionRange(edit.start, edit.end);
    const applied = edit.text
      ? document.execCommand("insertText", false, edit.text)
      : document.execCommand("delete");
    if (!applied) {
      // execCommand is deprecated; if a browser drops it, the edit still
      // happens, only without undo.
      textarea.setRangeText(edit.text, edit.start, edit.end);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
}
