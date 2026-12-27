import * as ipaModel from "./ipa-model.mts";
import type { IpaSettingsInput } from "./ipa-model.mts";

interface Profile { ipaSettings?: IpaSettingsInput }
interface GenerationInput { input?: { orthography?: string }; profile?: Profile }
interface ComparisonInput { generated?: string; observed?: string; profile?: Profile }

interface GeneratedPronunciation {
  status: "generated" | "unavailable";
  primary: string;
  alternatives: string[];
  diagnostics: { code: string; details?: unknown }[];
}
interface PronunciationComparison { exact: boolean; equivalent: boolean }

export interface PhonologyEngine {
  id: string;
  version: string;
  generate(request: GenerationInput): GeneratedPronunciation | Promise<GeneratedPronunciation>;
  compare(request: ComparisonInput): PronunciationComparison | Promise<PronunciationComparison>;
}

const SIMPLE_IPA_ENGINE_ID = "conlexicon-simple-ipa";
const SIMPLE_IPA_ENGINE_VERSION = "1";

function createSimpleIpaEngine(model: Pick<typeof ipaModel, "generateIpaFromLemma" | "normalizeIpaCompare"> = ipaModel) {
  return {
    id: SIMPLE_IPA_ENGINE_ID,
    version: SIMPLE_IPA_ENGINE_VERSION,

    generate({ input = {}, profile = {} }: GenerationInput = {}) {
      const value = model.generateIpaFromLemma(
        input.orthography,
        profile.ipaSettings,
      );
      return {
        status: String(value || "").trim() ? "generated" : "unavailable",
        primary: String(value || ""),
        alternatives: [],
        diagnostics: [],
      };
    },

    compare({ generated, observed }: ComparisonInput = {}) {
      const generatedText = String(generated || "");
      const observedText = String(observed || "");
      return {
        exact: generatedText === observedText,
        equivalent: model.normalizeIpaCompare(generatedText) === model.normalizeIpaCompare(observedText),
      };
    },
  } satisfies PhonologyEngine;
}

export {
  SIMPLE_IPA_ENGINE_ID,
  SIMPLE_IPA_ENGINE_VERSION,
  createSimpleIpaEngine,
};
