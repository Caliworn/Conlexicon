// The "IPA" page: the rules that turn a lemma into its pronunciation, a sandbox that runs the
// rules being edited, and the batch generation of pronunciations (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.js";
import { escapeHtml, submitFormFromSaveShortcut } from "../core/dom.js";
import { appConfirm, appInfoDialog, showToast } from "../core/dialogs.js";
import { api, showApiErrorToast } from "../core/api.ts";
import * as ipaModel from "../../lib/ipa-model.mts";

export default (() => {
  let shell;
  let stackedIpaMediaQuery;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    // Each node is kept under its element ID.
    for (const id of [
      "ipaPanel", "ipaHeader", "ipaSandboxRow", "ipaSandboxPanel", "ipaSandboxToggle",
      "ipaSandboxInput", "ipaSandboxMapped", "ipaSandboxSyllables", "ipaSandboxFinal",
      "ipaForm", "ipaMappingList", "addIpaMappingButton", "ipaMappingHelpButton", "ipaSyllableHelpButton",
      "ipaVowelsInput", "ipaSyllableSeparatorInput", "ipaOnsetClustersInput", "ipaCodaClustersInput",
      "ipaComplexPhonemesInput", "ipaDefaultStressInput", "ipaUnstressMonosyllablesInput", "ipaKeyboardInput",
      "batchIpaAllButton", "batchIpaMissingButton", "ipaOpenDictionaryManagerButton",
    ]) {
      dom[id] = document.querySelector(`#${id}`);
    }
    stackedIpaMediaQuery = window.matchMedia("(max-width: 980px)");
    placeIpaSandbox();
    stackedIpaMediaQuery.addEventListener("change", placeIpaSandbox);
    dom.ipaOpenDictionaryManagerButton.addEventListener("click", () => shell.showView("manager"));
    dom.ipaForm.addEventListener("submit", saveIpaSettings);
    [
      dom.ipaVowelsInput,
      dom.ipaOnsetClustersInput,
      dom.ipaCodaClustersInput,
      dom.ipaComplexPhonemesInput,
    ].forEach((input) => {
      input.addEventListener("blur", () => {
        input.value = ipaModel.splitSymbolList(input.value).join(" ");
      });
    });
    dom.ipaMappingHelpButton.addEventListener("click", () => {
      appInfoDialog(t("ipaMappingHelpTitle"), {
        text: t("ipaMappingHelpBody"),
      });
    });
    dom.ipaSyllableHelpButton.addEventListener("click", () => {
      appInfoDialog(t("ipaSyllableHelpTitle"), {
        text: t("ipaSyllableHelpBody"),
      });
    });
    dom.batchIpaAllButton.addEventListener("click", () => batchGenerateIpa("all"));
    dom.batchIpaMissingButton.addEventListener("click", () => batchGenerateIpa("missing"));
    dom.addIpaMappingButton.addEventListener("click", () => {
      addIpaRule(dom.ipaMappingList);
      renderIpaSandbox();
    });
    shell.setupListDragSort(dom.ipaMappingList, {
      item: ".ipa-rule-card",
      handle: ".ipa-rule-drag-handle",
      onMove: renderIpaSandbox,
    });
    dom.ipaSandboxInput.addEventListener("input", renderIpaSandbox);
    dom.ipaSandboxToggle.addEventListener("click", () => {
      const expanded = dom.ipaSandboxToggle.getAttribute("aria-expanded") !== "true";
      dom.ipaSandboxToggle.setAttribute("aria-expanded", String(expanded));
    });
    dom.ipaForm.addEventListener("input", renderIpaSandbox);
    dom.ipaForm.addEventListener("click", (event) => {
      const button = event.target.closest('[data-action="remove-ipa-rule"]');
      if (!button) {
        return;
      }
      button.closest(".ipa-rule-card").remove();
      renderIpaSandbox();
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

  function fillIpaForm(dictionary) {
    const ipa = shell.dictionarySettings(dictionary).ipa;
    renderIpaRuleList(dom.ipaMappingList, ipa.mappings);
    dom.ipaVowelsInput.value = ipa.syllable.vowels.join(" ");
    dom.ipaSyllableSeparatorInput.value = ipa.syllable.separator;
    dom.ipaOnsetClustersInput.value = ipa.syllable.onsetClusters.join(" ");
    dom.ipaCodaClustersInput.value = ipa.syllable.codaClusters.join(" ");
    dom.ipaComplexPhonemesInput.value = ipa.syllable.complexPhonemes.join(" ");
    dom.ipaDefaultStressInput.value = ipa.defaultStress;
    dom.ipaUnstressMonosyllablesInput.checked = ipa.unstressMonosyllables;
    dom.ipaKeyboardInput.value = shell.dictionarySettings(dictionary).ipaKeyboard.join(" ");
  }

  function renderIpaRuleList(container, rules) {
    container.innerHTML = "";
    rules.forEach((rule) => {
      container.append(createIpaRuleCard(rule));
    });
  }

  function createIpaRuleCard(rule = ipaModel.normalizeIpaRule()) {
    const card = document.createElement("article");
    card.className = "ipa-rule-card";
    card.innerHTML = `
      <div class="ipa-rule-grid">
        <button class="ipa-rule-drag-handle" type="button" draggable="true" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" data-app-tooltip="always" data-i18n-aria-label="reorderIpaRule" aria-label="${escapeHtml(t("reorderIpaRule"))}">⋮⋮</button>
        <textarea class="ipa-single-line" rows="1" data-field="from" data-i18n-aria-label="ruleFrom" data-i18n-placeholder="ruleFrom" aria-label="${escapeHtml(t("ruleFrom"))}" placeholder="${escapeHtml(t("ruleFrom"))}">${escapeHtml(rule.from)}</textarea>
        <textarea class="ipa-single-line" rows="1" data-field="to" data-i18n-aria-label="ruleTo" data-i18n-placeholder="ruleTo" aria-label="${escapeHtml(t("ruleTo"))}" placeholder="${escapeHtml(t("ruleTo"))}">${escapeHtml(rule.to)}</textarea>
        <textarea class="ipa-single-line" rows="1" data-field="before" data-i18n-aria-label="ruleBefore" data-i18n-placeholder="ruleBefore" aria-label="${escapeHtml(t("ruleBefore"))}" placeholder="${escapeHtml(t("ruleBefore"))}">${escapeHtml(rule.before)}</textarea>
        <textarea class="ipa-single-line" rows="1" data-field="after" data-i18n-aria-label="ruleAfter" data-i18n-placeholder="ruleAfter" aria-label="${escapeHtml(t("ruleAfter"))}" placeholder="${escapeHtml(t("ruleAfter"))}">${escapeHtml(rule.after)}</textarea>
        <button class="icon-danger-button" data-control-tone="danger" data-control-emphasis="tinted" type="button" data-action="remove-ipa-rule" data-app-tooltip="always" data-i18n-aria-label="removeRule" aria-label="${escapeHtml(t("removeRule"))}">🗑</button>
      </div>
    `;
    return card;
  }

  function collectIpaRuleList(container) {
    return [...container.querySelectorAll(".ipa-rule-card")]
      .map((card) => ipaModel.normalizeIpaRule({
        from: card.querySelector('[data-field="from"]').value.trim(),
        to: card.querySelector('[data-field="to"]').value.trim(),
        before: card.querySelector('[data-field="before"]').value.trim(),
        after: card.querySelector('[data-field="after"]').value.trim(),
      }))
      .filter((rule) => rule.from || rule.to || rule.before || rule.after);
  }

  function addIpaRule(container) {
    container.append(createIpaRuleCard());
    container.querySelector('.ipa-rule-card:last-child [data-field="from"]')?.focus();
  }

  function ipaFormSnapshot() {
    const defaultStressRaw = dom.ipaDefaultStressInput.value.trim();
    const ipa = ipaModel.normalizeIpaSettings({
      mappings: collectIpaRuleList(dom.ipaMappingList),
      syllable: {
        vowels: dom.ipaVowelsInput.value,
        separator: dom.ipaSyllableSeparatorInput.value.trim() || ".",
        onsetClusters: ipaModel.normalizeClusterList(dom.ipaOnsetClustersInput.value),
        codaClusters: ipaModel.normalizeClusterList(dom.ipaCodaClustersInput.value),
        complexPhonemes: ipaModel.normalizeClusterList(dom.ipaComplexPhonemesInput.value),
      },
      defaultStress: defaultStressRaw,
      unstressMonosyllables: dom.ipaUnstressMonosyllablesInput.checked,
    });
    return {
      mappings: ipa.mappings,
      syllable: ipa.syllable,
      defaultStress: defaultStressRaw,
      unstressMonosyllables: ipa.unstressMonosyllables,
      ipaKeyboard: ipaModel.normalizeIpaKeyboard(dom.ipaKeyboardInput.value),
    };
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

  function ipaFormIsDirty() {
    return shell.stableJson(ipaFormSnapshot()) !== shell.stableJson(savedIpaSnapshot());
  }

  function parseIpaDefaultStressInput() {
    const value = dom.ipaDefaultStressInput.value.trim();
    if (!/^[+-]?\d+$/.test(value)) {
      return null;
    }
    return Number.parseInt(value, 10);
  }

  async function saveIpaSettings(event, options = {}) {
    event.preventDefault();
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return false;
    }

    const defaultStress = parseIpaDefaultStressInput();
    if (!Number.isInteger(defaultStress)) {
      showToast(t("ipaDefaultStressInvalid"));
      dom.ipaDefaultStressInput.focus();
      return false;
    }

    if (!ipaFormIsDirty()) {
      if (options.showToast !== false) {
        showToast(t("noChangesToSave"));
      }
      return true;
    }

    const ipa = ipaSettingsFromForm();
    try {
      const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/settings/ipa`, {
        method: "PUT",
        body: JSON.stringify({ ...ipa, ipaKeyboard: ipaModel.normalizeIpaKeyboard(dom.ipaKeyboardInput.value) }),
      });
      shell.applyDictionaryModulePayload(saved);
      shell.resetEntryReadStateAfterSave();
      shell.render();
      if (options.showToast !== false) {
        showToast(t("ipaSaved"));
      }
      return true;
    } catch (error) {
      showApiErrorToast(error, "dictionarySaveFailed");
      return false;
    }
  }

  function ipaSettingsFromForm() {
    const defaultStress = parseIpaDefaultStressInput();
    return ipaModel.normalizeIpaSettings({
      mappings: collectIpaRuleList(dom.ipaMappingList),
      syllable: {
        vowels: dom.ipaVowelsInput.value,
        separator: dom.ipaSyllableSeparatorInput.value.trim() || ".",
        onsetClusters: ipaModel.normalizeClusterList(dom.ipaOnsetClustersInput.value),
        codaClusters: ipaModel.normalizeClusterList(dom.ipaCodaClustersInput.value),
        complexPhonemes: ipaModel.normalizeClusterList(dom.ipaComplexPhonemesInput.value),
      },
      defaultStress: Number.isInteger(defaultStress) ? defaultStress : -2,
      unstressMonosyllables: dom.ipaUnstressMonosyllablesInput.checked,
    });
  }

  function renderIpaSandbox() {
    const preview = ipaModel.ipaPipelinePreview(dom.ipaSandboxInput.value, ipaSettingsFromForm());
    dom.ipaSandboxMapped.textContent = preview.mapped || "—";
    dom.ipaSandboxSyllables.textContent = preview.syllables || "—";
    dom.ipaSandboxFinal.textContent = preview.final || "—";
  }

  async function batchGenerateIpa(mode) {
    let dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return;
    }
    const defaultStress = parseIpaDefaultStressInput();
    if (!Number.isInteger(defaultStress)) {
      showToast(t("ipaDefaultStressInvalid"));
      dom.ipaDefaultStressInput.focus();
      return;
    }
    if (ipaFormIsDirty()) {
      const shouldSave = await appConfirm(t("batchIpaUnsavedSettingsConfirm"), {
        title: t("autoIpa"),
        confirmText: t("saveAndGenerate"),
        cancelText: t("cancel"),
      });
      if (!shouldSave) {
        return;
      }
      const saved = await saveIpaSettings({ preventDefault() {} }, { showToast: false });
      if (!saved) {
        return;
      }
      dictionary = shell.activeDictionary();
    }
    const overwrite = mode === "all";
    try {
      // A dry run counts the targets so an empty run needs no confirmation.
      const { targetCount } = await runEntryBatch(dictionary, { operation: "generateIpa", mode, dryRun: true });
      if (!targetCount) {
        showToast(overwrite ? `${t("batchIpaUpdated")} 0` : t("batchIpaNoMissing"));
        return;
      }
      const confirmed = await appConfirm(overwrite ? t("batchIpaAllConfirm") : t("batchIpaMissingConfirm"), {
        danger: overwrite,
      });
      if (!confirmed) {
        return;
      }
      const saved = await runEntryBatch(dictionary, { operation: "generateIpa", mode });
      showToast(`${t("batchIpaUpdated")} ${saved.targetCount}`);
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
    }
  }

  // Runs a whole-dictionary edit on the server from its saved settings.
  async function runEntryBatch(dictionary, body) {
    const result = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/entries/batch`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!body.dryRun && result.targetCount) {
      shell.applyEntryWriteToDictionary(dictionary.id, result);
      shell.resetEntryReadStateAfterSave();
      shell.render();
    }
    return result;
  }

  return {
    id: "ipa",
    init,
    render(dictionary) {
      fillIpaForm(dictionary);
      renderIpaSandbox();
    },
    renderLocale: () => renderIpaSandbox(),
    formIsDirty: () => Boolean(shell.activeDictionary()) && ipaFormIsDirty(),
    confirmLeave() {
      return this.formIsDirty()
        ? shell.confirmUnsavedChanges(t("unsavedIpaConfirm"), { save: () => saveIpaSettings({ preventDefault() {} }) })
        : true;
    },
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(dom.ipaForm, event),
  };
})();
