// A form lock does not disable the navigation, the IPA sandbox or a
// confirmation above the page. Keep the actual controls for native undo.
import { submitFormFromSaveShortcut } from "./dom.ts";
import { appOverlays } from "./overlays.ts";

interface PagePosition {
  signal: AbortSignal;
  pageScrollTop(): number;
  scrollPageTo(top: number): void;
  closeMobileDrawers(): void;
  configStatus(key: string): void;
}

const messages = { save: "savingConfig", recover: "loading", batch: "generatingIpa" };

export function configFormControls(form: HTMLFormElement, page: PagePosition) {
  let focus: HTMLElement | null = null;
  let selection: [number, number, "forward" | "backward" | "none"] | null;
  let top: number;
  let timer: ReturnType<typeof setTimeout>;
  page.signal.addEventListener("abort", () => { clearTimeout(timer); focus = null; }, { once: true });
  form.addEventListener("focusin", (event) => {
    if (event.target instanceof HTMLElement) focus = event.target;
  }, { signal: page.signal });

  function lock(activity: keyof typeof messages) {
    if (page.signal.aborted) return;
    top = page.pageScrollTop();
    selection = (focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement)
      && focus.selectionStart !== null && focus.selectionEnd !== null
      ? [focus.selectionStart, focus.selectionEnd, focus.selectionDirection ?? "none"] : null;
    form.setAttribute("aria-busy", "true");
    timer = setTimeout(() => {
      page.configStatus(messages[activity]);
    }, 200);
    form.inert = true;
  }

  function unlock(failed: boolean) {
    clearTimeout(timer);
    if (page.signal.aborted) return;
    page.configStatus("");
    form.inert = false;
    form.removeAttribute("aria-busy");
    if (appOverlays.top()?.trapFocus || !form.closest(".view.active")) return;
    // The sandbox remains editable during a save. Do not steal its caret.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
    if (failed) page.closeMobileDrawers();
    if (focus && form.contains(focus) && (failed || active === document.body)) {
      focus.focus({ preventScroll: true });
      if (selection && (focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement)) {
        focus.setSelectionRange(...selection);
      }
    }
    if (failed) page.scrollPageTo(top);
  }

  return {
    lock, unlock,
    active: () => !page.signal.aborted && Boolean(form.closest(".view.active")),
    blocked: () => page.signal.aborted || Boolean(form.closest("[inert]")),
    shortcut: (event: KeyboardEvent) => submitFormFromSaveShortcut(form, event),
    focus(selector: string, index = 0) {
      // Validation can fail before lock/unlock runs. Release the drawer's
      // inert workspace before focusing the field that needs correction.
      const target = form.querySelectorAll<HTMLElement>(selector)[index];
      if (!target || !form.closest(".view.active") || appOverlays.top()?.trapFocus) return;
      if (form.closest("[inert]")) {
        page.closeMobileDrawers();
        // Native focus can leave the field under the validation toast.
        target.scrollIntoView({ block: "center", inline: "nearest" });
      }
      target.focus();
    },
  };
}

export type ConfigForm = ReturnType<typeof configFormControls>;
