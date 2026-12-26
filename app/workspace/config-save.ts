// One manual configuration form. Only the first destination can continue
// after a save. Other commands can observe the pending write, not start one.
import { writeRefused } from "../core/api.ts";

interface Receipt {
  id: string;
  updatedAt: string;
}

type Target = { readonly id: string } | "" | undefined;
type Activity = "save" | "recover" | "batch";

interface Configuration<T extends Receipt> {
  // Module forms belong to a loaded instance. The manager edits a selected
  // profile (possibly not loaded), or a new profile with an empty ID.
  target(): Target;
  dirty(): boolean;
  prepare(signal: AbortSignal, unconfirmed: boolean): "invalid" | "unchanged" | { send(): Promise<T> };
  apply(saved: T, signal: AbortSignal): void | Promise<void>;
  recover(signal: AbortSignal): Promise<void>;
  prompt(actions: { save(): Promise<boolean>; discard(): Promise<boolean> }, unconfirmed: boolean): Promise<boolean>;
  confirmRetry?(): Promise<boolean>;
  lock(activity: Activity): void;
  unlock(restore: boolean): void;
  unchanged(): void;
  saved(created: boolean): void;
  failed(error: unknown, unconfirmed: boolean): void;
  refreshFailed(error: unknown): void;
}

const SAVE_TIMEOUT_MS = 30_000;

export function createConfigSave<T extends Receipt>(form: Configuration<T>) {
  let pending: Promise<boolean> | null = null;
  let deciding = false;
  let uncertain: Target;

  function unconfirmed() {
    return uncertain !== undefined && uncertain === form.target();
  }

  function dirty() {
    return Boolean(pending) || unconfirmed() || form.dirty();
  }

  // Register before inert can trigger blur. The finally handler belongs to
  // the same operation as the promise that any pending navigation awaits.
  function run(activity: Activity, work: () => Promise<boolean>) {
    const result = Promise.resolve().then(async () => {
      let ok = false;
      try {
        ok = await work();
        return ok;
      } finally {
        pending = null;
        form.unlock(!ok);
      }
    });
    pending = result;
    form.lock(activity);
    return result;
  }

  function save(quiet: boolean) {
    const target = form.target();
    const signal = AbortSignal.timeout(SAVE_TIMEOUT_MS);
    const request = form.prepare(signal, unconfirmed());
    if (request === "invalid") return Promise.resolve(false);
    if (request === "unchanged") {
      if (!quiet) form.unchanged();
      return Promise.resolve(true);
    }

    return run("save", async () => {
      if (form.target() !== target) return false;
      let saved;
      try {
        saved = await request.send();
      } catch (error) {
        if (form.target() !== target) {
          console.error("Configuration save failed after changing dictionaries", error);
          return false;
        }
        if (!writeRefused(error)) uncertain = target;
        form.failed(error, unconfirmed());
        return false;
      }

      if (form.target() !== target) return false;
      uncertain = undefined;
      try {
        await form.apply(saved, signal);
      } catch (error) {
        // The server already acknowledged the write. In particular a
        // failed refresh must never turn a new ID back into a creation.
        form.refreshFailed(error);
        return false;
      }
      if (!quiet) form.saved(target === "");
      return true;
    });
  }

  function discard() {
    if (!unconfirmed()) return Promise.resolve(true);
    return run("recover", async () => {
      try {
        // A lost response can conceal a commit. Read it before dropping
        // the local changes and handing the dictionary to another page.
        await form.recover(AbortSignal.timeout(SAVE_TIMEOUT_MS));
        uncertain = undefined;
        return true;
      } catch (error) {
        form.failed(error, true);
        return false;
      }
    });
  }

  // The template editor also has a standalone Discard button. An
  // unconfirmed write requires the same recovery as choosing Discard
  // while navigating. Only one caller can own that refresh.
  function revert() {
    if (pending || deciding) return Promise.resolve(false);
    return discard();
  }

  async function retryCreation() {
    deciding = true;
    try {
      if (!(await form.confirmRetry?.()) || form.target() !== "") return false;
      return save(false);
    } finally {
      deciding = false;
    }
  }

  // A separately confirmed IPA rewrite also uses the saved configuration
  // until its transaction finishes. It never counts as a settings save.
  function runBatch(work: () => Promise<boolean>) {
    if (pending || deciding) return Promise.resolve(false);
    return run("batch", work);
  }

  function submit({ quiet = false } = {}): Promise<boolean> {
    if (pending) return pending;
    if (deciding) return Promise.resolve(false);
    if (unconfirmed() && form.target() === "") return retryCreation();
    return save(quiet);
  }

  async function leave(): Promise<boolean> {
    if (deciding) return false;
    deciding = true;
    try {
      if (pending) return await pending;
      if (!dirty()) return true;
      const target = form.target();
      return await form.prompt({
        save: () => form.target() === target ? save(false) : Promise.resolve(false),
        discard: () => form.target() === target ? discard() : Promise.resolve(false),
      }, unconfirmed());
    } finally {
      deciding = false;
    }
  }

  return {
    submit, leave, dirty, runBatch, revert,
    get saving() { return Boolean(pending); },
    get deciding() { return deciding; },
    get unconfirmed() { return unconfirmed(); },
  };
}
