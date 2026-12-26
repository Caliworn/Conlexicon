// Tag commands share one queue per loaded page. The view owns controls,
// drafts and focus. Dictionary methods own the saved snapshots and counts.
import { request, showApiErrorToast } from "../core/api.ts";
import type { Dictionary, PageDescriptor } from "../core/page-registry.ts";
import type { Dictionaries } from "../workspace/dictionaries.ts";
import type { DictionaryInstance } from "../workspace/entry-writes.ts";
import type { TagRegistryChange, TagUsageRow } from "../../lib/api-contract.mts";
import type { DictionarySettings } from "../../lib/dictionary-data-model.mts";

export type SwitchName = "entryListTagsIncludeParts" | "entryListTagFiltering"
  | "entryListRawTagDisplay" | "entryListRawPartDisplay" | "filterMenuRawTagDisplay"
  | "entryHoverCardRawTagDisplay";
export type TagPreferences = Pick<DictionarySettings, SwitchName | "tagListSeparatorStyle" | "entryListTagDisplayLimit">;

export interface TagUsage {
  status: "idle" | "loading" | "success" | "error";
  rows: TagUsageRow[];
}
type Plan = (rows: readonly TagUsageRow[]) => TagRegistryChange | null;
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
    focusOut(): void;
    leave(): void;
    highlight(tags: string[]): void;
    rows(): readonly TagUsageRow[];
  };
  tagUsage(): TagUsage;
  startTagUsageCheck(dictionary: Dictionary | null): void;
  retryTagUsage(): void;
  tagsChanged: Dictionaries["tagsChanged"];
  tagPreferencesSaved: Dictionaries["tagPreferencesSaved"];
  showView(view: string): Promise<unknown>;
  openTagEntries(tag: string): void;
}

export default function createTagsPage() {
  let shell: TagsShell;
  let queue: Promise<boolean> = Promise.resolve(true);
  let leaving = false;

  function present() {
    shell.table.present(shell.activeDictionaryInstance(), shell.tagUsage(), shell.dictionarySettings(shell.activeDictionary()));
  }

  function render(dictionary: Dictionary | null) {
    shell.startTagUsageCheck(dictionary);
    present();
  }

  function enqueue(save: (instance: DictionaryInstance) => Promise<Dictionary | null | undefined>) {
    const owner = shell.activeDictionaryInstance();
    queue = queue.then(async () => {
      if (!owner || !shell.isDictionaryLoaded(owner)) return false;
      try {
        const updated = await save(owner);
        if (!updated || shell.activeDictionaryInstance() !== owner) return false;
        render(updated);
        return true;
      } catch (error) {
        if (shell.activeDictionaryInstance() === owner) showApiErrorToast(error, "saveFailed");
        return false;
      }
    });
    return queue;
  }

  function registry(intent: TagRegistryChange | Plan) {
    return enqueue(async owner => {
      // Rank moves use the previous queued write's accepted order.
      const body = typeof intent === "function" ? intent(shell.table.rows()) : intent;
      if (!body) return;
      const saved = await request("POST /api/dictionaries/:id/tag-registry/changes", {
        params: { id: owner.id }, body,
      });
      return shell.tagsChanged(owner, saved);
    });
  }

  function preference<K extends keyof TagPreferences>(field: K, value: TagPreferences[K]) {
    return enqueue(async owner => {
      const body: Partial<TagPreferences> = {};
      body[field] = value;
      const saved = await request("PUT /api/dictionaries/:id/settings", { params: { id: owner.id }, body });
      return shell.tagPreferencesSaved(owner, saved);
    });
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
