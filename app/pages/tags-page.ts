// The "Tags" page: the tag registry with usage counts, one row per tag in a part-of-speech zone
// and a general zone, every change saved at once, and the tag display preferences. The usage
// counts are shared with the entry filter menu and stay in the shell
// (docs/APP_SHELL_SPEC.md 5.3).
import { currentLanguage, formatText, t } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";
import { appConfirm, hideSideDrawer, showSideDrawer } from "../core/dialogs.js";
import { request, showApiErrorToast } from "../core/api.ts";
import { showContextMenu } from "../core/context-menu.js";
import type { Dictionary, PageDescriptor } from "../core/page-registry.ts";
import type { Dictionaries } from "../workspace/dictionaries.ts";
import type { DictionaryInstance } from "../workspace/entry-writes.ts";
import * as tagModel from "../../lib/tag-model.mts";
import type {
  TagMove,
  TagRegistryChange,
  TagRegistryRow,
  TagUsageRow,
} from "../../lib/api-contract.mts";

// Where a tag goes: a move request without its op.
type TagPlacement = Omit<TagMove, "op">;

// The preferences on the display panel, by their data-tag-pref names.
interface TagDisplaySettings {
  tagListSeparatorStyle: string;
  entryListTagDisplayLimit: number;
  entryListTagsIncludeParts: boolean;
  entryListTagFiltering: boolean;
  entryListRawTagDisplay: boolean;
  entryListRawPartDisplay: boolean;
  filterMenuRawTagDisplay: boolean;
  entryHoverCardRawTagDisplay: boolean;
}
type TagPreference = keyof TagDisplaySettings;

interface TagUsage {
  status: "idle" | "loading" | "success" | "error";
  rows: TagUsageRow[];
}

interface DropSlot {
  top: number;
  bottom: number;
  middleX: number;
  middleY: number;
}

interface DropTarget {
  zone: HTMLElement;
  partOfSpeech: boolean;
  index: number;
  beforeRow: HTMLElement | null;
}

// What app.js passes to init().
interface TagsShell {
  activeDictionary: () => Dictionary | null;
  activeDictionaryInstance: () => DictionaryInstance | undefined;
  isDictionaryLoaded: (instance: DictionaryInstance) => boolean;
  dictionarySettings: (dictionary?: Dictionary | null) => TagDisplaySettings;
  normalize: (value: string) => string;
  stableJson: (value: unknown) => string;
  tagUsage: () => TagUsage;
  startTagUsageCheck: (dictionary: Dictionary | null) => void;
  retryTagUsage: () => void;
  tagsChanged: Dictionaries["tagsChanged"];
  tagPreferencesSaved: Dictionaries["tagPreferencesSaved"];
  showView: (view: string) => Promise<unknown>;
  openTagEntries: (tag: string) => void;
  firstSlotPast: (slots: DropSlot[], isPastPointer: (slot: DropSlot) => boolean) => number;
}

// A node the page's markup provides; a missing or different node is a broken page.
function requiredElement<T extends Element>(selector: string, type: { new (): T; prototype: T }): T {
  const node = document.querySelector(selector);
  if (!(node instanceof type)) throw new Error(`${selector} is not a ${type.name}`);
  return node;
}

function queryDom() {
  return {
    zones: requiredElement("#tagManagerZones", HTMLElement),
    summary: requiredElement("#tagManagerSummary", HTMLElement),
    searchInput: requiredElement("#tagManagerSearchInput", HTMLInputElement),
    viewControl: requiredElement("#tagManagerViewControl", HTMLElement),
    addButton: requiredElement("#tagManagerAddButton", HTMLButtonElement),
    displayToggle: requiredElement("#tagManagerDisplayToggle", HTMLButtonElement),
    displayPanel: requiredElement("#tagManagerDisplayPanel", HTMLElement),
    displayDrawer: requiredElement("#tagDisplayDrawer", HTMLDialogElement),
    displayCloseButton: requiredElement("#tagDisplayCloseButton", HTMLButtonElement),
    limitHint: requiredElement("#entryListTagDisplayLimitHint", HTMLElement),
  };
}

// The listeners are on the page's own elements, and the events they handle start at an element.
function eventElement(event: Event): HTMLElement {
  return event.target as HTMLElement;
}

// The row or tile a control sits in; every control in the zones is inside one.
function rowOf(node: Element): HTMLElement {
  return node.closest<HTMLElement>("[data-tag]")!;
}

function tagOf(node: Element): string {
  return rowOf(node).dataset.tag!;
}

