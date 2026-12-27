// Own the document draft and its pending transfers. The native textarea
// and preview measurements live in the mounted Vue view.
import { t } from "../core/i18n.ts";
import type { Dictionary, PageDescriptor } from "../core/page-registry.ts";
import type { DictionaryInstance } from "../workspace/entry-writes.ts";
import type { Dictionaries } from "../workspace/dictionaries.ts";
import type { createDraftSaves } from "../workspace/draft-saves.ts";
import type { DocsSaveResponse } from "../../lib/api-contract.mts";
import { showToast } from "../core/dialogs.ts";
import { showApiErrorToast } from "../core/api.ts";

type Open = ReturnType<typeof createDraftSaves>["docs"];
interface Draft {
  instance: DictionaryInstance;
  dictionaryId: string;
  saved: string;
  queue: ReturnType<Open>;
}

interface DocsShell {
  layout: {
    display: { auto: boolean };
    show(owner: DictionaryInstance | undefined, localeChanged: boolean): void;
    replace(text: string): void;
    read(): string;
    composing(): boolean;
    hidden(): boolean;
    restorePaneScroll(): void;
  };
  activeDictionaryInstance(): DictionaryInstance | undefined;
  isDictionaryLoaded: Dictionaries["loaded"];
  openDocsQueue: Open;
  readSavedDocs(id: string): Promise<DocsSaveResponse>;
  dictionarySettings(dictionary?: Dictionary | null): Dictionary["settings"];
  moduleSaved: Dictionaries["moduleSaved"];
  reportDraftFailure(queue: Draft["queue"], key: string): void;
  confirmUnsavedChanges(message: string, actions: {
    save(): Promise<boolean> | false;
    discard(): boolean | Promise<boolean>;
  }): Promise<boolean>;
}

