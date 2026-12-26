import type { EntryHint } from "./tooltips.ts";
import { shallowReactive } from "vue";
import { request } from "../app/core/api.ts";
import { t } from "../app/core/i18n.ts";
import { showToast } from "../app/core/dialogs.ts";
import type { EntrySummary } from "../lib/api-contract.mts";
import type { DictionaryInstance } from "../app/workspace/entry-writes.ts";

export interface Source { entryId: string; text: string }
interface SourceContext {
  activeDictionaryInstance(): DictionaryInstance | undefined;
  parts(summary: EntrySummary): string;
  entrySummaryHint(summary: EntrySummary): EntryHint;
  lastPointerPosition(): string;
}

const separator = /[,，、]/;
type SavedText = { text: string; display: string };
type Segment = { start: number; end: number; text: string };

// An imported item can itself contain a comma. Keep complete items on both
// sides of the edit, and interpret separators only inside the changed span.
// Completion and saving must agree about the item under the caret.
function sourceSegments(value: string, saved: SavedText[]): Segment[] {
  const parts: Segment[] = [];
  const suffix: Segment[] = [];
  let start = 0, end = value.length;
  for (const { text, display } of saved) {
    const next = start + display.length;
    if (!value.startsWith(display, start) || (next < end && !separator.test(value[next]))) break;
    parts.push({ start, end: next, text });
    start = next + 1;
    if (start > end) return parts;
  }
  for (let i = saved.length - 1; i >= parts.length && end >= start; i--) {
    const { text, display } = saved[i];
    const previous = end - display.length;
    if (previous < start || !value.endsWith(display, end) || (previous > start && !separator.test(value[previous - 1]))) break;
    suffix.push({ start: previous, end, text });
    end = previous - 1;
  }
  if (start <= end) {
    for (const item of value.slice(start, end).split(separator)) {
      parts.push({ start, end: start + item.length, text: item.trim() });
      start += item.length + 1;
    }
  }
  return parts.concat(suffix.reverse());
}

function meanings(summary: EntrySummary) {
  return summary.definitionPreviews.map(item => item.meaning.trim()).filter(Boolean);
}
function gloss(summary: EntrySummary, peers: EntrySummary[]) {
  const own = meanings(summary);
  const rivals = peers.filter(peer => peer !== summary && peer.lemma === summary.lemma && meanings(peer)[0] === own[0]);
  if (!rivals.length) return own[0] || "";
  const others = new Set(rivals.flatMap(meanings));
  return own.find(meaning => !others.has(meaning)) || summary.pronunciation || own[0] || "";
}

function homographDetail(context: SourceContext, summary: EntrySummary | null | undefined, peers: EntrySummary[]) {
  if (!summary || !peers.length) return null;
  const parts = context.parts(summary);
  const spelling = Array.from(gloss(summary, peers));
  const short = spelling.length > 12 ? spelling.slice(0, 12).join("") + "…" : spelling.join("");
  return {
    visible: [parts, short].filter(Boolean).join(" "),
    spoken: [parts, spelling.join("")].filter(Boolean).join(" "),
  };
}

