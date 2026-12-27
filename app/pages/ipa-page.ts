// The "IPA" page: the rules that turn a lemma into its pronunciation, a sandbox that runs the
// rules being edited, and the batch generation of pronunciations (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.ts";
import type { ConfigForm } from "../core/config-form.ts";
import type { Dictionary, PageDescriptor } from "../core/page-registry.ts";
import type { ConfigBindings, FormSession } from "../workspace/config-bindings.ts";
import { appConfirm, appInfoDialog, showToast } from "../core/dialogs.ts";
import { readDeadline, showApiErrorToast, writeRefused } from "../core/api.ts";

import type { prepareIpaBatch, prepareIpaSave } from "../workspace/config-api.ts";
import type { Dictionaries } from "../workspace/dictionaries.ts";
import type { DictionaryInstance } from "../workspace/entry-writes.ts";
import type { IpaSettings } from "../../lib/ipa-model.mts";
import type { IpaBatch } from "../../lib/api-contract.mts";

type Snapshot = Omit<IpaSettings, "defaultStress"> & { defaultStress: string; ipaKeyboard: string[] };
interface Shell {
  activeDictionary(): Dictionary | null;
  bindModuleForm: ConfigBindings["bindModuleForm"];
  controls: ConfigForm;
  dictionarySettings(dictionary: Dictionary | null): Dictionary["settings"];
  stableJson(value: unknown): string;
  draft: {
    fields: { stress: string };
    open(settings: Dictionary["settings"], keepRuleKeys?: boolean): void;
    snapshot(): Snapshot;
    parseStress(text: string): number | null;
  };
  prepareSave: typeof prepareIpaSave;
  prepareIpaBatch: typeof prepareIpaBatch;
  activeDictionaryInstance(): DictionaryInstance | undefined;
  beginIpaBatch: Dictionaries["beginIpaBatch"];
  recoverEntries: Dictionaries["entries"]["recover"];
}

