import * as tagModel from "./tag-model.mts";
import * as ipaModel from "./ipa-model.mts";
import * as entrySearchModel from "./entry-search-model.mts";
import * as morphologyModel from "./morphology-model.mts";
import * as entityId from "./entity-id.mts";
import { isPlainRecord } from "./plain-record.mts";
import type { EntrySearchSettings } from "./entry-search-model.mts";
import type { IpaSettings } from "./ipa-model.mts";
import type { EntryMorphologyInput, EntryMorphologyTable, MorphologyMode } from "./morphology-model.mts";
import type { TagListSeparatorStyle } from "./tag-model.mts";

// Pure data rules shared by the server and the browser. Server-only concerns
// (API errors, strict source validation, entity ID uniqueness, import) stay in
// dictionary-model.js; localized defaults and display views stay in app.js.
export type GlossStyleKey = "preamble" | "gla" | "glb" | "glc" | "ft";
export type GlossFontFamily = "serif" | "sans" | "mono";
export type GlossFontSize = "small" | "medium" | "large";
export type EditPageSwitchAction = "save" | "discard" | "prompt";
export type NewEntryButtonAction = "quick" | "full";
export type UiSkin = "classic" | "layered-glass" | "liquid-glass";
export type UiDensity = "auto" | "compact" | "comfortable";

export interface GlossStyle {
  fontFamily: GlossFontFamily;
  fontSize: GlossFontSize;
  bold: boolean;
  italic: boolean;
}

// Dictionary settings after normalization. Fields this model does not know pass through.
export interface DictionarySettings {
  [field: string]: unknown;
  glossStyles: Record<GlossStyleKey, GlossStyle>;
  corpusAutoSave: boolean;
  docsAutoSave: boolean;
  entryListRawTagDisplay: boolean;
  entryListRawPartDisplay: boolean;
  filterMenuRawTagDisplay: boolean;
  entryHoverCardRawTagDisplay: boolean;
  entryListTagDisplayLimit: number;
  entryListTagsIncludeParts: boolean;
  tagListSeparatorStyle: TagListSeparatorStyle;
  entryListTagFiltering: boolean;
  showEmptyEntrySections: boolean;
  entrySectionOrder: string[];
  search: EntrySearchSettings;
  searchHighlight: boolean;
  partialEditPageSwitchAction: EditPageSwitchAction;
  fullEditPageSwitchAction: EditPageSwitchAction;
  newEntryButtonAction: NewEntryButtonAction;
  allowEmptyPronunciation: boolean;
  allowEmptyTags: boolean;
  allowEmptyDefinitions: boolean;
  ipaKeyboard: string[];
  ipa: IpaSettings;
  toolNavOrder: string[];
}

// A saved example points at a corpus item; a new one has only its text.
export interface DefinitionExample {
  itemId?: string;
  content: string;
}

export interface Definition {
  id: string;
  meaning: string;
  note: string;
  tags: string[];
  examples: DefinitionExample[];
}

// A source is a link to another entry, free text, or both (docs/API_CONTRACT.md, sources).
export interface EtymologySourceReference {
  entryId: string;
  text: string;
}

export interface Entry {
  id: string;
  lemma: string;
  pronunciation: string;
  tags: string[];
  definitions: Definition[];
  etymology: { sources: EtymologySourceReference[]; description: string };
  notes: string;
  morphologyMode: MorphologyMode;
  morphologyTables: EntryMorphologyTable[];
  createdAt: string;
  updatedAt: string;
}

