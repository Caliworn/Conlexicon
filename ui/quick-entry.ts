import { isCompositionKey } from "../app/core/dom.ts";
import { computed, nextTick, ref, shallowReactive, shallowRef, type ObjectDirective } from "vue";
import { formatText, t } from "../app/core/i18n.ts";
import { appOverlays, type Layer } from "../app/core/overlays.ts";
import { appConfirm, showToast } from "../app/core/dialogs.ts";
import { request, apiErrorToastMessage } from "../app/core/api.ts";
import { ENTRY_WINDOW_SIZE } from "../app/workspace/entry-query-api.ts";
import type { openQuickEntrySession } from "../app/workspace/quick-entry.ts";
import type { DictionaryInstance } from "../app/workspace/entry-writes.ts";
import type { EntryDetail, EntrySummary } from "../lib/api-contract.mts";
import type { DictionarySettings } from "../lib/dictionary-data-model.mts";
import type { EntryRequirement, QuickEntryFields } from "../lib/entry-edit-model.mts";

type Session = ReturnType<typeof openQuickEntrySession>;
type Recent = EntrySummary | EntryDetail;
interface QuickContext {
  activeDictionaryInstance(): DictionaryInstance | undefined;
  isChangingDictionary(): boolean;
  activeView(): string;
  backendAvailable(): boolean;
  dictionarySettings(): DictionarySettings;
  showView(view: "editor" | "manager"): Promise<unknown>;
  closeMobileDrawers(): void;
  confirmUnsavedChanges(message: string, actions: { save(): Promise<boolean> }): Promise<boolean>;
  parseTagListText(text: string): string[];
  serializeTagList(tags: string[]): string;
  arrangedTags(tags: string[]): string[];
  generateIpaFromLemma(lemma: string): string;
  requirementMessage(missing: EntryRequirement[]): string;
  openQuickEntrySession(owner: DictionaryInstance, read: () => QuickEntryFields): Session;
  renderAfterEntryCreated(): void;
  beginNewEntry(draft: Session["draft"]): Promise<boolean>;
  focusLemmaInput(): void;
  switchToEntry(id: string): Promise<boolean>;
  entryDefinitionSummaryItems(entry: Recent): { number: number; meaning: string; parts: string[] }[];
  definitionSummaryPartsText(parts: string[], raw: boolean): string;
  entryOwnPartText(entry: Recent, dictionary: undefined, options: { raw: boolean }): string;
}

function control(max?: number) {
  return shallowReactive({ key: Symbol(), text: "", max, node: undefined as HTMLTextAreaElement | undefined });
}
type Control = ReturnType<typeof control>;
export const vQuickInput: ObjectDirective<HTMLTextAreaElement, Control> = {
  mounted(node, { value }) { value.node = node; },
  beforeUnmount(_node, { value }) { value.node = undefined; },
};
function definition() { return { meaning: control(), tags: control(180) }; }
function draft() {
  return { lemma: control(80), pronunciation: control(120), tags: control(180), definitions: shallowReactive([definition()]) };
}
function opening(session: Session) {
  const values = draft();
  return shallowReactive({
    session, values, current: values.lemma, submitted: null as Map<Control, string> | null, transferring: false,
    returnFocus: document.activeElement, message: "", announcement: "", expanded: false,
    created: shallowReactive<Recent[]>([]), earlier: shallowReactive<Recent[]>([]),
    status: "idle" as "idle" | "ready" | "loading" | "error", error: "", cursor: "", count: 0,
    request: undefined as AbortController | undefined,
  });
}
type Opening = ReturnType<typeof opening>;
interface Row {
  kind: "lemma" | "pronunciation" | "tags" | "definition" | "definitionTags";
  label: string;
  input: Control;
  required: boolean;
  index?: number;
}
function hasDefinition(row: ReturnType<typeof definition>) {
  return Boolean(row.meaning.text.trim() || row.tags.text.trim());
}
function read({ values }: Opening): QuickEntryFields {
  return {
    lemma: values.lemma.text, pronunciation: values.pronunciation.text, tags: values.tags.text,
    definitions: values.definitions.map(row => ({ meaning: row.meaning.text, tags: row.tags.text })),
  };
}

// A receipt may clear only controls that have not been touched since this
// submission. Composition starts revoke the mark before the first input event.
function clearSubmitted(state: Opening, submitted: Map<Control, string>, fields: Control[]): boolean {
  const kept = new Set(fields.filter(input => submitted.get(input) !== input.text));
  if (!kept.size) {
    state.values = draft();
    state.current = state.values.lemma;
    return true;
  }
  for (const input of fields) if (!kept.has(input)) input.text = "";
  const rows = state.values.definitions;
  for (let i = rows.length - 1; i >= 0; --i) {
    const { meaning, tags } = rows[i];
    if (!kept.has(meaning) && !kept.has(tags) && meaning !== state.current && tags !== state.current) rows.splice(i, 1);
  }
  if (!rows.length) rows.push(definition());
  return false;
}