// A source box owns its text buffer, links and completions. A trial picker
// shares the request and navigation rules, but never edits a source list.
export function createSourceField(context: SourceContext, picker = false) {
  const view = shallowReactive({
    sources: [] as Source[],
    candidates: [] as EntrySummary[],
    cards: [] as { id: string; lemma: string; detail: string; label: string; tooltip: EntryHint | null }[],
    total: 0, stale: true, loading: false, error: false, focused: false, composing: false,
    active: -1, query: "", key: "", dismissed: "",
  });
  const summaries = new Map<string, EntrySummary>();
  let owner = "";
  let savedText: SavedText[] = [];
  let input: HTMLInputElement | null = null;
  let debounce = 0;
  let indicator = 0;
  let pending: AbortController | null = null;

  function stop() {
    clearTimeout(debounce);
    clearTimeout(indicator);
    pending?.abort();
    pending = null;
    view.loading = false;
    if (view.stale && view.key !== view.dismissed) view.key = "";
  }
  function reset() {
    stop();
    Object.assign(view, {
      candidates: [], total: 0, stale: true, error: false, composing: false, focused: false,
      active: -1, key: "", query: "", dismissed: "",
    });
  }
  function connect(node: HTMLInputElement, text = "") {
    input = node;
    if (picker) node.value = text;
  }
  function disconnect(node: HTMLInputElement) {
    if (input !== node) return;
    reset();
    input = null;
    summaries.clear();
    savedText = [];
    view.sources = [];
    view.cards = [];
  }

  function projectCards() {
    view.cards = view.sources.map(source => {
      const summary = summaries.get(source.entryId);
      const lemma = summary?.lemma || source.text;
      const peers = view.sources.filter(peer => peer !== source && peer.text === source.text)
        .map(peer => summaries.get(peer.entryId)).filter(item => item != null);
      const detail = homographDetail(context, summary, peers);
      return {
        id: source.entryId, lemma, label: [lemma, detail?.spoken].filter(Boolean).join(" "),
        detail: detail?.visible ?? "", tooltip: summary ? context.entrySummaryHint(summary) : null,
      };
    });
  }
  function setReferences(entry: { id?: string; etymology: { sources: Source[] } }, known: EntrySummary[]) {
    reset();
    owner = entry.id ?? "";
    const { sources } = entry.etymology;
    view.sources = sources.filter(item => item.entryId).map(item => ({ ...item }));
    summaries.clear();
    for (const summary of known) summaries.set(summary.id, summary);
    projectCards();
    // A single-line input strips CR/LF. Keep the saved spelling for round trips.
    savedText = sources.filter(item => !item.entryId).map(({ text }) => ({ text, display: text.replace(/[\r\n]/g, "") }));
    if (input) input.value = savedText.map(item => item.display).join("，");
  }
  function addSummaries(known: EntrySummary[]) {
    const count = summaries.size;
    for (const summary of known) {
      if (!summaries.has(summary.id)) summaries.set(summary.id, summary);
    }
    if (count !== summaries.size) projectCards();
  }
  function collect() {
    const free = sourceSegments(input?.value ?? "", savedText)
      .filter(item => item.text).map(({ text }) => ({ entryId: "", text }));
    return [...view.sources.map(item => ({ ...item })), ...free];
  }
  function change(sources: Source[]) {
    view.sources = sources;
    projectCards();
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function remove(id: string) {
    change(view.sources.filter(item => item.entryId !== id));
    input?.focus();
  }
  function move(from: number, to: number) {
    const items = view.sources.slice();
    if (from === to || !items[from] || !items[to]) return false;
    items.splice(to, 0, items.splice(from, 1)[0]);
    change(items);
    return true;
  }

  function options(node: HTMLInputElement) {
    const instance = context.activeDictionaryInstance();
    const cursor = node.selectionStart ?? node.value.length;
    const parts = sourceSegments(node.value, savedText);
    const segment = parts.find(part => cursor <= part.end) ?? parts[parts.length - 1];
    const q = picker ? node.value.trim() : segment.text;
    const excludeEntryIds = view.sources.map(item => item.entryId);
    const body = { q, ownerEntryId: owner, excludeEntryIds };
    const key = JSON.stringify([instance?.id, picker ? 0 : segment.start, q, owner, [...excludeEntryIds].sort()]);
    return { instance, key, body, segment };
  }
  async function load(query: ReturnType<typeof options>) {
    const { instance, key, body } = query;
    if (!instance || !input?.isConnected || view.key !== key || instance !== context.activeDictionaryInstance()) return;
    const job = new AbortController();
    pending = job;
    const current = () => job === pending && key === view.key && instance === context.activeDictionaryInstance()
      && input?.isConnected;
    indicator = window.setTimeout(() => {
      if (current()) view.loading = true;
    }, 200);
    try {
      const result = await request("POST /api/dictionaries/:id/source-candidates/query", {
        params: { id: instance.id }, body, signal: job.signal,
      });
      if (!current()) return;
      view.candidates = result.items;
      view.total = result.total;
      view.stale = false;
    } catch (error) {
      if (!current()) return;
      view.candidates = [];
      view.total = 0;
      view.error = true;
      console.error("Source candidates API unavailable.", error);
    } finally {
      if (job === pending) {
        clearTimeout(indicator);
        view.loading = false;
        pending = null;
      }
    }
  }

  function refresh() {
    if (!input || view.composing) return;
    const query = options(input);
    if (query.key === view.key) return;
    stop();
    view.query = query.body.q;
    view.key = query.key;
    view.stale = true;
    view.error = false;
    view.active = -1;
    if (!view.query || !query.instance) {
      view.candidates = [];
      view.total = 0;
    } else {
      debounce = window.setTimeout(() => void load(query), 100);
    }
  }
  function focus() {
    view.focused = true;
    refresh();
  }
  function blur() {
    view.focused = false;
    view.active = -1;
    stop();
  }
  function dismiss() {
    view.dismissed = view.key;
    view.active = -1;
    stop();
  }
  function compose(composing: boolean) {
    view.composing = composing;
    if (composing) stop();
    else refresh();
  }
  function retry() {
    view.key = "";
    refresh();
    input?.focus();
  }
  function open() {
    return view.focused && !view.composing && Boolean(view.query) && view.key !== view.dismissed
      && Boolean(view.candidates.length || view.error || view.loading);
  }
  function choose(index: number) {
    const summary = view.candidates[index];
    if (!input || !open() || view.stale || !summary) return;
    const query = options(input);
    if (query.key !== view.key) return;
    if (picker) {
      dismiss();
      input.value = summary.lemma;
      return summary;
    }
    if (summary.id === owner) return void showToast(t("selfSourceReference"));
    if (view.sources.some(item => item.entryId === summary.id)) return void showToast(t("duplicateSourceTarget"));
    const before = input.value.slice(0, query.segment.start);
    const after = input.value.slice(query.segment.end);
    input.value = before && after ? before + after.slice(1) : before + after.replace(/^[,，、]/, "");
    input.focus();
    summaries.set(summary.id, summary);
    change([...view.sources, { entryId: summary.id, text: summary.lemma || summary.id }]);
  }
  return {
    view, connect, disconnect, open, focus, blur, dismiss, compose, refresh, reset, choose, retry,
    setReferences, addSummaries, collect, remove, move,
    parts: context.parts, gloss: (item: EntrySummary) => gloss(item, view.candidates),
    moved: (event: PointerEvent) => event.pointerType !== "touch"
      && [event.clientX, event.clientY].join(",") !== context.lastPointerPosition(),
  };
}

export function createSources() {
  let context: SourceContext;
  const access: SourceContext = {
    activeDictionaryInstance: () => context.activeDictionaryInstance(),
    entrySummaryHint: entry => context.entrySummaryHint(entry),
    parts: entry => context.parts(entry),
    lastPointerPosition: () => context.lastPointerPosition(),
  };
  return {
    full: createSourceField(access), partial: createSourceField(access), trial: createSourceField(access, true),
    init(value: SourceContext) { context = value; },
    homographDetail: (summary: EntrySummary | null, peers: EntrySummary[]) => homographDetail(context, summary, peers),
  };
}
