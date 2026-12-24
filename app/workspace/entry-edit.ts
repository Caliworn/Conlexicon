// One manual edit, from opening a new or existing entry through its first
// successful submission or discard. Controls remain the live draft.
import { writeRefused } from "../core/api.ts";
import type { CreateSourceResponse, EntryDetail, EntryWriteResponse, SourceBinding } from "../../lib/api-contract.mts";
import type { DictionarySettings } from "../../lib/dictionary-data-model.mts";
import {
  createEntryDraft, entryEditSnapshot, entrySaveRequirements,
  type EditFields, type EntryRequirement, type NewEntryDraft,
} from "../../lib/entry-edit-model.mts";
import { ENTRY_SAVE_TIMEOUT_MS, prepareEntrySave } from "./entry-api.ts";
import type { DictionaryInstance, EntryWrites } from "./entry-writes.ts";

type Controls = { [K in keyof EditFields]: { section: K; read(): EditFields[K] } };
type Opening =
  | (Controls[keyof EditFields] & { entry: EntryDetail; draft?: never; sourceBinding?: never })
  | (Controls["full"] & { entry?: never; draft: NewEntryDraft; sourceBinding?: SourceBinding });

interface Workspace {
  dictionary: DictionaryInstance;
  writes: EntryWrites;
  activeDictionary(): DictionaryInstance | undefined;
  selectedEntryId(): string;
  settings(): Pick<DictionarySettings, "fullEditPageSwitchAction" | "partialEditPageSwitchAction"
    | "allowEmptyPronunciation" | "allowEmptyTags" | "allowEmptyDefinitions">;
}

type LeaveReason = "navigate" | "escape";
type WriteFailure = { kind: "rejected" | "unconfirmed"; error: unknown };
export type SaveResult =
  | { kind: "saved"; entry: EntryDetail }
  | { kind: "unchanged" | "invalid" | "cancelled" | "superseded" }
  | WriteFailure;

interface EntryForm {
  invalid(missing: EntryRequirement[]): void;
  lock(): void;
  unlock(): void;
  failed(result: WriteFailure): void;
  finish(saved: EntryDetail | null, navigating: boolean): void;
  discard(navigating: boolean): void;
  prompt(reason: LeaveReason): Promise<"save" | "discard" | "cancel" | false>;
  confirmRetry(): Promise<boolean>;
}

// New examples have no ID until the server stores them as corpus items.
function hasNewExamples({ definitions }: Pick<EntryDetail | NewEntryDraft, "definitions">) {
  return Boolean(definitions?.some(({ examples }) => examples?.some((example) => !example.itemId)));
}

