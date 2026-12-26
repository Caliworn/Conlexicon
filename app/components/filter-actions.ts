// Reports, tags and templates describe the same filter. Only the workspace
// applies it and decides whether navigation and a new selection can proceed.
import { normalizeEntryFilter, normalizeEntrySearch, type EntryFilter, type EntrySearchQuery } from "../../lib/entry-query-model.mts";
import type { ResultSource } from "../../lib/api-contract.mts";
import type { FilterVariant, StructureVariant } from "../workspace/entry-filters.ts";

export type FilterTitle = {
  key: string;
  labelKey?: string;
  value?: string;
  valueKey?: string;
  valueType?: "tag" | "tagList";
  values?: string[];
};
export type FilterAction = { type: "active-filter"; variants: FilterVariant[] };
type Condition = {
  titleDescriptor: FilterTitle;
  filter: Partial<EntryFilter>;
  resultCount?: number;
  search?: EntrySearchQuery;
};
type Feature = {
  category: string;
  titleDescriptor: FilterTitle;
  resultCount: number;
  value?: string;
  scope?: string;
};

function value(labelKey: string, value: string, options: Pick<FilterTitle, "valueKey" | "valueType"> = {}): FilterTitle {
  return { key: "activeFilterFieldValue", labelKey, value, ...options };
}

function structure(titleDescriptor: FilterTitle, filter: Partial<EntryFilter>, options: {
  resultCount?: number; variants?: Condition[]; search?: EntrySearchQuery;
} = {}): FilterAction | null {
  if (options.resultCount !== undefined && options.resultCount <= 0) return null;
  const variant = (input: Condition): StructureVariant => {
    const search = input.search ? normalizeEntrySearch(input.search) : null;
    return {
      titleDescriptor: input.titleDescriptor,
      filter: normalizeEntryFilter(input.filter),
      searchScope: search ? { fields: search.fields, fuzzyFields: search.fuzzyFields } : null,
      initialSearchText: search?.text ?? "",
      ...(input.resultCount !== undefined && { available: input.resultCount > 0 }),
    };
  };
  return {
    type: "active-filter",
    variants: [variant({ titleDescriptor, filter, search: options.search }), ...(options.variants ?? []).map(variant)],
  };
}

function feature(source: ResultSource, variants: Feature[], category: string, value = "", scope = ""): FilterAction | null {
  const results = variants.map(row => ({
    resultSource: source, titleDescriptor: row.titleDescriptor, resultCount: row.resultCount,
    category: row.category, value: row.value ?? "", scope: row.scope ?? "",
  }));
  const active = results.find(item => item.category === category && item.value === value && item.scope === scope);
  if (!active || active.resultCount <= 0) return null;
  return { type: "active-filter", variants: [active, ...results.filter(item => item !== active)] };
}

export const FilterActions = { value, structure, feature };
