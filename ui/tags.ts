import { isCompositionKey } from "../app/core/dom.ts";
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, shallowRef } from "vue";
import { createInlineEdits, type Edit } from "../app/workspace/inline-edits.ts";
import type { TagActions } from "../app/pages/tags-page.ts";
import type { TagPreferences } from "../app/workspace/tag-api.ts";
import type { TagUsage } from "../app/workspace/tag-usage.ts";
import type { TagRegistryRow, TagUsageRow, TagMove } from "../lib/api-contract.mts";
import type { DictionaryInstance } from "../app/workspace/entry-writes.ts";
import { appConfirm } from "../app/core/dialogs.ts";
import { appOverlays } from "../app/core/overlays.ts";
import { showContextMenu } from "../app/core/context-menu.ts";
import { t, formatText } from "../app/core/i18n.ts";
import { tagMoveStep, tagMoveToIndex, tagHasSeparator } from "../lib/tag-model.mts";
import { normalizeDictionarySettings } from "../lib/dictionary-data-model.mts";

type Placement = Omit<TagMove, "op">;
type Zone = "part" | "general";
type Plan = (rows: readonly TagRegistryRow[]) => Placement | null;
const zone = (part: boolean): Zone => part ? "part" : "general";

export function inlineEdits<K, V>() {
  return createInlineEdits(shallowReactive(new Map<K, Edit<V>>()));
}

function defaultPreferences(): TagPreferences { return normalizeDictionarySettings(); }

