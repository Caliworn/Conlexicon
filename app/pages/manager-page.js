// The "Dictionary manager" page: the list of dictionaries, the form for a dictionary's name,
// language and description, and creating, switching, exporting, importing and deleting
// dictionaries. Switching and what creating, deleting or importing changes in the rest of the
// workspace stay in the shell (docs/APP_SHELL_SPEC.md 5.3).
import { formatText, t } from "../core/i18n.js";
import { escapeHtml, submitFormFromSaveShortcut } from "../core/dom.js";
import { appConfirm, showToast } from "../core/dialogs.js";
import { api, showApiErrorToast } from "../core/api.ts";

export default (() => {
  let shell;
  const dom = {};
  let pendingChanges = 0;

  // A shortcut can open quick entry after a change starts but before its
  // response replaces the dictionary. Include the workspace refresh, too.
  async function withDictionaryChange(change) {
    pendingChanges++;
    try {
      return await change();
    } finally {
      pendingChanges--;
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
    dom.form.addEventListener("submit", saveDictionary);
    dom.deleteButton.addEventListener("click", () => withDictionaryChange(deleteSelectedDictionary));
    dom.importInput.addEventListener("change", importData);
  }

  function selectedDictionaryConfig() {
    return shell.dictionaries().find((dictionary) => dictionary.id === shell.selectedDictionaryConfigId()) || null;
  }

  function renderDictionaryManager() {
    dom.managerList.innerHTML = "";

    if (!shell.dictionaries().length) {
      dom.managerList.append(shell.emptyState(t("noDictionary")));
      return;
    }

    shell.dictionaries().forEach((dictionary) => {
      const card = document.createElement("article");
      const isActive = dictionary.id === shell.activeDictionaryId();
      const isSelected = dictionary.id === shell.selectedDictionaryConfigId();
      card.className = `dictionary-manager-card${isSelected ? " selected" : ""}`;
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
        if (dictionary.id === shell.selectedDictionaryConfigId()) {
          // Its edited form stays as it is.
          if (dictionaryFormIsDirty()) {
            return;
          }
        } else if (!(await confirmLeaveUnsavedDictionaryForm())) {
          return;
        }
        shell.selectDictionaryConfig(dictionary.id);
        fillDictionaryForm(dictionary);
        renderDictionaryManager();
      });
      card.querySelector('[data-action="activate"]')?.addEventListener("click", async () => {
        if (!(await confirmLeaveUnsavedDictionaryForm())) {
          return;
        }
        await withDictionaryChange(() => shell.activateDictionary(dictionary.id));
      });
      card.querySelector('[data-action="export"]').addEventListener("click", () => exportDictionary(dictionary.id));
      dom.managerList.append(card);
    });
  }

  function fillDictionaryForm(dictionary) {
    const isExisting = Boolean(dictionary);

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

  function dictionaryFormIsDirty() {
    return shell.stableJson(dictionaryFormSnapshot()) !== shell.stableJson(savedDictionarySnapshot());
  }

  async function confirmLeaveUnsavedDictionaryForm() {
    if (!dictionaryFormIsDirty()) {
      return true;
    }
    return shell.confirmUnsavedChanges(t("unsavedDictionaryConfirm"), {
      save: () => saveDictionary({ preventDefault() {} }),
    });
  }

  async function prepareNewDictionary() {
    if (!(await confirmLeaveUnsavedDictionaryForm())) {
      return;
    }
    shell.selectDictionaryConfig("");
    fillDictionaryForm(null);
    renderDictionaryManager();
    dom.nameInput.focus();
  }

  function saveDictionary(event) {
    event.preventDefault();
    return withDictionaryChange(saveDictionaryForm);
  }

  async function saveDictionaryForm() {
    const dictionaryId = dom.id.value;
    const payload = {
      name: dom.nameInput.value.trim(),
      language: dom.languageInput.value.trim(),
      description: dom.descriptionInput.value.trim(),
    };

    if (!payload.name) {
      showToast(t("name"));
      return false;
    }

    if (dictionaryId && !dictionaryFormIsDirty()) {
      showToast(t("noChangesToSave"));
      return true;
    }

    try {
      if (dictionaryId) {
        const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionaryId)}/meta`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        shell.updateDictionaryMetadataInState(saved);
        shell.selectDictionaryConfig(dictionaryId);
        shell.render();
        showToast(t("dictionarySaved"));
      } else {
        const created = await api("/api/dictionaries", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        shell.adoptCreatedDictionary(created.id);
        showToast(t("dictionaryCreated"));
      }

      await shell.refreshState();
      return true;
    } catch (error) {
      showApiErrorToast(error, "dictionarySaveFailed");
      return false;
    }
  }

  async function deleteSelectedDictionary() {
    const dictionary = selectedDictionaryConfig();
    if (!dictionary) {
      return;
    }

    const confirmed = await appConfirm(`${t("deleteConfirmDictionary")} “${dictionary.name}” ${t("andItsEntries")} ${shell.dictionaryEntryCount(dictionary)} ${t("entries")}?`, { danger: true });
    if (!confirmed) {
      return;
    }

    try {
      await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}`, { method: "DELETE" });
      shell.forgetDeletedDictionary(dictionary.id);
      await shell.refreshState();
      showToast(t("dictionaryDeleted"));
    } catch (error) {
      showApiErrorToast(error, "dictionaryDeleteFailed");
    }
  }

  function exportDictionary(dictionaryId) {
    if (!dictionaryId) {
      showToast(t("createDictionaryFirstToast"));
      return;
    }
    window.location.href = `/api/export?dictionaryId=${encodeURIComponent(dictionaryId)}`;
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

  function importData(event) {
    const file = event.target.files[0];
    if (!file) {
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
        await shell.refreshState();
        showToast(t("imported"));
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
    commands: { isChangingDictionary: () => pendingChanges > 0 },
    render() {
      renderDictionaryManager();
      fillDictionaryForm(selectedDictionaryConfig());
    },
    renderLocale() {
      const configuredDictionary = selectedDictionaryConfig();
      dom.mode.textContent = configuredDictionary ? t("config") : t("new");
      if (!configuredDictionary) {
        dom.formTitle.textContent = t("newDictionary");
      }
      renderDictionaryManager();
    },
    formIsDirty: () => dictionaryFormIsDirty(),
    confirmLeave() {
      return this.formIsDirty()
        ? shell.confirmUnsavedChanges(t("unsavedDictionaryConfirm"), { save: () => saveDictionary({ preventDefault() {} }) })
        : true;
    },
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(dom.form, event),
  };
})();
