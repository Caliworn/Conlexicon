// Tag commands share one queue per loaded page. The view owns controls,
// drafts and focus. Dictionary methods own the saved snapshots and counts.
import { showApiErrorToast, writeRefused } from "../core/api.ts";
import { showToast } from "../core/dialogs.ts";
import { t } from "../core/i18n.ts";
import type { saveTagChange, saveTagPreference, TagPreferences } from "../workspace/tag-api.ts";
import type { TagUsage } from "../workspace/tag-usage.ts";
import type { Dictionary, PageDescriptor } from "../core/page-registry.ts";
import type { Dictionaries } from "../workspace/dictionaries.ts";
import type { DictionaryInstance } from "../workspace/entry-writes.ts";
import type { TagRegistryChange, TagRegistryRow } from "../../lib/api-contract.mts";

type Plan = (rows: readonly TagRegistryRow[]) => TagRegistryChange | null;
export interface TagActions {
  registry(change: TagRegistryChange | Plan): Promise<boolean>;
  preference<K extends keyof TagPreferences>(field: K, value: TagPreferences[K]): Promise<boolean>;
  retry(): void;
  entries(tag: string): void;
  normalize(text: string): string;
}

interface TagsShell {
  activeView(): string;
  activeDictionary(): Dictionary | null;
  activeDictionaryInstance(): DictionaryInstance | undefined;
  isDictionaryLoaded(instance: DictionaryInstance): boolean;
  dictionarySettings(dictionary: Dictionary | null): TagPreferences;
  normalize(value: string): string;
  table: {
    init(actions: TagActions): void;
    present(owner: DictionaryInstance | undefined, usage: TagUsage, settings: TagPreferences): void;
    hasDraft(): boolean;
    focusOut(): void;
    leave(): void;
    highlight(tags: string[]): void;
  };
  tagUsage(): TagUsage;
  startTagUsageCheck(dictionary: Dictionary | null): void;
  retryTagUsage(): void;
  saveTagChange: typeof saveTagChange;
  saveTagPreference: typeof saveTagPreference;
  reconcileTags: Dictionaries["reconcileTags"];
  tagsChanged: Dictionaries["tagsChanged"];
  tagPreferencesSaved: Dictionaries["tagPreferencesSaved"];
  showView(view: "tags"): Promise<unknown>;
  openTagEntries(tag: string): void;
}

export default function createTagsPage() {
  let shell: TagsShell;
  let queue: Promise<boolean> | null = null;
  let leaving = false;

  function present() {
    shell.table.present(shell.activeDictionaryInstance(), shell.tagUsage(), shell.dictionarySettings(shell.activeDictionary()));
  }

  function render(dictionary: Dictionary | null) {
    shell.startTagUsageCheck(dictionary);
    present();
  }

  function enqueue(
    save: (instance: DictionaryInstance) => Promise<Dictionary | null | undefined>,
    preference?: keyof TagPreferences,
  ) {
    const owner = shell.activeDictionaryInstance();
    const write = (queue ?? Promise.resolve()).then(async () => {
      if (!owner || !shell.isDictionaryLoaded(owner)) return false;
      let updated: Dictionary | null | undefined;
      try {
        updated = await save(owner);
      } catch (error) {
        if (shell.activeDictionaryInstance() !== owner) return false;
        if (writeRefused(error)) {
          showApiErrorToast(error, "saveFailed");
          return false;
        }
        // Never replay an uncertain write. Keep new input on top while
        // the queue obtains the authoritative rows for the next command.
        showToast(t("tagSaveUnconfirmed"));
        try {
          const fresh = await shell.reconcileTags(owner, preference);
          if (fresh && shell.activeDictionaryInstance() === owner) render(fresh);
        } catch (refreshError) {
          if (shell.activeDictionaryInstance() === owner) showApiErrorToast(refreshError, "tagRefreshFailed");
        }
        return false;
      }
      if (!updated || shell.activeDictionaryInstance() !== owner) return false;
      render(updated);
      return true;
    });
    queue = write;
    return write.finally(() => {
      if (queue === write) queue = null;
    });
  }

  function registry(intent: TagRegistryChange | Plan) {
    return enqueue(async owner => {
      // Rank moves use the previous queued write's accepted order.
      // Recovery can confirm the order before the separate usage read
      // finishes. The table may be keeping stale rows for live input.
      const current = shell.activeDictionary();
      if (!current || owner !== shell.activeDictionaryInstance()) return;
      const usage = shell.tagUsage();
      const rows = usage.status === "success" ? usage.rows : current.tagRegistry;
      const body = typeof intent === "function" ? intent(rows) : intent;
      if (!body) return;
      const saved = await shell.saveTagChange(owner.id, body);
      return shell.tagsChanged(owner, saved);
    });
  }

  function preference<K extends keyof TagPreferences>(field: K, value: TagPreferences[K]) {
    return enqueue(async owner => {
      const body: Partial<TagPreferences> = {};
      body[field] = value;
      const saved = await shell.saveTagPreference(owner.id, body);
      return shell.tagPreferencesSaved(owner, saved);
    }, field);
  }

  async function confirmLeave() {
    if (leaving) return false;
    leaving = true;
    try {
      const owner = shell.activeDictionaryInstance();
      shell.table.focusOut();
      for (;;) {
        const pending = queue;
        await pending;
        if (shell.activeDictionaryInstance() !== owner) return false;
        if (pending !== queue) continue;
        // A second field may have been edited during the wait.
        shell.table.focusOut();
        if (pending === queue) return true;
      }
    } finally {
      leaving = false;
    }
  }

  return {
    id: "tags",
    init(api: TagsShell) {
      shell = api;
      shell.table.init({
        registry, preference, normalize: shell.normalize, entries: shell.openTagEntries,
        retry() { shell.retryTagUsage(); present(); },
      });
    },
    render, confirmLeave,
    hasUnsavedChangesOnExit: () => shell.activeView() === "tags" && (queue !== null || shell.table.hasDraft()),
    renderLocale: present,
    onEntryDeleted: dictionary => shell.startTagUsageCheck(dictionary),
    onTagUsageLoaded: present,
    onOtherPageShown() { shell.table.leave(); },
    commands: {
      async open(tags: string[]) {
        const owner = shell.activeDictionaryInstance();
        await shell.showView("tags");
        if (owner && owner === shell.activeDictionaryInstance() && shell.activeView() === "tags") {
          shell.table.highlight(tags);
        }
      },
    },
  } satisfies PageDescriptor;
}
