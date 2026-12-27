// The "Morphology functions" page: the objects the leftV and rightV functions of morphology
// rules recognize, saved with the dictionary's morphology (docs/APP_SHELL_SPEC.md 5.3).
import { t } from "../core/i18n.ts";
import type { ConfigForm } from "../core/config-form.ts";
import type { Dictionary, PageDescriptor } from "../core/page-registry.ts";
import type { ConfigBindings, FormSession } from "../workspace/config-bindings.ts";
import { appConfirm, showToast } from "../core/dialogs.ts";
import * as morphologyModel from "../../lib/morphology-model.mts";

import { ensureEntityId } from "../../lib/dictionary-data-model.mts";
import type { prepareFunctionsSave } from "../workspace/config-api.ts";

interface Shell {
  activeDictionary(): Dictionary | null;
  bindModuleForm: ConfigBindings["bindModuleForm"];
  controls: ConfigForm;
  draft: { leftV: string; rightV: string };
  prepareSave: typeof prepareFunctionsSave;
}

export default function createMorphologyFunctionsPage() {
  let shell: Shell;
  let config: FormSession;
  let initial = morphologyModel.normalizeMorphologyFunctions();

  function init(shellApi: Shell) {
    shell = shellApi;
    config = shell.bindModuleForm(shell.controls, {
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
      leftV: shell.draft.leftV === initial.leftV.join("，") ? initial.leftV : shell.draft.leftV,
      rightV: shell.draft.rightV === initial.rightV.join("，") ? initial.rightV : shell.draft.rightV,
    });
  }

  // Both sides are normalized, so their keys and lists come in the same order.
  function morphologyFunctionsFormIsDirty(functions = collectMorphologyFunctions()) {
    return JSON.stringify(functions) !== JSON.stringify(savedFunctions());
  }

  function fillMorphologyFunctionsForm(dictionary: Dictionary | null) {
    initial = savedFunctions(dictionary);
    shell.draft.leftV = initial.leftV.join("，");
    shell.draft.rightV = initial.rightV.join("，");
  }

  function prepareFunctions(signal: AbortSignal, unconfirmed: boolean) {
    const dictionary = shell.activeDictionary();
    if (!dictionary) {
      showToast(t("createDictionaryFirstToast"));
      return "invalid";
    }
    const functions = collectMorphologyFunctions();
    if (!unconfirmed && !morphologyFunctionsFormIsDirty(functions)) return "unchanged";
    const morphology = morphologyModel.normalizeMorphology({ ...dictionary.morphology, functions }, { ensureEntityId });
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
    dispose() { config?.dispose(); },
    commands: { submit: () => config.submitForm() },
    render: (dictionary) => fillMorphologyFunctionsForm(dictionary),
    formIsDirty: () => config.dirty(),
    confirmLeave: () => config.leave(),
    hasUnsavedChangesOnExit: () => config.protectExit(),
    handleSaveShortcut: event => shell.controls.shortcut(event),
  } satisfies PageDescriptor;
}
