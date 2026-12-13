// The "Morphology functions" page: the objects the leftV and rightV functions of morphology
// rules recognize, saved with the dictionary's morphology (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.js";
import { submitFormFromSaveShortcut } from "../core/dom.js";
import { appConfirm, showToast } from "../core/dialogs.js";
import { api, showApiErrorToast } from "../core/api.js";
import * as morphologyModel from "../../lib/morphology-model.mts";

export default (() => {
  let shell;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    Object.assign(dom, {
      form: document.querySelector("#morphologyFunctionsForm"),
      leftVInput: document.querySelector("#morphologyLeftVObjectsInput"),
      rightVInput: document.querySelector("#morphologyRightVObjectsInput"),
    });
    document.querySelector("#morphologyFunctionsOpenDictionaryManagerButton").addEventListener("click", () => shell.showView("manager"));
    dom.form.addEventListener("submit", saveMorphologyFunctions);
  }

  function savedFunctions(dictionary = shell.activeDictionary()) {
    return morphologyModel.normalizeMorphologyFunctions(dictionary?.morphology?.functions);
  }

  function collectMorphologyFunctions() {
    return morphologyModel.normalizeMorphologyFunctions({
      leftV: dom.leftVInput.value,
      rightV: dom.rightVInput.value,
    });
  }

  // Both sides are normalized, so their keys and lists come in the same order.
  function morphologyFunctionsFormIsDirty() {
    return JSON.stringify(collectMorphologyFunctions()) !== JSON.stringify(savedFunctions());
  }

  function fillMorphologyFunctionsForm(dictionary) {
    const functions = savedFunctions(dictionary);
    dom.leftVInput.value = functions.leftV.join("，");
    dom.rightVInput.value = functions.rightV.join("，");
  }

  async function saveMorphologyFunctions(event) {
    event.preventDefault();
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return false;
    }
    if (!morphologyFunctionsFormIsDirty()) {
      showToast(t("noChangesToSave"));
      return true;
    }
    const morphology = shell.normalizeMorphology({
      ...dictionary.morphology,
      functions: collectMorphologyFunctions(),
    });
    const functionErrors = morphologyModel.validateMorphologyFunctionUsage(morphology);
    if (functionErrors.length) {
      await appConfirm(functionErrors.join("\n"), {
        title: t("invalidMorphologyFunctionObjects"),
        alert: true,
      });
      return false;
    }
    try {
      const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/morphology`, {
        method: "PUT",
        body: JSON.stringify(morphology),
      });
      shell.applyDictionaryModulePayload(saved);
      shell.resetEntryReadStateAfterSave();
      shell.render();
      showToast(t("dictionarySaved"));
      return true;
    } catch (error) {
      showApiErrorToast(error, "dictionarySaveFailed");
      return false;
    }
  }

  return {
    // applyLocale() covers this page's text; refilling the form would drop unsaved input.
    id: "morphology-functions",
    init,
    render: (dictionary) => fillMorphologyFunctionsForm(dictionary),
    formIsDirty: () => Boolean(shell.activeDictionary()) && morphologyFunctionsFormIsDirty(),
    confirmLeave() {
      return this.formIsDirty()
        ? shell.confirmUnsavedChanges(t("unsavedMorphologyConfirm"), { save: () => saveMorphologyFunctions({ preventDefault() {} }) })
        : true;
    },
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(dom.form, event),
  };
})();