export default (() => {
  let shell: TagsShell;
  let dom: ReturnType<typeof queryDom>;
  const tagManagerState = {
    query: "",
    adding: false,
    addError: "",
    focusAdd: false,
    activeTags: { part: "", general: "" },
    highlighted: new Set<string>(),
    pendingReveal: "",
    view: "list" as "list" | "compact",
  };
  let tagManagerRenderedSignature = "";
  // Keep the rows behind the visible controls during a usage refresh. A
  // blur or menu action still belongs to these rows until the result arrives.
  let displayedRows: TagUsageRow[] | null = null;
  // Registry changes and display options run one at a time. Leaving the
  // page waits for the queue. Saves report their own errors.
  let tagSaveQueue: Promise<unknown> = Promise.resolve();
  let tagDragState: {
    tag: string;
    target: DropTarget | null;
    zones: Map<Element, { rows: HTMLElement[]; slots: DropSlot[] }>;
    marked?: HTMLElement | null;
    markedClass?: string;
  } | null = null;
  let rebuildingTagRows = false;

  function init(shellApi: TagsShell) {
    shell = shellApi;
    dom = queryDom();
    const dockedMediaQuery = window.matchMedia("(min-width: 1025px)");
    dom.searchInput.addEventListener("input", () => {
      tagManagerState.query = dom.searchInput.value;
      renderTagManagerZones();
    });
    dom.viewControl.addEventListener("click", (event) => {
      const button = eventElement(event).closest<HTMLElement>("[data-tag-view]");
      if (!button) {
        return;
      }
      tagManagerState.view = button.dataset.tagView === "compact" ? "compact" : "list";
      renderTagManagerViewControl();
      renderTagManagerZones();
    });
    dom.addButton.addEventListener("click", openTagAddRow);
    dom.displayToggle.addEventListener("click", () => {
      openTagDisplayDrawer();
    });
    dom.displayCloseButton.addEventListener("click", closeTagDisplayDrawer);
    dom.displayDrawer.addEventListener("click", (event) => {
      if (event.target === dom.displayDrawer) {
        closeTagDisplayDrawer();
      }
    });
    dom.displayDrawer.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeTagDisplayDrawer();
    });
    dockedMediaQuery.addEventListener("change", () => {
      if (dockedMediaQuery.matches && dom.displayDrawer.open) {
        const focused = document.activeElement as HTMLElement;
        closeTagDisplayDrawer();
        // The toggle is hidden here, so a field keeps the focus it had.
        focused.focus({ preventScroll: true });
      }
    });
    // The panel holds a select and inputs, each with a data-tag-pref.
    dom.displayPanel.addEventListener("change", (event) => {
      const input = event.target as HTMLInputElement | HTMLSelectElement;
      const field = input.dataset.tagPref as TagPreference | undefined;
      if (field === "entryListTagDisplayLimit") {
        commitTagDisplayLimit(input);
      } else if (field) {
        saveTagPreference(field, input instanceof HTMLInputElement && input.type === "checkbox" ? input.checked : input.value);
      }
    });
    dom.displayPanel.addEventListener("keydown", (event) => {
      const input = event.target as HTMLInputElement;
      if (event.key === "Enter" && input.dataset.tagPref === "entryListTagDisplayLimit") {
        event.preventDefault();
        commitTagDisplayLimit(input);
      }
    });
    dom.zones.addEventListener("click", (event) => {
      const target = eventElement(event);
      if (target.closest("[data-tag-retry]")) {
        shell.retryTagUsage();
        renderTagManagerZones();
        return;
      }
      const control = target.closest<HTMLElement>("[data-tag-control]");
      if (!control) {
        return;
      }
      const tag = tagOf(control);
      if (control.dataset.tagControl === "count") {
        shell.openTagEntries(tag);
      } else if (control.dataset.tagControl === "more") {
        const rect = control.getBoundingClientRect();
        openTagRowMenu(control, { clientX: rect.left, clientY: rect.bottom + 4 });
      } else if (control.dataset.tagControl === "conflict") {
        revealTagRow(control.dataset.tagTarget!);
      }
    });
    // The display name input keeps the browser's own menu, for paste and input methods.
    dom.zones.addEventListener("contextmenu", (event) => {
      const target = eventElement(event);
      const row = target.closest<HTMLElement>("[data-tag]");
      if (row && !target.matches('[data-tag-control="label"]')) {
        event.preventDefault();
        openTagRowMenu(row, event);
      }
    });
    // The color switch, the display name and the add row are inputs.
    dom.zones.addEventListener("change", (event) => {
      const input = event.target as HTMLInputElement;
      if (input.dataset.tagControl === "color") {
        changeTagRegistry({ op: "update", tag: tagOf(input), color: input.checked ? "red" : "" });
      }
    });
    dom.zones.addEventListener("focusin", (event) => {
      const row = eventElement(event).closest<HTMLElement>("[data-tag]");
      if (row) {
        setActiveTagRow(row);
      }
    });
    dom.zones.addEventListener("focusout", (event) => {
      const target = eventElement(event);
      if (target.dataset.tagControl === "label") {
        // A rebuild removes the focused input and puts what was typed into the new one,
        // so the focus has not left the field.
        if (!rebuildingTagRows) {
          commitTagLabel(target as HTMLInputElement);
        }
      } else if (target.matches("[data-tag-add]") && !(target as HTMLInputElement).value.trim()) {
        closeTagAddRow();
      }
    });
    dom.zones.addEventListener("keydown", handleTagZoneKeydown);
    // A drag event always carries its data transfer.
    dom.zones.addEventListener("dragstart", (event) => {
      const handle = eventElement(event).closest(".tag-drag-handle, .tag-tile");
      if (!handle || handle.getAttribute("aria-disabled") === "true") {
        event.preventDefault();
        return;
      }
      const row = rowOf(handle);
      const tag = row.dataset.tag!;
      tagDragState = { tag, target: null, zones: tagDragZones(tag) };
      row.classList.add("dragging");
      event.dataTransfer!.effectAllowed = "move";
      event.dataTransfer!.setData("application/x-conlexicon-tag", tag);
    });
    dom.zones.addEventListener("dragover", (event) => {
      if (!tagDragState) {
        return;
      }
      const target = tagDropTarget(event);
      if (!target) {
        setTagDropMarker(null);
        return;
      }
      event.preventDefault();
      event.dataTransfer!.dropEffect = "move";
      const previous = tagDragState.target;
      if (previous?.zone !== target.zone || previous.index !== target.index) {
        setTagDropMarker(target);
      }
    });
    dom.zones.addEventListener("drop", (event) => {
      if (!tagDragState?.target) {
        return;
      }
      event.preventDefault();
      const { tag, target } = tagDragState;
      finishTagDrag();
      moveTagRow(tagModel.tagMoveToIndex(tagManagerRows(), tag, target.partOfSpeech, target.index));
    });
    dom.zones.addEventListener("dragend", finishTagDrag);
  }

  // Tag manager: one row per registry tag, every change saved at once. Row
  // rendering and the moves it asks for stay apart: tagModel.tagMoveToIndex and
  // tagMoveStep work on tag order alone, whatever the rows look like.
  function tagManagerRows(): TagUsageRow[] {
    return displayedRows ?? [];
  }

  function tagManagerVisibleRows(rows = tagManagerRows()): TagUsageRow[] {
    const query = shell.normalize(tagManagerState.query);
    if (!query) {
      return rows;
    }
    return rows.filter((row) => (
      shell.normalize(row.tag).includes(query) || shell.normalize(row.displayLabel).includes(query)
    ));
  }

  function tagManagerActiveTag(rows: TagUsageRow[], partOfSpeech: boolean): string | undefined {
    const zoneRows = rows.filter((row) => row.partOfSpeech === partOfSpeech);
    const active = tagManagerState.activeTags[partOfSpeech ? "part" : "general"];
    return zoneRows.some((row) => row.tag === active) ? active : zoneRows[0]?.tag;
  }

  function tagShownText(row: TagRegistryRow): string {
    return row.displayLabel || row.tag;
  }

  function tagChipClasses(row: TagRegistryRow): string {
    return ["chip", row.partOfSpeech ? "part-chip" : "", row.color === "red" ? "highlight-tag" : ""]
      .filter(Boolean)
      .join(" ");
  }

  function tagRowHtml(row: TagUsageRow, rows: TagUsageRow[], activeTag: string | undefined): string {
    const active = row.tag === activeTag;
    const controlTabIndex = active ? "" : ' tabindex="-1"';
    const tag = escapeHtml(row.tag);
    const conflicts = row.displayAmbiguous
      ? rows.filter((other) => other !== row && tagShownText(other) === tagShownText(row))
      : [];
    const rowClasses = [
      "tag-row",
      row.entryCount ? "" : "is-unused",
      tagManagerState.highlighted.has(row.tag) ? "is-highlighted" : "",
    ].filter(Boolean).join(" ");
    const dragDisabled = Boolean(tagManagerState.query);
    return `
      <li class="${rowClasses}" data-tag="${tag}" tabindex="${active ? 0 : -1}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">
        <button class="ipa-rule-drag-handle tag-drag-handle" type="button" data-tag-control="handle"${dragDisabled ? ' aria-disabled="true"' : ' draggable="true"'}${controlTabIndex} data-app-tooltip="always" aria-label="${escapeHtml(t(dragDisabled ? "tagManagerDragDisabled" : "tagManagerDrag"))}">⋮⋮</button>
        <span class="tag-row-chip"><span class="${tagChipClasses(row)}" data-app-tooltip="overflow" aria-label="${tag}"><span>${escapeHtml(tagShownText(row))}</span>${row.displayLabel ? `<small class="tag-identity-raw">${tag}</small>` : ""}</span></span>
        <input class="tag-label-input" type="text" data-tag-control="label" value="${escapeHtml(row.displayLabel)}" placeholder="${tag}"${controlTabIndex} aria-label="${escapeHtml(formatText("tagManagerLabelFor", { tag: row.tag }))}">
        <button class="secondary-button tag-count-button" type="button" data-control-tone="neutral" data-tag-control="count"${row.entryCount ? "" : " disabled"}${controlTabIndex} aria-label="${escapeHtml(formatText("tagManagerCountFor", { tag: row.tag, count: row.entryCount }))}">${row.entryCount}</button>
        <label class="switch-label tag-color-switch"><input class="switch" type="checkbox" role="switch" data-tag-control="color"${row.color === "red" ? " checked" : ""}${controlTabIndex}><span>${escapeHtml(t("tagManagerRed"))}</span></label>
        <button class="secondary-button icon-button tag-more-button" type="button" data-control-tone="neutral" data-tag-control="more" aria-haspopup="menu"${controlTabIndex} data-app-tooltip="always" aria-label="${escapeHtml(formatText("tagManagerMoreFor", { tag: row.tag }))}">⋯</button>
        ${conflicts.length ? `<p class="tag-row-note">${conflicts.map((other) => `<button type="button" data-tag-control="conflict" data-tag-target="${escapeHtml(other.tag)}"${controlTabIndex}>${escapeHtml(formatText("tagManagerSameDisplay", { tag: other.tag }))}</button>`).join("")}</p>` : ""}
      </li>
    `;
  }

  // The compact view is for ordering. The tile is the row: it takes the row's
  // focus, drag and menu, so those paths need not know which view is showing.
  function tagTileHtml(row: TagUsageRow, activeTag: string | undefined): string {
    const tag = escapeHtml(row.tag);
    const classes = [
      tagChipClasses(row),
      "tag-tile",
      row.entryCount ? "" : "is-unused",
      tagManagerState.highlighted.has(row.tag) ? "is-highlighted" : "",
    ].filter(Boolean).join(" ");
    return `
      <li class="tag-tile-item">
        <button class="${classes}" type="button" data-tag="${tag}" data-tag-control="more" tabindex="${row.tag === activeTag ? 0 : -1}"${tagManagerState.query ? "" : ' draggable="true"'} aria-haspopup="menu" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" aria-label="${escapeHtml(formatText("tagManagerMoreFor", { tag: row.tag }))}" data-app-tooltip="overflow" data-app-tooltip-label="${tag}"><span class="chip-label" data-tooltip-overflow>${tag}</span></button>
      </li>
    `;
  }

  function tagZoneHtml(partOfSpeech: boolean, rows: TagUsageRow[], visibleRows: TagUsageRow[]): string {
    const compact = tagManagerState.view === "compact";
    const zoneRows = visibleRows.filter((row) => row.partOfSpeech === partOfSpeech);
    const activeTag = tagManagerActiveTag(zoneRows, partOfSpeech);
    const addRow = !partOfSpeech && tagManagerState.adding
      ? `
        <li class="tag-row tag-add-row">
          <input id="tagManagerAddInput" type="text" data-tag-add placeholder="${escapeHtml(t("tagManagerAddPlaceholder"))}" aria-label="${escapeHtml(t("tagManagerAdd"))}" aria-describedby="tagManagerAddError">
          <p class="tag-row-note" id="tagManagerAddError" role="status">${escapeHtml(tagManagerState.addError)}</p>
        </li>
      `
      : "";
    const empty = !zoneRows.length && !addRow
      ? `<p class="tag-zone-empty">${escapeHtml(t(tagManagerState.query ? "tagManagerNoMatch" : (partOfSpeech ? "tagManagerPartZoneEmpty" : "tagManagerGeneralZoneEmpty")))}</p>`
      : "";
    return `
      <section class="settings-section tag-zone" data-surface="content-shell" data-tag-zone="${partOfSpeech ? "part" : "general"}">
        <div class="tag-zone-heading">
          <h3>${escapeHtml(t(partOfSpeech ? "tagManagerPartZone" : "tagManagerGeneralZone"))}</h3>
          <p class="field-help">${escapeHtml(t(partOfSpeech ? "tagManagerPartZoneHelp" : "tagManagerGeneralZoneHelp"))}</p>
        </div>
        ${empty}
        <ul class="tag-zone-list${compact ? " is-compact" : ""}">${zoneRows.map((row) => (compact ? tagTileHtml(row, activeTag) : tagRowHtml(row, rows, activeTag))).join("")}${addRow}</ul>
      </section>
    `;
  }

  function renderTagManagerSummary(rows: TagUsageRow[]) {
    const unused = rows.filter((row) => !row.entryCount).length;
    dom.summary.textContent = formatText("tagManagerSummary", { count: rows.length, unused });
  }

  function tagManagerZonesSignature() {
    const { view, query, adding, addError, highlighted, activeTags } = tagManagerState;
    return shell.stableJson({
      currentLanguage,
      rows: tagManagerRows().map(({ entryCount: _count, ...row }) => row),
      view,
      query,
      adding,
      addError,
      highlighted: [...highlighted],
      activeTags,
    });
  }

  // A rebuild keeps the focused control, and what was typed in it. Rows change
  // from elsewhere too: focus leaving a display name saves it after Tab has
  // already moved on.
  // Inside the zones the focus is on a row or one of its controls; value is the display name's.
  function focusedTagControl() {
    const active = document.activeElement as HTMLInputElement | null;
    const row = active && dom.zones.contains(active) ? active.closest<HTMLElement>("[data-tag]") : null;
    return row && active
      ? { tag: row.dataset.tag!, control: active.dataset.tagControl || "", value: active.value }
      : null;
  }

  function restoreTagControlFocus(focused: ReturnType<typeof focusedTagControl>) {
    const row = focused ? tagRowElement(focused.tag) : null;
    if (!focused || !row) {
      return;
    }
    const control = focused.control ? row.querySelector<HTMLInputElement>(`[data-tag-control="${focused.control}"]`) : row;
    (control || row).focus({ preventScroll: true });
    if (focused.control === "label") {
      (control as HTMLInputElement).value = focused.value;
    }
  }

  function tagRowElement(tag: string): HTMLElement | null {
    return [...dom.zones.querySelectorAll<HTMLElement>("[data-tag]")].find((row) => row.dataset.tag === tag) || null;
  }

  // Changing usage alone must leave the edit controls, selection and
  // browser undo stack in place. Compact tiles only show the unused state.
  function refreshTagCounts(rows: TagUsageRow[]) {
    const counts = new Map(rows.map((row) => [row.tag, row.entryCount]));
    for (const node of dom.zones.querySelectorAll<HTMLElement>("[data-tag]")) {
      const tag = node.dataset.tag!;
      const count = counts.get(tag)!;
      node.classList.toggle("is-unused", !count);
      const button = node.querySelector<HTMLButtonElement>('[data-tag-control="count"]');
      if (button && button.textContent !== String(count)) {
        button.textContent = String(count);
        button.disabled = !count;
        button.setAttribute("aria-label", formatText("tagManagerCountFor", { tag, count }));
      }
    }
  }

  function renderTagManagerZones() {
    const usage = shell.tagUsage();
    const previous = displayedRows;
    if (usage.status === "success") displayedRows = usage.rows;
    if (!displayedRows) {
      tagManagerRenderedSignature = "";
      dom.summary.replaceChildren();
      dom.zones.replaceChildren();
    } else {
      const rows = displayedRows;
      const signature = tagManagerZonesSignature();
      if (signature !== tagManagerRenderedSignature) {
        tagManagerRenderedSignature = signature;
        const focused = focusedTagControl();
        const visibleRows = tagManagerVisibleRows(rows);
        renderTagManagerSummary(rows);
        rebuildingTagRows = true;
        dom.zones.innerHTML = `${tagZoneHtml(true, rows, visibleRows)}${tagZoneHtml(false, rows, visibleRows)}`;
        rebuildingTagRows = false;
        restoreTagControlFocus(focused);
      } else if (rows !== previous) {
        renderTagManagerSummary(rows);
        refreshTagCounts(rows);
      }
    }
    dom.zones.querySelector(".tag-zone-error")?.remove();
    if (usage.status === "error") {
      dom.zones.insertAdjacentHTML("afterbegin", `<div class="tag-zone-error"><p class="muted-text">${escapeHtml(t("tagManagerLoadFailed"))}</p><button class="secondary-button" type="button" data-control-tone="neutral" data-tag-retry>${escapeHtml(t("sourceCandidatesRetry"))}</button></div>`);
    }
    if (!displayedRows) return;
    if (tagManagerState.pendingReveal) {
      const row = tagRowElement(tagManagerState.pendingReveal);
      if (row) {
        tagManagerState.pendingReveal = "";
        row.scrollIntoView({ block: "center" });
      }
    }
    if (tagManagerState.adding && tagManagerState.focusAdd) {
      tagManagerState.focusAdd = false;
      document.querySelector<HTMLInputElement>("#tagManagerAddInput")?.focus();
    }
  }

  function fillTagDisplayPanel(dictionary: Dictionary | null) {
    const settings = shell.dictionarySettings(dictionary);
    dom.displayPanel.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-tag-pref]").forEach((input) => {
      const value = settings[input.dataset.tagPref as TagPreference];
      if (input instanceof HTMLInputElement && input.type === "checkbox") {
        input.checked = Boolean(value);
      } else if (document.activeElement !== input) {
        input.value = String(value);
      }
    });
    dom.limitHint.hidden = true;
  }

  // On narrow layouts the display panel opens in a drawer; the panel itself moves, so its
  // controls stay the same in both places.
  function openTagDisplayDrawer() {
    const drawer = dom.displayDrawer;
    dom.displayPanel.removeAttribute("data-surface");
    drawer.append(dom.displayPanel);
    dom.displayToggle.setAttribute("aria-expanded", "true");
    showSideDrawer(drawer);
    // The scrolling panel itself would take the focus otherwise.
    dom.displayCloseButton.focus();
  }

  function closeTagDisplayDrawer() {
    const drawer = dom.displayDrawer;
    const panel = dom.displayPanel;
    // A field being edited saves when it loses focus.
    if (document.activeElement instanceof HTMLElement && panel.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    hideSideDrawer(drawer);
    panel.dataset.surface = "content-shell";
    drawer.before(panel);
    dom.displayToggle.setAttribute("aria-expanded", "false");
    dom.displayToggle.focus({ preventScroll: true });
  }

  function renderTagManagerViewControl() {
    dom.viewControl.querySelectorAll<HTMLElement>("[data-tag-view]").forEach((button) => {
      const selected = button.dataset.tagView === tagManagerState.view;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-checked", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
  }

  // The shell hides the panel without a dictionary, but the header stays, so its
  // controls are turned off here. Without the server there is no dictionary either.
  function renderTagManagerHeaderControls(available: boolean) {
    dom.searchInput.disabled = !available;
    dom.viewControl.querySelectorAll("button").forEach((button) => {
      button.disabled = !available;
    });
    dom.addButton.disabled = !available;
    dom.displayToggle.disabled = !available;
  }

  function renderTagManager(dictionary: Dictionary | null) {
    renderTagManagerHeaderControls(Boolean(dictionary));
    shell.startTagUsageCheck(dictionary);
    fillTagDisplayPanel(dictionary);
    renderTagManagerViewControl();
    renderTagManagerZones();
  }

  function queueTagSave(save: (instance: DictionaryInstance) => Promise<boolean>) {
    const instance = shell.activeDictionaryInstance();
    const result = tagSaveQueue.then(() => instance && shell.isDictionaryLoaded(instance) ? save(instance) : false);
    tagSaveQueue = result;
    return result;
  }

  function commitFocusedTagControl() {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && (dom.zones.contains(focused) || dom.displayPanel.contains(focused))) {
      focused.blur();
    }
  }

  // A second field can be edited while the first save is pending. Wait
  // through the last blur, including any saves it appends to the queue.
  async function confirmLeaveTagManager() {
    const instance = shell.activeDictionaryInstance();
    commitFocusedTagControl();
    for (;;) {
      const pending = tagSaveQueue;
      await pending;
      if (shell.activeDictionaryInstance() !== instance) return false;
      if (pending !== tagSaveQueue) continue;
      commitFocusedTagControl();
      if (pending === tagSaveQueue) return true;
    }
  }

  // Changes run one at a time, so a quick second drag moves from the first one's
  // result, not from the order it started with.
  function changeTagRegistry(change: TagRegistryChange): Promise<boolean> {
    return queueTagSave(async (dictionary) => {
      try {
        const saved = await request("POST /api/dictionaries/:id/tag-registry/changes", {
          params: { id: dictionary.id },
          body: change,
        });
        const updated = shell.tagsChanged(dictionary, saved);
        if (!updated || shell.activeDictionaryInstance() !== dictionary) return false;
        renderTagManager(updated);
        return true;
      } catch (error) {
        showApiErrorToast(error, "saveFailed");
        renderTagManagerZones();
        return false;
      }
    });
  }

  async function moveTagRow(change: TagPlacement) {
    const row = tagManagerRows().find((item) => item.tag === change.tag)!;
    const zone = tagManagerRows().filter((item) => item.partOfSpeech === change.partOfSpeech);
    const next = zone[zone.indexOf(row) + 1]?.tag ?? null;
    if (row.partOfSpeech === change.partOfSpeech && next === change.before) {
      return;
    }
    const moved = await changeTagRegistry({ op: "move", ...change });
    if (moved) {
      tagManagerState.activeTags[change.partOfSpeech ? "part" : "general"] = change.tag;
      tagManagerRenderedSignature = "";
      renderTagManagerZones();
    }
  }

  // Rows sit in a zone, whose data-tag-zone is "part" or "general".
  function setActiveTagRow(row: HTMLElement) {
    const zone = row.closest<HTMLElement>("[data-tag-zone]")!;
    const zoneKey = zone.dataset.tagZone as "part" | "general";
    if (tagManagerState.activeTags[zoneKey] === row.dataset.tag) {
      return;
    }
    tagManagerState.activeTags[zoneKey] = row.dataset.tag!;
    zone.querySelectorAll<HTMLElement>("[data-tag]").forEach((item) => {
      const active = item === row;
      item.tabIndex = active ? 0 : -1;
      item.querySelectorAll<HTMLElement>("[data-tag-control]").forEach((control) => {
        if (active) {
          control.removeAttribute("tabindex");
        } else {
          control.tabIndex = -1;
        }
      });
    });
    tagManagerRenderedSignature = tagManagerZonesSignature();
  }

  function focusTagRow(tag: string) {
    const row = tagRowElement(tag);
    if (row) {
      setActiveTagRow(row);
      row.focus({ preventScroll: true });
    }
  }

  function revealTagRow(tag: string) {
    tagRowElement(tag)?.scrollIntoView({ block: "nearest" });
    focusTagRow(tag);
  }

  // Opened by the ⋯ button, a click on a tile, or a right click at `position`.
  function openTagRowMenu(trigger: HTMLElement, position: { clientX: number; clientY: number }) {
    const tag = tagOf(trigger);
    const row = tagManagerRows().find((item) => item.tag === tag)!;
    const moves: [string, TagPlacement][] = [
      ["tagManagerMoveTop", tagModel.tagMoveToIndex(tagManagerRows(), tag, row.partOfSpeech, 0)],
      ["tagManagerMoveBottom", tagModel.tagMoveToIndex(tagManagerRows(), tag, row.partOfSpeech, Number.POSITIVE_INFINITY)],
      [
        row.partOfSpeech ? "tagManagerMoveOutOfParts" : "tagManagerMoveToParts",
        tagModel.tagMoveToIndex(tagManagerRows(), tag, !row.partOfSpeech, Number.POSITIVE_INFINITY),
      ],
    ];
    // The compact view has no count button, so the way to the entries moves here.
    const entries = tagManagerState.view === "compact" && row.entryCount
      ? [{
        key: "entries",
        label: formatText("tagManagerViewEntries", { count: row.entryCount }),
        handler: () => shell.openTagEntries(tag),
      }]
      : [];
    // context-menu.js is JavaScript, and TypeScript takes the type of returnFocus from its default, null.
    showContextMenu(position, formatText("tagManagerMoreFor", { tag }), [
      ...entries,
      ...moves.map(([key, change]) => ({
        key,
        label: t(key),
        handler: async () => {
          await moveTagRow(change);
          focusTagRow(tag);
        },
      })),
      {
        key: "delete",
        label: t("delete"),
        danger: true,
        disabledReason: row.entryCount ? t("tagManagerDeleteInUse") : "",
        handler: () => deleteTagRow(tag),
      },
    ], { returnFocus: trigger as unknown as null });
  }

  async function deleteTagRow(tag: string) {
    const confirmed = await appConfirm(formatText("tagManagerDeleteConfirm", { tag }), {
      title: t("tagManagerDeleteTitle"),
      danger: true,
      confirmText: t("delete"),
    });
    if (confirmed) {
      await changeTagRegistry({ op: "delete", tag });
    }
  }

  function commitTagLabel(input: HTMLInputElement) {
    const tag = tagOf(input);
    const row = tagManagerRows().find((item) => item.tag === tag);
    const displayLabel = input.value.trim();
    if (row && displayLabel !== row.displayLabel) {
      changeTagRegistry({ op: "update", tag, displayLabel });
    }
  }

  function openTagAddRow() {
    tagManagerState.adding = true;
    tagManagerState.addError = "";
    tagManagerState.focusAdd = true;
    tagManagerState.query = "";
    dom.searchInput.value = "";
    renderTagManagerZones();
  }

  function closeTagAddRow() {
    tagManagerState.adding = false;
    tagManagerState.addError = "";
    renderTagManagerZones();
  }

  async function commitTagAdd(input: HTMLInputElement) {
    const tag = input.value.trim();
    if (!tag) {
      closeTagAddRow();
      return;
    }
    if (tagModel.tagHasSeparator(tag)) {
      tagManagerState.addError = t("tagManagerAddSeparator");
      const value = input.value;
      tagManagerState.focusAdd = true;
      renderTagManagerZones();
      requiredElement("#tagManagerAddInput", HTMLInputElement).value = value;
      return;
    }
    if (tagManagerRows().some((row) => row.tag === tag)) {
      closeTagAddRow();
      revealTagRow(tag);
      return;
    }
    tagManagerState.addError = "";
    if (await changeTagRegistry({ op: "add", tag, partOfSpeech: false })) {
      tagManagerState.focusAdd = true;
      tagManagerRenderedSignature = "";
      renderTagManagerZones();
    }
  }

  // Called with a saved preference: other settings are not sent, and the server
  // keeps them.
  function saveTagPreference(field: TagPreference, value: string | number | boolean) {
    return queueTagSave(async (dictionary) => {
      try {
        const saved = await request("PUT /api/dictionaries/:id/settings", {
          params: { id: dictionary.id }, body: { [field]: value },
        });
        const updated = shell.tagPreferencesSaved(dictionary, saved);
        if (!updated || shell.activeDictionaryInstance() !== dictionary) return false;
        renderTagManager(updated);
        return true;
      } catch (error) {
        showApiErrorToast(error, "saveFailed");
        fillTagDisplayPanel(shell.activeDictionary());
        return false;
      }
    });
  }

  function commitTagDisplayLimit(input: HTMLInputElement | HTMLSelectElement) {
    const raw = input.value.trim();
    const value = Number.parseInt(raw, 10);
    const valid = /^\d+$/.test(raw)
      && value >= tagModel.MIN_ENTRY_LIST_TAG_DISPLAY_LIMIT
      && value <= tagModel.MAX_ENTRY_LIST_TAG_DISPLAY_LIMIT;
    const saved = shell.dictionarySettings().entryListTagDisplayLimit;
    input.value = String(valid ? value : saved);
    dom.limitHint.hidden = valid;
    if (valid && value !== saved) {
      saveTagPreference("entryListTagDisplayLimit", value);
    }
  }

  async function openTagManager(tags: string[]) {
    tagManagerState.highlighted = new Set(tags);
    tagManagerState.pendingReveal = tags[0] || "";
    tagManagerState.query = "";
    dom.searchInput.value = "";
    await shell.showView("tags");
  }

  // Row positions are read once when a drag starts. Nothing moves during the drag,
  // so each dragover only compares numbers and touches the page when the target
  // changes. Offsets are from the zone's corner, which stays right if the page scrolls.
  function tagDragZones(tag: string) {
    return new Map([...dom.zones.querySelectorAll("[data-tag-zone]")].map((zone) => {
      const origin = zone.getBoundingClientRect();
      const rows = [...zone.querySelectorAll<HTMLElement>("[data-tag]")].filter((row) => row.dataset.tag !== tag);
      const slots = rows.map((row) => {
        const rect = row.getBoundingClientRect();
        return {
          top: rect.top - origin.top,
          bottom: rect.bottom - origin.top,
          middleX: rect.left + rect.width / 2 - origin.left,
          middleY: rect.top + rect.height / 2 - origin.top,
        };
      });
      return [zone, { rows, slots }] as const;
    }));
  }

  // Tiles wrap: one is past the pointer if its line is lower, or if it is further
  // along the pointer's line. Past a line's end is the start of the next line.
  function tagDropIndex(slots: DropSlot[], x: number, y: number): number {
    return shell.firstSlotPast(slots, tagManagerState.view === "compact"
      ? (slot) => y < slot.top || (y < slot.bottom && x < slot.middleX)
      : (slot) => y < slot.middleY);
  }

  // Called while a drag is on, over a zone measured when it started.
  function tagDropTarget(event: DragEvent): DropTarget | null {
    const zone = eventElement(event).closest<HTMLElement>("[data-tag-zone]");
    if (!zone) {
      return null;
    }
    const { rows, slots } = tagDragState!.zones.get(zone)!;
    const origin = zone.getBoundingClientRect();
    const index = tagDropIndex(slots, event.clientX - origin.left, event.clientY - origin.top);
    return {
      zone,
      partOfSpeech: zone.dataset.tagZone === "part",
      index,
      beforeRow: rows[index] || null,
    };
  }

  function setTagDropMarker(target: DropTarget | null) {
    const state = tagDragState!;
    const { marked, markedClass } = state;
    if (markedClass) marked?.classList.remove(markedClass);
    const next = target?.beforeRow || target?.zone || null;
    const nextClass = target?.beforeRow ? "drop-before" : "drop-end";
    next?.classList.add(nextClass);
    state.marked = next;
    state.markedClass = nextClass;
    state.target = target;
  }

  function finishTagDrag() {
    if (!tagDragState) {
      return;
    }
    setTagDropMarker(null);
    dom.zones.querySelector("[data-tag].dragging")?.classList.remove("dragging");
    tagDragState = null;
  }

  function handleTagZoneKeydown(event: KeyboardEvent) {
    const target = eventElement(event);
    const row = target.closest<HTMLElement>("[data-tag]");
    if (target instanceof HTMLInputElement && target.matches("[data-tag-add]")) {
      if (event.isComposing) {
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        commitTagAdd(target);
      } else if (event.key === "Escape") {
        closeTagAddRow();
      }
      return;
    }
    if (!row) {
      return;
    }
    if (target instanceof HTMLInputElement && target.matches('[data-tag-control="label"]')) {
      if (event.isComposing) {
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        commitTagLabel(target);
      } else if (event.key === "Escape") {
        const saved = tagManagerRows().find((item) => item.tag === row.dataset.tag)!;
        target.value = saved.displayLabel;
      }
      return;
    }
    // Tiles wrap in tag order, so both axes step through that order.
    const key = (tagManagerState.view === "compact"
      && ({ ArrowLeft: "ArrowUp", ArrowRight: "ArrowDown" } as Record<string, string>)[event.key]) || event.key;
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(key)) {
      return;
    }
    if (event.altKey && ["ArrowUp", "ArrowDown"].includes(key)) {
      event.preventDefault();
      const change: TagPlacement | null = tagModel.tagMoveStep(tagManagerRows(), row.dataset.tag!, key === "ArrowUp" ? -1 : 1);
      if (change) {
        moveTagRow(change);
      }
      return;
    }
    if (target !== row) {
      return;
    }
    event.preventDefault();
    const rows = [...row.closest("[data-tag-zone]")!.querySelectorAll<HTMLElement>("[data-tag]")];
    const index = rows.indexOf(row);
    const next: HTMLElement | undefined = {
      ArrowUp: rows[index - 1],
      ArrowDown: rows[index + 1],
      Home: rows[0],
      End: rows.at(-1),
    }[key];
    if (next) {
      revealTagRow(next.dataset.tag!);
    }
  }

  return {
    id: "tags",
    init,
    render: (dictionary) => renderTagManager(dictionary),
    confirmLeave: confirmLeaveTagManager,
    renderLocale: () => renderTagManagerZones(),
    onEntryDeleted: (dictionary) => shell.startTagUsageCheck(dictionary),
    onTagUsageLoaded: () => renderTagManagerZones(),
    // open() sets the highlight before switching; any later switch elsewhere clears it.
    onOtherPageShown() {
      displayedRows = null;
      tagManagerState.highlighted = new Set();
    },
    commands: {
      // Opens the page with these tags highlighted and the first one scrolled to.
      open: openTagManager,
    },
  } satisfies PageDescriptor;
})();
