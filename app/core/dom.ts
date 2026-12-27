// At an IME boundary the browser may report only the compatibility
// code, without setting isComposing on the first or last keystroke.
export function isCompositionKey(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}

// Non-native role="button" controls supply their own keyboard activation.
export function activateOnKey(event: KeyboardEvent, activate: () => void) {
  if (event.defaultPrevented || isCompositionKey(event) || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  activate();
}

export function isSaveShortcutEvent(event: KeyboardEvent) {
  return (event.ctrlKey || event.metaKey)
    && !event.altKey
    && !event.shiftKey
    && event.key.toLocaleLowerCase() === "s";
}

export function singleLineField(target: EventTarget | null): target is HTMLTextAreaElement {
  return target instanceof HTMLTextAreaElement && target.matches(".ipa-single-line");
}

const oneLine = (text: string) => text.replace(/[\r\n]+/g, " ");

// Replace the selection before the browser inserts line breaks. Reassigning
// value after a native edit would throw away the field's undo history.
export function bindSingleLineInputs(signal: AbortSignal) {
  document.addEventListener("beforeinput", event => {
    const field = event.target;
    if (!singleLineField(field) || event.defaultPrevented || event.isComposing || !event.cancelable) return;
    if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") {
      event.preventDefault();
      return;
    }
    if (event.inputType !== "insertText" && event.inputType !== "insertFromPaste") return;
    const text = event.data ?? event.dataTransfer?.getData("text/plain");
    if (!text || !/[\r\n]/.test(text) || field !== document.activeElement) return;
    if (document.execCommand("insertText", false, oneLine(text))) event.preventDefault();
  }, { signal });

  // Some input methods provide no cancellable beforeinput. Normalize the
  // result before the component reads it, retaining the selection direction.
  document.addEventListener("input", event => {
    const field = event.target;
    if (!singleLineField(field) || !/[\r\n]/.test(field.value)) return;
    const { value, selectionStart, selectionEnd, selectionDirection } = field;
    field.value = oneLine(value);
    field.setSelectionRange(
      oneLine(value.slice(0, selectionStart)).length,
      oneLine(value.slice(0, selectionEnd)).length,
      selectionDirection,
    );
  }, { signal, capture: true });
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