export default function createIpaPage() {
  let shell: Shell;
  let config: FormSession;
  let batch: AbortController | null = null;
  function cancelPreview() {
    batch?.abort();
    batch = null;
  }

  function init(shellApi: Shell) {
    shell = shellApi;
    config = shell.bindModuleForm(shell.controls, {
      module: "settings",
      promptKey: "unsavedIpaConfirm",
      savedKey: "ipaSaved",
      dirty: ipaFormIsDirty,
      prepare: prepareIpaSettings,
      fill: (dictionary, source) => shell.draft.open(shell.dictionarySettings(dictionary), source === "saved"),
    });
  }

  function renderIpa(dictionary: Dictionary | null) {
    shell.draft.open(shell.dictionarySettings(dictionary));
  }

  function savedIpaSnapshot(dictionary = shell.activeDictionary()) {
    const { ipa, ipaKeyboard } = shell.dictionarySettings(dictionary);
    return {
      mappings: ipa.mappings,
      syllable: ipa.syllable,
      defaultStress: String(ipa.defaultStress),
      unstressMonosyllables: ipa.unstressMonosyllables,
      ipaKeyboard,
    };
  }

  function ipaFormIsDirty(snapshot = shell.draft.snapshot()) {
    return shell.stableJson(snapshot) !== shell.stableJson(savedIpaSnapshot());
  }

  function prepareIpaSettings(signal: AbortSignal, unconfirmed: boolean) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return "invalid";
    }

    const snapshot = shell.draft.snapshot();
    const defaultStress = shell.draft.parseStress(snapshot.defaultStress);
    if (defaultStress === null || !Number.isInteger(defaultStress)) {
      showToast(t("ipaDefaultStressInvalid"));
      shell.controls.focus("#ipaDefaultStressInput");
      return "invalid";
    }

    if (!unconfirmed && !ipaFormIsDirty(snapshot)) return "unchanged";
    return shell.prepareSave(dictionary.id, { ...snapshot, defaultStress }, signal);
  }

  async function batchGenerateIpa(mode: IpaBatch["mode"]) {
    if (batch || config.saving || config.deciding) return;
    if (!shell.activeDictionary()) {
      showToast(t("createDictionaryFirstToast"));
      return;
    }
    if (!Number.isInteger(shell.draft.parseStress(shell.draft.fields.stress.trim()))) {
      showToast(t("ipaDefaultStressInvalid"));
      shell.controls.focus("#ipaDefaultStressInput");
      return;
    }

    const attempt = new AbortController();
    batch = attempt;
    try {
      if (config.dirty()) {
        const shouldSave = await appConfirm(t("batchIpaUnsavedSettingsConfirm"), {
          title: t("autoIpa"),
          confirmText: t("saveAndGenerate"),
          cancelText: t("cancel"),
        });
        if (!shouldSave || !(await config.submit({ quiet: true })) || config.deciding) return;
      }

      const dictionary = shell.activeDictionary();
      const instance = shell.activeDictionaryInstance();
      if (!dictionary || !instance || batch !== attempt) return;
      const body: IpaBatch = { operation: "generateIpa", mode };
      const overwrite = mode === "all";
      const { targetCount } = await shell.prepareIpaBatch(dictionary.id, { ...body, dryRun: true },
        readDeadline(attempt.signal)).send();
      // The preview counted entries under the saved settings. It cannot
      // authorize a later visit or a different draft.
      if (batch !== attempt || config.deciding || shell.activeDictionary() !== dictionary || config.dirty()) return;
      if (!targetCount) {
        showToast(overwrite ? `${t("batchIpaUpdated")} 0` : t("batchIpaNoMissing"));
        return;
      }
      const confirmed = await appConfirm(overwrite ? t("batchIpaAllConfirm") : t("batchIpaMissingConfirm"), {
        danger: overwrite,
      });
      if (!confirmed || batch !== attempt || shell.activeDictionaryInstance() !== instance || config.dirty()) return;
      await config.runBatch(() => applyIpaBatch(instance, body));
    } catch (error) {
      if (batch === attempt && shell.controls.active()) showApiErrorToast(error, "batchIpaPreviewFailed");
    } finally {
      if (batch === attempt) batch = null;
    }
  }

  // Resolve the shared result here so a waiting navigation observes
  // the same refusal and stays on this page.
  async function applyIpaBatch(dictionary: DictionaryInstance, body: IpaBatch) {
    try {
      // Only a preview is cancelled on leave. The real write and any
      // necessary metadata refresh share a separate transport deadline.
      const signal = AbortSignal.timeout(30_000);
      const record = shell.beginIpaBatch(dictionary, signal);
      const saved = await shell.prepareIpaBatch(dictionary.id, body, signal).send();
      await record(saved);
      if (shell.activeDictionaryInstance() !== dictionary) return false;
      showToast(`${t("batchIpaUpdated")} ${saved.targetCount}`);
      return true;
    } catch (error) {
      const refused = writeRefused(error);
      if (!refused) shell.recoverEntries(dictionary, false);
      if (shell.activeDictionaryInstance() === dictionary && shell.controls.active()) {
        showApiErrorToast(error, refused ? "saveFailed" : "batchIpaUnconfirmed");
      }
      return false;
    }
  }

  return {
    id: "ipa",
    init,
    dispose() { cancelPreview(); config?.dispose(); },
    render: renderIpa,
    commands: {
      submit: () => config.submitForm(),
      batchGenerateIpa,
      help: (topic: string) => appInfoDialog(t(topic + "HelpTitle"), { text: t(topic + "HelpBody") }),
    },
    onOtherPageShown: cancelPreview,
    formIsDirty: () => config.dirty(),
    confirmLeave: () => config.leave(),
    hasUnsavedChangesOnExit: () => config.protectExit(),
    handleSaveShortcut: event => shell.controls.shortcut(event),
  } satisfies PageDescriptor;
}
