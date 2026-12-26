// The "IPA" page: the rules that turn a lemma into its pronunciation, a sandbox that runs the
// rules being edited, and the batch generation of pronunciations (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.js";
import { submitFormFromSaveShortcut } from "../core/dom.js";
import { appConfirm, appInfoDialog, showToast } from "../core/dialogs.js";
import { showApiErrorToast } from "../core/api.ts";

export default (() => {
  let shell;
  let config;
  let batch = null;
  let stackedIpaMediaQuery;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    // Each node is kept under its element ID.
    for (const id of [
      "ipaPanel", "ipaHeader", "ipaSandboxRow", "ipaSandboxPanel", "ipaSandboxInput",
      "ipaForm", "ipaMappingList", "ipaDefaultStressInput",
    ]) {
      dom[id] = document.querySelector(`#${id}`);
    }
    stackedIpaMediaQuery = window.matchMedia("(max-width: 980px)");
    placeIpaSandbox();
    stackedIpaMediaQuery.addEventListener("change", placeIpaSandbox, { signal: shell.signal });
    config = shell.bindModuleForm(dom.ipaForm, {
      module: "settings",
      promptKey: "unsavedIpaConfirm",
      savedKey: "ipaSaved",
      dirty: ipaFormIsDirty,
      prepare: prepareIpaSettings,
      fill: renderIpa,
    });
    shell.setupListDragSort(dom.ipaMappingList, {
      item: ".ipa-rule-card", handle: ".ipa-rule-drag-handle", reorder: shell.draft.reorder,
    });
  }

  // The sandbox shows what the rules being edited produce. In one column it would come after every
  // rule, so it becomes a row of the page header, which then sticks; the panel itself moves.
  function placeIpaSandbox() {
    const { ipaHeader: header, ipaSandboxPanel: sandbox, ipaSandboxInput: input } = dom;
    const focused = sandbox.contains(document.activeElement) ? document.activeElement : null;
    header.toggleAttribute("data-sticky-header", stackedIpaMediaQuery.matches);
    if (stackedIpaMediaQuery.matches) {
      sandbox.removeAttribute("data-surface");
      input.dataset.i18nPlaceholder = "ipaSandbox";
      input.placeholder = t("ipaSandbox");
      dom.ipaSandboxRow.append(sandbox);
      shell.stickyViewHeaderObserver.observe(header);
    } else {
      sandbox.dataset.surface = "content-shell";
      delete input.dataset.i18nPlaceholder;
      input.placeholder = "";
      dom.ipaPanel.append(sandbox);
      shell.stickyViewHeaderObserver.unobserve(header);
      header.style.removeProperty("--sticky-header-offset");
      header.parentElement.style.removeProperty("--sticky-header-height");
    }
    focused?.focus({ preventScroll: true });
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
})();
