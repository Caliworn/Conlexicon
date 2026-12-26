// The "Dictionary manager" page: the list of dictionaries, the form for a dictionary's name,
// language and description, and creating, switching, exporting, importing and deleting
// dictionaries. Switching and what creating, deleting or importing changes in the rest of the
// workspace stay in the shell (docs/APP_SHELL_SPEC.md 5.3).
import { formatText, t } from "../core/i18n.ts";
import type { ConfigForm } from "../core/config-form.ts";
import type { PageDescriptor } from "../core/page-registry.ts";
import type { ApiResponse, DictionaryFields, DictionaryIndexRow } from "../../lib/api-contract.mts";
import type { prepareDictionarySave } from "../workspace/config-api.ts";
import type { DictionaryChange, changeDictionary, readDictionaryIndex } from "../workspace/dictionary-api.ts";
import type { Dictionaries } from "../workspace/dictionaries.ts";
import type { ConfigBindings, FormSession } from "../workspace/config-bindings.ts";
import { isPlainRecord } from "../../lib/plain-record.mts";
import { appConfirm, refreshConfirmMessage, showToast } from "../core/dialogs.ts";
import { showApiErrorToast, writeRefused } from "../core/api.ts";

type Profile = ApiResponse<"PUT /api/dictionaries/:id/meta">;
type Created = ApiResponse<"POST /api/dictionaries">;
type Review = { status: string; dictionaries?: DictionaryIndexRow[] };
type Index = ApiResponse<"GET /api/state">;
type Refresh = { kind: DictionaryChange["kind"]; id: string; confirmed: boolean; keepDraft: boolean };
type Outcome = "refused" | "confirmed" | "unconfirmed" | "locked";
type Deletion = { result: Promise<Outcome>; leaving: boolean };
interface ManagerShell {
  controls: ConfigForm;
  manager: {
    cards: { id: string; name: string; stats: string; description: string }[];
    draft: DictionaryFields & { id: string };
    title: string;
    message: string;
  };
  bindConfigForm: ConfigBindings["bindConfigForm"];
  renderAvailability(): void;
  prepareSave: typeof prepareDictionarySave;
  readDictionaryIndex: typeof readDictionaryIndex;
  dictionaries: Dictionaries["list"];
  selectedDictionaryConfigId(): string;
  selectDictionaryConfig(id: string): void;
  dictionaryStatsText(dictionary: DictionaryIndexRow): string;
  dictionaryEntryCount(dictionary: DictionaryIndexRow | null): number | null;
  stableJson(value: unknown): string;
  changeDictionary: typeof changeDictionary;
  refreshState(signal?: AbortSignal, reconcile?: (index: Index) => void): Promise<void>;
  profileSaved: Dictionaries["profileSaved"];
  activeDictionaryId(): string;
  resetAfterActivation(): void;
  adoptCreatedDictionary(saved: Created): void;
  forgetDeletedDictionary(id: string): void;
  resetAfterImport(id: string, overwrite: boolean): void;
}

// The creation response is checked by the request builder before application.
function hasModules(saved: Profile): saved is Created {
  return "settings" in saved && "docs" in saved && "morphology" in saved && "tagRegistry" in saved;
}

