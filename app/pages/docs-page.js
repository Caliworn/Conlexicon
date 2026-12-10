// The "Language docs" page: a Markdown editor with a live preview, saved by hand or
// automatically per the dictionary settings (docs/APP_SHELL_SPEC.md 5.3).
(() => {
  let shell;
  const dom = {};
  let docsViewMode = "split";
  let docsSaveTimer = null;
  let docsSavePromise = null;
  let docsSaveRequested = false;
  let docsDraftState = null;
  // The page scroll is the shell's; the editor and preview scroll on their own.
  const paneScroll = { editor: 0, preview: 0 };

  function init(shellApi) {
    shell = shellApi;
    Object.assign(dom, {
      panel: document.querySelector("#docsPanel"),
      modeControl: document.querySelector("#docsModeControl"),
      input: document.querySelector("#docsMarkdownInput"),
      preview: document.querySelector("#docsPreview"),
      saveButton: document.querySelector("#saveDocsButton"),
    });
    document.querySelector("#docsOpenDictionaryManagerButton").addEventListener("click", () => shell.showView("manager"));
    dom.input.addEventListener("input", () => {
      const draft = ensureDocsDraft();
      if (draft) {
        draft.markdown = dom.input.value;
      }
      dom.preview.innerHTML = renderMarkdown(dom.input.value);
      dom.preview.scrollTop = paneScroll.preview;
      scheduleDocsSave();
    });
    dom.input.addEventListener("scroll", rememberDocsPaneScroll, { passive: true });
    dom.preview.addEventListener("scroll", rememberDocsPaneScroll, { passive: true });
    dom.saveButton.addEventListener("click", () => saveLanguageDocs(true));
    dom.modeControl.addEventListener("click", (event) => {
      const button = event.target.closest("[data-doc-mode]");
      if (!button) {
        return;
      }
      docsViewMode = button.dataset.docMode;
      renderLanguageDocs(shell.activeDictionary());
    });
  }

  function renderLanguageDocs(dictionary) {
    const markdown = ensureDocsDraft(dictionary)?.markdown || "";
    dom.panel.dataset.mode = docsViewMode;
    dom.modeControl.querySelectorAll("[data-doc-mode]").forEach((button) => {
      button.classList.toggle("active", button.dataset.docMode === docsViewMode);
      button.setAttribute("aria-checked", String(button.dataset.docMode === docsViewMode));
      button.tabIndex = button.dataset.docMode === docsViewMode ? 0 : -1;
    });

    if (document.activeElement !== dom.input && dom.input.value !== markdown) {
      dom.input.value = markdown;
    }
    dom.preview.innerHTML = renderMarkdown(markdown);
    if (dictionary && shell.dictionarySettings(dictionary).docsAutoSave && docsFormIsDirty(dictionary)) {
      scheduleDocsSave();
    }
  }

  function ensureDocsDraft(dictionary = shell.activeDictionary()) {
    if (!dictionary) {
      return null;
    }
    if (!docsDraftState || docsDraftState.dictionaryId !== dictionary.id) {
      docsDraftState = {
        dictionaryId: dictionary.id,
        markdown: String(dictionary.docs?.markdown || ""),
      };
    }
    return docsDraftState;
  }

  function docsFormIsDirty(dictionary = shell.activeDictionary()) {
    if (!dictionary || docsDraftState?.dictionaryId !== dictionary.id) {
      return false;
    }
    return docsDraftState.markdown !== String(dictionary.docs?.markdown || "");
  }

  // Without auto-save, closing the page would drop the draft, so the browser asks first.
  function docsHasUnsavedChangesOnExit(dictionary) {
    return !shell.dictionarySettings(dictionary).docsAutoSave && docsFormIsDirty(dictionary);
  }

  // With auto-save, the draft goes into the shell's exit /autosave request.
  function docsExitAutosave(dictionary) {
    if (!shell.dictionarySettings(dictionary).docsAutoSave || !docsFormIsDirty(dictionary)) {
      return null;
    }
    return { docs: { ...(dictionary.docs || {}), markdown: docsDraftState.markdown } };
  }

  async function runDocsSaveQueue() {
    let savedAny = false;
    while (docsSaveRequested) {
      docsSaveRequested = false;
      const dictionary = shell.activeDictionary();
      if (!dictionary) {
        return savedAny;
      }
      const draft = ensureDocsDraft(dictionary);
      const docs = {
        ...(dictionary.docs || {}),
        markdown: draft.markdown,
      };
      const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/docs`, {
        method: "PUT",
        body: JSON.stringify(docs),
      });
      shell.applyDictionaryModulePayload(saved);
      savedAny = true;

      // Preserve the live editor and save input made while the request was pending.
      if (docsDraftState === draft && shell.activeDictionary()?.id === dictionary.id) {
        clearTimeout(docsSaveTimer);
        docsSaveTimer = null;
        if (docsFormIsDirty()) {
          docsSaveRequested = true;
        }
      }
    }
    return savedAny;
  }

  async function saveLanguageDocs(showSavedToast = true) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return false;
    }
    clearTimeout(docsSaveTimer);
    docsSaveTimer = null;
    if (!docsSavePromise && !docsFormIsDirty(dictionary)) {
      if (showSavedToast) {
        showToast(t("noChangesToSave"));
      }
      return true;
    }
    ensureDocsDraft(dictionary);
    docsSaveRequested = true;
    if (!docsSavePromise) {
      docsSavePromise = runDocsSaveQueue().finally(() => {
        docsSavePromise = null;
      });
    }
    try {
      await docsSavePromise;
      if (showSavedToast) {
        showToast(t("docsSaved"));
      }
      return true;
    } catch (error) {
      if (showSavedToast) {
        showApiErrorToast(error, "saveFailed");
      } else {
        console.error(error);
      }
      return false;
    }
  }

  function scheduleDocsSave() {
    clearTimeout(docsSaveTimer);
    const dictionary = shell.activeDictionary();
    if (!dictionary || !shell.dictionarySettings(dictionary).docsAutoSave || !docsFormIsDirty(dictionary)) {
      return;
    }
    docsSaveTimer = setTimeout(() => {
      saveLanguageDocs(false).catch((error) => console.error(error));
    }, 700);
  }

  function discardDocsDraft() {
    clearTimeout(docsSaveTimer);
    docsSaveTimer = null;
    docsSaveRequested = false;
    docsDraftState = null;
  }

  function rememberDocsPaneScroll() {
    paneScroll.editor = dom.input.scrollTop;
    paneScroll.preview = dom.preview.scrollTop;
  }

  // CommonMark with tables and strikethrough. Raw HTML shows as text; links and images take
  // http or https addresses only, and links open in a new window. Built on first use.
  let markdownRenderer = null;

  function createMarkdownRenderer() {
    const renderer = markdownit({ html: false, linkify: false, typographer: false });
    renderer.validateLink = (url) => /^https?:\/\//i.test(url.trim());
    renderer.renderer.rules.link_open = (tokens, index, options, env, self) => {
      tokens[index].attrSet("target", "_blank");
      tokens[index].attrSet("rel", "noreferrer");
      return self.renderToken(tokens, index, options);
    };
    return renderer;
  }

  function renderMarkdown(markdown) {
    markdownRenderer ??= createMarkdownRenderer();
    return markdownRenderer.render(String(markdown || "")) || `<p class="muted-text">${escapeHtml(t("docsPreviewEmpty"))}</p>`;
  }

  function restorePaneScroll() {
    dom.input.scrollTop = paneScroll.editor;
    dom.preview.scrollTop = paneScroll.preview;
  }

  function forgetDraft(dictionaryId) {
    if (docsDraftState?.dictionaryId === dictionaryId) {
      docsDraftState = null;
    }
  }

  appPages.register({
    id: "docs",
    init,
    render: (dictionary) => renderLanguageDocs(dictionary),
    renderLocale: (dictionary) => renderLanguageDocs(dictionary),
    async confirmLeave() {
      if (!shell.activeDictionary() || !docsFormIsDirty()) {
        return true;
      }
      if (shell.dictionarySettings().docsAutoSave) {
        try {
          return await saveLanguageDocs(false);
        } catch (error) {
          console.error(error);
          return false;
        }
      }
      return shell.confirmUnsavedChanges(t("unsavedDocsConfirm"), {
        save: () => saveLanguageDocs(false),
        discard: discardDocsDraft,
      });
    },
    handleSaveShortcut(event) {
      if (dom.panel.hidden) {
        return false;
      }
      event.preventDefault();
      clearTimeout(docsSaveTimer);
      saveLanguageDocs(true).catch((error) => console.error(error));
      return true;
    },
    hasUnsavedChangesOnExit: (dictionary) => docsHasUnsavedChangesOnExit(dictionary),
    exitAutosave: (dictionary) => docsExitAutosave(dictionary),
    commands: {
      restorePaneScroll,
      cancelScheduledSave: () => clearTimeout(docsSaveTimer),
      forgetDraft,
    },
  });
})();
