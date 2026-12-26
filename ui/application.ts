import { createTooltips } from "./tooltips.ts";
import { createEntryMorphology } from "./entry-morphology.ts";
import { createTemplatePage } from "./templates.ts";
import { createSources } from "./sources.ts";
import { createCorpusEditor } from "./corpus.ts";
import { createEntryList, type CorpusRow } from "./list-rows.ts";
import { createViewport } from "./virtual.ts";
import { createNetwork } from "./network.ts";
import { createQuickEntry } from "./quick-entry.ts";
import { createEditor } from "./editor.ts";
import { createSettingsDraft } from "./settings.ts";
import { createIpaDraft } from "./ipa.ts";
import type { TagTable } from "../app/pages/tags-page.ts";
import type { AnalysisReport } from "../app/pages/analysis-page.ts";
import type { QualityReport } from "../app/pages/quality-page.ts";
import { shallowRef, nextTick, reactive, inject, shallowReactive, type InjectionKey } from "vue";
import { createWorkbench } from "../workbench.js";
import { t } from "../app/core/i18n.js";

export const labels = {
  "editor": "entryEditor",
  "docs": "languageDocs",
  "corpus": "corpus",
  "analysis": "analysis",
  "quality": "qualityCheck",
  "ipa": "ipaConfig",
  "tags": "tagManager",
  "morphology-functions": "morphologyFunctions",
  "morphology-tables": "morphologyTables",
  "settings": "otherSettings",
  "manager": "dictionaryManager",
};
export type View = keyof typeof labels;

export function createApplication() {
  const state = shallowReactive({
    activeDictionaryId: "", selectedEntryId: "", selectedDictionaryConfigId: "",
    activeView: "editor" as View, uiLanguage: "zh", uiTheme: "light", uiSkin: "classic", uiDensity: "auto",
  });
  const screen = shallowReactive({
    online: true, hasDictionary: false, language: "zh",
    order: Object.keys(labels) as View[],
  });
  function tr(key: string): string {
    // Translation tables use the same locale as the shared formatting functions.
    return t(key, screen.language);
  }
  const manager = shallowReactive({
    cards: [] as { id: string; name: string; stats: string; description: string }[],
    message: "", title: "",
    draft: reactive({ id: "", name: "", language: "", description: "" }),
  });
  const tags = shallowReactive<TagTable>({
    rows: null, visible: [], active: { part: "", general: "" }, compact: false,
    searching: false, adding: false, addError: "", highlighted: new Set(), error: false, generation: 0,
  });
  const functions = reactive({ leftV: "", rightV: "" });
  const docs = shallowReactive({ mode: "split", narrow: false, auto: false });
  const views = {
    tooltips: createTooltips(), sources: createSources(),
    morphology: createEntryMorphology(),
    tables: createTemplatePage(),
    analysis: shallowRef<AnalysisReport | null>(null),
    quality: shallowRef<QualityReport | null>(null),
    entries: createEntryList(), corpusRows: createViewport<CorpusRow>(), corpus: createCorpusEditor(),
    network: createNetwork(), quick: createQuickEntry(tr), editor: createEditor(), settings: createSettingsDraft(), ipa: createIpaDraft(), manager, tags, functions, docs, afterUpdate: nextTick,
  };
  const controller = createWorkbench(state, screen, views);
  function local(zh: string, en: string) { return screen.language === "zh" ? zh : en; }
  return { state, screen, views, tr, local, ...controller };
}

export const application: InjectionKey<ReturnType<typeof createApplication>> = Symbol("Conlexicon");

export function useWorkbench() {
  const app = inject(application);
  if (!app) throw new Error("Missing application provider");
  return app;
}
