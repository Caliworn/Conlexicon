// The "Tags" page: the tag registry with usage counts, one row per tag in a part-of-speech zone
// and a general zone, every change saved at once, and the tag display preferences. The usage
// counts are shared with the entry filter menu and stay in the shell
// (docs/APP_SHELL_SPEC.md 5.3).
import { currentLanguage, formatText, t } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";
import { appConfirm, hideSideDrawer, showSideDrawer } from "../core/dialogs.js";
import { api, showApiErrorToast } from "../core/api.js";
import { showContextMenu } from "../core/context-menu.js";

export default (() => {
  const tagModel = window.ConlexiconTags;
  let shell;
  const dom = {};
  const tagManagerState = {
    query: "",
    adding: false,
    addError: "",
    focusAdd: false,
    activeTags: { part: "", general: "" },
    highlighted: new Set(),
    pendingReveal: "",
    view: "list",
  };
  let tagManagerRenderedSignature = "";
  let tagManagerChangeQueue = Promise.resolve();
  let tagDragState = null;
  let rebuildingTagRows = false;

  function init(shellApi) {
    shell = shellApi;
    Object.assign(dom, {
      zones: document.querySelector("#tagManagerZones"),
      summary: document.querySelector("#tagManagerSummary"),
      searchInput: document.querySelector("#tagManagerSearchInput"),
      viewControl: document.querySelector("#tagManagerViewControl"),
      addButton: document.querySelector("#tagManagerAddButton"),
      displayToggle: document.querySelector("#tagManagerDisplayToggle"),
      displayPanel: document.querySelector("#tagManagerDisplayPanel"),
      displayDrawer: document.querySelector("#tagDisplayDrawer"),
      displayCloseButton: document.querySelector("#tagDisplayCloseButton"),
      limitHint: document.querySelector("#entryListTagDisplayLimitHint"),
    });
    const dockedMediaQuery = window.matchMedia("(min-width: 1025px)");
    dom.searchInput.addEventListener("input", () => {
      tagManagerState.query = dom.searchInput.value;
      renderTagManagerZones();
    });
    dom.viewControl.addEventListener("click", (event) => {
      const button = event.target.closest("[data-tag-view]");
      if (!button) {
        return;
      }
      tagManagerState.view = button.dataset.tagView;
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
        const focused = document.activeElement;
        closeTagDisplayDrawer();
        // The toggle is hidden here, so a field keeps the focus it had.
        focused.focus({ preventScroll: true });
      }
    });
    dom.displayPanel.addEventListener("change", (event) => {
      const field = event.target.dataset.tagPref;
      if (field === "entryListTagDisplayLimit") {
        commitTagDisplayLimit(event.target);
      } else if (field) {
        saveTagPreference(field, event.target.type === "checkbox" ? event.target.checked : event.target.value);
      }
    });
    dom.displayPanel.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target.dataset.tagPref === "entryListTagDisplayLimit") {
        event.preventDefault();
        commitTagDisplayLimit(event.target);
      }
    });
    dom.zones.addEventListener("click", (event) => {
      if (event.target.closest("[data-tag-retry]")) {
        shell.resetTagUsageState();
        renderTagManager(shell.activeDictionary());
        return;
      }
      const control = event.target.closest("[data-tag-control]");
      if (!control) {
        return;
      }
      const { tag } = control.closest("[data-tag]").dataset;
      if (control.dataset.tagControl === "count") {
        shell.openTagEntries(tag);
      } else if (control.dataset.tagControl === "more") {
        const rect = control.getBoundingClientRect();
        openTagRowMenu(control, { clientX: rect.left, clientY: rect.bottom + 4 });
      } else if (control.dataset.tagControl === "conflict") {
        revealTagRow(control.dataset.tagTarget);
      }
    });
    // The display name input keeps the browser's own menu, for paste and input methods.
    dom.zones.addEventListener("contextmenu", (event) => {
      const row = event.target.closest("[data-tag]");
      if (row && !event.target.matches('[data-tag-control="label"]')) {
        event.preventDefault();
        openTagRowMenu(row, event);
      }
    });
    dom.zones.addEventListener("change", (event) => {
      if (event.target.dataset.tagControl === "color") {
        const { tag } = event.target.closest("[data-tag]").dataset;
        changeTagRegistry({ op: "update", tag, color: event.target.checked ? "red" : "" });
      }
    });
    dom.zones.addEventListener("focusin", (event) => {
      const row = event.target.closest("[data-tag]");
      if (row) {
        setActiveTagRow(row);
      }
    });
    dom.zones.addEventListener("focusout", (event) => {
      if (event.target.dataset.tagControl === "label") {
        // A rebuild removes the focused input and puts what was typed into the new one,
        // so the focus has not left the field.
        if (!rebuildingTagRows) {
          commitTagLabel(event.target);
        }
      } else if (event.target.matches("[data-tag-add]") && !event.target.value.trim()) {
        closeTagAddRow();
      }
    });
    dom.zones.addEventListener("keydown", handleTagZoneKeydown);
    dom.zones.addEventListener("dragstart", (event) => {
      const handle = event.target.closest(".tag-drag-handle, .tag-tile");
      if (!handle || handle.getAttribute("aria-disabled") === "true") {
        event.preventDefault();
        return;
      }
      const row = handle.closest("[data-tag]");
      tagDragState = { tag: row.dataset.tag, target: null, zones: tagDragZones(row.dataset.tag) };
      row.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-conlexicon-tag", row.dataset.tag);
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
      event.dataTransfer.dropEffect = "move";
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
  function tagManagerRows() {
    return shell.tagUsage().rows;
  }

  function tagManagerVisibleRows(rows = tagManagerRows()) {
    const query = shell.normalize(tagManagerState.query);
    if (!query) {
      return rows;
    }
    return rows.filter((row) => (
      shell.normalize(row.tag).includes(query) || shell.normalize(row.displayLabel).includes(query)
    ));
  }

  function tagManagerActiveTag(rows, partOfSpeech) {
    const zoneRows = rows.filter((row) => row.partOfSpeech === partOfSpeech);
    const active = tagManagerState.activeTags[partOfSpeech ? "part" : "general"];
    return zoneRows.some((row) => row.tag === active) ? active : zoneRows[0]?.tag;
  }

  function tagShownText(row) {
    return row.displayLabel || row.tag;
  }

  function tagChipClasses(row) {
    return ["chip", row.partOfSpeech ? "part-chip" : "", row.color === "red" ? "highlight-tag" : ""]
      .filter(Boolean)
      .join(" ");
  }

  function tagRowHtml(row, rows, activeTag) {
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
  function tagTileHtml(row, activeTag) {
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

  function tagZoneHtml(partOfSpeech, rows, visibleRows) {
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

  function renderTagManagerSummary(rows) {
    const unused = rows.filter((row) => !row.entryCount).length;
    dom.summary.textContent = formatText("tagManagerSummary", { count: rows.length, unused });
  }

  function tagManagerZonesSignature() {
    const { status, rows } = shell.tagUsage();
    const { view, query, adding, addError, highlighted, activeTags } = tagManagerState;
    return shell.stableJson({
      currentLanguage,
      status,
      rows,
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
  function focusedTagControl() {
    const active = document.activeElement;
    const row = dom.zones.contains(active) ? active.closest("[data-tag]") : null;
    return row
      ? { tag: row.dataset.tag, control: active.dataset.tagControl || "", value: active.value }
      : null;
  }

  function restoreTagControlFocus(focused) {
    const row = focused ? tagRowElement(focused.tag) : null;
    if (!row) {
      return;
    }
    const control = focused.control ? row.querySelector(`[data-tag-control="${focused.control}"]`) : row;
    (control || row).focus({ preventScroll: true });
    if (focused.control === "label") {
      control.value = focused.value;
    }
  }

  function tagRowElement(tag) {
    return [...dom.zones.querySelectorAll("[data-tag]")].find((row) => row.dataset.tag === tag) || null;
  }

  function renderTagManagerZones() {
    const signature = tagManagerZonesSignature();
    if (signature !== tagManagerRenderedSignature) {
      tagManagerRenderedSignature = signature;
      const focused = focusedTagControl();
      const rows = tagManagerRows();
      const visibleRows = tagManagerVisibleRows(rows);
      if (shell.tagUsage().status === "error") {
        dom.zones.innerHTML = `<div class="tag-zone-error"><p class="muted-text">${escapeHtml(t("tagManagerLoadFailed"))}</p><button class="secondary-button" type="button" data-control-tone="neutral" data-tag-retry>${escapeHtml(t("sourceCandidatesRetry"))}</button></div>`;
      } else if (shell.tagUsage().status === "success") {
        renderTagManagerSummary(rows);
        rebuildingTagRows = true;
        dom.zones.innerHTML = `${tagZoneHtml(true, rows, visibleRows)}${tagZoneHtml(false, rows, visibleRows)}`;
        rebuildingTagRows = false;
        restoreTagControlFocus(focused);
      }
    }
    if (tagManagerState.pendingReveal) {
      const row = tagRowElement(tagManagerState.pendingReveal);
      if (row) {
        tagManagerState.pendingReveal = "";
        row.scrollIntoView({ block: "center" });
      }
    }
    if (tagManagerState.adding && tagManagerState.focusAdd) {
      tagManagerState.focusAdd = false;
      document.querySelector("#tagManagerAddInput")?.focus();
    }
  }

  function fillTagDisplayPanel(dictionary) {
    const settings = shell.dictionarySettings(dictionary);
    dom.displayPanel.querySelectorAll("[data-tag-pref]").forEach((input) => {
      if (input.type === "checkbox") {
        input.checked = settings[input.dataset.tagPref];
      } else if (document.activeElement !== input) {
        input.value = settings[input.dataset.tagPref];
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
    if (panel.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    hideSideDrawer(drawer);
    panel.dataset.surface = "content-shell";
    drawer.before(panel);
    dom.displayToggle.setAttribute("aria-expanded", "false");
    dom.displayToggle.focus({ preventScroll: true });
  }

  function renderTagManagerViewControl() {
    dom.viewControl.querySelectorAll("[data-tag-view]").forEach((button) => {
      const selected = button.dataset.tagView === tagManagerState.view;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-checked", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
  }

  // The shell hides the panel without a dictionary, but the header stays, so its
  // controls are turned off here. Without the server there is no dictionary either.
  function renderTagManagerHeaderControls(available) {
    dom.searchInput.disabled = !available;
    dom.viewControl.querySelectorAll("button").forEach((button) => {
      button.disabled = !available;
    });
    dom.addButton.disabled = !available;
    dom.displayToggle.disabled = !available;
  }

  function renderTagManager(dictionary) {
    renderTagManagerHeaderControls(Boolean(dictionary));
    shell.startTagUsageCheck(dictionary);
    fillTagDisplayPanel(dictionary);
    renderTagManagerViewControl();
    renderTagManagerZones();
  }

  function tagRegistryWithoutCounts(rows) {
    return rows.map(({ entryCount: _entryCount, ...row }) => row);
  }

  // Changes run one at a time, so a quick second drag moves from the first one's
  // result, not from the order it started with.
  function changeTagRegistry(change) {
    const dictionary = shell.activeDictionary();
    tagManagerChangeQueue = tagManagerChangeQueue.then(async () => {
      try {
        const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/tag-registry/changes`, {
          method: "POST",
          body: JSON.stringify(change),
        });
        const updated = shell.updateLoadedDictionary(dictionary.id, {
          updatedAt: saved.updatedAt,
          tagRegistry: tagRegistryWithoutCounts(saved.tagRegistry),
        });
        shell.resetEntryReadStateAfterSave();
        shell.setTagUsageRows(updated, saved.tagRegistry);
        shell.render();
        return true;
      } catch (error) {
        showApiErrorToast(error, "saveFailed");
        renderTagManagerZones();
        return false;
      }
    });
    return tagManagerChangeQueue;
  }

  async function moveTagRow(change) {
    const row = tagManagerRows().find((item) => item.tag === change.tag);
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

  function setActiveTagRow(row) {
    const zoneKey = row.closest("[data-tag-zone]").dataset.tagZone;
    if (tagManagerState.activeTags[zoneKey] === row.dataset.tag) {
      return;
    }
    tagManagerState.activeTags[zoneKey] = row.dataset.tag;
    row.closest("[data-tag-zone]").querySelectorAll("[data-tag]").forEach((item) => {
      const active = item === row;
      item.tabIndex = active ? 0 : -1;
      item.querySelectorAll("[data-tag-control]").forEach((control) => {
        if (active) {
          control.removeAttribute("tabindex");
        } else {
          control.tabIndex = -1;
        }
      });
    });
    tagManagerRenderedSignature = tagManagerZonesSignature();
  }

  function focusTagRow(tag) {
    const row = tagRowElement(tag);
    if (row) {
      setActiveTagRow(row);
      row.focus({ preventScroll: true });
    }
  }

  function revealTagRow(tag) {
    tagRowElement(tag)?.scrollIntoView({ block: "nearest" });
    focusTagRow(tag);
  }

  // Opened by the ⋯ button, a click on a tile, or a right click at `position`.
  function openTagRowMenu(trigger, position) {
    const { tag } = trigger.closest("[data-tag]").dataset;
    const row = tagManagerRows().find((item) => item.tag === tag);
    const moves = [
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
    ], { returnFocus: trigger });
  }

  async function deleteTagRow(tag) {
    const confirmed = await appConfirm(formatText("tagManagerDeleteConfirm", { tag }), {
      title: t("tagManagerDeleteTitle"),
      danger: true,
      confirmText: t("delete"),
    });
    if (confirmed) {
      await changeTagRegistry({ op: "delete", tag });
    }
  }

  function commitTagLabel(input) {
    const { tag } = input.closest("[data-tag]").dataset;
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

  async function commitTagAdd(input) {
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
      document.querySelector("#tagManagerAddInput").value = value;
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
  async function saveTagPreference(field, value) {
    const dictionary = shell.activeDictionary();
    try {
      const saved = await api(`/api/dictionaries/${encodeURIComponent(dictionary.id)}/settings`, {
        method: "PUT",
        body: JSON.stringify({ [field]: value }),
      });
      const rows = tagManagerRows();
      shell.applyDictionaryModulePayload(saved);
      shell.resetEntryReadStateAfterSave();
      shell.setTagUsageRows(shell.activeDictionary(), rows);
      shell.render();
    } catch (error) {
      showApiErrorToast(error, "saveFailed");
      fillTagDisplayPanel(shell.activeDictionary());
    }
  }

  function commitTagDisplayLimit(input) {
    const raw = input.value.trim();
    const value = Number.parseInt(raw, 10);
    const valid = /^\d+$/.test(raw)
      && value >= tagModel.MIN_ENTRY_LIST_TAG_DISPLAY_LIMIT
      && value <= tagModel.MAX_ENTRY_LIST_TAG_DISPLAY_LIMIT;
    const saved = shell.dictionarySettings().entryListTagDisplayLimit;
    input.value = valid ? value : saved;
    dom.limitHint.hidden = valid;
    if (valid && value !== saved) {
      saveTagPreference("entryListTagDisplayLimit", value);
    }
  }

  async function openTagManager(tags) {
    tagManagerState.highlighted = new Set(tags);
    tagManagerState.pendingReveal = tags[0] || "";
    tagManagerState.query = "";
    dom.searchInput.value = "";
    await shell.showView("tags");
  }

  // Row positions are read once when a drag starts. Nothing moves during the drag,
  // so each dragover only compares numbers and touches the page when the target
  // changes. Offsets are from the zone's corner, which stays right if the page scrolls.
  function tagDragZones(tag) {
    return new Map([...dom.zones.querySelectorAll("[data-tag-zone]")].map((zone) => {
      const origin = zone.getBoundingClientRect();
      const rows = [...zone.querySelectorAll("[data-tag]")].filter((row) => row.dataset.tag !== tag);
      const slots = rows.map((row) => {
        const rect = row.getBoundingClientRect();
        return {
          top: rect.top - origin.top,
          bottom: rect.bottom - origin.top,
          middleX: rect.left + rect.width / 2 - origin.left,
          middleY: rect.top + rect.height / 2 - origin.top,
        };
      });
      return [zone, { rows, slots }];
    }));
  }

  // Tiles wrap: one is past the pointer if its line is lower, or if it is further
  // along the pointer's line. Past a line's end is the start of the next line.
  function tagDropIndex(slots, x, y) {
    return shell.firstSlotPast(slots, tagManagerState.view === "compact"
      ? (slot) => y < slot.top || (y < slot.bottom && x < slot.middleX)
      : (slot) => y < slot.middleY);
  }

  function tagDropTarget(event) {
    const zone = event.target.closest("[data-tag-zone]");
    if (!zone) {
      return null;
    }
    const { rows, slots } = tagDragState.zones.get(zone);
    const origin = zone.getBoundingClientRect();
    const index = tagDropIndex(slots, event.clientX - origin.left, event.clientY - origin.top);
    return {
      zone,
      partOfSpeech: zone.dataset.tagZone === "part",
      index,
      beforeRow: rows[index] || null,
    };
  }

  function setTagDropMarker(target) {
    const { marked, markedClass } = tagDragState;
    marked?.classList.remove(markedClass);
    const next = target?.beforeRow || target?.zone || null;
    const nextClass = target?.beforeRow ? "drop-before" : "drop-end";
    next?.classList.add(nextClass);
    tagDragState.marked = next;
    tagDragState.markedClass = nextClass;
    tagDragState.target = target;
  }

  function finishTagDrag() {
    if (!tagDragState) {
      return;
    }
    setTagDropMarker(null);
    dom.zones.querySelector("[data-tag].dragging")?.classList.remove("dragging");
    tagDragState = null;
  }

  function handleTagZoneKeydown(event) {
    const row = event.target.closest("[data-tag]");
    if (event.target.matches("[data-tag-add]")) {
      if (event.isComposing) {
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        commitTagAdd(event.target);
      } else if (event.key === "Escape") {
        closeTagAddRow();
      }
      return;
    }
    if (!row) {
      return;
    }
    if (event.target.matches('[data-tag-control="label"]')) {
      if (event.isComposing) {
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        commitTagLabel(event.target);
      } else if (event.key === "Escape") {
        const saved = tagManagerRows().find((item) => item.tag === row.dataset.tag);
        event.target.value = saved.displayLabel;
      }
      return;
    }
    // Tiles wrap in tag order, so both axes step through that order.
    const key = (tagManagerState.view === "compact"
      && { ArrowLeft: "ArrowUp", ArrowRight: "ArrowDown" }[event.key]) || event.key;
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(key)) {
      return;
    }
    if (event.altKey && ["ArrowUp", "ArrowDown"].includes(key)) {
      event.preventDefault();
      const change = tagModel.tagMoveStep(tagManagerRows(), row.dataset.tag, key === "ArrowUp" ? -1 : 1);
      if (change) {
        moveTagRow(change);
      }
      return;
    }
    if (event.target !== row) {
      return;
    }
    event.preventDefault();
    const rows = [...row.closest("[data-tag-zone]").querySelectorAll("[data-tag]")];
    const index = rows.indexOf(row);
    const target = {
      ArrowUp: rows[index - 1],
      ArrowDown: rows[index + 1],
      Home: rows[0],
      End: rows.at(-1),
    }[key];
    if (target) {
      revealTagRow(target.dataset.tag);
    }
  }

  return {
    id: "tags",
    init,
    render: (dictionary) => renderTagManager(dictionary),
    renderLocale: () => renderTagManagerZones(),
    onTagUsageLoaded: () => renderTagManagerZones(),
    // open() sets the highlight before switching; any later switch elsewhere clears it.
    onOtherPageShown() {
      tagManagerState.highlighted = new Set();
    },
    commands: {
      // Opens the page with these tags highlighted and the first one scrolled to.
      open: openTagManager,
    },
  };
})();
