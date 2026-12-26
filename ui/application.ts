import { createDocsLayout } from "./docs-layout.ts";
import { createMeasurements } from "./measurements.ts";
import { createReading } from "./reading.ts";
import { createShell } from "./shell.ts";
import { createToolbar } from "./toolbar.ts";
import { createAppearance } from "./appearance.ts";
import { createTooltips } from "./tooltips.ts";
import { createEntryMorphology } from "./entry-morphology.ts";
import { createTemplatePage } from "./templates.ts";
import { createSources } from "./sources.ts";
import { createCorpusEditor } from "./corpus.ts";
import { createEntryList } from "./list-rows.ts";
import type { CorpusRow } from "../app/pages/corpus-page.ts";
import { createViewport } from "./virtual.ts";
import { createNetwork } from "./network.ts";
import { createQuickEntry } from "./quick-entry.ts";
import { createEditor } from "./editor.ts";
import { createDraftComposition } from "./native.ts";
import { createSettingsDraft } from "./settings.ts";
import { createIpaDraft } from "./ipa.ts";
import { createTags } from "./tags.ts";
import type { AnalysisReport } from "../app/pages/analysis-page.ts";
import type { QualityReport } from "../app/pages/quality-page.ts";
import { shallowRef, nextTick, reactive, inject, shallowReactive, type InjectionKey } from "vue";
import { createWorkbench } from "../workbench.ts";
import { formatText, t } from "../app/core/i18n.ts";

import { labels, type View } from "../app/core/page-registry.ts";

function createViewState() {
  const appearance = createAppearance();
  const state = shallowReactive({
    activeDictionaryId: "", selectedEntryId: "", selectedDictionaryConfigId: "",
    activeView: "editor" as View,
  });
  const screen = shallowReactive({
    connection: "initial" as "initial" | "connecting" | "retrying" | "offline" | "online",
    get online(): boolean { return this.connection === "online"; },
    get starting(): boolean { return this.connection === "initial" || this.connection === "connecting"; },
    hasDictionary: false, changing: false, overwriting: false,
    get editorsLocked(): boolean { return this.changing && !this.overwriting; },
    get language() { return appearance.current.uiLanguage; },
    get configLocked(): boolean { return this.changing && this.online && this.hasDictionary; },
    get backendMessage(): string {
      return location.protocol === "file:" ? tr("backendFileMessage") + " " + tr("backendHint") : tr("backendApiMessage");
    },
    configStatus: "", dictionaryName: "", dictionaryMeta: "", fullEntry: false,
    get newEntryLabel(): string { return tr(this.fullEntry ? "fullNewEntryTooltip" : "quickNewEntryTooltip"); },
    get shiftHint(): string {
      const action = tr(this.fullEntry ? "quickNewEntryTooltip" : "fullNewEntryTooltip");
      return formatText("newEntryShiftClickHint", { action });
    },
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
  const tags = createTags();
  const functions = reactive({ leftV: "", rightV: "" });
  const docs = createDocsLayout();
  const views = {
    measurements: createMeasurements(), reading: createReading(),
    draftComposition: createDraftComposition(),
    forms: {
      functions: shallowRef<HTMLFormElement>(), settings: shallowRef<HTMLFormElement>(),
      ipa: shallowRef<HTMLFormElement>(), manager: shallowRef<HTMLFormElement>(),
    },
    shell: createShell(() => state.activeView === "editor" && screen.online && screen.hasDictionary),
    appearance, toolbar: createToolbar(tr), tooltips: createTooltips(), sources: createSources(),
    morphology: createEntryMorphology(),
    tables: createTemplatePage(),
    analysis: shallowRef<AnalysisReport | null>(null),
    quality: shallowRef<QualityReport | null>(null),
    entries: createEntryList(), corpusRows: createViewport<CorpusRow>(), corpus: createCorpusEditor(),
    network: createNetwork(), quick: createQuickEntry(tr), editor: createEditor(), settings: createSettingsDraft(), ipa: createIpaDraft(), manager, tags, functions, docs, afterUpdate: nextTick,
  };
  function local(zh: string, en: string) { return screen.language === "zh" ? zh : en; }
  return { state, screen, views, tr, local };
}

export type ViewState = ReturnType<typeof createViewState>;

export function createApplication() {
  const ui = createViewState();
  const controller = createWorkbench(ui.state, ui.screen, ui.views);
  return { ...ui, ...controller };
}

export const application: InjectionKey<ReturnType<typeof createApplication>> = Symbol("Conlexicon");

export function useWorkbench() {
  const app = inject(application);
  if (!app) throw new Error("Missing application provider");
  return app;
}
