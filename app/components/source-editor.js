// Source references and their autocomplete. A sources input holds the linked sources as cards
// (removable, reordered by dragging or Alt + arrow keys) and plain text for the rest; typing
// queries the dictionary for candidates, and confirming one turns the segment at the cursor into
// a card. The full editor and the partial etymology edit use it, and with a picker the same
// completion chooses a single entry (the trial entry on the morphology table page). app.js
// passes in what it needs through init() before anything here runs.
import { formatText, t } from "../core/i18n.js";
import { showToast } from "../core/dialogs.js";
import { api } from "../core/api.js";

export const SourceEditor = (() => {
  let shell;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    dom.fullInput = document.querySelector("#sourceEntryInput");
    dom.fullSuggestionBox = document.querySelector("#sourceSuggestionBox");
  }

  const sourceInputReferences = new WeakMap();
  const sourceCompletionControllers = new WeakMap();
  const SOURCE_COMPLETION_DEBOUNCE_MS = 100;
  const SOURCE_COMPLETION_LOADING_DELAY_MS = 200;

  function splitSourceText(value) {
    return String(value || "")
      .split(/[,，、]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function sourceEditorEntryId(input) {
    return input === dom.fullInput ? shell.fullEditEntryId() : shell.selectedEntry()?.id || "";
  }

  function sourceAutocompleteBoxForInput(input = dom.fullInput) {
    if (input === dom.fullInput) {
      return dom.fullSuggestionBox;
    }
    return input.closest(".source-reference-field")?.querySelector(".source-suggestions") || null;
  }

  function sourceSummaryMeanings(summary) {
    return (summary.definitionPreviews || []).map((definition) => definition.meaning.trim()).filter(Boolean);
  }

  // Homographs whose first meanings collide show the first meaning no peer
  // shares, then the pronunciation; IDs are never shown to disambiguate.
  function sourceSummaryGloss(summary, peers = []) {
    const meanings = sourceSummaryMeanings(summary);
    const rivals = peers.filter((peer) => peer !== summary && peer.lemma === summary.lemma
      && sourceSummaryMeanings(peer)[0] === meanings[0]);
    if (!rivals.length) {
      return meanings[0] || "";
    }
    const rivalMeanings = new Set(rivals.flatMap(sourceSummaryMeanings));
    return meanings.find((meaning) => !rivalMeanings.has(meaning)) || summary.pronunciation || meanings[0] || "";
  }

  function sourceSummaryParts(summary) {
    return shell.serializeTagList(shell.arrangedTags(summary.parts || []).map((part) => shell.tagIdentityText(shell.activeTagDisplayIdentity(part))));
  }

  function sourceCompletionController(input) {
    let controller = sourceCompletionControllers.get(input);
    if (!controller) {
      controller = {
        requestKey: "",
        dismissedKey: null,
        sequence: 0,
        abort: null,
        debounceTimer: 0,
        loadingTimer: 0,
        candidates: [],
        total: 0,
        stale: true,
        loading: false,
        error: null,
        activeIndex: -1,
        composing: false,
      };
      sourceCompletionControllers.set(input, controller);
    }
    return controller;
  }

  // Inputs that pick one entry by lemma instead of editing a list of sources.
  const sourceCompletionPickers = new WeakMap();

  function sourceCompletionRequest(input) {
    const dictionaryId = shell.activeDictionary()?.id || "";
    if (sourceCompletionPickers.has(input)) {
      const body = { q: input.value.trim(), ownerEntryId: "", excludeEntryIds: [] };
      return { dictionaryId, body, key: JSON.stringify([dictionaryId, "picker", body.q]) };
    }
    const segment = sourceSegmentAtCursor(input.value, input.selectionStart ?? input.value.length);
    const excludeEntryIds = (sourceInputReferences.get(input)?.sources || [])
      .map((source) => source.entryId)
      .filter(Boolean);
    const body = { q: segment.prefix, ownerEntryId: sourceEditorEntryId(input), excludeEntryIds };
    // Reordering cards does not change the exclusion set, so it must not requery.
    const key = JSON.stringify([dictionaryId, segment.start, body.q, body.ownerEntryId, [...excludeEntryIds].sort()]);
    return { dictionaryId, body, key };
  }

  function stopSourceCompletionRequest(controller) {
    clearTimeout(controller.debounceTimer);
    clearTimeout(controller.loadingTimer);
    controller.abort?.abort();
    controller.abort = null;
    controller.loading = false;
    controller.sequence += 1;
  }

  // Drops pending work. A list that never arrived is forgotten, so the next
  // refresh fetches it again; a dismissed list stays dismissed.
  function interruptSourceCompletion(controller) {
    stopSourceCompletionRequest(controller);
    if (controller.stale && controller.requestKey !== controller.dismissedKey) {
      controller.requestKey = "";
    }
  }

  function resetSourceCompletion(input) {
    const controller = sourceCompletionController(input);
    stopSourceCompletionRequest(controller);
    Object.assign(controller, {
      requestKey: "",
      dismissedKey: null,
      composing: false,
      candidates: [],
      total: 0,
      stale: true,
      error: null,
      activeIndex: -1,
    });
    renderSourceCompletion(input);
  }

  function refreshSourceCompletion(input) {
    const controller = sourceCompletionController(input);
    if (controller.composing) {
      return;
    }
    const request = sourceCompletionRequest(input);
    if (request.key !== controller.requestKey) {
      // The previous list stays visible only as a placeholder: it can no
      // longer be confirmed from the moment the query or exclusions change.
      stopSourceCompletionRequest(controller);
      controller.requestKey = request.key;
      controller.stale = true;
      controller.error = null;
      controller.activeIndex = -1;
      if (request.body.q && request.dictionaryId) {
        controller.debounceTimer = window.setTimeout(
          () => fetchSourceCompletion(input, request),
          SOURCE_COMPLETION_DEBOUNCE_MS,
        );
      } else {
        controller.candidates = [];
        controller.total = 0;
      }
    }
    renderSourceCompletion(input);
  }

  async function fetchSourceCompletion(input, request) {
    const controller = sourceCompletionController(input);
    if (!input.isConnected || controller.requestKey !== request.key) {
      return;
    }
    const sequence = ++controller.sequence;
    const abort = new AbortController();
    controller.abort = abort;
    controller.error = null;
    controller.loadingTimer = window.setTimeout(() => {
      if (controller.sequence === sequence) {
        controller.loading = true;
        renderSourceCompletion(input);
      }
    }, SOURCE_COMPLETION_LOADING_DELAY_MS);
    let result = null;
    let failure = null;
    try {
      result = await api(`/api/dictionaries/${encodeURIComponent(request.dictionaryId)}/source-candidates/query`, {
        method: "POST",
        body: JSON.stringify(request.body),
        signal: abort.signal,
      });
    } catch (error) {
      failure = error;
    }
    if (controller.sequence !== sequence || controller.requestKey !== request.key || !input.isConnected) {
      return;
    }
    clearTimeout(controller.loadingTimer);
    controller.loading = false;
    controller.abort = null;
    if (failure) {
      controller.candidates = [];
      controller.total = 0;
      controller.error = failure;
      console.error("Source candidates API unavailable.", failure);
    } else {
      controller.candidates = result.items;
      controller.total = result.total;
      controller.stale = false;
    }
    renderSourceCompletion(input);
  }

  function retrySourceCompletion(input) {
    const controller = sourceCompletionController(input);
    controller.requestKey = "";
    refreshSourceCompletion(input);
    input.focus();
  }

  function renderSourceCompletion(input) {
    const box = sourceAutocompleteBoxForInput(input);
    if (!box) {
      return;
    }
    const controller = sourceCompletionController(input);
    const field = input.closest(".source-reference-field");
    const focused = Boolean(field?.contains(document.activeElement));
    const hasQuery = sourceCompletionPickers.has(input)
      ? Boolean(input.value.trim())
      : Boolean(sourceSegmentAtCursor(input.value, input.selectionStart ?? input.value.length).prefix);
    const open = focused && hasQuery && controller.requestKey !== controller.dismissedKey
      && Boolean(controller.candidates.length || controller.error || controller.loading);
    const listId = `${input.id}Suggestions`;
    box.hidden = !open;
    box.classList.toggle("is-stale", controller.stale);
    input.setAttribute("aria-expanded", String(open));
    input.setAttribute("aria-controls", listId);

    const list = document.createElement("div");
    list.id = listId;
    list.className = "source-suggestion-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", sourceCompletionPickers.get(input)?.label || t("sourceEntry"));
    controller.candidates.forEach((summary, index) => {
      const option = document.createElement("div");
      option.id = `${listId}-${index}`;
      option.className = "source-suggestion";
      option.dataset.index = String(index);
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      const lemma = document.createElement("span");
      lemma.className = "source-suggestion-lemma";
      lemma.textContent = summary.lemma || summary.id;
      const parts = document.createElement("span");
      parts.className = "source-suggestion-part";
      parts.textContent = sourceSummaryParts(summary);
      const gloss = document.createElement("span");
      gloss.className = "source-suggestion-gloss";
      gloss.textContent = sourceSummaryGloss(summary, controller.candidates);
      option.append(lemma, parts, gloss);
      list.append(option);
    });

    const status = document.createElement("div");
    status.className = "source-suggestion-status";
    if (controller.error) {
      status.textContent = t("sourceCandidatesFailed");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "secondary-button";
      retry.dataset.controlTone = "neutral";
      retry.textContent = t("sourceCandidatesRetry");
      retry.addEventListener("click", () => retrySourceCompletion(input));
      status.append(retry);
    } else if (controller.loading) {
      status.textContent = t("sourceCandidatesLoading");
    } else if (!controller.stale && controller.total > controller.candidates.length) {
      status.textContent = formatText("sourceCandidatesMore", { total: controller.total });
    }
    status.hidden = !status.childNodes.length;
    box.replaceChildren(list, status);
    setSourceCompletionActive(input, controller.activeIndex, { scroll: true });
  }

  // The single current option shared by pointer and keyboard: aria-selected is
  // both its only highlight and what Enter confirms.
  function setSourceCompletionActive(input, index, { scroll = false } = {}) {
    const controller = sourceCompletionController(input);
    const open = input.getAttribute("aria-expanded") === "true";
    controller.activeIndex = open && !controller.stale ? index : -1;
    let activeOption = null;
    sourceAutocompleteBoxForInput(input).querySelectorAll('[role="option"]').forEach((option, optionIndex) => {
      const active = optionIndex === controller.activeIndex;
      option.setAttribute("aria-selected", String(active));
      if (active) {
        activeOption = option;
      }
    });
    if (activeOption) {
      input.setAttribute("aria-activedescendant", activeOption.id);
      if (scroll) {
        activeOption.scrollIntoView({ block: "nearest" });
      }
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }

  function confirmSourceCompletion(input, index) {
    const controller = sourceCompletionController(input);
    const summary = controller.candidates[index];
    if (controller.stale || !summary || sourceCompletionRequest(input).key !== controller.requestKey) {
      return;
    }
    const picker = sourceCompletionPickers.get(input);
    if (picker) {
      controller.dismissedKey = controller.requestKey;
      renderSourceCompletion(input);
      picker.onPick(summary);
      return;
    }
    fillSourceSegment(summary, input);
  }

  const SOURCE_CARD_GLOSS_LENGTH = 12;

  // Homographs among the sources shown together get "part gloss" detail; they
  // are compared only with each other, never with unselected dictionary entries.
  function summaryHomographDetail(summary, peers) {
    if (!summary || !peers.length) {
      return null;
    }
    const parts = sourceSummaryParts(summary);
    const gloss = Array.from(sourceSummaryGloss(summary, [summary, ...peers]));
    const shortGloss = gloss.length > SOURCE_CARD_GLOSS_LENGTH
      ? `${gloss.slice(0, SOURCE_CARD_GLOSS_LENGTH).join("")}…`
      : gloss.join("");
    return {
      visible: [parts, shortGloss].filter(Boolean).join(" "),
      spoken: [parts, gloss.join("")].filter(Boolean).join(" "),
    };
  }

  function sourceCardDetail(source, state) {
    const peers = state.sources
      .filter((peer) => peer !== source && peer.text === source.text)
      .map((peer) => state.summaries.get(peer.entryId))
      .filter(Boolean);
    return summaryHomographDetail(state.summaries.get(source.entryId), peers);
  }

  // Saved entries reuse the relation DTO already loaded for the detail view.
  function hydrateSourceSummaries(input) {
    const state = sourceInputReferences.get(input);
    const ownerEntryId = sourceEditorEntryId(input);
    if (!state) {
      return;
    }
    if (!ownerEntryId) {
      const seeded = input === dom.fullInput ? shell.draftSourceSummaries() : null;
      if (seeded) {
        seeded.forEach((summary, id) => state.summaries.set(id, summary));
        renderSourceReferenceTokens(input);
      }
      return;
    }
    const relationState = shell.entryRelationStateForEntry(shell.activeDictionary(), { id: ownerEntryId });
    if (relationState.status !== "success") {
      return;
    }
    relationState.relation.sources.forEach((relationSource) => {
      if (relationSource.matchedEntry && !state.summaries.has(relationSource.matchedEntryId)) {
        state.summaries.set(relationSource.matchedEntryId, relationSource.matchedEntry);
      }
    });
    renderSourceReferenceTokens(input);
  }

  function setSourceInputReferences(input, sources) {
    sourceInputReferences.set(input, {
      sources: sources.filter((source) => source.entryId).map((source) => ({ ...source })),
      summaries: new Map(),
    });
    input.value = sources.filter((source) => !source.entryId).map((source) => source.text).join("，");
    input.removeAttribute("maxlength");
    input.dataset.sourceReferenceInput = "true";
    input.dataset.i18nAriaLabel = "sourceEntry";
    input.dataset.i18nPlaceholder = "addSource";
    input.setAttribute("aria-label", t("sourceEntry"));
    input.setAttribute("aria-description", t("sourceReferenceHint"));
    input.placeholder = t("addSource");
    renderSourceReferenceTokens(input);
    resetSourceCompletion(input);
    hydrateSourceSummaries(input);
  }

  function collectSourceInputReferences(input) {
    const state = sourceInputReferences.get(input) || { sources: [] };
    const sources = state.sources.map((source) => ({ ...source }));
    sources.push(...splitSourceText(input.value).map((text) => ({ entryId: "", text })));
    return sources;
  }

  function renderSourceReferenceTokens(input) {
    let tokens = input.parentElement.querySelector("[data-source-reference-tokens]");
    if (!tokens) {
      tokens = document.createElement("span");
      tokens.dataset.sourceReferenceTokens = "true";
      tokens.className = "source-reference-tokens";
      tokens.setAttribute("role", "list");
      input.before(tokens);
      const hint = document.createElement("small");
      hint.className = "source-reference-hint";
      hint.setAttribute("aria-hidden", "true");
      hint.dataset.i18n = "sourceReferenceHintShort";
      hint.textContent = t("sourceReferenceHintShort");
      input.parentElement.append(hint);
    }
    tokens.replaceChildren();
    const state = sourceInputReferences.get(input);
    let draggedIndex = null;
    let insertionIndex = null;
    const marker = document.createElement("span");
    marker.className = "source-reference-insertion";
    marker.hidden = true;
    marker.setAttribute("aria-hidden", "true");
    tokens.append(marker);
    const move = (from, to) => {
      if (from === to || to < 0 || to >= state.sources.length) return;
      state.sources.splice(to, 0, state.sources.splice(from, 1)[0]);
      renderSourceReferenceTokens(input);
      input.parentElement.querySelectorAll(".source-reference-card")[to]?.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const updateInsertion = (event) => {
      const bounds = tokens.getBoundingClientRect();
      let nearest = null;
      [...tokens.querySelectorAll(".source-reference-card")].forEach((card, index) => {
        const rect = card.getBoundingClientRect();
        const dy = Math.max(rect.top - event.clientY, event.clientY - rect.bottom, 0);
        [{ x: rect.left - 4, index }, { x: rect.right + 4, index: index + 1 }].forEach((edge) => {
          const distance = Math.hypot(event.clientX - edge.x, dy);
          if (!nearest || distance < nearest.distance) nearest = { ...edge, rect, distance };
        });
      });
      if (!nearest) return;
      insertionIndex = nearest.index;
      marker.style.left = `${nearest.x - bounds.left}px`;
      marker.style.top = `${nearest.rect.top - bounds.top}px`;
      marker.style.height = `${nearest.rect.height}px`;
      marker.hidden = false;
    };
    tokens.ondragover = (event) => {
      if (draggedIndex === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      updateInsertion(event);
    };
    tokens.ondragenter = tokens.ondragover;
    tokens.ondragleave = (event) => {
      if (event.relatedTarget && tokens.contains(event.relatedTarget)) return;
      marker.hidden = true;
      insertionIndex = null;
    };
    tokens.ondrop = (event) => {
      if (draggedIndex === null) return;
      event.preventDefault();
      updateInsertion(event);
      marker.hidden = true;
      if (insertionIndex !== null) move(draggedIndex, insertionIndex > draggedIndex ? insertionIndex - 1 : insertionIndex);
      draggedIndex = null;
      insertionIndex = null;
      tokens.querySelectorAll(".dragging").forEach((item) => item.classList.remove("dragging"));
    };
    (state?.sources || []).forEach((source, index) => {
      const token = document.createElement("span");
      token.className = "source-reference-card";
      token.dataset.controlTone = "accent";
      token.dataset.controlEmphasis = "tinted";
      token.setAttribute("role", "listitem");
      token.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown");
      token.tabIndex = 0;
      token.draggable = true;
      token.addEventListener("pointerdown", (event) => {
        token.draggable = !event.target.closest("button");
      });
      token.addEventListener("dragstart", (event) => {
        draggedIndex = index;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-conlexicon-source", source.entryId);
        token.classList.add("dragging");
      });
      token.addEventListener("dragend", () => {
        draggedIndex = null;
        insertionIndex = null;
        marker.hidden = true;
        tokens.querySelectorAll(".dragging").forEach((item) => item.classList.remove("dragging"));
      });
      token.addEventListener("keydown", (event) => {
        if (event.target !== token) return;
        if (!event.altKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        move(index, index + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1));
      });
      const summary = state.summaries.get(source.entryId);
      const lemma = summary?.lemma || source.text;
      const detail = sourceCardDetail(source, state);
      const accessibleName = [lemma, detail?.spoken].filter(Boolean).join(" ");
      const label = document.createElement("span");
      label.className = "source-reference-label";
      label.textContent = lemma;
      if (detail) {
        const detailText = document.createElement("span");
        detailText.className = "source-reference-detail";
        detailText.textContent = detail.visible;
        label.append(" ", detailText);
      }
      token.setAttribute("aria-label", accessibleName);
      if (summary) {
        shell.applyEntrySummaryTooltip(token, summary, accessibleName);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "source-reference-remove";
      remove.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 4 8 8M12 4l-8 8" /></svg>';
      remove.dataset.sourceReferenceRemoveLabel = accessibleName;
      remove.setAttribute("aria-label", `${t("removeSource")}: ${accessibleName}`);
      remove.addEventListener("click", () => {
        state.sources.splice(index, 1);
        renderSourceReferenceTokens(input);
        input.focus();
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      token.append(label, remove);
      tokens.append(token);
    });
  }

  function fillSourceSegment(entry, input = dom.fullInput) {
    const state = sourceInputReferences.get(input);
    if (entry.id === sourceEditorEntryId(input)) {
      showToast(t("selfSourceReference"));
      return;
    }
    if (state.sources.some((source) => source.entryId === entry.id)) {
      showToast(t("duplicateSourceTarget"));
      return;
    }
    const segment = sourceSegmentAtCursor(input.value, input.selectionStart ?? input.value.length);
    const before = input.value.slice(0, segment.start);
    const after = input.value.slice(segment.end);
    const reference = { entryId: entry.id, text: entry.lemma || entry.id };
    state.sources.push(reference);
    state.summaries.set(entry.id, entry);
    input.value = before && after ? before + after.slice(1) : before + after.replace(/^[,，、]/, "");
    renderSourceReferenceTokens(input);
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function handleSourceAutocompleteKeydown(event) {
    const input = event.currentTarget;
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    const controller = sourceCompletionController(input);
    const open = input.getAttribute("aria-expanded") === "true";
    const usable = open && !controller.stale ? controller.candidates : [];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!usable.length) {
        return;
      }
      event.preventDefault();
      const last = usable.length - 1;
      const next = event.key === "ArrowDown"
        ? Math.min(last, controller.activeIndex + 1)
        : controller.activeIndex < 0 ? last : Math.max(0, controller.activeIndex - 1);
      setSourceCompletionActive(input, next, { scroll: true });
      return;
    }
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      // Enter never submits the entry form; it only confirms an explicit choice.
      event.preventDefault();
      event.stopPropagation();
      if (usable[controller.activeIndex]) {
        confirmSourceCompletion(input, controller.activeIndex);
      }
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      controller.dismissedKey = controller.requestKey;
      controller.activeIndex = -1;
      interruptSourceCompletion(controller);
      renderSourceCompletion(input);
    }
  }

  // `picker` ({ label, onPick(summary) }) makes the input choose a single entry.
  function bindSourceAutocompleteInput(input, picker = null) {
    if (!input) {
      return;
    }
    if (picker) {
      sourceCompletionPickers.set(input, picker);
    }
    const field = input.closest(".source-reference-field");
    // The composite field is not a label: its buttons must never become a
    // label's implicit control. Non-interactive space only focuses the input;
    // a clicked card keeps focus so Alt+arrow reordering can follow.
    field?.addEventListener("click", (event) => {
      if (event.target.closest("button, input, textarea, select, a, label, [role='option'], .source-reference-card")) return;
      input.focus();
    });
    field?.addEventListener("focusout", (event) => {
      if (field.contains(event.relatedTarget)) return;
      const controller = sourceCompletionController(input);
      controller.activeIndex = -1;
      interruptSourceCompletion(controller);
      renderSourceCompletion(input);
    });
    const box = sourceAutocompleteBoxForInput(input);
    // Only real pointer movement changes the current option, so a list that
    // opens or re-renders under a resting pointer never preselects anything.
    box.addEventListener("pointermove", (event) => {
      const option = event.target.closest('[role="option"]');
      const moved = `${event.clientX},${event.clientY}` !== shell.lastPointerPosition();
      if (option && moved && event.pointerType !== "touch") {
        setSourceCompletionActive(input, Number(option.dataset.index));
      }
    });
    // Keep focus in the input; a click (mouse or touch) confirms like Enter.
    box.addEventListener("pointerdown", (event) => {
      if (event.target.closest('[role="option"]')) event.preventDefault();
    });
    box.addEventListener("click", (event) => {
      const option = event.target.closest('[role="option"]');
      if (option) confirmSourceCompletion(input, Number(option.dataset.index));
    });
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.addEventListener("keydown", handleSourceAutocompleteKeydown);
    input.addEventListener("keyup", (event) => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) refreshSourceCompletion(input);
    });
    input.addEventListener("input", () => refreshSourceCompletion(input));
    input.addEventListener("click", () => refreshSourceCompletion(input));
    input.addEventListener("focus", () => refreshSourceCompletion(input));
    input.addEventListener("compositionstart", () => {
      const controller = sourceCompletionController(input);
      controller.composing = true;
      interruptSourceCompletion(controller);
      renderSourceCompletion(input);
    });
    input.addEventListener("compositionend", () => {
      sourceCompletionController(input).composing = false;
      refreshSourceCompletion(input);
    });
  }

  function sourceSegmentAtCursor(value, cursor) {
    const separators = /[,，、]/;
    const text = String(value || "");
    const safeCursor = Math.max(0, Math.min(cursor, text.length));
    let start = 0;
    let end = text.length;

    for (let index = safeCursor - 1; index >= 0; index -= 1) {
      if (separators.test(text[index])) {
        start = index + 1;
        break;
      }
    }

    for (let index = safeCursor; index < text.length; index += 1) {
      if (separators.test(text[index])) {
        end = index;
        break;
      }
    }

    const raw = text.slice(start, end);
    const leading = raw.match(/^\s*/)?.[0] || "";
    const trailing = raw.match(/\s*$/)?.[0] || "";
    const prefix = raw.slice(leading.length, raw.length - trailing.length).trim();
    return { start, end, leading, trailing, prefix };
  }

  function stopCompletion(input) {
    stopSourceCompletionRequest(sourceCompletionController(input));
  }

  // Saved entries take their source summaries from the relation DTO; when it arrives after an
  // editor opened, that editor's cards are filled in.
  function relationLoaded(entryId) {
    [dom.fullInput, document.querySelector("#partialSourceEntryInput")].forEach((input) => {
      if (input && sourceInputReferences.has(input) && sourceEditorEntryId(input) === entryId) {
        hydrateSourceSummaries(input);
      }
    });
  }

  return {
    init,
    bind: bindSourceAutocompleteInput,
    setReferences: setSourceInputReferences,
    collectReferences: collectSourceInputReferences,
    resetCompletion: resetSourceCompletion,
    stopCompletion,
    relationLoaded,
    // The detail's source links tell homographs apart the same way as the cards.
    homographDetail: summaryHomographDetail,
  };
})();
