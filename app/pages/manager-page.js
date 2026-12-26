// The "Dictionary manager" page: the list of dictionaries, the form for a dictionary's name,
// language and description, and creating, switching, exporting, importing and deleting
// dictionaries. Switching and what creating, deleting or importing changes in the rest of the
// workspace stay in the shell (docs/APP_SHELL_SPEC.md 5.3).
import { formatText, t } from "../core/i18n.ts";
import { submitFormFromSaveShortcut } from "../core/dom.ts";
import { appConfirm, refreshConfirmMessage, showToast } from "../core/dialogs.ts";
import { api, showApiErrorToast } from "../core/api.ts";

export default function createManagerPage() {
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
      form: document.querySelector("#dictionaryForm"),
      nameInput: document.querySelector("#dictionaryNameInput"),
      importInput: document.querySelector("#importInput"),
    });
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
    const dictionaries = listReview ? listReview.dictionaries : shell.dictionaries();
    shell.manager.cards = (dictionaries || []).map(dictionary => ({
      id: dictionary.id, name: dictionary.name, description: dictionary.description,
      stats: shell.dictionaryStatsText(dictionary),
    }));
    shell.manager.message = dictionaries?.length ? "" : t(dictionaries ? "noDictionary" : listReview.status);
  }

  async function configure(id) {
    if (changingDictionary) return;
    if (id === shell.selectedDictionaryConfigId()) {
      if (config.dirty()) return;
    } else if (!(await config.leave())) return;
    shell.selectDictionaryConfig(id);
    fillDictionaryForm(selectedDictionaryConfig());
    renderDictionaryManager();
  }

  async function activate(id) {
    if (changingDictionary || !(await config.leave())) return;
    await withDictionaryChange(() => shell.activateDictionary(id));
  }

  function renderCounts() {
    refreshConfirmMessage();
    if (!listReview) renderDictionaryManager();
  }

  function fillDictionaryForm(dictionary) {
    listReview = null;
    const isExisting = Boolean(dictionary);
    // A background document receipt may replace the dictionary snapshot
    // without replacing the open profile.
    profile = isExisting ? { id: dictionary.id } : "";

    shell.manager.title = dictionary?.name || "";
    Object.assign(shell.manager.draft, {
      id: dictionary?.id || "", name: dictionary?.name || "",
      language: dictionary?.language || "", description: dictionary?.description || "",
    });
  }

  function dictionaryFormSnapshot() {
    const { id, name, language, description } = shell.manager.draft;
    return { id, name: name.trim(), language: language.trim(), description: description.trim() };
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
    if (shell.manager.draft.id) {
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
      configure, activate, exportDictionary, prepareNewDictionary, importData,
      remove: () => withDictionaryChange(deleteSelectedDictionary),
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
    renderLocale: renderDictionaryManager,
    formIsDirty: () => changingWorkspace() || config.dirty(),
    confirmLeave,
    // The locked form still shows the values from before the import or deletion.
    hasUnsavedChangesOnExit: () => !awaitingReload && config.protectExit(),
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(dom.form, event),
  };
}
