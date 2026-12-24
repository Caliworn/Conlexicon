// The shared confirmation and info dialogs, the toast and the right-side drawers. Each pushes an
// overlay layer (appOverlays) while open.
import { t } from "./i18n.js";
import { escapeHtml, isSaveShortcutEvent } from "./dom.js";
import { appOverlays } from "./overlays.ts";

export const {
  appConfirm,
  refreshConfirmMessage,
  appTextPrompt,
  appEditSwitchPrompt,
  appInfoDialog,
  showToast,
  showSideDrawer,
  hideSideDrawer,
  initDialogs,
} = (() => {
  // Filled by initDialogs().
  let nodes = null;
  let hideTooltip = null;
  let toastTimer = null;
  let confirmDialogResolver = null;
  let confirmDialogLayer = null;
  // The open right-side drawers (tag display, morphology tables) and their overlay layers.
  const sideDrawerLayers = new Map();
  let infoDialogLayer = null;
  let infoDialogReturnFocus = null;
  let confirmDialogResults = { cancel: false, alternate: false, accept: true };
  // Set while the open confirmation describes values that can change.
  let describeConfirm = null;
  // Set while the confirmation shows a text field (appTextPrompt).
  let confirmDialogPrompt = null;

  function closeConfirmDialog(result) {
    if (!confirmDialogResolver) {
      return;
    }
    nodes.confirmDialog.hidden = true;
    nodes.confirmAlternateButton.hidden = true;
    describeConfirm = null;
    if (confirmDialogPrompt) {
      confirmDialogPrompt = null;
      nodes.confirmDialogInput.hidden = true;
      nodes.confirmDialogInput.value = "";
      nodes.confirmDialogMessage.hidden = false;
      [nodes.confirmDialogInput, nodes.confirmCancelButton, nodes.confirmAcceptButton].forEach((control) => {
        control.disabled = false;
      });
    }
    confirmDialogLayer.close();
    confirmDialogLayer = null;
    const resolver = confirmDialogResolver;
    confirmDialogResolver = null;
    resolver(result);
  }

  // Every prompt shares one dialog; a new prompt closes the previous one before it shows.
  function showConfirmDialog() {
    nodes.confirmDialog.hidden = false;
    confirmDialogLayer = appOverlays.open({
      element: nodes.confirmDialog,
      trapFocus: true,
      shortcuts: { newEntry: "swallow", app: "pass", pageSave: "swallow" },
      onEscape() {
        if (!confirmDialogPrompt?.busy) {
          closeConfirmDialog(confirmDialogResults.cancel);
        }
      },
      // In a save / discard / cancel prompt the save shortcut answers Save; in other
      // confirmations it does nothing, so it never saves the form underneath.
      onKeydown(event) {
        if (!isSaveShortcutEvent(event)) {
          return false;
        }
        event.preventDefault();
        if (confirmDialogResults.accept === "save" && !event.repeat) {
          closeConfirmDialog("save");
        }
        return true;
      },
    });
  }

  function closeInfoDialog() {
    infoDialogLayer.close();
    infoDialogLayer = null;
    nodes.infoDialog.hidden = true;
    nodes.infoDialogTitle.textContent = "";
    nodes.infoDialogBody.innerHTML = "";
    infoDialogReturnFocus?.focus({ preventScroll: true });
    infoDialogReturnFocus = null;
  }

  function infoDialogTextHtml(text) {
    return String(text || "")
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean)
      .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
      .join("");
  }

  function appInfoDialog(title, options = {}) {
    infoDialogReturnFocus = document.activeElement;
    nodes.infoDialogTitle.textContent = title;
    nodes.infoDialogBody.innerHTML = options.html || infoDialogTextHtml(options.text);
    nodes.infoDialog.hidden = false;
    infoDialogLayer = appOverlays.open({
      element: nodes.infoDialog,
      trapFocus: true,
      shortcuts: { newEntry: "swallow", app: "pass", pageSave: "swallow" },
      onEscape: closeInfoDialog,
    });
    nodes.closeInfoDialogButton.focus();
  }

  // Pass a function for a message with values that can change while the dialog
  // is open, and call refreshConfirmMessage() when they do.
  function appConfirm(message, options = {}) {
    return new Promise((resolve) => {
      if (confirmDialogResolver) {
        closeConfirmDialog(false);
      }
      confirmDialogResolver = resolve;
      describeConfirm = typeof message === "function" ? message : () => message;
      nodes.confirmDialogTitle.textContent = options.title || t("confirmTitle");
      refreshConfirmMessage();
      nodes.confirmCancelButton.textContent = options.cancelText || t("cancel");
      nodes.confirmAlternateButton.hidden = true;
      nodes.confirmAcceptButton.textContent = options.confirmText || t("confirm");
      nodes.confirmCancelButton.hidden = Boolean(options.alert);
      confirmDialogResults = { cancel: false, alternate: false, accept: true };
      nodes.confirmAcceptButton.dataset.controlTone = options.danger ? "danger" : "accent";
      nodes.confirmAcceptButton.dataset.controlEmphasis = "solid";
      showConfirmDialog();
      nodes.confirmAcceptButton.focus();
    });
  }

  function refreshConfirmMessage() {
    if (describeConfirm) nodes.confirmDialogMessage.textContent = describeConfirm();
  }

  // A confirmation with a one-line text field. describe(value) gives the note
  // under the field and the confirm button's label, or disabled: true.
  // confirm(value) runs with the dialog busy (field and buttons disabled, Esc
  // and outside clicks ignored) and resolves true to close the dialog with the
  // value, or false to stay open, after an error or a changed description.
  // Cancelling resolves null.
  function appTextPrompt({ title, label, value = "", maxLength, describe, confirm }) {
    return new Promise((resolve) => {
      if (confirmDialogResolver) {
        closeConfirmDialog(confirmDialogResults.cancel);
      }
      confirmDialogResolver = resolve;
      confirmDialogResults = { cancel: null, alternate: null, accept: null };
      confirmDialogPrompt = { describe, confirm, busy: false, disabled: false };
      nodes.confirmDialogTitle.textContent = title;
      const input = nodes.confirmDialogInput;
      input.hidden = false;
      input.value = value;
      if (maxLength) {
        input.maxLength = maxLength;
      } else {
        input.removeAttribute("maxlength");
      }
      input.setAttribute("aria-label", label);
      nodes.confirmCancelButton.textContent = t("cancel");
      nodes.confirmCancelButton.hidden = false;
      nodes.confirmAlternateButton.hidden = true;
      nodes.confirmAcceptButton.dataset.controlTone = "accent";
      nodes.confirmAcceptButton.dataset.controlEmphasis = "solid";
      refreshConfirmDialogPrompt();
      showConfirmDialog();
      input.focus();
      input.select();
    });
  }

  function refreshConfirmDialogPrompt() {
    const prompt = confirmDialogPrompt;
    const { message = "", confirmText, disabled = false } = prompt.describe(nodes.confirmDialogInput.value);
    nodes.confirmDialogMessage.textContent = message;
    nodes.confirmDialogMessage.hidden = !message;
    nodes.confirmAcceptButton.textContent = confirmText;
    prompt.disabled = disabled;
    nodes.confirmDialogInput.disabled = prompt.busy;
    nodes.confirmCancelButton.disabled = prompt.busy;
    nodes.confirmAcceptButton.disabled = prompt.busy || disabled;
  }

  async function acceptConfirmDialogPrompt() {
    const prompt = confirmDialogPrompt;
    if (!prompt || prompt.busy || prompt.disabled) {
      return;
    }
    const { value } = nodes.confirmDialogInput;
    prompt.busy = true;
    refreshConfirmDialogPrompt();
    let done = false;
    try {
      done = await prompt.confirm(value);
    } finally {
      if (confirmDialogPrompt === prompt) {
        prompt.busy = false;
        if (done) {
          closeConfirmDialog(value);
        } else {
          refreshConfirmDialogPrompt();
          nodes.confirmDialogInput.focus();
        }
      }
    }
  }

  function appEditSwitchPrompt(message) {
    return new Promise((resolve) => {
      if (confirmDialogResolver) {
        closeConfirmDialog(false);
      }
      confirmDialogResolver = resolve;
      confirmDialogResults = { cancel: "cancel", alternate: "discard", accept: "save" };
      nodes.confirmDialogTitle.textContent = t("confirmTitle");
      nodes.confirmDialogMessage.textContent = message;
      nodes.confirmCancelButton.textContent = t("cancel");
      nodes.confirmCancelButton.hidden = false;
      nodes.confirmAlternateButton.textContent = t("editSwitchDiscard");
      nodes.confirmAlternateButton.hidden = false;
      nodes.confirmAcceptButton.textContent = t("editSwitchSave");
      nodes.confirmAcceptButton.dataset.controlTone = "accent";
      nodes.confirmAcceptButton.dataset.controlEmphasis = "solid";
      showConfirmDialog();
      nodes.confirmAcceptButton.focus();
    });
  }

  // A modal dialog is on the top layer, so tooltips and toasts move into it while it is open.
  // Escape reaches the dialog as its native cancel event. The save shortcut still saves the
  // page: the morphology drawer edits the page's draft, and the tag page has no save shortcut.
  function showSideDrawer(drawer) {
    hideTooltip();
    drawer.append(nodes.tooltip, nodes.toast);
    drawer.showModal();
    sideDrawerLayers.set(drawer, appOverlays.open({
      element: drawer,
      trapFocus: true,
      shortcuts: { newEntry: "swallow", app: "pass", pageSave: "run" },
    }));
  }

  function hideSideDrawer(drawer) {
    hideTooltip();
    document.body.append(nodes.tooltip, nodes.toast);
    drawer.close();
    sideDrawerLayers.get(drawer).close();
    sideDrawerLayers.delete(drawer);
  }

  function showToast(message) {
    clearTimeout(toastTimer);
    nodes.toast.textContent = message;
    nodes.toast.classList.add("show");
    toastTimer = setTimeout(() => {
      nodes.toast.classList.remove("show");
      toastTimer = null;
    }, 2200);
  }

  // Called once at startup. The app tooltip belongs to the shell; a drawer moves it into the
  // top layer with the toast.
  function initDialogs({ tooltip, hideTooltip: hideShellTooltip }) {
    nodes = {
      infoDialog: document.querySelector("#infoDialog"),
      infoDialogTitle: document.querySelector("#infoDialogTitle"),
      infoDialogBody: document.querySelector("#infoDialogBody"),
      closeInfoDialogButton: document.querySelector("#closeInfoDialogButton"),
      confirmDialog: document.querySelector("#confirmDialog"),
      confirmDialogTitle: document.querySelector("#confirmDialogTitle"),
      confirmDialogMessage: document.querySelector("#confirmDialogMessage"),
      confirmDialogInput: document.querySelector("#confirmDialogInput"),
      confirmCancelButton: document.querySelector("#confirmCancelButton"),
      confirmAlternateButton: document.querySelector("#confirmAlternateButton"),
      confirmAcceptButton: document.querySelector("#confirmAcceptButton"),
      toast: document.querySelector("#toast"),
      tooltip,
    };
    hideTooltip = hideShellTooltip;
    nodes.closeInfoDialogButton.addEventListener("click", closeInfoDialog);
    nodes.infoDialog.addEventListener("click", (event) => {
      if (event.target === nodes.infoDialog) {
        closeInfoDialog();
      }
    });
    nodes.confirmCancelButton.addEventListener("click", () => closeConfirmDialog(confirmDialogResults.cancel));
    nodes.confirmAlternateButton.addEventListener("click", () => closeConfirmDialog(confirmDialogResults.alternate));
    nodes.confirmAcceptButton.addEventListener("click", () => {
      if (confirmDialogPrompt) {
        acceptConfirmDialogPrompt().catch((error) => console.error(error));
        return;
      }
      closeConfirmDialog(confirmDialogResults.accept);
    });
    nodes.confirmDialogInput.addEventListener("input", () => {
      if (confirmDialogPrompt) {
        refreshConfirmDialogPrompt();
      }
    });
    nodes.confirmDialogInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        acceptConfirmDialogPrompt().catch((error) => console.error(error));
      }
    });
    nodes.confirmDialog.addEventListener("click", (event) => {
      if (event.target === nodes.confirmDialog && !confirmDialogPrompt?.busy) {
        closeConfirmDialog(confirmDialogResults.cancel);
      }
    });
  }

  return {
    appConfirm,
    refreshConfirmMessage,
    appTextPrompt,
    appEditSwitchPrompt,
    appInfoDialog,
    showToast,
    showSideDrawer,
    hideSideDrawer,
    initDialogs,
  };
})();
