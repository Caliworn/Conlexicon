// The "Language docs" page: a Markdown editor with a live preview, saved by hand or
// automatically per the dictionary settings (docs/FRONTEND_MODULE_PLAN.md 3.1).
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

  function renderMarkdown(markdown) {
    const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
    const html = [];
    let paragraph = [];
    let list = [];
    let inCode = false;
    let codeLines = [];

    const flushParagraph = () => {
      if (!paragraph.length) {
        return;
      }
      html.push(`<p>${renderInlineMarkdown(paragraph.join(" "))}</p>`);
      paragraph = [];
    };
    const flushList = () => {
      if (!list.length) {
        return;
      }
      html.push(`<ul>${list.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join("")}</ul>`);
      list = [];
    };

    lines.forEach((line) => {
      if (line.trim().startsWith("```")) {
        if (inCode) {
          html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
          codeLines = [];
          inCode = false;
        } else {
          flushParagraph();
          flushList();
          inCode = true;
        }
        return;
      }

      if (inCode) {
        codeLines.push(line);
        return;
      }

      if (!line.trim()) {
        flushParagraph();
        flushList();
        return;
      }

      const heading = line.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        flushParagraph();
        flushList();
        const level = heading[1].length;
        html.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
        return;
      }

      const listItem = line.match(/^\s*[-*]\s+(.+)$/);
      if (listItem) {
        flushParagraph();
        list.push(listItem[1]);
        return;
      }

      const quote = line.match(/^\s*>\s+(.+)$/);
      if (quote) {
        flushParagraph();
        flushList();
        html.push(`<blockquote>${renderInlineMarkdown(quote[1])}</blockquote>`);
        return;
      }

      flushList();
      paragraph.push(line.trim());
    });

    if (inCode) {
      html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
    }
    flushParagraph();
    flushList();
    return html.join("") || `<p class="muted-text">${escapeHtml(t("docsPreviewEmpty"))}</p>`;
  }

  function renderInlineMarkdown(value) {
    let text = escapeHtml(value);
    text = text.replace(/`([^`]+)`/g, "<code>$1</code>");
    text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    return text;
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