export function createTags() {
  const ui = shallowReactive({
    rows: null as TagUsageRow[] | null,
    settings: defaultPreferences(), identity: Symbol(),
    query: "", active: { part: "", general: "" }, compact: false,
    adding: false, addError: "", invalidLimit: false, error: false, highlighted: new Set<string>(),
    owner: undefined as DictionaryInstance | undefined,
  });
  const zones = ref<HTMLElement>(), display = ref<HTMLElement>();
  const labels = inlineEdits<string, string>();
  const colors = inlineEdits<string, boolean>();
  // A pending rename or move can land while a new label is being typed.
  // Removing the input would blur it and submit the unfinished text.
  type LabelPosition = { tag: string; part: boolean; index: number };
  const editing = shallowRef<LabelPosition>();
  const pressed = shallowRef<LabelPosition>();
  const retained = computed(() => pressed.value ?? editing.value);
  let press: AbortController | undefined;

  function releasePress() {
    press?.abort();
    press = undefined;
    pressed.value = undefined;
  }
  onBeforeUnmount(releasePress);

  function holdRow(event: PointerEvent) {
    // When focus leaves a nonmatching row on pointerdown, collapsing it
    // would move the next button out from under the pointer before click.
    if (!editing.value || !event.isPrimary || event.button !== 0) return;
    releasePress();
    pressed.value = editing.value;
    const controller = new AbortController();
    press = controller;
    const options = { signal: controller.signal, capture: true };
    window.addEventListener("pointerup", up => {
      if (up.pointerId !== event.pointerId) return;
      requestAnimationFrame(() => { if (press === controller) releasePress(); });
    }, options);
    window.addEventListener("pointercancel", releasePress, options);
    window.addEventListener("blur", releasePress, { signal: controller.signal });
  }

  const visible = computed(() => {
    const rows = ui.rows || [];
    if (!rows.length || !ui.query) return rows;
    const search = actions.normalize(ui.query);
    const tag = retained.value?.tag;
    return rows.filter(row => row.tag === tag || actions.normalize(row.tag).includes(search)
      || actions.normalize(row.displayLabel).includes(search));
  });
  function rowsInZone(part: boolean) {
    const held = retained.value;
    const rows = visible.value.filter(row => row.partOfSpeech === part && row.tag !== held?.tag);
    if (held?.part === part) {
      // Only presentation is pinned. Labels, counts and queued moves use
      // the server's latest data, and a deleted row stays deleted.
      const current = visible.value.find(row => row.tag === held.tag);
      if (current) rows.splice(held.index, 0, current);
    }
    return rows;
  }
  function editLabel(tag: string, part: boolean, index: number) {
    editing.value = { tag, part, index };
  }
  function leaveRow(event: FocusEvent, tag: string) {
    if (editing.value?.tag !== tag) return;
    if (event.currentTarget instanceof HTMLElement && event.relatedTarget instanceof Node
      && event.currentTarget.contains(event.relatedTarget)) return;
    editing.value = undefined;
  }
  const names = computed(() => {
    const result = new Map<string, string[]>();
    for (const row of ui.rows ?? []) {
      const label = row.displayLabel || row.tag;
      const group = result.get(label);
      if (group) group.push(row.tag);
      else result.set(label, [row.tag]);
    }
    return result;
  });

  let actions: TagActions;
  let addRevision = 0;
  let submittingRevision = -1;
  let pendingReveal = "";
  let focusAdd = false;

  function element(tag: string) {
    return [...(zones.value?.querySelectorAll<HTMLElement>("[data-tag]") ?? [])].find(row => row.dataset.tag === tag);
  }
  function focusIn(row: TagUsageRow) {
    const group = zone(row.partOfSpeech);
    if (ui.active[group] !== row.tag) ui.active = { ...ui.active, [group]: row.tag };
  }
  async function reveal(tag: string) {
    if (ui.query && !visible.value.some(item => item.tag === tag)) {
      const owner = ui.owner;
      ui.query = "";
      await nextTick();
      if (ui.owner !== owner || !ui.rows || appOverlays.top()) return;
    }
    const row = element(tag);
    row?.scrollIntoView({ block: "nearest" });
    row?.focus({ preventScroll: true });
  }
  async function showPending() {
    if (!ui.rows || (!pendingReveal && !focusAdd)) return;
    const owner = ui.owner;
    await nextTick();
    if (owner !== ui.owner || !ui.rows || appOverlays.top() || !zones.value?.getClientRects().length) return;
    if (pendingReveal) {
      element(pendingReveal)?.scrollIntoView({ block: "center" });
      pendingReveal = "";
    }
    if (focusAdd && ui.adding) {
      focusAdd = false;
      zones.value.querySelector<HTMLInputElement>("[data-tag-add]")?.focus();
    }
  }
  function closeAdd() {
    addRevision++;
    focusAdd = ui.adding = false;
    ui.addError = "";
  }
  function leave() {
    releasePress();
    editing.value = undefined;
    ui.invalidLimit = false;
    if (!ui.rows && !ui.error && !ui.highlighted.size && !ui.adding) return;
    ui.rows = null;
    ui.error = false;
    ui.highlighted = new Set();
    pendingReveal = "";
    closeAdd();
    labels.reset();
    colors.reset();
  }
  function present(owner: DictionaryInstance | undefined, usage: TagUsage, settings: TagPreferences) {
    if (ui.owner !== owner) {
      leave();
      ui.owner = owner;
      ui.identity = Symbol();
      ui.query = "";
      ui.active = { part: "", general: "" };
    }
    // A usage refresh does not take the live rows away. Keep their inputs
    // and drag handles during loading, and allow retry after a read failure.
    if (usage.status === "success") ui.rows = usage.rows;
    ui.error = usage.status === "error";
    ui.settings = settings;
    void showPending();
  }
  function highlight(tags: string[]) {
    ui.query = "";
    ui.highlighted = new Set(tags);
    pendingReveal = tags[0] ?? "";
    void showPending();
  }
  // Blur submits labels and limits, but beforeunload can arrive first.
  // Read the native text, including IME input, without causing a blur.
  function hasDraft() {
    if (ui.adding && zones.value?.querySelector<HTMLInputElement>("[data-tag-add]")?.value.trim()) return true;
    const field = document.activeElement;
    if (!(field instanceof HTMLInputElement)) return false;
    if (display.value?.contains(field) && field.dataset.tagPref === "entryListTagDisplayLimit") {
      return field.value.trim() !== String(ui.settings.entryListTagDisplayLimit);
    }
    if (!zones.value?.contains(field) || field.dataset.tagControl !== "label") return false;
    const tag = field.closest<HTMLElement>("[data-tag]")?.dataset.tag;
    const row = ui.rows?.find(item => item.tag === tag);
    return !!row && field.value.trim() !== row.displayLabel;
  }
  function focusOut() {
    const active = document.activeElement;
    if (active instanceof HTMLElement && (zones.value?.contains(active) || display.value?.contains(active))) active.blur();
  }

  function showAdd() {
    focusAdd = ui.adding = true;
    ui.addError = ui.query = "";
    void showPending();
  }
  async function addKey(event: KeyboardEvent) {
    if (isCompositionKey(event)) return;
    if (event.key === "Escape") return closeAdd();
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement) || event.key !== "Enter") return;
    event.preventDefault();
    const tag = input.value.trim();
    if (!tag) return closeAdd();
    if (tagHasSeparator(tag)) {
      ui.addError = "tagManagerAddSeparator";
      return;
    }
    if (ui.rows?.some(row => row.tag === tag)) {
      closeAdd();
      reveal(tag);
      return;
    }
    ui.addError = "";
    const revision = addRevision;
    if (submittingRevision === revision) return;
    submittingRevision = revision;
    try {
      const added = await actions.registry({ op: "add", tag, partOfSpeech: false });
      if (added && addRevision === revision && input.isConnected && input.value.trim() === tag) {
        input.value = "";
        addRevision++;
      }
    } finally {
      if (submittingRevision === revision) submittingRevision = -1;
    }
  }
  function changeLabel(row: TagUsageRow, input: HTMLInputElement) {
    const displayLabel = input.value.trim();
    void labels.commit(row.tag, displayLabel, row.displayLabel,
      () => actions.registry({ op: "update", tag: row.tag, displayLabel }));
  }
  function labelKey(event: KeyboardEvent, row: TagUsageRow) {
    if (isCompositionKey(event) || !(event.currentTarget instanceof HTMLInputElement)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      changeLabel(row, event.currentTarget);
    } else if (event.key === "Escape") labels.discard(row.tag);
  }
  function color(row: TagUsageRow, on: boolean) {
    void colors.commit(row.tag, on, row.color === "red",
      () => actions.registry({ op: "update", tag: row.tag, color: on ? "red" : "" }));
  }

  async function move(tag: string, plan: Plan, fromMenu = false) {
    const owner = ui.owner;
    const focused = document.activeElement;
    const row = element(tag);
    const follow = fromMenu || row === focused;
    let destination: Zone | undefined;
    const changed = await actions.registry(rows => {
      const current = rows.find(item => item.tag === tag);
      if (!current) return null;
      const placement = plan(rows);
      if (!placement) return null;
      const group = rows.filter(item => item.partOfSpeech === placement.partOfSpeech);
      if (current.partOfSpeech === placement.partOfSpeech
        && (group[group.indexOf(current) + 1]?.tag ?? null) === placement.before) return null;
      destination = zone(placement.partOfSpeech);
      return { op: "move", ...placement };
    });
    if (owner !== ui.owner || !changed || !destination) return;
    ui.active = { ...ui.active, [destination]: tag };
    await nextTick();
    if (follow && !editing.value && !appOverlays.top() && ui.owner === owner && zones.value?.getClientRects().length
      && (document.activeElement === document.body || document.activeElement === focused || row?.contains(document.activeElement))) {
      element(tag)?.focus({ preventScroll: true });
    }
  }
  function rowKey(event: KeyboardEvent, row: TagUsageRow) {
    if (event.defaultPrevented || isCompositionKey(event)
      || (event.target instanceof HTMLInputElement && event.target.type === "text")) return;
    const key = ui.compact && event.key === "ArrowLeft" ? "ArrowUp"
      : ui.compact && event.key === "ArrowRight" ? "ArrowDown" : event.key;
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(key)) return;
    if (event.altKey && (key === "ArrowUp" || key === "ArrowDown")) {
      event.preventDefault();
      void move(row.tag, rows => tagMoveStep(rows, row.tag, key === "ArrowUp" ? -1 : 1));
      return;
    }
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    const group = rowsInZone(row.partOfSpeech);
    const index = group.indexOf(row);
    const next = key === "Home" ? group[0] : key === "End" ? group.at(-1) : group[index + (key === "ArrowUp" ? -1 : 1)];
    if (next) reveal(next.tag);
  }

  async function remove(tag: string) {
    const owner = ui.owner;
    const confirmed = await appConfirm(formatText("tagManagerDeleteConfirm", { tag }), {
      title: t("tagManagerDeleteTitle"), danger: true, confirmText: t("delete"),
    });
    if (confirmed && owner === ui.owner) await actions.registry({ op: "delete", tag });
  }
  function menu(event: MouseEvent, row: TagUsageRow) {
    const trigger = event.currentTarget;
    if (!(trigger instanceof HTMLElement)) return;
    if (event.type === "contextmenu" && event.target instanceof HTMLInputElement && event.target.type === "text") return;
    event.preventDefault();
    const rect = trigger.getBoundingClientRect();
    const position = event.type === "contextmenu" ? event : { clientX: rect.left, clientY: rect.bottom + 4 };
    const { tag, partOfSpeech, entryCount } = row;
    const moves: [string, boolean, number][] = [
      ["tagManagerMoveTop", partOfSpeech, 0],
      ["tagManagerMoveBottom", partOfSpeech, Infinity],
      [partOfSpeech ? "tagManagerMoveOutOfParts" : "tagManagerMoveToParts", !partOfSpeech, Infinity],
    ];
    const entries = ui.compact && entryCount ? [{
      key: "entries", label: formatText("tagManagerViewEntries", { count: entryCount }), handler: () => actions.entries(tag),
    }] : [];
    showContextMenu(position, formatText("tagManagerMoreFor", { tag }), [
      ...entries,
      ...moves.map(([key, part, index]) => ({
        key, label: t(key), handler: () => move(tag, rows => tagMoveToIndex(rows, tag, part, index), true),
      })),
      {
        key: "delete", label: t("delete"), danger: true,
        disabledReason: entryCount ? t("tagManagerDeleteInUse") : "", handler: () => remove(tag),
      },
    ], { returnFocus: trigger });
  }

  return {
    ui, zones, display, rowsInZone, names, labels, colors, focusIn, focusOut, hasDraft, highlight, leave, present, reveal,
    init(api: TagActions) { actions = api; },
    retry: () => actions.retry(), entries: (tag: string) => actions.entries(tag),
    preference<K extends keyof TagPreferences>(field: K, value: TagPreferences[K]) { return actions.preference(field, value); },
    showAdd, closeAdd, addKey, addInput() { addRevision++; },
    editLabel, leaveRow, holdRow, changeLabel, labelKey, color, menu, rowKey,
    drop: (tag: string, part: boolean, index: number) => move(tag, rows => tagMoveToIndex(rows, tag, part, index)),
  };
}