export default function createManagerPage() {
  let shell: ManagerShell;
  let config: FormSession;
  let profile: { id: string } | "" = "";
  let listReview: Review | null = null;
  let changingDictionary = false;
  // A confirmed overwrite can be in flight while an old instance is still
  // open. Existing editors may finish their own writes until the response.
  // Never unlock a quick entry, profile or configuration across this boundary.
  let overwriting = false;
  // Only a failed read blocks subsequent navigation. A switch cannot
  // destroy the displayed workspace and can leave it usable on read failure.
  const lifetime = new AbortController();
  let pendingRefresh: Refresh | null = null;
  let reloading: Refresh | null = null;
  // A deletion happens before asking about the selected profile draft.
  let deletion: Deletion | null = null;

  function changingWorkspace() {
    return changingDictionary || Boolean(pendingRefresh);
  }

  // A shortcut can open quick entry after a change starts but before its
  // response replaces the dictionary. Include the workspace refresh, too.
  async function withDictionaryChange<T>(change: () => Promise<T>) {
    if (lifetime.signal.aborted || changingDictionary || config.saving || config.deciding) return;
    changingDictionary = true;
    shell.renderAvailability();
    try {
      return await change();
    } finally {
      changingDictionary = false;
      if (!lifetime.signal.aborted) shell.renderAvailability();
    }
  }

  function changeNotice(change: Refresh, active: string) {
    if (change.kind === "activate") {
      if (!change.confirmed) return t(active === change.id ? "dictionarySwitchUnconfirmed" : "dictionarySwitchFailed");
      const dictionary = shell.dictionaries().find(item => item.id === active);
      return dictionary?.id === change.id ? `${t("switchedTo")} “${dictionary.name}”` : t("dictionarySwitchUnconfirmed");
    }
    if (!change.confirmed) return t(change.kind === "import" ? "importUnconfirmed" : "deleteUnconfirmed");
    return t(change.kind === "import" ? "imported" : "dictionaryDeleted");
  }

  // A possibly committed overwrite retires the old instance before any
  // read, even if neither ID nor timestamp changes. A possibly refused
  // deletion keeps the draft until a usable index proves the row is gone.
  async function refreshAfterChange(change: Refresh) {
    reloading = change;
    try {
      await shell.refreshState(AbortSignal.timeout(30_000), index => {
        if (change.kind === "activate") {
          if (shell.activeDictionaryId() !== index.activeDictionaryId) shell.resetAfterActivation();
          shell.selectDictionaryConfig(index.activeDictionaryId);
        } else if (change.kind === "delete" && !change.confirmed && !index.dictionaries.some(row => row.id === change.id)) {
          change.keepDraft = false;
          shell.forgetDeletedDictionary(change.id);
        }
      });
      if (lifetime.signal.aborted) return false;
      pendingRefresh = null;
      showToast(changeNotice(change, shell.activeDictionaryId()));
      return !change.keepDraft;
    } catch (error) {
      if (lifetime.signal.aborted) return false;
      if (change.kind !== "activate") pendingRefresh = change;
      const key = change.kind === "activate" ? "dictionarySwitchRefreshFailed"
        : !change.confirmed ? "dictionaryChangeCheckFailed"
        : change.kind === "import" ? "importRefreshFailed" : "deleteRefreshFailed";
      showApiErrorToast(error, key);
      return false;
    } finally {
      reloading = null;
    }
  }

  async function submitChange(change: DictionaryChange): Promise<Outcome> {
    if (lifetime.signal.aborted) return "locked";
    const { kind, id } = change;
    let confirmed = true;
    overwriting = change.kind === "import" && change.mode === "overwrite";
    if (overwriting) shell.renderAvailability();
    try {
      await shell.changeDictionary(change, AbortSignal.timeout(30_000));
    } catch (error) {
      if (lifetime.signal.aborted) return "locked";
      if (writeRefused(error)) {
        const key = kind === "import" ? "importFailed" : kind === "delete" ? "dictionaryDeleteFailed" : "dictionarySwitchFailed";
        showApiErrorToast(error, key);
        return "refused";
      }
      confirmed = false;
      console.error(error);
    } finally {
      if (overwriting) {
        overwriting = false;
        if (!lifetime.signal.aborted) shell.renderAvailability();
      }
    }

    if (lifetime.signal.aborted) return "locked";
    if (change.kind === "import") shell.resetAfterImport(id, change.mode === "overwrite");
    if (kind === "delete" && confirmed) shell.forgetDeletedDictionary(id);
    const keepDraft = !confirmed && kind === "delete" && config.dirty();
    const refreshed = await refreshAfterChange({ kind, id, confirmed, keepDraft });
    return !confirmed ? "unconfirmed" : refreshed ? "confirmed" : "locked";
  }

  function init(shellApi: ManagerShell) {
    shell = shellApi;
    config = shell.bindConfigForm(shell.controls, {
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
    const review: Review = { status: "loading" };
    listReview = review;
    renderDictionaryManager();
    try {
      const index = await shell.readDictionaryIndex(AbortSignal.any([lifetime.signal, AbortSignal.timeout(30_000)]));
      review.dictionaries = index.dictionaries;
    } catch (error) {
      if (lifetime.signal.aborted) return;
      review.status = "dictionaryListLoadFailed";
      console.error("Could not check the dictionary list after creation", error);
    }
    if (!lifetime.signal.aborted && listReview === review) renderDictionaryManager();
  }

  function renderDictionaryManager() {
    const dictionaries = listReview ? listReview.dictionaries : shell.dictionaries();
    shell.manager.cards = (dictionaries || []).map(dictionary => ({
      id: dictionary.id, name: dictionary.name, description: dictionary.description,
      stats: shell.dictionaryStatsText(dictionary),
    }));
    shell.manager.message = dictionaries?.length ? "" : t(listReview && !dictionaries ? listReview.status : "noDictionary");
  }

  async function configure(id: string) {
    if (changingDictionary) return;
    if (id === shell.selectedDictionaryConfigId()) {
      if (config.dirty()) return;
    } else if (!(await config.leave())) return;
    shell.selectDictionaryConfig(id);
    fillDictionaryForm(selectedDictionaryConfig());
    renderDictionaryManager();
  }

  async function activate(id: string) {
    if (changingDictionary || !(await config.leave())) return;
    await withDictionaryChange(() => submitChange({ kind: "activate", id }));
  }

  function renderCounts() {
    refreshConfirmMessage();
    if (!listReview) renderDictionaryManager();
  }

  function fillDictionaryForm(dictionary: Profile | null) {
    listReview = null;
    // A background document receipt may replace the dictionary snapshot
    // without replacing the open profile.
    profile = dictionary ? { id: dictionary.id } : "";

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
    shell.controls.focus("#dictionaryNameInput");
  }

  function prepareDictionarySave(signal: AbortSignal, unconfirmed: boolean) {
    const snapshot = dictionaryFormSnapshot();
    if (!snapshot.name) {
      showToast(t("name"));
      shell.controls.focus("#dictionaryNameInput");
      return "invalid";
    }
    if (!unconfirmed && snapshot.id && !dictionaryFormIsDirty(snapshot)) return "unchanged";
    const { id, ...fields } = snapshot;
    return shell.prepareSave(id, fields, signal);
  }

  async function applyDictionarySave(saved: Profile, signal: AbortSignal) {
    if (shell.manager.draft.id) {
      shell.profileSaved(saved);
    } else {
      if (!hasModules(saved)) throw new Error("Missing modules after dictionary creation");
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

    const result = submitChange({ kind: "delete", id: dictionary.id });
    deletion = { result, leaving: false };
    try {
      await result;
    } finally {
      deletion = null;
    }
  }

  // Unlike an import, a deletion starts without asking about the draft. If it
  // is refused the draft is still valid, so leaving waits for the answer.
  async function confirmLeave() {
    if (deletion && config.dirty()) {
      if (deletion.leaving) return false;
      deletion.leaving = true;
      const outcome = await deletion.result;
      return outcome === "refused" ? config.leave() : outcome === "confirmed";
    }
    return changingWorkspace() || config.leave();
  }

  function exportDictionary(dictionaryId: string) {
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

  function dictionaryFromImportPayload(payload: Record<string, unknown>) {
    if (Array.isArray(payload.dictionaries)) {
      const rows: unknown[] = payload.dictionaries;
      const selected = rows.find(item => isPlainRecord(item) && item.id === payload.activeDictionaryId) ?? rows[0];
      return isPlainRecord(selected) ? selected : null;
    }
    return payload.id || payload.name || Array.isArray(payload.entries) || payload.settings
      || payload.docs || payload.corpus || payload.morphology ? payload : null;
  }

  function isValidDictionaryId(id: string) {
    return /^dict-[a-z0-9-]+$/i.test(String(id || "").trim());
  }

  async function importData(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    if (!file) {
      return;
    }
    if (changingDictionary || !(await config.leave())) {
      input.value = "";
      return;
    }
    return withDictionaryChange(async () => {
      try {
        const imported: unknown = JSON.parse(await file.text());
        if (lifetime.signal.aborted) return;
        if (!isPlainRecord(imported)) throw new Error("Invalid file");
        const dictionary = dictionaryFromImportPayload(imported);
        if (!dictionary) throw new Error("Invalid file");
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
        await submitChange({
          kind: "import", id: dictionaryId, body: imported,
          mode: overwrite ? "overwrite" : regenerateId ? "regenerate" : "create",
        });
      } catch (error) {
        showApiErrorToast(error, "importFailed");
      } finally {
        input.value = "";
      }
    });
  }

  return {
    id: "manager",
    init,
    dispose() { lifetime.abort(); config?.dispose(); },
    commands: {
      submit: () => config.submitForm(),
      configure, activate, exportDictionary, prepareNewDictionary, importData,
      remove: () => withDictionaryChange(deleteSelectedDictionary),
      changingWorkspace,
      overwriting: () => overwriting,
      isChangingDictionary: () => changingWorkspace() || config.saving,
      ensureWorkspace() {
        const action = pendingRefresh;
        return !action || withDictionaryChange(() => refreshAfterChange(action));
      },
    },
    render() {
      if (!reloading?.keepDraft) fillDictionaryForm(selectedDictionaryConfig());
      renderDictionaryManager();
    },
    onEntryDeleted: renderCounts,
    renderCounts,
    renderLocale: renderDictionaryManager,
    formIsDirty: () => changingWorkspace() || config.dirty(),
    confirmLeave,
    // The locked form still shows the values from before the import or deletion.
    hasUnsavedChangesOnExit: () => (reloading ?? pendingRefresh)?.keepDraft !== false && config.protectExit(),
    handleSaveShortcut: event => shell.controls.shortcut(event),
  } satisfies PageDescriptor;
}
