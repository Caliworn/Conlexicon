// The "Dictionary manager" page: the list of dictionaries, the form for a dictionary's name,
// language and description, and creating, switching, exporting, importing and deleting
// dictionaries. Switching and what creating, deleting or importing changes in the rest of the
// workspace stay in the shell (docs/APP_SHELL_SPEC.md 5.3).
import { formatText, t } from "../core/i18n.js";
import { escapeHtml, submitFormFromSaveShortcut } from "../core/dom.js";
import { appConfirm, refreshConfirmMessage, showToast } from "../core/dialogs.js";
import { api, showApiErrorToast } from "../core/api.ts";

export default (() => {
  let shell;
  const dom = {};
  let config;
  let profile = "";
  let listReview = null;
  let changingDictionary = false;
  let pendingRefresh = "";
  // From a confirmed import or deletion until the workspace has reloaded.
  let awaitingReload = false;
  // The deletion request, until the server confirms or refuses it.
  let deletion = null;

  function changingWorkspace() {
    return changingDictionary || Boolean(pendingRefresh);
  }

  // A shortcut can open quick entry after a change starts but before its
  // response replaces the dictionary. Include the workspace refresh, too.
  async function withDictionaryChange(change) {
    if (changingDictionary || config.saving || config.deciding) return;
    changingDictionary = true;
    shell.renderAvailability();
    try {
      return await change();
    } finally {
      changingDictionary = false;
      shell.renderAvailability();
    }
  }

  // An import can replace a dictionary without changing its ID. Until a
  // fresh read succeeds, even a correctly addressed write may undo it.
  async function refreshAfterChange(action) {
    awaitingReload = true;
    try {
      await shell.refreshState();
      pendingRefresh = "";
      awaitingReload = false;
      showToast(t(action === "import" ? "imported" : "dictionaryDeleted"));
      return true;
    } catch (error) {
      pendingRefresh = action;
      showApiErrorToast(error, action === "import" ? "importRefreshFailed" : "deleteRefreshFailed");
      return false;
    }
  }

  function init(shellApi) {
    shell = shellApi;
    Object.assign(dom, {
      managerList: document.querySelector("#dictionaryManagerList"),
      form: document.querySelector("#dictionaryForm"),
      id: document.querySelector("#dictionaryId"),
      mode: document.querySelector("#dictionaryMode"),
      formTitle: document.querySelector("#dictionaryFormTitle"),
      nameInput: document.querySelector("#dictionaryNameInput"),
      languageInput: document.querySelector("#dictionaryLanguageInput"),
      descriptionInput: document.querySelector("#dictionaryDescriptionInput"),
      deleteButton: document.querySelector("#deleteDictionaryButton"),
      addButton: document.querySelector("#addDictionaryButton"),
      importInput: document.querySelector("#importInput"),
    });
    dom.addButton.addEventListener("click", prepareNewDictionary);
    config = shell.bindConfigForm(dom.form, {
      target: () => profile,
      dirty: dictionaryFormIsDirty,
      prepare: prepareDictionarySave,
      apply: applyDictionarySave,
      promptKey: "unsavedDictionaryConfirm",
      confirmRetry: () => appConfirm(t("dictionaryCreationUnconfirmed"), { confirmText: t("createDictionaryAgain") }),
      reviewCreation,
      recover: shell.refreshState,
    });
    dom.deleteButton.addEventListener("click", () => withDictionaryChange(deleteSelectedDictionary));
    dom.importInput.addEventListener("change", importData);
  }

  function selectedDictionaryConfig() {
    return shell.dictionaries().find((dictionary) => dictionary.id === shell.selectedDictionaryConfigId()) || null;
  }

  // Show the latest list for comparison without changing the open form or
  // inferring a new ID from a name. Save or discard refreshes the workspace.
  async function reviewCreation() {
    const review = { status: "loading" };
    listReview = review;
    renderDictionaryManager();
    try {
      const index = await shell.readDictionaryIndex(AbortSignal.timeout(30_000));
      if (!Array.isArray(index?.dictionaries)) throw new Error("Missing dictionary list");
      review.dictionaries = index.dictionaries;
    } catch (error) {
      review.status = "dictionaryListLoadFailed";
      console.error("Could not check the dictionary list after creation", error);
    }
    if (listReview === review) renderDictionaryManager();
  }

  function renderDictionaryManager() {
    dom.managerList.innerHTML = "";

    if (listReview && !listReview.dictionaries) {
      dom.managerList.append(shell.emptyState(t(listReview.status)));
      return;
    }
    const dictionaries = listReview ? listReview.dictionaries : shell.dictionaries();
    if (!dictionaries.length) {
      dom.managerList.append(shell.emptyState(t("noDictionary")));
      return;
    }

    dictionaries.forEach((dictionary) => {
      const card = document.createElement("article");
      const isActive = dictionary.id === shell.activeDictionaryId();
      const isSelected = dictionary.id === shell.selectedDictionaryConfigId();
      card.className = `dictionary-manager-card${isSelected ? " selected" : ""}`;
      card.dataset.dictionaryId = dictionary.id;
      card.innerHTML = `
        <div>
          <strong>${escapeHtml(dictionary.name)}</strong>
          <small>${escapeHtml(shell.dictionaryStatsText(dictionary))}</small>
        </div>
        <p>${escapeHtml(dictionary.description || t("noDescription"))}</p>
        <div class="card-actions">
          <button class="secondary-button" type="button" data-control-tone="neutral" data-action="config">${escapeHtml(t("config"))}</button>
          <button class="secondary-button" type="button" data-control-tone="neutral" data-action="export">${escapeHtml(t("exportJson"))}</button>
          ${isActive
            ? `<button class="primary-button current-dictionary-button" data-control-tone="accent" data-control-emphasis="solid" type="button" aria-current="true" disabled>${escapeHtml(t("current"))}</button>`
            : `<button class="secondary-button" type="button" data-control-tone="neutral" data-action="activate">${escapeHtml(t("setCurrent"))}</button>`}
        </div>
      `;
      card.querySelector('[data-action="config"]').addEventListener("click", async () => {
        if (changingDictionary) return;
        if (dictionary.id === shell.selectedDictionaryConfigId()) {
          if (config.dirty()) return;
        } else if (!(await config.leave())) {
          return;
        }
        shell.selectDictionaryConfig(dictionary.id);
        fillDictionaryForm(selectedDictionaryConfig());
        renderDictionaryManager();
      });
      card.querySelector('[data-action="activate"]')?.addEventListener("click", async () => {
        if (changingDictionary || !(await config.leave())) {
          return;
        }
        await withDictionaryChange(() => shell.activateDictionary(dictionary.id));
      });
      card.querySelector('[data-action="export"]').addEventListener("click", () => exportDictionary(dictionary.id));
      dom.managerList.append(card);
    });
  }

  function renderCounts(dictionary) {
    // The deletion prompt can already be open.
    refreshConfirmMessage();
    // The separate list for reviewing a missing creation receipt is a
    // snapshot. Do not mix it with the local index or refill the form.
    if (listReview) return;
    const card = dom.managerList.querySelector(`[data-dictionary-id="${CSS.escape(dictionary.id)}"] small`);
    if (card) card.textContent = shell.dictionaryStatsText(dictionary);
  }

  function fillDictionaryForm(dictionary) {
    listReview = null;
    const isExisting = Boolean(dictionary);
    // A background document receipt may replace the dictionary snapshot
    // without replacing the open profile.
    profile = isExisting ? { id: dictionary.id } : "";

    dom.mode.textContent = isExisting ? t("config") : t("new");
    dom.formTitle.textContent = isExisting ? dictionary.name : t("newDictionary");
    dom.id.value = dictionary?.id || "";
    dom.nameInput.value = dictionary?.name || "";
    dom.languageInput.value = dictionary?.language || "";
    dom.descriptionInput.value = dictionary?.description || "";
    dom.deleteButton.hidden = !isExisting;
  }

  function dictionaryFormSnapshot() {
    return {
      id: dom.id.value,
      name: dom.nameInput.value.trim(),
      language: dom.languageInput.value.trim(),
      description: dom.descriptionInput.value.trim(),
    };
  }

  function savedDictionarySnapshot(dictionary = selectedDictionaryConfig()) {
    return {
      id: dictionary?.id || "",
      name: dictionary?.name || "",
      language: dictionary?.language || "",
      description: dictionary?.description || "",
    };
  }

  function dictionaryFormIsDirty(snapshot = dictionaryFormSnapshot()) {
    return shell.stableJson(snapshot) !== shell.stableJson(savedDictionarySnapshot());
  }

  async function prepareNewDictionary() {
    if (changingDictionary || !(await config.leave())) {
      return;
    }
    shell.selectDictionaryConfig("");
    fillDictionaryForm(null);
    renderDictionaryManager();
    dom.nameInput.focus();
  }

  function prepareDictionarySave(signal, unconfirmed) {
    const snapshot = dictionaryFormSnapshot();
    if (!snapshot.name) {
      showToast(t("name"));
      dom.nameInput.focus();
      return "invalid";
    }
    if (!unconfirmed && snapshot.id && !dictionaryFormIsDirty(snapshot)) return "unchanged";
    const { id, ...fields } = snapshot;
    return shell.prepareSave(id, fields, signal);
  }

  async function applyDictionarySave(saved, signal) {
    if (dom.id.value) {
      shell.profileSaved(saved);
    } else {
      shell.adoptCreatedDictionary(saved);
    }
    // A confirmed ID belongs to this form even if reloading the list fails.
    fillDictionaryForm(saved);
    renderDictionaryManager();
    await shell.refreshState(signal);
  }

  async function deleteSelectedDictionary() {
    const dictionary = selectedDictionaryConfig();
    if (!dictionary) {
      return;
    }

    const confirmed = await appConfirm(() => (
      `${t("deleteConfirmDictionary")} “${dictionary.name}” ${t("andItsEntries")} ${shell.dictionaryEntryCount(selectedDictionaryConfig())} ${t("entries")}?`
    ), { danger: true });
    if (!confirmed) {
      return;
    }

    try {
      const request = api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}`, { method: "DELETE" });
      deletion = { confirmed: request.then(() => true, () => false), leaving: false };
      try {
        await request;
      } finally {
        deletion = null;
      }
      shell.forgetDeletedDictionary(dictionary.id);
      await refreshAfterChange("delete");
    } catch (error) {
      showApiErrorToast(error, "dictionaryDeleteFailed");
    }
  }

  // Unlike an import, a deletion starts without asking about the draft. If it
  // is refused the draft is still valid, so leaving waits for the answer.
  async function confirmLeave() {
    if (deletion && config.dirty()) {
      if (deletion.leaving) return false;
      deletion.leaving = true;
      if (!(await deletion.confirmed)) return config.leave();
    }
    return changingWorkspace() || config.leave();
  }

  function exportDictionary(dictionaryId) {
    if (!dictionaryId) {
      showToast(t("createDictionaryFirstToast"));
      return;
    }
    // Navigating to the file would fire beforeunload and ask about an unsaved form.
    const link = document.createElement("a");
    link.href = `/api/export?dictionaryId=${encodeURIComponent(dictionaryId)}`;
    link.download = "";
    link.click();
  }

  function isDictionaryImportPayload(payload) {
    if (Array.isArray(payload?.dictionaries)) {
      return payload.dictionaries.length > 0;
    }
    return Boolean(
      payload
      && typeof payload === "object"
      && !Array.isArray(payload)
      && (payload.id || payload.name || Array.isArray(payload.entries) || payload.settings || payload.docs || payload.corpus || payload.morphology)
    );
  }

  function dictionaryFromImportPayload(payload) {
    if (Array.isArray(payload?.dictionaries)) {
      return payload.dictionaries.find((item) => item?.id === payload.activeDictionaryId) || payload.dictionaries[0] || null;
    }
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  }

  function isValidDictionaryId(id) {
    return /^dict-[a-z0-9-]+$/i.test(String(id || "").trim());
  }

  async function importData(event) {
    const file = event.target.files[0];
    if (!file) {
      return;
    }
    if (changingDictionary || !(await config.leave())) {
      dom.importInput.value = "";
      return;
    }
    return withDictionaryChange(async () => {
      try {
        const imported = JSON.parse(await file.text());
        if (!isDictionaryImportPayload(imported)) {
          throw new Error("Invalid file");
        }
        const dictionary = dictionaryFromImportPayload(imported);
        const dictionaryId = String(dictionary.id || "").trim();
        let regenerateId = false;
        if (dictionaryId && !isValidDictionaryId(dictionaryId)) {
          regenerateId = await appConfirm(formatText("importInvalidIdMessage", {
            id: dictionaryId,
          }), {
            title: t("importInvalidIdTitle"),
            confirmText: t("importAndRegenerateId"),
            cancelText: t("cancel"),
          });
          if (!regenerateId) {
            return;
          }
        }
        const existing = !regenerateId ? shell.dictionaries().find((item) => item.id === dictionaryId) : null;
        let overwrite = false;
        if (existing) {
          overwrite = await appConfirm(formatText("importOverwriteMessage", {
            id: dictionaryId,
            name: dictionary.name || t("unnamedDictionary"),
          }), {
            title: t("importOverwriteTitle"),
            confirmText: t("importAndOverwrite"),
            cancelText: t("cancel"),
            danger: true,
          });
          if (!overwrite) {
            return;
          }
        }
        const query = new URLSearchParams();
        if (overwrite) {
          query.set("overwrite", "true");
        }
        if (regenerateId) {
          query.set("regenerateId", "true");
        }
        const importUrl = `/api/import${query.toString() ? `?${query}` : ""}`;
        await api(importUrl, {
          method: "POST",
          body: JSON.stringify(imported),
        });
        shell.resetAfterImport(dictionaryId, overwrite);
        await refreshAfterChange("import");
      } catch (error) {
        showApiErrorToast(error, "importFailed");
      } finally {
        dom.importInput.value = "";
      }
    });
  }

  return {
    id: "manager",
    init,
    commands: {
      changingWorkspace,
      isChangingDictionary: () => changingWorkspace() || config.saving,
      ensureWorkspace: () => !pendingRefresh || withDictionaryChange(() => refreshAfterChange(pendingRefresh)),
    },
    render() {
      fillDictionaryForm(selectedDictionaryConfig());
      renderDictionaryManager();
    },
    onEntryDeleted: renderCounts,
    renderCounts,
    renderLocale() {
      const configuredDictionary = selectedDictionaryConfig();
      dom.mode.textContent = configuredDictionary ? t("config") : t("new");
      if (!configuredDictionary) {
        dom.formTitle.textContent = t("newDictionary");
      }
      renderDictionaryManager();
    },
    formIsDirty: () => changingWorkspace() || config.dirty(),
    confirmLeave,
    // The locked form still shows the values from before the import or deletion.
    hasUnsavedChangesOnExit: () => !awaitingReload && config.protectExit(),
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(dom.form, event),
  };
})();
