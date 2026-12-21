// Quick entry: the overlay that creates entries one after another from the keyboard, with
// field hints and suggestions, optional definition tags, and the list of recently created
// entries. Any page can open it with the new-entry shortcut; it switches to the entry page
// first. app.js passes in what it needs from the entry area through init() before anything here
// runs.
import { formatText, t } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";
import { appOverlays } from "../core/overlays.ts";
import { appConfirm, showToast } from "../core/dialogs.js";
import { api, apiErrorToastMessage } from "../core/api.ts";

export const QuickEntry = (() => {
  let shell;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    sideColumnQuery = window.matchMedia("(min-width: 900px)");
    dom.dialog = document.querySelector("#quickEntryDialog");
    dom.panel = document.querySelector("#quickEntryPanel");
    dom.recentToggle = document.querySelector("#quickEntryRecentToggle");
    dom.recentSummary = document.querySelector("#quickEntryRecentSummary");
    dom.recentScroller = document.querySelector("#quickEntryRecentScroller");
    dom.recentList = document.querySelector("#quickEntryRecentList");
    dom.recentStatus = document.querySelector("#quickEntryRecentStatus");
    dom.announcement = document.querySelector("#quickEntryAnnouncement");
    dom.fields = document.querySelector("#quickEntryFields");
    dom.definitionTagsInput = document.querySelector("#quickEntryDefinitionTagsInput");
    dom.message = document.querySelector("#quickEntryMessage");
    dom.closeButton = document.querySelector("#closeQuickEntryButton");
    dom.fullEditButton = document.querySelector("#quickEntryFullEditButton");
    dom.submitButton = document.querySelector("#quickEntrySubmitButton");
    dom.panel.addEventListener("keydown", handleQuickEntryKeydown);
    dom.fields.addEventListener("input", (event) => quickEntryEdited(event.target));
    dom.fields.addEventListener("compositionstart", (event) => {
      quickEntryState.submitting?.delete(event.target);
    });
    // aria-disabled keeps the tooltip reachable; the click (also sent by Space)
    // is cancelled here.
    dom.definitionTagsInput.addEventListener("click", (event) => {
      if (dom.definitionTagsInput.getAttribute("aria-disabled") === "true") {
        event.preventDefault();
      }
    });
    dom.definitionTagsInput.addEventListener("change", toggleQuickEntryDefinitionTags);
    dom.fields.addEventListener("focusin", (event) => {
      const index = quickEntryFieldIndex(event.target);
      if (index !== quickEntryState.current) {
        // Native focus already carries a caret or selection. Only update the rows.
        const { removed, keepIndex } = pruneEmptyQuickEntryDefinitions(index);
        quickEntryState.current = keepIndex;
        if (removed) renderQuickEntryFields();
        else updateQuickEntryRowState();
      }
    });
    dom.recentList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-quick-entry-open]");
      if (button) {
        void openQuickEntryCreatedEntry(button.dataset.quickEntryOpen);
      }
    });
    dom.recentStatus.addEventListener("click", (event) => {
      if (event.target.closest("[data-quick-entry-recent-retry]")) {
        void loadQuickEntryRecentPage(!quickEntryState.recent.earlierCount);
      }
    });
    dom.recentToggle.addEventListener("click", toggleQuickEntryRecent);
    dom.recentScroller.addEventListener("scroll", loadQuickEntryRecentPageNearEnd, { passive: true });
    sideColumnQuery.addEventListener("change", () => {
      if (quickEntryIsOpen()) {
        ensureQuickEntryRecentLoaded();
      }
    });
    dom.closeButton.addEventListener("click", () => requestCloseQuickEntry());
    dom.fullEditButton.addEventListener("click", () => transferQuickEntryToFullEditor());
    dom.submitButton.addEventListener("click", () => submitQuickEntry());
  }

  // Matches the styles.css breakpoint that puts recent entries beside the fields; created in init.
  let sideColumnQuery;
  const QUICK_ENTRY_RECENT_PAGE_SIZE = 50;
  // Distance from the list's end, in pixels, at which the next page loads.
  const QUICK_ENTRY_RECENT_LOAD_MARGIN = 160;
  let quickEntryState = null;
  // Set while quick entry is open.
  let quickEntryLayer = null;
  let quickEntryRecentRequestSerial = 0;
  // Tags of the last entry created through the overlay, scoped to its dictionary.
  let quickEntryLastTags = { dictionary: null, tags: [] };

  // Whether definition tag rows are shown; kept for the page session only.
  let quickEntryDefinitionTagsShown = false;

  // A field keeps its own control. Definition numbers can change while a
  // request is in flight, so neither the row index nor the text identifies it.
  function createQuickInput(maxLength) {
    const row = document.createElement("label");
    row.className = "quick-entry-row";
    const label = document.createElement("span");
    label.className = "quick-entry-label";
    // A single-line textarea leaves room for stacked IPA diacritics.
    const input = document.createElement("textarea");
    input.className = "ipa-single-line quick-entry-input";
    input.rows = 1;
    input.autocomplete = "off";
    input.spellcheck = false;
    if (maxLength) input.maxLength = maxLength;
    const hint = document.createElement("span");
    hint.className = "quick-entry-hint";
    hint.setAttribute("aria-hidden", "true");
    row.append(label, input, hint);
    return input;
  }

  function createQuickEntryDefinition() {
    return { meaning: createQuickInput(), tags: createQuickInput(180) };
  }

  function createQuickEntryDraft() {
    return {
      lemma: createQuickInput(80),
      pronunciation: createQuickInput(120),
      tags: createQuickInput(180),
      definitions: [createQuickEntryDefinition()],
    };
  }

  function quickEntryIsOpen() {
    return Boolean(quickEntryLayer);
  }

  function quickEntryDefinitionHasContent(definition) {
    return Boolean(definition.meaning.value.trim() || definition.tags.value.trim());
  }

  function quickEntryHasDefinitionTags() {
    return quickEntryState.draft.definitions.some((definition) => definition.tags.value.trim());
  }

  function quickEntryHasDraft() {
    const state = quickEntryState;
    if (!state) return false;
    const { draft } = state;
    return Boolean(state.submitting || state.unconfirmed || draft.lemma.value.trim()
      || draft.pronunciation.value.trim() || draft.tags.value.trim()
      || draft.definitions.some(quickEntryDefinitionHasContent));
  }

  function quickEntryFields(showTags = quickEntryDefinitionTagsShown) {
    const draft = quickEntryState.draft;
    return [
      { key: "lemma", label: t("lemma"), input: draft.lemma },
      { key: "pronunciation", label: t("pronunciation"), input: draft.pronunciation },
      { key: "tags", label: t("tagsLabel"), input: draft.tags },
      ...draft.definitions.flatMap((definition, definitionIndex) => [
        ...(showTags ? [{
          key: "definitionTags", definitionIndex, input: definition.tags,
          label: formatText("quickEntryDefinitionTagsLabel", { n: definitionIndex + 1 }),
        }] : []),
        {
          key: "definition", definitionIndex, input: definition.meaning,
          label: formatText("quickEntryDefinitionLabel", { n: definitionIndex + 1 }),
        },
      ]),
    ];
  }

  function quickEntryEdited(input) {
    // Deleting the mark also protects a value retyped exactly as submitted.
    quickEntryState.submitting?.delete(input);
    setQuickEntryMessage();
    updateQuickEntryRowState();
    updateQuickEntryDefinitionTagsSwitch();
  }

  // The nearest non-empty tag row above; the first definition has no suggestion.
  function quickEntryDefinitionTagsSuggestion(definitionIndex) {
    return quickEntryState.draft.definitions
      .slice(0, definitionIndex)
      .reverse()
      .find((definition) => shell.parseTagListText(definition.tags.value).length)?.tags.value || "";
  }

  function quickEntryFieldInputs() {
    return [...dom.fields.querySelectorAll("[data-quick-entry-index]")];
  }

  function quickEntryFieldIndex(input) {
    return Number(input.dataset.quickEntryIndex);
  }

  function quickEntryLastTagsForActiveDictionary() {
    return quickEntryLastTags.dictionary === shell.activeDictionaryInstance() ? quickEntryLastTags.tags : [];
  }

  function quickEntryHint(field) {
    if (field.key === "pronunciation" && !field.input.value) {
      return t("quickEntryHintIpa");
    }
    const lastTags = quickEntryLastTagsForActiveDictionary();
    if (field.key === "tags" && !field.input.value && lastTags.length) {
      return formatText("quickEntryHintTags", { tags: shell.serializeTagList(lastTags) });
    }
    if (field.key === "definitionTags" && !field.input.value) {
      const suggestion = quickEntryDefinitionTagsSuggestion(field.definitionIndex);
      return suggestion ? formatText("quickEntryHintTags", { tags: shell.serializeTagList(shell.parseTagListText(suggestion)) }) : "";
    }
    if (field.key === "definition" && !field.input.value) {
      const tagsEmpty = !quickEntryState.draft.definitions[field.definitionIndex].tags.value.trim();
      return field.definitionIndex > 0 && tagsEmpty ? t("quickEntryHintRemoveDefinition") : "";
    }
    if (field.key === "definition" && field.definitionIndex === quickEntryState.draft.definitions.length - 1) {
      return t("quickEntryHintSubmit");
    }
    return "";
  }

  function updateQuickEntryRowState() {
    const fields = quickEntryFields();
    dom.fields.querySelectorAll(".quick-entry-row").forEach((row, index) => {
      const current = index === quickEntryState.current;
      row.classList.toggle("is-current", current);
      row.querySelector(".quick-entry-hint").textContent = current ? quickEntryHint(fields[index]) : "";
    });
  }

  function renderQuickEntryFields() {
    const settings = shell.dictionarySettings();
    const rows = quickEntryFields().map((field, index) => {
      const { input } = field;
      input.dataset.quickEntryIndex = String(index);
      const required = quickEntryFieldIsRequired(field, settings);
      if (required) input.setAttribute("aria-required", "true");
      else input.removeAttribute("aria-required");
      input.placeholder = required ? t("quickEntryRequiredPlaceholder") : "";
      const row = input.parentElement;
      row.querySelector(".quick-entry-label").textContent = field.label;
      return row;
    });
    // Rows only appear or disappear. Leave the other controls attached
    // so the active one keeps its native selection and undo history.
    const keep = new Set(rows);
    for (const row of [...dom.fields.children]) {
      if (!keep.has(row)) row.remove();
    }
    rows.forEach((row, index) => {
      const next = dom.fields.children[index];
      if (row !== next) dom.fields.insertBefore(row, next || null);
    });
    updateQuickEntryRowState();
  }

  function focusQuickEntryField(index) {
    const input = quickEntryFieldInputs()[index];
    quickEntryState.current = index;
    updateQuickEntryRowState();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  function setQuickEntryMessage(message = "") {
    dom.message.textContent = message;
  }

  // Extra definitions left empty (meaning and tags) disappear once focus leaves
  // them; the first definition always stays. Returns the kept field's new index.
  function pruneEmptyQuickEntryDefinitions(keepIndex) {
    const keepField = quickEntryFields()[keepIndex];
    const definitions = quickEntryState.draft.definitions;
    const keepDefinition = definitions[keepField?.definitionIndex];
    const remaining = definitions.filter((definition, definitionIndex) => (
      definitionIndex === 0 || definition === keepDefinition || quickEntryDefinitionHasContent(definition)
    ));
    if (remaining.length === definitions.length) {
      return { removed: false, keepIndex };
    }
    quickEntryState.draft.definitions = remaining;
    if (!keepDefinition) {
      return { removed: true, keepIndex };
    }
    const definitionIndex = remaining.indexOf(keepDefinition);
    return {
      removed: true,
      keepIndex: quickEntryFields().findIndex((field) => (
        field.key === keepField.key && field.definitionIndex === definitionIndex
      )),
    };
  }

  function moveQuickEntryFocus(index) {
    const { removed, keepIndex } = pruneEmptyQuickEntryDefinitions(index);
    if (removed) {
      renderQuickEntryFields();
    }
    focusQuickEntryField(keepIndex);
  }

  function quickEntryFieldIsRequired(field, settings) {
    return field.key === "lemma"
      || (field.key === "pronunciation" && !settings.allowEmptyPronunciation)
      || (field.key === "tags" && !settings.allowEmptyTags)
      || (field.key === "definition" && field.definitionIndex === 0 && !settings.allowEmptyDefinitions);
  }

  function quickEntryEntryDraft() {
    const draft = quickEntryState.draft;
    return shell.createEntryDraft({
      lemma: draft.lemma.value.trim(),
      pronunciation: draft.pronunciation.value.trim(),
      tags: shell.parseTagListText(draft.tags.value),
      definitions: draft.definitions
        .map((definition) => ({
          meaning: definition.meaning.value.trim(),
          note: "",
          tags: shell.parseTagListText(definition.tags.value),
        }))
        .filter((definition) => definition.meaning || definition.tags.length),
    });
  }

  // Fills the suggestion for an empty IPA or tags field; returns whether the
  // Tab key was consumed.
  function fillQuickEntrySuggestion(field, input) {
    if (input.value) {
      return false;
    }
    if (field.key === "pronunciation") {
      const lemma = quickEntryState.draft.lemma.value.trim();
      if (!lemma) {
        setQuickEntryMessage(t("ipaNeedsLemma"));
        return true;
      }
      input.value = shell.generateIpaFromLemma(lemma);
    } else if (field.key === "tags" && quickEntryLastTagsForActiveDictionary().length) {
      input.value = shell.serializeTagList(quickEntryLastTagsForActiveDictionary());
    } else if (field.key === "definitionTags" && quickEntryDefinitionTagsSuggestion(field.definitionIndex)) {
      input.value = shell.serializeTagList(shell.parseTagListText(quickEntryDefinitionTagsSuggestion(field.definitionIndex)));
    } else {
      return false;
    }
    quickEntryEdited(input);
    return true;
  }

  function handleQuickEntryFieldEnter(field, index) {
    if (field.key !== "definition") {
      moveQuickEntryFocus(index + 1);
      return;
    }
    if (!field.input.value.trim()) {
      return;
    }
    const definitions = quickEntryState.draft.definitions;
    if (field.definitionIndex === definitions.length - 1) {
      definitions.push(createQuickEntryDefinition());
      renderQuickEntryFields();
    }
    moveQuickEntryFocus(index + 1);
  }

  // Removes an empty extra definition with its tag row; focus goes to the field
  // before both.
  function removeQuickEntryDefinition(field) {
    quickEntryState.draft.definitions.splice(field.definitionIndex, 1);
    renderQuickEntryFields();
    const fields = quickEntryFields();
    const previous = field.definitionIndex - 1;
    focusQuickEntryField(fields.findIndex((candidate) => (
      candidate.key === "definition" && candidate.definitionIndex === previous
    )));
  }

  function updateQuickEntryDefinitionTagsSwitch() {
    const input = dom.definitionTagsInput;
    const locked = quickEntryDefinitionTagsShown && quickEntryHasDefinitionTags();
    input.checked = quickEntryDefinitionTagsShown;
    if (locked) {
      input.setAttribute("aria-disabled", "true");
      input.dataset.appTooltip = "always";
      input.dataset.appTooltipLabel = t("quickEntryDefinitionTagsLocked");
    } else {
      input.removeAttribute("aria-disabled");
      delete input.dataset.appTooltip;
      delete input.dataset.appTooltipLabel;
    }
  }

  // The shortcut keeps typing where it was: focus returns to the same field, or
  // to its meaning when that field's tag row was hidden.
  function toggleQuickEntryDefinitionTagsFromKeyboard() {
    if (quickEntryDefinitionTagsShown && quickEntryHasDefinitionTags()) {
      setQuickEntryMessage(t("quickEntryDefinitionTagsLocked"));
      return;
    }
    toggleQuickEntryDefinitionTags();
    focusQuickEntryField(quickEntryState.current);
  }

  // Turning the rows off only hides them, so it waits until every row is empty.
  function toggleQuickEntryDefinitionTags() {
    if (quickEntryDefinitionTagsShown && quickEntryHasDefinitionTags()) {
      return;
    }
    const currentField = quickEntryFields()[quickEntryState.current];
    quickEntryDefinitionTagsShown = !quickEntryDefinitionTagsShown;
    renderQuickEntryFields();
    updateQuickEntryDefinitionTagsSwitch();
    const fields = quickEntryFields();
    const sameField = fields.findIndex((field) => (
      field.key === currentField.key && field.definitionIndex === currentField.definitionIndex
    ));
    quickEntryState.current = sameField >= 0
      ? sameField
      : fields.findIndex((field) => field.key === "definition" && field.definitionIndex === currentField.definitionIndex);
    updateQuickEntryRowState();
  }

  // Recent entries: the entries this opening created ("session", newest first),
  // then the dictionary's entries by creation time ("earlier", pages of the
  // entry query). The list loads once it is visible: at once beside the fields,
  // on first unfolding in a narrow panel.
  function createQuickEntryRecentState() {
    return {
      session: [],
      earlierCount: 0,
      nextCursor: "",
      status: "idle",
      error: null,
      expanded: false,
      requestId: 0,
    };
  }

  function quickEntryRecentVisible() {
    return sideColumnQuery.matches || quickEntryState.recent.expanded;
  }

  function quickEntryRecentItemButton(entry) {
    const rawParts = shell.dictionarySettings().entryListRawPartDisplay;
    const partText = shell.entryOwnPartText(entry, undefined, { raw: rawParts });
    const meaningsHtml = shell.entryDefinitionSummaryItems(entry)
      .map((item) => shell.definitionSummaryItemHtml(item, { rawParts }))
      .join("  ");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "quick-entry-recent-item";
    button.dataset.quickEntryOpen = entry.id;
    button.innerHTML = `
      <span class="quick-entry-recent-line">
        <strong>${escapeHtml(entry.lemma)}</strong>
        ${partText ? `<small>${escapeHtml(partText)}</small>` : ""}
      </span>
      ${meaningsHtml ? `<span class="quick-entry-recent-meaning">${meaningsHtml}</span>` : ""}
    `;
    return button;
  }

  function quickEntryRecentGroupLabel(key) {
    const label = document.createElement("p");
    label.className = "quick-entry-recent-group";
    label.textContent = t(key);
    return label;
  }

  // Two sections, each led by its label; the labels show only when this
  // opening has created entries.
  function resetQuickEntryRecentList() {
    const session = document.createElement("div");
    session.dataset.quickEntryRecentSection = "session";
    session.append(quickEntryRecentGroupLabel("quickEntryRecentThisSession"));
    const earlier = document.createElement("div");
    earlier.dataset.quickEntryRecentSection = "earlier";
    const earlierLabel = quickEntryRecentGroupLabel("quickEntryRecentEarlier");
    earlierLabel.classList.add("is-earlier");
    earlier.append(earlierLabel);
    dom.recentList.replaceChildren(session, earlier);
    dom.recentScroller.scrollTop = 0;
  }

  function quickEntryRecentSection(name) {
    return dom.recentList.querySelector(`[data-quick-entry-recent-section="${name}"]`);
  }

  function appendQuickEntryRecentEarlier(entries) {
    const sessionIds = new Set(quickEntryState.recent.session.map((entry) => entry.id));
    quickEntryRecentSection("earlier").append(...entries
      .filter((entry) => !sessionIds.has(entry.id))
      .map(quickEntryRecentItemButton));
  }

  function updateQuickEntryRecentChrome() {
    const recent = quickEntryState.recent;
    const sessionCount = recent.session.length;
    const sessionSection = quickEntryRecentSection("session");
    const earlierSection = quickEntryRecentSection("earlier");
    const hasEarlier = earlierSection.childElementCount > 1;
    sessionSection.hidden = !sessionCount;
    earlierSection.firstElementChild.hidden = !sessionCount || !hasEarlier;
    dom.recentToggle.setAttribute("aria-expanded", String(recent.expanded));
    dom.recentSummary.innerHTML = sessionCount
      ? `<strong>${escapeHtml(recent.session[0].lemma)}</strong><span>· ${escapeHtml(formatText("quickEntryRecentSessionCount", { count: sessionCount }))}</span>`
      : "";
    const status = dom.recentStatus;
    if (recent.status === "loading") {
      status.textContent = t("loading");
    } else if (recent.status === "error") {
      const message = document.createElement("span");
      message.textContent = apiErrorToastMessage(recent.error, "quickEntryRecentLoadFailed");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "secondary-button";
      retry.dataset.controlTone = "neutral";
      retry.dataset.quickEntryRecentRetry = "";
      retry.textContent = t("quickEntryRecentRetry");
      status.replaceChildren(message, retry);
    } else if (recent.status === "ready" && !sessionCount && !hasEarlier) {
      status.textContent = t("quickEntryRecentEmpty");
    } else {
      status.replaceChildren();
    }
  }

  // A restart reads from the newest entry again, as many entries as are loaded
  // plus a page: for the first page, and after a write made the cursor stale.
  async function loadQuickEntryRecentPage(restart) {
    const recent = quickEntryState.recent;
    if (recent.status === "loading" || (!restart && !recent.nextCursor)) {
      return;
    }
    const params = new URLSearchParams({ sort: "createdDesc" });
    if (restart) {
      params.set("limit", String(Math.min(shell.ENTRY_QUERY_WINDOW_PAGE_SIZE, recent.earlierCount + QUICK_ENTRY_RECENT_PAGE_SIZE)));
    } else {
      params.set("limit", String(QUICK_ENTRY_RECENT_PAGE_SIZE));
      params.set("cursor", recent.nextCursor);
    }
    const requestId = ++quickEntryRecentRequestSerial;
    recent.requestId = requestId;
    recent.status = "loading";
    recent.error = null;
    updateQuickEntryRecentChrome();
    let page;
    try {
      page = await api(`/api/dictionaries/${encodeURIComponent(quickEntryState.dictionary.id)}/entries?${params}`);
    } catch (error) {
      if (quickEntryState?.recent !== recent || recent.requestId !== requestId) {
        return;
      }
      recent.status = "idle";
      if (!restart && error.code === "query_cursor_stale") {
        await loadQuickEntryRecentPage(true);
        return;
      }
      recent.status = "error";
      recent.error = error;
      updateQuickEntryRecentChrome();
      return;
    }
    if (quickEntryState?.recent !== recent || recent.requestId !== requestId) {
      return;
    }
    const earlierSection = quickEntryRecentSection("earlier");
    if (restart) {
      recent.earlierCount = page.items.length;
      earlierSection.replaceChildren(earlierSection.firstElementChild);
    } else {
      recent.earlierCount += page.items.length;
    }
    appendQuickEntryRecentEarlier(page.items);
    recent.nextCursor = page.pageInfo.nextCursor || "";
    recent.status = "ready";
    updateQuickEntryRecentChrome();
    loadQuickEntryRecentPageNearEnd();
  }

  function loadQuickEntryRecentPageNearEnd() {
    const scroller = dom.recentScroller;
    if (
      scroller.clientHeight
      && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - QUICK_ENTRY_RECENT_LOAD_MARGIN
    ) {
      void loadQuickEntryRecentPage(false);
    }
  }

  function ensureQuickEntryRecentLoaded() {
    if (quickEntryState.recent.status === "idle" && quickEntryRecentVisible()) {
      void loadQuickEntryRecentPage(true);
    }
  }

  function toggleQuickEntryRecent() {
    quickEntryState.recent.expanded = !quickEntryState.recent.expanded;
    updateQuickEntryRecentChrome();
    ensureQuickEntryRecentLoaded();
  }

  function addQuickEntryRecentSessionEntry(entry) {
    // A first expansion or page read can see a committed item before the
    // POST reply. Promote that ID once, leaving homonyms untouched.
    quickEntryRecentSection("earlier").querySelector(`[data-quick-entry-open="${CSS.escape(entry.id)}"]`)?.remove();
    quickEntryState.recent.session.unshift(entry);
    quickEntryRecentSection("session").firstElementChild.after(quickEntryRecentItemButton(entry));
    dom.announcement.textContent = formatText("quickEntryRecentAnnouncement", { lemma: entry.lemma });
    updateQuickEntryRecentChrome();
  }

  function currentQuickEntry(state) {
    return state === quickEntryState && state.dictionary === shell.activeDictionaryInstance();
  }

  function canStartQuickEntryAction(state) {
    return state && !state.submitting && !state.transferring && currentQuickEntry(state);
  }

  // Return whether a pending close or jump can continue. Retyping a value,
  // filling a suggestion and starting IME composition all remove its mark.
  function clearSubmittedFields(state, submitted) {
    const { draft } = state;
    const fields = quickEntryFields();
    const kept = new Set();
    for (const { input } of fields) {
      if (submitted.get(input) !== input.value) kept.add(input);
    }
    if (kept.size) {
      for (const { input } of fields) {
        if (!kept.has(input) && input.value) input.value = "";
      }
      const current = fields[state.current].input;
      draft.definitions = draft.definitions.filter(({ meaning, tags }) => (
        kept.has(meaning) || kept.has(tags) || meaning === current || tags === current
      ));
      if (!draft.definitions.length) draft.definitions.push(createQuickEntryDefinition());
      state.current = quickEntryFields().findIndex((field) => field.input === current);
    } else {
      state.draft = createQuickEntryDraft();
      state.current = 0;
    }
    setQuickEntryMessage();
    renderQuickEntryFields();
    updateQuickEntryDefinitionTagsSwitch();
    if (!kept.size) focusQuickEntryField(0);
    return !kept.size;
  }

  function restoreQuickEntryFocus() {
    if (appOverlays.top() === quickEntryLayer && !dom.fields.contains(document.activeElement)) {
      quickEntryFieldInputs()[quickEntryState.current].focus({ preventScroll: true });
    }
  }

  async function confirmQuickEntryRetry(state, confirmText) {
    const confirmed = await appConfirm(t("entryCreationUnconfirmed"), { confirmText });
    if (!currentQuickEntry(state)) return false;
    restoreQuickEntryFocus();
    return confirmed;
  }

  async function submitQuickEntry(confirmed = false) {
    const state = quickEntryState;
    if (!canStartQuickEntryAction(state)) return false;
    const dictionary = shell.activeDictionary();
    const settings = shell.dictionarySettings(dictionary);
    const fields = quickEntryFields();
    const candidate = quickEntryEntryDraft();
    const requirementMessage = shell.entrySaveRequirementMessage(candidate, dictionary);
    if (requirementMessage) {
      setQuickEntryMessage(requirementMessage);
      // Tags text can parse to no tags (e.g. only separators); stay put then.
      const missingIndex = fields.findIndex((field) => (
        quickEntryFieldIsRequired(field, settings) && !field.input.value.trim()
      ));
      moveQuickEntryFocus(missingIndex >= 0 ? missingIndex : state.current);
      return false;
    }

    if (state.unconfirmed && !confirmed) {
      if (!(await confirmQuickEntryRetry(state, t("createEntryAgain")))) return false;
      return submitQuickEntry(true);
    }

    // Include hidden tag rows. Showing them alone does not start another entry.
    const submitted = new Map(quickEntryFields(true).map(({ input }) => [input, input.value]));
    const now = new Date().toISOString();
    state.submitting = submitted;
    dom.submitButton.setAttribute("aria-busy", "true");
    try {
      const result = await shell.createQuickEntry(state.dictionary, { ...candidate, createdAt: now, updatedAt: now });
      if (!currentQuickEntry(state)) return false;
      if (result.kind !== "saved") {
        if (result.kind === "unconfirmed") {
          state.unconfirmed = true;
          // The POST may have committed. Refresh the list for inspection,
          // without inferring an ID or a session entry from the lemma.
          state.recent.status = "idle";
          state.recent.requestId = ++quickEntryRecentRequestSerial;
          ensureQuickEntryRecentLoaded();
          shell.renderAfterEntryCreated();
        }
        setQuickEntryMessage(state.unconfirmed
          ? apiErrorToastMessage(result.error, "entryCreationUnconfirmed", " ")
          : apiErrorToastMessage(result.error, "saveFailed"));
        return false;
      }

      state.unconfirmed = false;
      const { entry } = result;
      quickEntryLastTags = { dictionary: state.dictionary, tags: shell.arrangedTags(entry.tags) };
      addQuickEntryRecentSessionEntry(entry);
      const canClose = clearSubmittedFields(state, submitted);
      shell.renderAfterEntryCreated();
      return canClose;
    } finally {
      if (quickEntryState === state) {
        state.submitting = null;
        dom.submitButton.removeAttribute("aria-busy");
      }
    }
  }

  async function openQuickEntry() {
    if (!shell.backendAvailable()) {
      return false;
    }
    if (shell.isChangingDictionary()) {
      showToast(t("quickEntryDictionaryChanging"));
      return false;
    }
    if (!shell.activeDictionary()) {
      await shell.showView("manager");
      showToast(t("createDictionaryFirstToast"));
      return false;
    }
    if (quickEntryIsOpen()) {
      focusQuickEntryField(quickEntryState.current);
      return true;
    }
    if (shell.activeView() !== "editor") {
      await shell.showView("editor");
      if (shell.activeView() !== "editor" || quickEntryIsOpen() || shell.isChangingDictionary()) {
        return false;
      }
    }
    if (!shell.activeDictionaryInstance()) return false;
    shell.closeMobileDrawers();
    quickEntryState = {
      dictionary: shell.activeDictionaryInstance(),
      draft: createQuickEntryDraft(),
      current: 0,
      submitting: null,
      transferring: false,
      unconfirmed: false,
      returnFocus: document.activeElement,
      recent: createQuickEntryRecentState(),
    };
    resetQuickEntryRecentList();
    updateQuickEntryRecentChrome();
    dom.announcement.textContent = "";
    setQuickEntryMessage();
    renderQuickEntryFields();
    updateQuickEntryDefinitionTagsSwitch();
    dom.dialog.hidden = false;
    // The panel handles Escape, Enter and save keys while focus is inside it.
    quickEntryLayer = appOverlays.open({
      element: dom.panel,
      trapFocus: true,
      shortcuts: { newEntry: "pass", app: "pass", pageSave: "swallow" },
    });
    focusQuickEntryField(0);
    ensureQuickEntryRecentLoaded();
    return true;
  }

  function hideQuickEntry({ restoreFocus = true } = {}) {
    const returnFocus = quickEntryState?.returnFocus;
    quickEntryLayer.close();
    quickEntryLayer = null;
    dom.dialog.hidden = true;
    dom.fields.replaceChildren();
    dom.recentList.replaceChildren();
    dom.recentStatus.replaceChildren();
    dom.announcement.textContent = "";
    quickEntryState = null;
    if (restoreFocus && returnFocus?.isConnected && returnFocus.getClientRects().length) {
      returnFocus.focus({ preventScroll: true });
    }
  }

  async function requestCloseQuickEntry() {
    const state = quickEntryState;
    if (!canStartQuickEntryAction(state)) return false;
    if (quickEntryHasDraft()) {
      const message = t(state.unconfirmed ? "entryCreationUnconfirmed" : "quickEntryUnsaved");
      const confirmed = await shell.confirmUnsavedChanges(message, {
        save: () => {
          if (!currentQuickEntry(state)) return false;
          restoreQuickEntryFocus();
          return submitQuickEntry(true);
        },
      });
      if (!currentQuickEntry(state)) return false;
      if (!confirmed) {
        restoreQuickEntryFocus();
        return false;
      }
    }
    hideQuickEntry();
    return true;
  }

  async function transferQuickEntryToFullEditor() {
    const state = quickEntryState;
    if (!canStartQuickEntryAction(state)) return false;
    if (state.unconfirmed && !(await confirmQuickEntryRetry(state, t("quickEntryFullEdit")))) return false;
    state.transferring = true;
    try {
      const started = await shell.beginNewEntry(quickEntryEntryDraft);
      if (!currentQuickEntry(state)) return false;
      if (!started) {
        restoreQuickEntryFocus();
        return false;
      }
      hideQuickEntry({ restoreFocus: false });
      shell.focusLemmaInput();
      return true;
    } finally {
      state.transferring = false;
    }
  }

  async function openQuickEntryCreatedEntry(entryId) {
    if (await requestCloseQuickEntry()) {
      await shell.switchToEntry(entryId);
    }
  }

  // The panel's own listener runs before the document's, so it checks that no layer, such as
  // an unsaved-changes prompt, is open above it.
  function handleQuickEntryKeydown(event) {
    if (appOverlays.top() !== quickEntryLayer || event.isComposing || event.keyCode === 229) {
      return;
    }
    const modifier = (event.ctrlKey || event.metaKey) && !event.altKey;
    if (modifier && event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) void (event.shiftKey ? transferQuickEntryToFullEditor() : submitQuickEntry());
      return;
    }
    if (modifier && !event.shiftKey && event.key.toLocaleLowerCase() === "s") {
      event.preventDefault();
      if (!event.repeat) void submitQuickEntry();
      return;
    }
    // Matches the "/" character, so layouts that type it with Shift work too.
    if (modifier && event.key === "/") {
      event.preventDefault();
      toggleQuickEntryDefinitionTagsFromKeyboard();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      void requestCloseQuickEntry();
      return;
    }

    const input = event.target.closest?.("[data-quick-entry-index]");
    if (input && !modifier && !event.altKey) {
      const index = quickEntryFieldIndex(input);
      const field = quickEntryFields()[index];
      const lastIndex = quickEntryFieldInputs().length - 1;
      if (event.key === "Tab" && !event.shiftKey && fillQuickEntrySuggestion(field, input)) {
        event.preventDefault();
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        handleQuickEntryFieldEnter(field, index);
        return;
      }
      if (event.key === "ArrowUp" && index > 0) {
        event.preventDefault();
        moveQuickEntryFocus(index - 1);
        return;
      }
      if (event.key === "ArrowDown" && index < lastIndex) {
        event.preventDefault();
        moveQuickEntryFocus(index + 1);
        return;
      }
      if (
        event.key === "Backspace"
        && field.key === "definition"
        && field.definitionIndex > 0
        && !input.value
        && !quickEntryState.draft.definitions[field.definitionIndex].tags.value.trim()
      ) {
        event.preventDefault();
        // Holding Backspace to clear a definition must not keep deleting rows.
        if (!event.repeat) {
          removeQuickEntryDefinition(field);
        }
        return;
      }
    }
  }

  return {
    init,
    open: openQuickEntry,
    // Whether the overlay holds anything typed; the exit prompt asks about it.
    hasDraft: quickEntryHasDraft,
  };
})();
