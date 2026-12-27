// Configuration pages supply validation and the snapshot to submit. A
// module save addresses a loaded instance. The manager edits a profile,
// possibly one not loaded yet, or a new profile with the empty ID.
import { createConfigSave } from "./config-save.ts";
import { readDictionaryWorkspace } from "./dictionary-api.ts";
import type { DictionaryInstance } from "./entry-writes.ts";
import type { Dictionaries, WorkspaceModule } from "./dictionaries.ts";
import type { ApiResponse, DictionaryWorkspace, MorphologySaveResponse, SettingsSaveResponse } from "../../lib/api-contract.mts";

type Receipt = Pick<DictionaryWorkspace, "id" | "updatedAt">;
type ModuleSave = MorphologySaveResponse | SettingsSaveResponse;
type Profile = ApiResponse<"PUT /api/dictionaries/:id/meta">;
type Options<T extends Receipt> = Parameters<typeof createConfigSave<T>>[0];

interface FormControls extends Pick<Options<Receipt>, "lock" | "unlock"> {
  blocked(): boolean;
  active(): boolean;
}
interface Context {
  instance(): DictionaryInstance | undefined;
  moduleSaved: Dictionaries["moduleSaved"];
  confirm(key: string, actions: Parameters<Options<Receipt>["prompt"]>[0]): Promise<boolean>;
  notify(key: string): void;
  failed(error: unknown, key: string, unconfirmed: boolean): void;
}

type Manual<T extends Receipt> = Pick<Options<T>, "target" | "dirty" | "prepare" | "apply" | "recover" | "confirmRetry"> & {
  promptKey: string;
  savedKey?: string;
  reviewCreation?(): Promise<void>;
};
type Module = Pick<Manual<ModuleSave>, "promptKey" | "savedKey" | "dirty"> & {
  fill(dictionary: DictionaryWorkspace, source: "saved" | "reloaded"): void;
} & (
  | { module: "settings"; prepare: Options<SettingsSaveResponse>["prepare"] }
  | { module: "morphology"; prepare: Options<MorphologySaveResponse>["prepare"] }
);

export function createConfigBindings(context: Context) {
  function bind<T extends Receipt>(controls: FormControls, options: Manual<T>) {
    const { target, dirty, prepare, apply, recover, promptKey, savedKey = "dictionarySaved", confirmRetry, reviewCreation } = options;
    const unknownKey = () => target() === "" ? "dictionaryCreationUnconfirmed" : "draftSaveUnconfirmed";
    const config = createConfigSave<T>({
      target, dirty, prepare, apply, recover, confirmRetry,
      lock: controls.lock,
      unlock: controls.unlock,
      prompt: (actions, unconfirmed) => context.confirm(unconfirmed ? unknownKey() : promptKey, actions),
      unchanged: () => context.notify("noChangesToSave"),
      saved: created => context.notify(created ? "dictionaryCreated" : savedKey),
      failed(error, unconfirmed) {
        context.failed(error, unconfirmed ? unknownKey() : "dictionarySaveFailed", unconfirmed);
        if (unconfirmed && target() === "") void reviewCreation?.();
      },
      refreshFailed: error => context.failed(error, "configRefreshFailed", true),
    });
    // After leaving, old values remain in the hidden controls until reopened.
    // They no longer represent an active draft.
    return Object.assign(config, {
      protectExit: () => controls.active() && config.dirty(),
      submitForm() {
        if (!controls.blocked()) void config.submit().catch(error => console.error(error));
      },
    });
  }

  function bindConfigForm(controls: FormControls, options: Manual<Profile>) {
    return bind(controls, options);
  }
  function bindModuleForm(controls: FormControls, options: Module) {
    const { module, dirty, fill } = options;
    function apply(saved: ModuleSave | WorkspaceModule<"settings">, source: "saved" | "reloaded") {
      const owner = context.instance();
      const dictionary = owner && context.moduleSaved(owner, saved);
      if (!dictionary) throw new Error("Dictionary changed during configuration save");
      fill(dictionary, source);
    }
    return bind<ModuleSave>(controls, {
      ...options,
      target: context.instance,
      // A navigation drawer makes the workspace inert. It blocks direct
      // submits, but a page switch and beforeunload still own this draft.
      dirty: () => Boolean(context.instance()) && dirty(),
      apply: saved => apply(saved, "saved"),
      async recover(signal) {
        const owner = context.instance();
        if (!owner) throw new Error("No dictionary during recovery");
        const saved = await readDictionaryWorkspace(owner.id, signal);
        if (context.instance() !== owner) throw new Error("Dictionary changed during recovery");
        const version = { id: owner.id, updatedAt: saved.updatedAt };
        apply(module === "settings"
          ? { ...version, settings: saved.settings }
          : { ...version, morphology: saved.morphology }, "reloaded");
      },
    });
  }
  return { bindConfigForm, bindModuleForm };
}

export type ConfigBindings = ReturnType<typeof createConfigBindings>;
export type FormSession = ReturnType<ConfigBindings["bindModuleForm"]>;
