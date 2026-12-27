// Language docs and the selected corpus item keep editing during a write.
// A queue belongs to one draft. Its page owns both the controls and the
// last confirmed fields (including any group rename).
import { identifies, validCorpusItem } from "./receipts.ts";
import { writeRefused } from "../core/api.ts";
import type {
  AutosaveResponse, CorpusSaveResponse, CorpusText, DocsSaveResponse,
} from "../../lib/api-contract.mts";
import {
  createSaveTransport, type AutosaveFragment, type ExitCapabilities, type ExitSave, type Transfer,
} from "../../lib/exit-autosave.mts";
import { prepareAutosave, prepareCorpusSave, prepareDocsSave } from "./autosave-api.ts";

type Failure =
  | { kind: "unconfirmed"; error?: unknown }
  | { kind: "rejected"; error: unknown; edited?: boolean };

interface Draft<T, Receipt> {
  current(): boolean;
  automatic(): boolean;
  // read() exposes committed text only. Until the input method commits or
  // cancels, even a successful receipt cannot authorize leaving the draft.
  composing(): boolean;
  read(): T;
  saved(): T;
  apply(receipt: Receipt): void;
  failureChanged(problem: Failure | null): void;
}

interface CorpusDraft extends Draft<CorpusText, CorpusSaveResponse> {
  itemId(): string;
  anchorItemId: string;
  structurePending(): boolean;
}

interface Writer<T, Receipt> {
  same(a: T, b: T): boolean;
  blocked(): boolean;
  send(value: T): Transfer<Receipt>;
  fragment(value: T): AutosaveFragment | null;
  fromExit(receipt: AutosaveResponse): Receipt | undefined;
  matches(receipt: Receipt, value: T): boolean;
}

function createQueue<T, Receipt>(draft: Draft<T, Receipt>, writer: Writer<T, Receipt>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { snapshot: T; keepalive: boolean; done: Promise<boolean> } | null = null;
  let followPending = false;
  let failure: Failure | null = null;

  function cancelTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function changed(value: T) {
    // An unacknowledged B may have replaced A even when the editor says A.
    return failure?.kind === "unconfirmed" || !writer.same(value, draft.saved());
  }

  function dirty() {
    return draft.current() && (pending !== null || draft.composing() || changed(draft.read()));
  }

  function protectExit() {
    if (!draft.current()) return false;
    if (draft.composing()) return true;
    const value = draft.read();
    if (!pending) return changed(value);
    return failure?.kind === "unconfirmed" || !pending.keepalive || !writer.same(value, pending.snapshot);
  }

  function clearFailure() {
    if (!failure) return;
    failure = null;
    reviewing = false;
    draft.failureChanged(null);
  }

  function fail(problem: Failure) {
    pending = null;
    if (!draft.current()) return false;
    // A refusal of a retry cannot disprove the earlier unconfirmed write.
    failure = failure?.kind === "unconfirmed" ? { kind: "unconfirmed", error: problem.error } : problem;
    draft.failureChanged(failure);
    if (failure.kind === "rejected" && draft.current() && !changed(draft.read())) clearFailure();
    return false;
  }

  function start<R>(
    snapshot: T, transfer: Transfer<R>, receipt: (response: R) => Receipt | undefined, combined = false,
  ): Promise<boolean> {
    cancelTimer();
    if (transfer.kind === "beacon") return Promise.resolve(fail({ kind: "unconfirmed" }));
    if (transfer.kind === "refused") return Promise.resolve(fail({ kind: "rejected", error: transfer.error }));

    async function settle(response: Promise<R>): Promise<boolean> {
      let saved;
      try {
        saved = receipt(await response);
        if (!saved || !writer.matches(saved, snapshot)) throw new Error("Missing or mismatched save receipt");
      } catch (error) {
        // A combined error may follow the commit of its first fragment.
        // Even a single save can fail when reading the row after COMMIT.
        const refused = !combined && writeRefused(error);
        return fail({ kind: refused ? "rejected" : "unconfirmed", error });
      }
      pending = null;
      if (!draft.current()) return false;
      clearFailure();
      draft.apply(saved);
      // Read once more after adopting the server's ID and confirmed value.
      // Intermediate edits, including a return to the submitted text, need
      // no separate request.
      return followPending ? save() : true;
    }

    const done = settle(transfer.response);
    followPending = true;
    pending = { snapshot, keepalive: transfer.keepalive, done };
    return done;
  }

  function save(force = false): Promise<boolean> {
    cancelTimer();
    if (pending) {
      followPending = true;
      return pending.done;
    }
    if (!draft.current() || writer.blocked() || (force && draft.composing())) return Promise.resolve(false);
    const value = draft.read();
    if (!force && !changed(value)) return Promise.resolve(!draft.composing());
    return start(value, writer.send(value), (result) => result);
  }

  function autoSaveEnabled() {
    return draft.automatic() && (pending !== null || !failure || (failure.kind === "rejected" && failure.edited === true));
  }

  // An unverified structural write (notably a group rename) can make a
  // subsequent PUT stale. Do not send it automatically on hide or resume.
  let reviewing = false;
  function requireReview(error: unknown) {
    if (pending) throw new Error("Cannot replace a pending save with a structural error");
    cancelTimer();
    reviewing = reviewing || failure?.kind !== "unconfirmed";
    fail({ kind: "unconfirmed", error });
  }

  function reviewed() {
    if (reviewing && !pending) clearFailure();
    reviewing = false;
  }

  function canStartAutoSave() {
    return draft.current() && autoSaveEnabled() && !writer.blocked() && !pending;
  }

  // Discard can end a manual edit while its request is still in flight.
  // Reopening may join that request, but typing alone must not extend it.
  function discard() {
    cancelTimer();
    followPending = false;
    reviewing = false;
    failure = null;
    return pending?.snapshot;
  }

  function edited() {
    // Keep the retry button until confirmation or undo. New edits may
    // restart the timer after a refusal but never after a lost receipt.
    if (failure?.kind === "rejected") {
      if (changed(draft.read())) failure.edited = true;
      else clearFailure();
    }
    if (pending && draft.automatic()) followPending = true;
    schedule();
  }

  function schedule() {
    cancelTimer();
    if (canStartAutoSave() && changed(draft.read())) {
      timer = setTimeout(() => {
        if (canStartAutoSave()) void save();
      }, 700);
    }
  }

  function resume() {
    // A pending request already follows up with the live text on success.
    if (canStartAutoSave()) void save();
  }

  function exit(): ExitSave | null {
    if (!canStartAutoSave()) return null;
    const snapshot = draft.read();
    if (!changed(snapshot)) return null;
    cancelTimer();
    const fragment = writer.fragment(snapshot);
    if (!fragment) {
      // Only a first creation has no fragment. It needs its own response.
      void save();
      return null;
    }
    return {
      fragment,
      accept(transfer, combined) {
        if (!transfer) void save();
        else void start(snapshot, transfer, writer.fromExit, combined);
      },
    };
  }

  return {
    dirty, protectExit, exit, resume, requireReview, reviewed, autoSaveEnabled, schedule, edited, cancelTimer, save, discard,
    get pending() { return pending?.done; },
    get failure() { return failure; },
  };
}