export function createQuickEntry(tr: (key: string) => string) {
  let shell: QuickContext;
  let layer: Layer | null = null;
  let wide: MediaQueryList;
  let last: { dictionary: DictionaryInstance; tags: string[] } | undefined;
  const panel = ref<HTMLElement>();
  const scroller = ref<HTMLElement>();
  const active = shallowRef<Opening>();
  const showTags = ref(false);
  const locked = computed(() => showTags.value && Boolean(active.value?.values.definitions.some(row => row.tags.text.trim())));
  const owns = (state: Opening) => active.value === state && state.session.active;

  const fields = computed<Row[]>(() => {
    const state = active.value;
    if (!state) return [];
    const settings = shell.dictionarySettings();
    const { values } = state;
    const rows: Row[] = [
      { kind: "lemma", label: tr("lemma"), input: values.lemma, required: true },
      { kind: "pronunciation", label: tr("pronunciation"), input: values.pronunciation, required: !settings.allowEmptyPronunciation },
      { kind: "tags", label: tr("tagsLabel"), input: values.tags, required: !settings.allowEmptyTags },
    ];
    values.definitions.forEach(({ tags, meaning }, index) => {
      if (showTags.value) rows.push({
        kind: "definitionTags", index, input: tags, required: false, label: formatText("quickEntryDefinitionTagsLabel", { n: index + 1 }),
      });
      rows.push({
        kind: "definition", index, input: meaning, required: !index && !settings.allowEmptyDefinitions,
        label: formatText("quickEntryDefinitionLabel", { n: index + 1 }),
      });
    });
    return rows;
  });

  function suggestion(state: Opening, row: Row) {
    if (row.kind === "tags" && last?.dictionary === state.session.dictionary) return last.tags;
    if (row.kind === "definitionTags" && row.index) {
      for (let i = row.index - 1; i >= 0; --i) {
        const tags = shell.parseTagListText(state.values.definitions[i].tags.text);
        if (tags.length) return tags;
      }
    }
    return [];
  }
  function hint(row: Row) {
    const state = active.value;
    if (!state || state.current !== row.input) return "";
    const definitions = state.values.definitions;
    if (!row.input.text) {
      if (row.kind === "pronunciation") return tr("quickEntryHintIpa");
      const tags = suggestion(state, row);
      if (tags.length) return formatText("quickEntryHintTags", { tags: shell.serializeTagList(tags) });
      return row.kind === "definition" && row.index && !definitions[row.index].tags.text.trim()
        ? tr("quickEntryHintRemoveDefinition") : "";
    }
    return row.kind === "definition" && row.index === definitions.length - 1 ? tr("quickEntryHintSubmit") : "";
  }
  function edited(input: Control) {
    if (!active.value) return;
    active.value.submitted?.delete(input);
    active.value.message = "";
  }
  function select(state: Opening, input: Control) {
    state.current = input;
    const rows = state.values.definitions;
    for (let i = rows.length - 1; i > 0; --i) {
      const row = rows[i];
      if (row.meaning !== input && row.tags !== input && !hasDefinition(row)) rows.splice(i, 1);
    }
  }
  function focus(state: Opening, input = state.current) {
    select(state, input);
    nextTick(() => {
      if (!owns(state) || state.current !== input || appOverlays.top() !== layer || !input.node) return;
      input.node.focus();
      input.node.setSelectionRange(input.text.length, input.text.length);
    });
  }
  function restore(state: Opening) {
    if (owns(state) && appOverlays.top() === layer && !fields.value.some(row => row.input.node === document.activeElement)) {
      state.current.node?.focus({ preventScroll: true });
    }
  }
  function toggle(keyboard = false) {
    const state = active.value;
    if (!state) return;
    if (locked.value) {
      state.message = tr("quickEntryDefinitionTagsLocked");
      return;
    }
    const previous = fields.value.find(row => row.input === state.current);
    if (previous?.kind === "definitionTags" && previous.index !== undefined) {
      state.current = state.values.definitions[previous.index].meaning;
    }
    showTags.value = !showTags.value;
    if (keyboard) focus(state);
  }
  function fillSuggestion(state: Opening, row: Row) {
    if (row.input.text) return false;
    if (row.kind === "pronunciation") {
      const lemma = state.values.lemma.text.trim();
      if (!lemma) {
        state.message = tr("ipaNeedsLemma");
        return true;
      }
      row.input.text = shell.generateIpaFromLemma(lemma);
    } else {
      const tags = suggestion(state, row);
      if (!tags.length) return false;
      row.input.text = shell.serializeTagList(tags);
    }
    edited(row.input);
    return true;
  }

  function present(entry: Recent) {
    const raw = shell.dictionarySettings().entryListRawPartDisplay;
    return {
      parts: shell.entryOwnPartText(entry, undefined, { raw }),
      meanings: shell.entryDefinitionSummaryItems(entry).map(row => ({
        ...row, parts: shell.definitionSummaryPartsText(row.parts, raw),
      })),
    };
  }
  function nearEnd() {
    const el = scroller.value;
    if (el?.clientHeight && el.scrollTop + el.clientHeight >= el.scrollHeight - 160
      && active.value?.status === "ready") void loadEarlier(false);
  }
  function ensureRecent() {
    const state = active.value;
    if (state?.status === "idle" && (wide.matches || state.expanded)) void loadEarlier(true);
  }
  async function loadEarlier(restart: boolean) {
    const state = active.value;
    if (!state || !owns(state) || state.status === "loading" || (!restart && !state.cursor)) return;
    const requestOwner = new AbortController();
    state.request?.abort();
    state.request = requestOwner;
    state.status = "loading";
    const current = () => owns(state) && state.request === requestOwner;
    try {
      const page = await request("GET /api/dictionaries/:id/entries", {
        params: { id: state.session.dictionary.id },
        query: {
          sort: "createdDesc", limit: String(restart ? Math.min(ENTRY_WINDOW_SIZE, state.count + 50) : 50),
          ...(!restart && { cursor: state.cursor }),
        },
        signal: requestOwner.signal,
      });
      if (!current()) return;
      if (restart) {
        state.count = 0;
        state.earlier = shallowReactive([]);
      }
      state.count += page.items.length;
      const created = new Set(state.created.map(row => row.id));
      state.earlier.push(...page.items.filter(row => !created.has(row.id)));
      state.cursor = page.pageInfo.nextCursor || "";
      state.status = "ready";
      await nextTick();
      if (current()) nearEnd();
    } catch (error) {
      if (!current()) return;
      if (!restart && error instanceof Error && "code" in error && error.code === "query_cursor_stale") {
        state.status = "idle";
        await loadEarlier(true);
        return;
      }
      state.status = "error";
      state.error = apiErrorToastMessage(error, "quickEntryRecentLoadFailed");
    }
  }
  function toggleRecent() {
    if (!active.value) return;
    active.value.expanded = !active.value.expanded;
    ensureRecent();
  }

  function hasDraft() {
    const state = active.value;
    if (!state) return false;
    const { values } = state;
    return Boolean(state.session.saving || state.session.unconfirmed || values.lemma.text.trim()
      || values.pronunciation.text.trim() || values.tags.text.trim() || values.definitions.some(hasDefinition));
  }
  async function confirmRetry(state: Opening, key: string) {
    const confirmed = await appConfirm(tr("entryCreationUnconfirmed"), { confirmText: tr(key) });
    restore(state);
    return confirmed && owns(state);
  }
  async function submit(confirmed = false): Promise<boolean> {
    const state = active.value;
    if (!state || state.transferring) return false;
    const submission = state.session.submit(confirmed);
    if (submission.kind === "blocked") return false;
    if (submission.kind === "invalid") {
      state.message = shell.requirementMessage(submission.missing);
      focus(state, fields.value.find(row => row.required && !row.input.text.trim())?.input);
      return false;
    }
    if (submission.kind === "confirm") return await confirmRetry(state, "createEntryAgain") ? submit(true) : false;

    const submitted = new Map(fields.value.map(({ input }) => [input, input.text]));
    for (const { tags } of state.values.definitions) submitted.set(tags, tags.text);
    state.submitted = submitted;
    try {
      const result = await submission.result;
      if (result.kind === "superseded" || !owns(state)) return false;
      if (result.kind !== "saved") {
        if (result.kind === "unconfirmed") {
          state.status = "idle";
          state.request?.abort();
          state.request = undefined;
          ensureRecent();
          shell.renderAfterEntryCreated();
        }
        state.message = state.session.unconfirmed
          ? apiErrorToastMessage(result.error, "entryCreationUnconfirmed", " ")
          : apiErrorToastMessage(result.error, "saveFailed");
        return false;
      }
      const { entry } = result;
      last = { dictionary: state.session.dictionary, tags: shell.arrangedTags(entry.tags) };
      // The GET may see a committed item before the POST receipt. Promote it once by ID.
      const existing = state.earlier.findIndex(item => item.id === entry.id);
      if (existing >= 0) state.earlier.splice(existing, 1);
      state.created.unshift(entry);
      state.announcement = formatText("quickEntryRecentAnnouncement", { lemma: entry.lemma });
      const canClose = clearSubmitted(state, submitted, fields.value.map(row => row.input));
      state.message = "";
      if (canClose) focus(state);
      shell.renderAfterEntryCreated();
      return canClose;
    } finally {
      if (active.value === state) state.submitted = null;
    }
  }

  async function open() {
    if (!shell.backendAvailable()) return false;
    if (shell.isChangingDictionary()) {
      showToast(t("quickEntryDictionaryChanging"));
      return false;
    }
    const dictionary = shell.activeDictionaryInstance();
    if (!dictionary) {
      await shell.showView("manager");
      showToast(t("createDictionaryFirstToast"));
      return false;
    }
    if (active.value) {
      focus(active.value);
      return true;
    }
    if (shell.activeView() !== "editor") await shell.showView("editor");
    if (shell.activeView() !== "editor" || active.value || shell.isChangingDictionary()
      || dictionary !== shell.activeDictionaryInstance() || !panel.value) return false;
    shell.closeMobileDrawers();
    const state: Opening = opening(shell.openQuickEntrySession(dictionary, () => read(state)));
    active.value = state;
    layer = appOverlays.open({
      element: panel.value, trapFocus: true,
      shortcuts: { newEntry: "pass", app: "pass", pageSave: "swallow" },
    });
    if (scroller.value) scroller.value.scrollTop = 0;
    focus(state);
    ensureRecent();
    return true;
  }
  function hide(state: Opening, restoreFocus = true) {
    state.request?.abort();
    layer?.close();
    layer = null;
    active.value = undefined;
    const target = state.returnFocus;
    if (restoreFocus && target instanceof HTMLElement && target.isConnected && target.getClientRects().length) {
      target.focus({ preventScroll: true });
    }
  }
  function canLeave(state: Opening | undefined): state is Opening {
    return Boolean(state && owns(state) && !state.session.saving && !state.transferring);
  }
  async function close() {
    const state = active.value;
    if (!canLeave(state)) return false;
    if (hasDraft()) {
      const confirmed = await shell.confirmUnsavedChanges(tr(state.session.unconfirmed ? "entryCreationUnconfirmed" : "quickEntryUnsaved"), {
        async save() {
          if (!owns(state)) return false;
          restore(state);
          return submit(true);
        },
      });
      if (!owns(state)) return false;
      if (!confirmed) {
        restore(state);
        return false;
      }
    }
    hide(state);
    return true;
  }
  async function transfer() {
    const state = active.value;
    if (!canLeave(state)) return;
    if (state.session.unconfirmed && !(await confirmRetry(state, "quickEntryFullEdit"))) return;
    state.transferring = true;
    try {
      const started = await shell.beginNewEntry(state.session.draft);
      if (!owns(state)) return;
      if (!started) return restore(state);
      hide(state, false);
      shell.focusLemmaInput();
    } finally {
      state.transferring = false;
    }
  }
  async function visit(id: string) {
    if (await close()) await shell.switchToEntry(id);
  }

  function keydown(event: KeyboardEvent) {
    const state = active.value;
    if (!state || appOverlays.top() !== layer || isCompositionKey(event)) return;
    const modifier = (event.ctrlKey || event.metaKey) && !event.altKey;
    if (modifier && (event.key === "Enter" || (!event.shiftKey && event.key.toLowerCase() === "s"))) {
      event.preventDefault();
      if (!event.repeat) void (event.shiftKey ? transfer() : submit());
    } else if (modifier && event.key === "/") {
      event.preventDefault();
      toggle(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      void close();
    } else if (!modifier && !event.altKey) {
      const index = fields.value.findIndex(row => row.input.node === event.target);
      const row = fields.value[index];
      if (!row) return;
      if (event.key === "Tab" && !event.shiftKey && fillSuggestion(state, row)) event.preventDefault();
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (row.kind === "definition") {
          if (!row.input.text.trim()) return;
          const definitions = state.values.definitions;
          if (row.index === definitions.length - 1) definitions.push(definition());
        }
        focus(state, fields.value[index + 1].input);
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const next = fields.value[index + (event.key === "ArrowUp" ? -1 : 1)];
        if (!next) return;
        event.preventDefault();
        focus(state, next.input);
      }
      if (event.key === "Backspace" && row.kind === "definition" && row.index && !row.input.text
        && !state.values.definitions[row.index].tags.text.trim()) {
        event.preventDefault();
        if (!event.repeat) focus(state, state.values.definitions[row.index - 1].meaning);
      }
    }
  }

  function init(context: QuickContext) {
    shell = context;
    wide = window.matchMedia("(min-width: 900px)");
    wide.addEventListener("change", ensureRecent);
  }
  function dispose() {
    wide?.removeEventListener("change", ensureRecent);
    if (active.value) hide(active.value, false);
  }
  return {
    init, open, hasDraft, dispose, panel, scroller, active, fields, locked, showTags, toggle, select, edited, hint,
    present, toggleRecent, nearEnd, loadEarlier, close, visit, transfer, submit, keydown,
  };
}
