// A quick entry overlay can create many entries in the same dictionary.
// Its controls stay live. Each submission takes a fresh snapshot, and a
// second command never joins the first one to consume its receipt twice.
import type { EntryDetail } from "../../lib/api-contract.mts";
import {
  entrySaveRequirements, quickEntryDraft, type EntryRequirement, type QuickEntryFields,
} from "../../lib/entry-edit-model.mts";
import { createEntryFromDraft, ENTRY_SAVE_TIMEOUT_MS } from "./entry-api.ts";
import type { DictionaryInstance, EntryWrites } from "./entry-writes.ts";

interface Workspace {
  dictionary: DictionaryInstance;
  writes: EntryWrites;
  activeDictionary(): DictionaryInstance | undefined;
  settings(): Parameters<typeof entrySaveRequirements>[1];
}

type Creation =
  | { kind: "saved"; entry: EntryDetail }
  | { kind: "rejected" | "unconfirmed"; error: unknown }
  | { kind: "superseded" };

type Submission =
  | { kind: "blocked" }
  | { kind: "confirm" }
  | { kind: "invalid"; missing: EntryRequirement[] }
  | { kind: "started"; result: Promise<Creation> };

export function openQuickEntrySession(workspace: Workspace, read: () => QuickEntryFields) {
  const { dictionary, writes } = workspace;
  const active = () => workspace.activeDictionary() === dictionary;
  const draft = () => quickEntryDraft(read());
  let saving = false;
  let unconfirmed = false;

  async function create(candidate: ReturnType<typeof quickEntryDraft>): Promise<Creation> {
    const now = new Date().toISOString();
    const signal = AbortSignal.timeout(ENTRY_SAVE_TIMEOUT_MS);
    const record = writes.begin(dictionary, signal);
    let saved;
    try {
      saved = await createEntryFromDraft(dictionary.id, { ...candidate, createdAt: now, updatedAt: now }, signal);
      if (!saved?.entry?.id) throw new Error("Missing entry in quick entry response");
    } catch (error) {
      // A refused retry does not settle a previous ambiguous creation.
      const refused = error instanceof Error && "status" in error && typeof error.status === "number"
        && error.status >= 400 && error.status < 500;
      if (!refused) {
        unconfirmed = true;
        writes.invalidate(dictionary, true);
      }
      if (!active()) {
        console.error("Quick entry failed after switching dictionaries", error);
        return { kind: "superseded" };
      }
      return { kind: refused ? "rejected" : "unconfirmed", error };
    }

    await record(saved);
    unconfirmed = false;
    return active() ? { kind: "saved", entry: saved.entry } : { kind: "superseded" };
  }

  // Decide before returning so the component can mark the submitted
  // controls in the same turn, only when a request was actually started.
  function submit(confirmed = false): Submission {
    if (saving || !active()) return { kind: "blocked" };
    const candidate = draft();
    const missing = entrySaveRequirements(candidate, workspace.settings());
    if (missing.length) return { kind: "invalid", missing };
    if (unconfirmed && !confirmed) return { kind: "confirm" };

    saving = true;
    const result = create(candidate).finally(() => { saving = false; });
    return { kind: "started", result };
  }

  return {
    dictionary, draft, submit,
    get active() { return active(); },
    get saving() { return saving; },
    get unconfirmed() { return unconfirmed; },
  };
}
