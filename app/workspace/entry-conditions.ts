// The search and the order that the plain list and root mode have in common.
// The fields to search are kept per dictionary until it is deleted or replaced.
import type { DictionarySettings } from "../../lib/dictionary-data-model.mts";
import { normalizeDictionarySettings } from "../../lib/dictionary-data-model.mts";
import type { EntryQuerySort, EntrySearchQuery } from "../../lib/entry-query-model.mts";
import type { EntrySearchSettings, SearchQueryOptions } from "../../lib/entry-search-model.mts";
import { searchSettingsQueryOptions } from "../../lib/entry-search-model.mts";

// A dictionary that is only listed so far has no settings.
type Dictionary = { id: string; settings?: Pick<DictionarySettings, "search"> };
export type SearchFields = EntrySearchSettings["fields"];

const defaults = normalizeDictionarySettings().search;

// The caller may supply a shallow reactive object. The query and the
// view then use exactly the same text and sort, including programmatic
// changes made by report links and dictionary switches.
export interface SearchSelection {
  text: string;
  sort: EntryQuerySort;
}

export function createEntryConditions(
  dictionary: () => Dictionary | null,
  selection: SearchSelection = { text: "", sort: "lemmaAsc" },
) {
  const chosen = new Map<string, SearchFields>();
  let cached: { search: EntrySearchSettings; fields: SearchFields; options: SearchQueryOptions } | null = null;

  const configured = () => dictionary()?.settings?.search ?? defaults;

  // The dictionary's own fields apply from the first time it is searched. A
  // later change of its settings does not replace what this session uses.
  function fields(): Readonly<SearchFields> {
    const current = dictionary();
    if (!current) return defaults.fields;
    const known = chosen.get(current.id);
    if (known) return known;
    const initial = structuredClone(configured().fields);
    chosen.set(current.id, initial);
    return initial;
  }

  function setFields(next: SearchFields) {
    const current = dictionary();
    if (current) chosen.set(current.id, next);
  }

  function resetFields() {
    setFields(structuredClone(configured().fields));
  }

  function hasDefaultFields() {
    return JSON.stringify(fields()) === JSON.stringify(configured().fields);
  }

  function options(): SearchQueryOptions {
    const search = configured();
    const current = fields();
    if (cached?.search !== search || cached.fields !== current) {
      cached = { search, fields: current, options: searchSettingsQueryOptions({ ...search, fields: current }) };
    }
    return cached.options;
  }

  // What the search compares, empty when there is nothing to search for.
  const normalizedText = () => options().normalizeText(selection.text);

  function fieldsKey() {
    const current = options();
    return JSON.stringify([[...current.fields], [...current.fuzzyFields], current.normalization]);
  }

  // Two lists with the same key and dictionary version have the same results.
  const key = () => JSON.stringify([normalizedText(), selection.sort, fieldsKey()]);

  function search(): EntrySearchQuery {
    const current = options();
    return { text: selection.text.trim(), fields: [...current.fields], fuzzyFields: [...current.fuzzyFields] };
  }

  return {
    text: () => selection.text,
    setText(value: string) { selection.text = value; },
    sort: () => selection.sort,
    setSort(value: EntryQuerySort) { selection.sort = value; },
    fields, setFields, resetFields, hasDefaultFields,
    forget(dictionaryId: string) { chosen.delete(dictionaryId); },
    options, normalizedText, fieldsKey, key, search,
  };
}

export type EntryConditions = ReturnType<typeof createEntryConditions>;