export function openEntryEdit(workspace: Workspace, opening: Opening, form: EntryForm) {
  const { dictionary, writes } = workspace;
  const { section, read } = opening;
  // A refresh of the detail cache must not advance the version or change
  // untouched fields of a partial edit. Prefilled new drafts count as edits.
  const entry = opening.entry ? structuredClone(opening.entry) : null;
  const initial = entry ?? createEntryDraft(opening.draft);
  const baseline = entryEditSnapshot(entry ?? createEntryDraft());
  const binding = opening.sourceBinding && structuredClone(opening.sourceBinding);
  let closed = false;
  let pending: Promise<SaveResult> | null = null;
  let unconfirmed = false;
  let unconfirmedExamples = false;
  let decision: LeaveReason | "retry" | null = null;

  function current() {
    return !closed && workspace.activeDictionary() === dictionary
      && workspace.selectedEntryId() === initial.id;
  }

  function readDraft() {
    return { ...initial, ...read() };
  }

  function dirty() {
    return !closed && (Boolean(pending) || unconfirmed || entryEditSnapshot(readDraft()) !== baseline);
  }

  function unlock() {
    if (!pending) return;
    pending = null;
    form.unlock();
  }

  function close() {
    closed = true;
    unlock();
  }

  async function write(
    send: () => Promise<EntryWriteResponse | CreateSourceResponse>,
    record: ReturnType<EntryWrites["begin"]>,
    newExamples: boolean,
  ): Promise<SaveResult> {
    let saved;
    try {
      saved = await send();
      if (!saved?.entry?.id) throw new Error("Missing entry in save response");
    } catch (error) {
      const rejected = writeRefused(error);
      if (!rejected) writes.recover(dictionary, true);
      if (!current()) {
        console.error("Save failed after the entry edit ended", error);
        return { kind: "superseded" };
      }
      const result: WriteFailure = { kind: rejected ? "rejected" : "unconfirmed", error };
      // A rejected retry does not resolve an earlier lost response.
      if (!rejected) {
        unconfirmed = true;
        unconfirmedExamples ||= newExamples;
      }
      unlock();
      form.failed(result);
      return result;
    }

    await record(saved);
    if (!current()) return { kind: "superseded" };
    close();
    form.finish(saved.entry, decision === "navigate");
    return { kind: "saved", entry: saved.entry };
  }

  function save(): Promise<SaveResult> {
    const candidate = readDraft();
    const missing = entrySaveRequirements(candidate, workspace.settings(), section);
    if (missing.length) {
      form.invalid(missing);
      return Promise.resolve({ kind: "invalid" });
    }
    if (entry && !unconfirmed && entryEditSnapshot(candidate) === baseline) {
      close();
      form.finish(null, decision === "navigate");
      return Promise.resolve({ kind: "unchanged" });
    }

    const now = new Date().toISOString();
    const draft = {
      ...candidate,
      createdAt: entry?.createdAt ?? now,
      updatedAt: section === "full" || !entry ? now : entry.updatedAt,
    };
    const signal = AbortSignal.timeout(ENTRY_SAVE_TIMEOUT_MS);
    const send = binding
      ? prepareEntrySave(dictionary.id, draft, { sourceBinding: binding }, signal)
      : prepareEntrySave(dictionary.id, draft, entry ? { entryId: entry.id } : {}, signal);
    const record = writes.begin(dictionary, signal);
    // prepareEntrySave has already serialized the snapshot. Publish its
    // pending result before inert can move focus and run a blur handler.
    const result = Promise.resolve().then(() => write(send, record, hasNewExamples(candidate)));
    pending = result;
    form.lock();
    return result;
  }

  // What a retry could create a second time. Updating the other fields of an
  // existing entry can be repeated safely.
  function retryRisk() {
    if (!unconfirmed) return null;
    if (!entry) return "entry";
    return unconfirmedExamples && hasNewExamples(readDraft()) ? "examples" : null;
  }

  async function confirmRetry(): Promise<SaveResult> {
    decision = "retry";
    try {
      const confirmed = await form.confirmRetry();
      if (!current()) return { kind: "superseded" };
      return confirmed ? save() : { kind: "cancelled" };
    } finally {
      decision = null;
    }
  }

  function submit(): Promise<SaveResult> {
    if (pending) return pending;
    if (!current()) return Promise.resolve({ kind: "superseded" });
    if (decision) return Promise.resolve({ kind: "cancelled" });
    return retryRisk() ? confirmRetry() : save();
  }

  function discard() {
    close();
    // Discard only drops the local draft. The write may have reached disk.
    if (unconfirmed) writes.recover(dictionary, false);
    form.discard(decision === "navigate");
  }

  function cancel() {
    if (current() && !pending && !decision) discard();
  }

  async function leave(reason: LeaveReason = "navigate"): Promise<boolean> {
    if (!current() || decision || (pending && reason === "escape")) return false;
    decision = reason;
    try {
      // Only this destination can follow the pending write. Discard cannot
      // undo it, even when the dictionary normally discards on page switch.
      if (!pending) {
        const action = dirty() ? await decide(reason) : "discard";
        if (!current() || (action !== "save" && action !== "discard")) return false;
        if (action === "discard") {
          discard();
          return true;
        }
      }
      const result = await (pending ?? save());
      return result.kind === "saved" || result.kind === "unchanged";
    } finally {
      decision = null;
    }
  }

  async function decide(reason: LeaveReason) {
    if (reason === "escape" || unconfirmed) return form.prompt(reason);
    const settings = workspace.settings();
    const action = section === "full" ? settings.fullEditPageSwitchAction : settings.partialEditPageSwitchAction;
    return action === "prompt" ? form.prompt(reason) : action;
  }

  return {
    initial,
    baseUpdatedAt: entry?.updatedAt,
    get saving() { return Boolean(pending); },
    get unconfirmed() { return unconfirmed; },
    get retryRisk() { return retryRisk(); },
    dirty, submit, leave, cancel, close,
  } as const;
}
