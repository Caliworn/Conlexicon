// The "IPA" page: the rules that turn a lemma into its pronunciation, a sandbox that runs the
// rules being edited, and the batch generation of pronunciations (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.ts";
import { submitFormFromSaveShortcut } from "../core/dom.ts";
import { appConfirm, appInfoDialog, showToast } from "../core/dialogs.ts";
import { showApiErrorToast } from "../core/api.ts";

export default function createIpaPage() {
  let shell;
  let config;
  let batch = null;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    dom.ipaForm = document.querySelector("#ipaForm");
    dom.ipaDefaultStressInput = document.querySelector("#ipaDefaultStressInput");
    config = shell.bindModuleForm(dom.ipaForm, {
      module: "settings",
      promptKey: "unsavedIpaConfirm",
      savedKey: "ipaSaved",
      dirty: ipaFormIsDirty,
      prepare: prepareIpaSettings,
      fill: renderIpa,
    });
  }

  function renderIpa(dictionary) {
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

  function prepareIpaSettings(signal, unconfirmed) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return "invalid";
    }

    const snapshot = shell.draft.snapshot();
    const defaultStress = shell.draft.parseStress(snapshot.defaultStress);
    if (!Number.isInteger(defaultStress)) {
      showToast(t("ipaDefaultStressInvalid"));
      dom.ipaDefaultStressInput.focus();
      return "invalid";
    }

    if (!unconfirmed && !ipaFormIsDirty(snapshot)) return "unchanged";
    return shell.prepareSave(dictionary.id, { ...snapshot, defaultStress }, signal);
  }

  async function batchGenerateIpa(mode) {
    if (batch || config.saving || config.deciding) return;
    if (!shell.activeDictionary()) {
      showToast(t("createDictionaryFirstToast"));
      return;
    }
    if (!Number.isInteger(shell.draft.parseStress(shell.draft.fields.stress.trim()))) {
      showToast(t("ipaDefaultStressInvalid"));
      dom.ipaDefaultStressInput.focus();
      return;
    }

    const attempt = {};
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
      const body = { operation: "generateIpa", mode };
      const overwrite = mode === "all";
      const { targetCount } = await shell.prepareIpaBatch(dictionary.id, { ...body, dryRun: true }).send();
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
      if (!confirmed || shell.activeDictionaryInstance() !== instance) return;
      await config.runBatch(() => applyIpaBatch(instance, body));
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
    } finally {
      if (batch === attempt) batch = null;
    }
  }

  // Resolve the shared result here so a waiting navigation observes
  // the same refusal and stays on this page.
  async function applyIpaBatch(dictionary, body) {
    try {
      const record = shell.beginIpaBatch(dictionary);
      const saved = await shell.prepareIpaBatch(dictionary.id, body).send();
      await record(saved);
      if (shell.activeDictionaryInstance() !== dictionary) return false;
      showToast(`${t("batchIpaUpdated")} ${saved.targetCount}`);
      return true;
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
      return false;
    }
  }

  return {
    id: "ipa",
    init,
    render: renderIpa,
    commands: {
      batchGenerateIpa,
      help: topic => appInfoDialog(t(topic + "HelpTitle"), { text: t(topic + "HelpBody") }),
    },
    onOtherPageShown() {
      batch = null;
    },
    formIsDirty: () => config.dirty(),
    confirmLeave: () => config.leave(),
    hasUnsavedChangesOnExit: () => config.protectExit(),
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(dom.ipaForm, event),
  };
}
