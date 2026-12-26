// One descriptor per page, keyed by its state.activeView value. The shell dispatches through
// these hooks instead of testing the page ID; hooks other than `render` are optional
// (docs/APP_SHELL_SPEC.md 5.4).
import type { ExitSave } from "../../lib/exit-autosave.mts";

import type { DictionaryWorkspace } from "../../lib/api-contract.mts";

export type Dictionary = DictionaryWorkspace;

export const labels = {
  "editor": "entryEditor",
  "docs": "languageDocs",
  "corpus": "corpus",
  "analysis": "analysis",
  "quality": "qualityCheck",
  "ipa": "ipaConfig",
  "tags": "tagManager",
  "morphology-functions": "morphologyFunctions",
  "morphology-tables": "morphologyTables",
  "settings": "otherSettings",
  "manager": "dictionaryManager",
};
export type View = keyof typeof labels;

export interface RenderOptions {
  preserveEditorSurface?: boolean;
}

// The hooks are function-typed properties, not methods: a method's parameters are checked in
// both directions, so a hook taking a narrower argument than the shell passes would still pass.
export interface PageDescriptor {
  id: View;
  init?: (shell: never) => void;
  render: (dictionary: Dictionary | null, options: RenderOptions) => void;
  renderLocale?: (dictionary: Dictionary | null) => void;
  confirmLeave?: () => boolean | Promise<boolean>;
  handleSaveShortcut?: (event: KeyboardEvent) => boolean;
  formIsDirty?: () => boolean;
  hasUnsavedChangesOnExit?: (dictionary: Dictionary | null) => boolean;
  // Each fragment also registers the combined response with its own queue.
  exitAutosave?: (dictionary: Dictionary) => ExitSave | null;
  resumeAutosave?: (dictionary: Dictionary) => void;
  onOtherPageShown?: () => void;
  // A deletion requested in the editor finished while this page was open.
  onEntryDeleted?: (dictionary: Dictionary, entryId: string) => void;
  // The counts were read again after an unconfirmed entry write.
  renderCounts?: (dictionary: Dictionary) => void;
  onTagUsageLoaded?: () => void;
  updateLayout?: () => void;
  dispose?: () => void;
  // Commands and init arguments are specific to their page and used via
  // its factory result. The registry only dispatches the common hooks.
  commands?: object;
}

export function createPageRegistry(descriptors: readonly PageDescriptor[]) {
  const pages = new Map<View, PageDescriptor>();
  for (const page of descriptors) {
    if (pages.has(page.id)) throw new Error(`Page "${page.id}" is already registered.`);
    pages.set(page.id, page);
  }
  for (const id of Object.keys(labels) as View[]) {
    if (!pages.has(id)) throw new Error(`Missing page "${id}".`);
  }
  return {
    get(id: View) {
      const page = pages.get(id);
      if (!page) throw new Error(`Unknown page "${id}".`);
      return page;
    },
    all: () => descriptors,
    dispose() {
      for (const page of descriptors) page.dispose?.();
      pages.clear();
    },
  };
}