export default function createDocsPage() {
  let shell: DocsShell;
  let docsDraftState: Draft | null = null;
  let leaving = false;
  // A manual PUT can outlive a discard and even a dictionary switch. Keep
  // only the submitted version until its reply or a reopen of that instance.
  const detachedDocs = new Map<DictionaryInstance, { draft: Draft; snapshot: string }>();

  function renderLanguageDocs(dictionary: Dictionary | null, localeChanged = false) {
    openDocsDraft(dictionary);
    shell.layout.display.auto = shell.dictionarySettings(dictionary).docsAutoSave && !docsDraftState?.queue.failure;
    shell.layout.show(shell.activeDictionaryInstance(), localeChanged);
  }

  // ---- Drafts and saving ----

  // Read committed text directly from the textarea, even before an input
  // event. Its active IME candidate remains local to the editor.
  function openDocsDraft(dictionary: Dictionary | null) {
    const instance = shell.activeDictionaryInstance();
    if (docsDraftState && docsDraftState.instance === instance) return;
    discardDocsDraft();
    const detached = instance && detachedDocs.get(instance);
    const markdown = detached?.snapshot ?? dictionary?.docs?.markdown ?? "";
    shell.layout.replace(markdown);
    if (!dictionary || !instance) return;
    if (detached) {
      detachedDocs.delete(instance);
      docsDraftState = detached.draft;
      if (docsDraftState.queue.failure) shell.reportDraftFailure(docsDraftState.queue, "draftSaveUnconfirmed");
      return;
    }

    const queue = shell.openDocsQueue(dictionary.id, {
      current: () => (docsDraftState === draft && shell.activeDictionaryInstance() === instance)
        || detachedDocs.get(instance)?.draft === draft,
      automatic: () => shell.dictionarySettings().docsAutoSave,
      read: () => shell.layout.read(),
      composing: () => docsDraftState === draft && shell.layout.composing(),
      saved: () => draft.saved,
      apply(result) {
        draft.saved = result.docs.markdown;
        shell.moduleSaved(instance, result);
        detachedDocs.delete(instance);
      },
      failureChanged(problem) {
        if (detachedDocs.has(instance)) {
          if (problem?.kind === "unconfirmed" && shell.isDictionaryLoaded(instance)) void discardUnconfirmedDocs(draft);
          else detachedDocs.delete(instance);
          return;
        }
        shell.layout.display.auto = !problem && shell.dictionarySettings().docsAutoSave;
        if (problem) shell.reportDraftFailure(draft.queue, "draftSaveUnconfirmed");
      },
    });
    const draft: Draft = { instance, dictionaryId: dictionary.id, saved: shell.layout.read(), queue };
    docsDraftState = draft;
  }

  async function saveLanguageDocs() {
    const draft = docsDraftState;
    if (!draft) {
      showToast(t("createDictionaryFirstToast"));
      return false;
    }
    const changed = draft.queue.dirty();
    const saved = await draft.queue.save();
    if (saved && docsDraftState === draft && !draft.queue.dirty()) {
      showToast(t(changed ? "docsSaved" : "noChangesToSave"));
    }
    return saved;
  }

  function discardDocsDraft() {
    docsDraftState?.queue.cancelTimer();
    docsDraftState = null;
  }

  function discardLocalEdits(draft: Draft) {
    if (docsDraftState !== draft) return false;
    if (draft.queue.failure?.kind === "unconfirmed") return discardUnconfirmedDocs(draft);
    const snapshot = draft.queue.discard();
    if (snapshot !== undefined) detachedDocs.set(draft.instance, { draft, snapshot });
    docsDraftState = null;
    return true;
  }

  async function discardUnconfirmedDocs(draft: Draft) {
    // Discarding drops only local edits. If the last write reached the
    // server we must not show the old cached Markdown on return.
    const detached = detachedDocs.get(draft.instance);
    const local = detached ? null : shell.layout.read();
    let result;
    try {
      result = await shell.readSavedDocs(draft.dictionaryId);
    } catch (error) {
      showApiErrorToast(error, "docsLoadFailed");
      return false;
    }
    if (detached) {
      // Reopening, importing or deleting the dictionary retires this read.
      if (detachedDocs.get(draft.instance) !== detached) return false;
      detachedDocs.delete(draft.instance);
    } else {
      if (docsDraftState !== draft || draft.instance !== shell.activeDictionaryInstance()
        || draft.queue.pending || !draft.queue.failure || shell.layout.read() !== local) return false;
      discardDocsDraft();
    }
    return Boolean(shell.moduleSaved(draft.instance, result));
  }

  function forgetDraft(dictionaryId: string) {
    for (const instance of detachedDocs.keys()) {
      if (instance.id === dictionaryId) detachedDocs.delete(instance);
    }
    if (docsDraftState?.dictionaryId === dictionaryId) {
      discardDocsDraft();
    }
  }

  return {
    id: "docs",
    init(api: DocsShell) { shell = api; },
    render: dictionary => renderLanguageDocs(dictionary),
    renderLocale: dictionary => renderLanguageDocs(dictionary, true),
    async confirmLeave() {
      if (leaving || shell.layout.composing()) return false;
      const draft = docsDraftState;
      if (!draft || !draft.queue.dirty()) return true;
      const { queue } = draft;
      leaving = true;
      try {
        if (queue.autoSaveEnabled()) {
          const saved = await queue.save();
          return saved && docsDraftState === draft && !queue.dirty();
        }
        const unconfirmed = queue.failure?.kind === "unconfirmed";
        return await shell.confirmUnsavedChanges(t(unconfirmed ? "draftSaveUnconfirmed" : "unsavedDocsConfirm"), {
          save: () => docsDraftState === draft && queue.save(),
          discard: () => discardLocalEdits(draft),
        });
      } finally {
        leaving = false;
      }
    },
    dispose() {
      discardDocsDraft();
      detachedDocs.clear();
    },
    handleSaveShortcut(event) {
      if (shell.layout.hidden()) {
        return false;
      }
      event.preventDefault();
      saveLanguageDocs().catch((error) => console.error(error));
      return true;
    },
    hasUnsavedChangesOnExit: () => detachedDocs.size > 0 || (docsDraftState?.queue.protectExit() ?? false),
    exitAutosave: () => docsDraftState?.queue.exit() ?? null,
    resumeAutosave: () => docsDraftState?.queue.resume(),
    commands: {
      edit() { docsDraftState?.queue.edited(); },
      save: saveLanguageDocs,
      restorePaneScroll: () => shell.layout.restorePaneScroll(),
      cancelScheduledSave: () => docsDraftState?.queue.cancelTimer(),
      forgetDraft,
    },
  } satisfies PageDescriptor;
}