function sameCorpusText(a: CorpusText, b: CorpusText) {
  return a.name.trim() === b.name.trim() && a.group.trim() === b.group.trim() && a.content === b.content;
}

export function createDraftSaves(capabilities: ExitCapabilities) {
  const transport = createSaveTransport(capabilities);

  function docs(id: string, draft: Draft<string, DocsSaveResponse>) {
    return createQueue(draft, {
      same: (a, b) => a === b,
      blocked: () => false,
      send: (markdown) => transport.ordinary(prepareDocsSave(id, { markdown })),
      fragment: (markdown) => ({ docs: { markdown } }),
      fromExit: (result) => result.docs && { id: result.id, updatedAt: result.updatedAt, docs: result.docs },
      matches: (result, value) => identifies(result, id) && result.docs?.markdown === value,
    });
  }

  function corpus(id: string, draft: CorpusDraft) {
    return createQueue(draft, {
      same: sameCorpusText,
      blocked: draft.structurePending,
      send: (value) => {
        const itemId = draft.itemId();
        const request = prepareCorpusSave(id, itemId, value, draft.anchorItemId);
        return transport.ordinary(request, !itemId && draft.automatic());
      },
      fragment: (value) => draft.itemId() ? { corpusItem: { id: draft.itemId(), ...value } } : null,
      fromExit: (result) => result.corpusItem && { id: result.id, updatedAt: result.updatedAt, item: result.corpusItem },
      matches: (result, value) => identifies(result, id) && identifies(result.item, draft.itemId() || undefined)
        && validCorpusItem(result.item) && sameCorpusText(result.item, value),
    });
  }

  function flush(id: string, jobs: readonly (ExitSave | null | undefined)[]) {
    const saves = jobs.filter((job) => job != null);
    const request = prepareAutosave(id, saves.map((job) => job.fragment), new Date().toISOString());
    if (!request) return;
    const transfer = transport.exit(request);
    for (const job of saves) job.accept(transfer, saves.length > 1);
  }

  return { docs, corpus, flush };
}
