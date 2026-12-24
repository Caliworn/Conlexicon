// One descriptor per page, keyed by its state.activeView value. The shell dispatches through
// these hooks instead of testing the page ID; hooks other than `render` are optional
// (docs/APP_SHELL_SPEC.md 5.4).
import type { ExitSave } from "../../lib/exit-autosave.mts";

// The loaded dictionary as the shell holds it. Only the fields typed pages read are declared;
// the rest are typed when the dictionary data model is converted.
export interface Dictionary {
  id: string;
  updatedAt: string;
}

export interface RenderOptions {
  preserveEditorSurface?: boolean;
}

// The hooks are function-typed properties, not methods: a method's parameters are checked in
// both directions, so a hook taking a narrower argument than the shell passes would still pass.
export interface PageDescriptor {
  id: string;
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
  commands?: Record<string, (...args: never[]) => unknown>;
}

export const appPages = (() => {
  const pages = new Map<string, PageDescriptor>();
  return {
    register(page: PageDescriptor): void {
      // A second registration would silently replace the first page's hooks.
      if (pages.has(page.id)) throw new Error(`Page "${page.id}" is already registered.`);
      pages.set(page.id, page);
    },
    get(id: string): PageDescriptor | undefined {
      return pages.get(id);
    },
    all(): PageDescriptor[] {
      return [...pages.values()];
    },
  };
})();
