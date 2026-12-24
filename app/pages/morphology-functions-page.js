// The "Morphology functions" page: the objects the leftV and rightV functions of morphology
// rules recognize, saved with the dictionary's morphology (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.js";
import { submitFormFromSaveShortcut } from "../core/dom.js";
import { appConfirm, showToast } from "../core/dialogs.js";
import * as morphologyModel from "../../lib/morphology-model.mts";

export default (() => {
  let shell;
  let config;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    Object.assign(dom, {
      form: document.querySelector("#morphologyFunctionsForm"),
      leftVInput: document.querySelector("#morphologyLeftVObjectsInput"),
      rightVInput: document.querySelector("#morphologyRightVObjectsInput"),
    });
    document.querySelector("#morphologyFunctionsOpenDictionaryManagerButton").addEventListener("click", () => shell.showView("manager"));
    config = shell.bindModuleForm(dom.form, {
      module: "morphology",
      promptKey: "unsavedMorphologyConfirm",
      dirty: morphologyFunctionsFormIsDirty,
      prepare: prepareFunctions,
      fill: fillMorphologyFunctionsForm,
    });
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
  function morphologyFunctionsFormIsDirty(functions = collectMorphologyFunctions()) {
    return JSON.stringify(functions) !== JSON.stringify(savedFunctions());
  }

  function fillMorphologyFunctionsForm(dictionary) {
    const functions = savedFunctions(dictionary);
    dom.leftVInput.value = functions.leftV.join("，");
    dom.rightVInput.value = functions.rightV.join("，");
  }

  function prepareFunctions(signal, unconfirmed) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return "invalid";
    }
    const functions = collectMorphologyFunctions();
    if (!unconfirmed && !morphologyFunctionsFormIsDirty(functions)) return "unchanged";
    const morphology = shell.normalizeMorphology({ ...dictionary.morphology, functions });
    const functionErrors = morphologyModel.validateMorphologyFunctionUsage(morphology);
    if (functionErrors.length) {
      void appConfirm(functionErrors.join("\n"), {
        title: t("invalidMorphologyFunctionObjects"),
        alert: true,
      });
      return "invalid";
    }
    return shell.prepareSave(dictionary.id, morphology, signal);
  }

  return {
    // applyLocale() covers this page's text; refilling the form would drop unsaved input.
    id: "morphology-functions",
    init,
    render: (dictionary) => fillMorphologyFunctionsForm(dictionary),
    formIsDirty: () => config.dirty(),
    confirmLeave: () => config.leave(),
    hasUnsavedChangesOnExit: () => config.protectExit(),
    handleSaveShortcut: (event) => submitFormFromSaveShortcut(dom.form, event),
  };
})();
