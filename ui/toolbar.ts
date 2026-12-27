import { computed, nextTick, ref, shallowReactive, shallowRef } from "vue";
import { createEntryConditions, type SearchFields, type SearchSelection } from "../app/workspace/entry-conditions.ts";
import { ENTRY_SEARCH_FIELD_KEYS, type EntrySearchField } from "../lib/entry-search-model.mts";
import type { EntryQuerySort } from "../lib/entry-query-model.mts";
import type { SearchSummary } from "../lib/api-contract.mts";
import type { DictionaryInstance } from "../app/workspace/entry-writes.ts";
import { showToast } from "../app/core/dialogs.ts";
import { formatText } from "../app/core/i18n.ts";
import { appOverlays } from "../app/core/overlays.ts";
import type { TagHint } from "./tooltips.ts";

export type Menu = "search" | "filter" | "sort";
type Opening = { type: Menu; last: boolean };
type Part = { value: string; label: string; hint?: TagHint };
interface Result {
  status: "loading" | "success" | "error";
  total: number;
  searchSummary: SearchSummary | null;
}
interface Controls {
  owner?: DictionaryInstance;
  part: string;
  parts: Part[];
  cycle: boolean;
  title: string;
  filtered: boolean;
}
interface Commands {
  dictionary: Parameters<typeof createEntryConditions>[0];
  refresh(): void;
  searchEdited(): void;
  applyFilter(part: string): Promise<boolean>;
  hideTooltip(): void;
}
const names: Record<EntrySearchField, string> = {
  lemma: "searchFieldLemma", pronunciation: "searchFieldPronunciation",
  tags: "searchFieldTags", definitions: "searchFieldDefinitions", examples: "searchFieldExamples",
  notes: "searchFieldNotes", etymology: "searchFieldEtymology", morphology: "searchFieldMorphology",
};

export function createToolbar(tr: (key: string) => string) {
  const selection = shallowReactive<SearchSelection>({ text: "", sort: "lemmaAsc" });
  const control = shallowReactive({
    part: "", parts: [] as Part[], cycle: false, title: "", filtered: false,
    fields: null as Readonly<SearchFields> | null, defaults: true,
    root: false, expand: false, collapse: false, searching: false,
    status: "" as Result["status"] | "", total: null as number | null,
    summary: null as SearchSummary | null,
  });
  const input = ref<HTMLInputElement>();
  const menu = shallowRef<Opening>();
  const draft = ref("");
  let conditions: ReturnType<typeof createEntryConditions>;
  let commands: Commands;
  let owner: DictionaryInstance | undefined;
  let timer: number | undefined;

  function init(api: Commands) {
    commands = api;
    conditions = createEntryConditions(api.dictionary, selection);
    return conditions;
  }

  function cancelSearch() {
    window.clearTimeout(timer);
    timer = undefined;
  }
  function close() { menu.value = undefined; }
  function open(type: Menu, last = false) {
    if (!commands.dictionary()) return;
    commands.hideTooltip();
    if (type === "filter") draft.value = control.part;
    menu.value = { type, last };
  }
  function toggle(type: Menu) {
    if (menu.value?.type === type) close();
    else open(type);
  }
  async function apply() {
    const opening = menu.value;
    if (opening?.type !== "filter") return;
    const applied = await commands.applyFilter(draft.value);
    if (applied && menu.value === opening) close();
  }
  function configure({ owner: next, ...values }: Controls) {
    if (next !== owner) {
      cancelSearch();
      close();
      owner = next;
      control.total = null;
    }
    // A redraw can bring new counts or labels while the user is choosing
    // a different filter. Never replace that draft with the active value.
    if (!next) close();
    if (menu.value?.type === "filter" && !values.parts.some(row => row.value === draft.value)) close();
    Object.assign(control, values, {
      fields: next ? conditions.fields() : null,
      defaults: !next || conditions.hasDefaultFields(),
    });
  }

  // Retain a previous total only when the two queries count the same unit.
  // Read just the small summary, never make an entire query reactive.
  function result(query: Result | null, root: boolean, expand: boolean, collapse: boolean) {
    const searching = Boolean(conditions.normalizedText());
    const success = query?.status === "success";
    const pending = !query || query.status === "loading";
    const keep = pending && control.root === root && (root || searching || control.filtered);
    control.total = success ? query.total : keep ? control.total : null;
    control.summary = success && searching ? query.searchSummary : null;
    control.status = query?.status ?? "";
    control.searching = searching;
    control.root = root;
    control.expand = expand && success;
    control.collapse = collapse && success;
  }

  const search = computed({
    get: () => selection.text,
    set(value: string) {
      conditions.setText(value);
      commands.searchEdited();
      cancelSearch();
      timer = window.setTimeout(() => {
        timer = undefined;
        commands.refresh();
      }, 250);
    },
  });
  const matches = computed(() => {
    const fields = control.fields;
    if (!fields) return [];
    const counts = new Map(control.summary?.fields.map(item => [item.field, item.entryCount]));
    return ENTRY_SEARCH_FIELD_KEYS.map(field => {
      const { enabled, fuzzy } = fields[field];
      const count = enabled ? counts.get(field) : undefined;
      const loading = enabled && control.searching && (!control.status || control.status === "loading");
      const display = count !== undefined ? String(count) : loading ? "…" : "–";
      const label = tr(names[field]);
      const title = count !== undefined ? formatText("searchFieldMatchCount", { count: display })
        : tr(loading ? "searchFieldMatchLoading" : "searchFieldMatchUnavailable");
      return { field, enabled, fuzzy, label, title, display };
    });
  });
  const summary = computed(() => {
    const enabled = matches.value.filter(row => row.enabled);
    const fuzzy = enabled.filter(row => row.fuzzy).length;
    const fields = enabled.length === ENTRY_SEARCH_FIELD_KEYS.length ? tr("searchSettingsAllFields")
      : enabled.length === 1 ? enabled[0].label : formatText("searchSettingsFieldCount", { count: enabled.length });
    const matching = tr(!fuzzy ? "searchSettingsStrictMatching"
      : fuzzy === enabled.length ? "searchSettingsFuzzyMatching" : "searchSettingsMixedMatching");
    return formatText("searchSettingsSummary", { fields, matching });
  });
  function updateFields() {
    cancelSearch();
    commands.searchEdited();
    commands.refresh();
  }
  function fieldChanged(field: EntrySearchField, key: "enabled" | "fuzzy", event: Event) {
    const target = event.currentTarget;
    if (!owner || !(target instanceof HTMLInputElement)) return;
    const fields = conditions.fields();
    if (key === "enabled" && !target.checked && ENTRY_SEARCH_FIELD_KEYS.filter(name => fields[name].enabled).length === 1) {
      target.checked = true;
      showToast(tr("searchFieldRequired"));
      return;
    }
    conditions.setFields({ ...fields, [field]: { ...fields[field], [key]: target.checked } });
    updateFields();
  }
  function defaults() {
    if (!owner) return;
    conditions.resetFields();
    updateFields();
  }
  function sort(value: EntryQuerySort) {
    close();
    if (selection.sort === value) return;
    conditions.setSort(value);
    cancelSearch();
    commands.refresh();
  }
  async function focus(select = true) {
    await nextTick();
    if (appOverlays.top() || !input.value?.getClientRects().length) return;
    input.value.focus();
    if (select) input.value.select();
  }
  function dispose() { cancelSearch(); close(); }
  return {
    selection, control, matches, summary, search, draft, input, menu,
    init, result, configure, close, open, toggle, apply, fieldChanged, defaults, sort, focus, dispose,
  };
}
