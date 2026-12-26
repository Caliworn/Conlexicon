export function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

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