export interface EntryInput extends EntryMorphologyInput {
  id?: string;
  lemma?: string;
  pronunciation?: string;
  tags?: unknown;
  definitions?: unknown;
  etymology?: { description?: string } | null;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CorpusItem {
  id: string;
  name: string;
  group: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

const GLOSS_STYLE_KEYS: readonly GlossStyleKey[] = Object.freeze(["preamble", "gla", "glb", "glc", "ft"]);
const DEFAULT_TOOL_NAV_ORDER: readonly string[] = Object.freeze([
  "editor",
  "docs",
  "corpus",
  "analysis",
  "quality",
  "ipa",
  "tags",
  "morphology-functions",
  "morphology-tables",
  "settings",
  "manager",
]);
const DEFAULT_ENTRY_SECTION_ORDER: readonly string[] = Object.freeze(["definitions", "etymology", "derived", "morphology", "notes"]);
const UI_SKIN_IDS: readonly UiSkin[] = Object.freeze(["classic", "layered-glass", "liquid-glass"]);
// "auto" follows the window height (the compact density in styles.css).
const UI_DENSITIES: readonly UiDensity[] = Object.freeze(["auto", "compact", "comfortable"]);
const GLOSS_FONT_FAMILIES: GlossFontFamily[] = ["serif", "sans", "mono"];
const GLOSS_FONT_SIZES: GlossFontSize[] = ["small", "medium", "large"];
const EDIT_PAGE_SWITCH_ACTIONS: EditPageSwitchAction[] = ["save", "discard", "prompt"];
const NEW_ENTRY_BUTTON_ACTIONS: NewEntryButtonAction[] = ["quick", "full"];

// Whether a saved value is one of the allowed ones; other values are never equal to them.
function isOneOf<Value extends string>(values: readonly Value[], value: unknown): value is Value {
  const allowed: readonly unknown[] = values;
  return allowed.includes(value);
}

const { uid } = entityId;

// IDs are random UUIDs; global uniqueness is checked at import and by
// database keys, never by scanning existing IDs here.
function ensureEntityId(value: unknown, prefix: string): string {
  return String(value || "").trim() || uid(prefix);
}

// Callers resolve sources first: the server validates them strictly, the
// browser reads previously stored duplicates leniently. The server also checks the
// morphology tables before this runs (morphology-validation); definitions are read as unknown.
function normalizeEntryFields(entry: EntryInput, sources: EtymologySourceReference[]): Entry {
  const definitionList: readonly unknown[] = Array.isArray(entry.definitions) ? entry.definitions : [];
  const definitions = definitionList.map((definition) => normalizeDefinition(definition)).filter(definitionHasContent);
  const morphologyState = morphologyModel.normalizeEntryMorphologyState(entry);
  return {
    id: entry.id || uid("entry"),
    lemma: entry.lemma || "",
    pronunciation: entry.pronunciation || "",
    tags: tagModel.normalizeTagList(entry.tags),
    definitions,
    etymology: {
      sources,
      description: entry.etymology?.description || "",
    },
    notes: entry.notes || "",
    morphologyMode: morphologyState.morphologyMode,
    morphologyTables: morphologyState.morphologyTables,
    createdAt: entry.createdAt || new Date().toISOString(),
    updatedAt: entry.updatedAt || new Date().toISOString(),
  };
}

// A definition with only tags or examples still exists. One with nothing in it is not
// stored, so morphology matching, the detail view and the editor agree on the definitions.
function definitionHasContent(definition: Definition): boolean {
  return Boolean(definition.meaning.trim() || definition.note.trim() || definition.tags.length || definition.examples.length);
}

function normalizeDefinition(definition: unknown = {}): Definition {
  const source = isPlainRecord(definition) ? definition : {};
  return {
    id: ensureEntityId(source.id, "def"),
    meaning: String(source.meaning || ""),
    note: String(source.note || ""),
    tags: tagModel.normalizeTagList(source.tags),
    examples: normalizeDefinitionExamples(source.examples),
  };
}

// A saved example points at a corpus item; the entry DTO adds the item text
// for display. A new example written in the entry editor has text but no
// item yet, and the server creates the item when the entry is saved.
function normalizeDefinitionExamples(examples: unknown): DefinitionExample[] {
  const itemIds = new Set<string>();
  const list: readonly unknown[] = Array.isArray(examples) ? examples : [];
  return list.flatMap((example) => {
    const source = isPlainRecord(example) ? example : {};
    const itemId = String(source.itemId || "").trim();
    const content = String(source.content || "");
    if (itemId) {
      if (itemIds.has(itemId)) {
        return [];
      }
      itemIds.add(itemId);
      return [{ itemId, content }];
    }
    return content.trim() ? [{ content: content.trim() }] : [];
  });
}

function normalizeDictionarySettings(value: unknown = {}): DictionarySettings {
  const settings = isPlainRecord(value) ? value : {};
  return {
    ...settings,
    glossStyles: normalizeGlossStyles(settings.glossStyles),
    corpusAutoSave: Boolean(settings.corpusAutoSave),
    docsAutoSave: Boolean(settings.docsAutoSave ?? true),
    entryListRawTagDisplay: Boolean(settings.entryListRawTagDisplay),
    entryListRawPartDisplay: Boolean(settings.entryListRawPartDisplay),
    filterMenuRawTagDisplay: Boolean(settings.filterMenuRawTagDisplay),
    entryHoverCardRawTagDisplay: Boolean(settings.entryHoverCardRawTagDisplay),
    entryListTagDisplayLimit: tagModel.normalizeEntryListTagDisplayLimit(settings.entryListTagDisplayLimit),
    entryListTagsIncludeParts: Boolean(settings.entryListTagsIncludeParts ?? true),
    tagListSeparatorStyle: tagModel.normalizeTagListSeparatorStyle(settings.tagListSeparatorStyle),
    entryListTagFiltering: Boolean(settings.entryListTagFiltering ?? true),
    showEmptyEntrySections: Boolean(settings.showEmptyEntrySections),
    entrySectionOrder: normalizeEntrySectionOrder(settings.entrySectionOrder),
    search: entrySearchModel.normalizeEntrySearchSettings(settings.search),
    searchHighlight: Boolean(settings.searchHighlight ?? true),
    partialEditPageSwitchAction: normalizeEditPageSwitchAction(settings.partialEditPageSwitchAction),
    fullEditPageSwitchAction: normalizeEditPageSwitchAction(settings.fullEditPageSwitchAction),
    newEntryButtonAction: normalizeNewEntryButtonAction(settings.newEntryButtonAction),
    allowEmptyPronunciation: Boolean(settings.allowEmptyPronunciation ?? true),
    allowEmptyTags: Boolean(settings.allowEmptyTags ?? true),
    allowEmptyDefinitions: Boolean(settings.allowEmptyDefinitions ?? true),
    ipaKeyboard: ipaModel.normalizeIpaKeyboard(settings.ipaKeyboard),
    ipa: ipaModel.normalizeIpaSettings(settings.ipa),
    toolNavOrder: normalizeToolNavOrder(settings.toolNavOrder),
  };
}

function normalizeEditPageSwitchAction(value: unknown): EditPageSwitchAction {
  return isOneOf(EDIT_PAGE_SWITCH_ACTIONS, value) ? value : "discard";
}

function normalizeNewEntryButtonAction(value: unknown): NewEntryButtonAction {
  return isOneOf(NEW_ENTRY_BUTTON_ACTIONS, value) ? value : "quick";
}

function normalizeGlossFontFamily(value: unknown): GlossFontFamily {
  return isOneOf(GLOSS_FONT_FAMILIES, value) ? value : "serif";
}

function normalizeGlossFontSize(value: unknown): GlossFontSize {
  return isOneOf(GLOSS_FONT_SIZES, value) ? value : "medium";
}

function normalizeGlossStyles(styles: unknown = {}): Record<GlossStyleKey, GlossStyle> {
  const source = isPlainRecord(styles) ? styles : {};
  // Object.fromEntries() over the style keys has exactly those keys.
  return Object.fromEntries(GLOSS_STYLE_KEYS.map((key): [GlossStyleKey, GlossStyle] => {
    const configured = source[key];
    const style = isPlainRecord(configured) ? configured : {};
    // Settings saved before the preamble had its own style used the gla font and size.
    const fontDefaults = key === "preamble" && isPlainRecord(source.gla) ? source.gla : undefined;
    return [key, {
      fontFamily: normalizeGlossFontFamily(style.fontFamily ?? fontDefaults?.fontFamily),
      fontSize: normalizeGlossFontSize(style.fontSize ?? fontDefaults?.fontSize),
      bold: Boolean(style.bold),
      italic: Boolean(style.italic ?? (key === "ft")),
    }];
  })) as Record<GlossStyleKey, GlossStyle>;
}

// Keeps valid items in their saved order, drops unknown and repeated ones,
// and appends any missing defaults.
function normalizeOrderedSubset(value: unknown, defaults: readonly string[]): string[] {
  const source: readonly unknown[] = Array.isArray(value) ? value : [];
  const result: string[] = [];
  source.forEach((item) => {
    const key = String(item || "").trim();
    if (defaults.includes(key) && !result.includes(key)) {
      result.push(key);
    }
  });
  defaults.forEach((key) => {
    if (!result.includes(key)) {
      result.push(key);
    }
  });
  return result;
}

function normalizeToolNavOrder(value: unknown): string[] {
  return normalizeOrderedSubset(value, DEFAULT_TOOL_NAV_ORDER);
}

function normalizeEntrySectionOrder(value: unknown): string[] {
  return normalizeOrderedSubset(value, DEFAULT_ENTRY_SECTION_ORDER);
}

function normalizeDocs(docs: unknown = {}): { markdown: string } {
  const source = isPlainRecord(docs) ? docs : {};
  return {
    markdown: String(source.markdown || ""),
  };
}

function normalizeCorpus(corpus: unknown = {}): { items: CorpusItem[] } {
  const source = isPlainRecord(corpus) ? corpus : {};
  const items: readonly unknown[] = Array.isArray(source.items) ? source.items : [];
  // An item that is not an object has nothing to keep.
  return {
    items: items.filter(isPlainRecord).map((item) => normalizeCorpusItem(item)),
  };
}

function normalizeCorpusItem(item: unknown = {}): CorpusItem {
  const source = isPlainRecord(item) ? item : {};
  const now = new Date().toISOString();
  return {
    id: ensureEntityId(source.id, "corpus-item"),
    name: String(source.name || "").trim(),
    group: String(source.group || "").trim(),
    content: String(source.content || ""),
    createdAt: String(source.createdAt || now),
    updatedAt: String(source.updatedAt || now),
  };
}

function normalizeUiLanguage(value: unknown): "en" | "zh" {
  return value === "en" ? "en" : "zh";
}

function normalizeUiTheme(value: unknown): "dark" | "light" {
  return value === "dark" ? "dark" : "light";
}

function normalizeUiSkin(value: unknown): UiSkin {
  return isOneOf(UI_SKIN_IDS, value) ? value : "classic";
}

function normalizeUiDensity(value: unknown): UiDensity {
  return isOneOf(UI_DENSITIES, value) ? value : "auto";
}

export {
  DEFAULT_ENTRY_SECTION_ORDER,
  DEFAULT_TOOL_NAV_ORDER,
  GLOSS_STYLE_KEYS,
  UI_DENSITIES,
  UI_SKIN_IDS,
  ensureEntityId,
  normalizeCorpus,
  normalizeCorpusItem,
  definitionHasContent,
  normalizeDefinition,
  normalizeDictionarySettings,
  normalizeDocs,
  normalizeEditPageSwitchAction,
  normalizeEntryFields,
  normalizeEntrySectionOrder,
  normalizeGlossFontFamily,
  normalizeGlossFontSize,
  normalizeGlossStyles,
  normalizeNewEntryButtonAction,
  normalizeToolNavOrder,
  normalizeUiDensity,
  normalizeUiLanguage,
  normalizeUiSkin,
  normalizeUiTheme,
  uid,
};
