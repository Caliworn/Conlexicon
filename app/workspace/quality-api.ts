// Quality report windows differ from the filtered entry list at the same
// endpoint. Dictionary issues use cursors; corpus items use offsets.
import { api, readDeadline } from "../core/api.ts";
import { isPlainRecord } from "../../lib/plain-record.mts";
import type { CorpusText, QualitySummary, QualityIssue, ResultSource } from "../../lib/api-contract.mts";
import { QUALITY_SOURCE } from "./entry-query-api.ts";
import type { DictionaryInstance } from "./entry-writes.ts";

export type Source = "dictionary" | "corpus";
export type QualitySelection =
  | { source: "corpus"; group: "all" | "code"; value: string }
  | { source: "dictionary"; group: "all" | "severity" | "module"; value: string };
export type Issue = Pick<QualityIssue, "code" | "severity" | "params">;
export type CorpusItem = CorpusText & { id: string };
interface IssueRow {
  key: string;
  entry: { id: string; lemma: string } | null;
  item: CorpusItem | null;
  issues: Issue[];
}
export interface CorpusSummary {
  itemCount: number;
  codes: { key: string; itemCount: number }[];
}
type Status = "idle" | "loading" | "ready" | "error";
interface Summary<T> { status: Status; value: T | null; generation: number }
interface IssueWindow {
  status: Status | "loading-more";
  rows: IssueRow[];
  total: number;
  cursor: string;
  generation: number;
  key: string;
}
const corpusSource: ResultSource = { type: "corpusQuality", version: 1, options: {} };
const limit = 200;

function record(value: unknown) {
  if (!isPlainRecord(value)) throw new TypeError("Invalid quality record");
  return value;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError("Invalid quality rows");
  return value;
}
function count(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new TypeError("Invalid quality count");
  return value;
}
function text(value: unknown) {
  if (typeof value !== "string") throw new TypeError("Invalid quality field");
  return value;
}
function readSummary(raw: unknown): QualitySummary {
  const summary = record(raw);
  const rows = (items: unknown) => list(items).map(item => {
    const row = record(item);
    return { key: text(row.key), entryCount: count(row.entryCount) };
  });
  return { affectedEntryCount: count(summary.affectedEntryCount), severities: rows(summary.severities), modules: rows(summary.modules) };
}
function readCorpusSummary(raw: unknown): CorpusSummary {
  const summary = record(raw);
  return {
    itemCount: count(summary.itemCount),
    codes: list(summary.codes).map(item => {
      const row = record(item);
      return { key: text(row.key), itemCount: count(row.itemCount) };
    }),
  };
}
function issue(value: unknown): Issue {
  const row = record(value);
  return { code: text(row.code), severity: text(row.severity), params: record(row.params) };
}
function readRow(raw: unknown, source: Source): IssueRow {
  const row = record(raw);
  if (source === "corpus") {
    const { id, name, group, content } = record(row.item);
    const item = { id: text(id), name: text(name), group: text(group), content: text(content) };
    return { key: item.id, item, entry: null, issues: list(row.issues).map(issue) };
  }
  const entry = row.entry ? record(row.entry) : null;
  return {
    key: text(record(row.issue).id), item: null, issues: [issue(row.issue)],
    entry: entry ? { id: text(entry.id), lemma: text(entry.lemma) } : null,
  };
}

type Body = { source: ResultSource } & (
  | { responseMode: "summary" }
  | { responseMode: "items"; view: { itemKind: "issue"; selector: { group: "all" | "severity" | "module"; value?: string } }; page: { cursor: string; limit: number } }
  | { view: { itemKind: "corpusItem"; selector: { group: "code" | "all"; value?: string } }; page: { offset: number; limit: number } }
);
async function query(id: string, body: Body, signal: AbortSignal) {
  const response = record(await api(`/api/dictionaries/${encodeURIComponent(id)}/quality/query`, {
    method: "POST", body: JSON.stringify(body), signal: readDeadline(signal),
  }));
  if (response.dictionaryId !== id || record(response.source).type !== body.source.type) throw new Error("Unrelated quality response");
  return response;
}
function empty(): IssueWindow {
  return { key: "", rows: [], total: 0, cursor: "", generation: -1, status: "idle" };
}
function session(owner: DictionaryInstance, revision: string) {
  const dictionary: Summary<QualitySummary> = { status: "idle", value: null, generation: -1 };
  const corpus: Summary<CorpusSummary> = { status: "idle", value: null, generation: -1 };
  return { owner, revision, controller: new AbortController(), dictionary, corpus, windows: { dictionary: empty(), corpus: empty() } };
}
type Session = ReturnType<typeof session>;

// Keep one pair of reports, bounded even when the user opens many dictionaries.
// Identity is independent of timestamps. A replacement discards all pending
// callbacks, while switching categories only supersedes that source's window.
export function createQualityQueries(changed: () => void, send = query) {
  let current: Session | undefined;

  async function loadSummary<T>(target: Session, value: Summary<T>, source: ResultSource, read: (raw: unknown) => T) {
    value.status = "loading";
    try {
      const result = await send(target.owner.id, { source, responseMode: "summary" }, target.controller.signal);
      if (target !== current) return;
      const generation = count(result.generation);
      if (value.generation > generation) return;
      value.value = read(result.summary);
      value.generation = generation;
      value.status = "ready";
    } catch (error) {
      if (target !== current || value.value) return;
      value.status = "error";
      console.error(error);
    }
    changed();
  }

  async function loadRows(target: Session, choice: QualitySelection, key: string, more: boolean) {
    const { source, value } = choice;
    const previous = target.windows[source];
    const state: IssueWindow = more ? { ...previous, status: "loading-more" } : { ...empty(), key, status: "loading" };
    target.windows[source] = state;
    const ownsWindow = () => current === target && state === target.windows[source];
    try {
      const body: Body = choice.source === "corpus" ? {
        source: corpusSource,
        view: { itemKind: "corpusItem", selector: { group: choice.group, ...(value && { value }) } },
        page: { offset: state.rows.length, limit },
      } : {
        source: QUALITY_SOURCE, responseMode: "items",
        view: { itemKind: "issue", selector: { group: choice.group, ...(value && { value }) } },
        page: { cursor: state.cursor, limit },
      };
      const result = await send(target.owner.id, body, target.controller.signal);
      if (!ownsWindow()) return;
      const generation = count(result.generation);
      if (more && state.generation !== generation) {
        // Corpus pagination uses offsets, so a concurrent edit does not
        // produce a stale cursor. Never concatenate two different versions.
        void loadRows(target, choice, key, false);
        changed();
        return;
      }
      const info = record(result.pageInfo);
      const rows = list(result.items).map(row => readRow(row, source));
      const total = count(info.total);
      const cursor = source === "dictionary" ? text(info.nextCursor) : "";
      if (total > state.rows.length + rows.length && !rows.length) throw new Error("Empty nonterminal quality page");
      // A stale dictionary cursor forces a new first window. Its summary and
      // the issue list must describe the same generation.
      const summary = target[source];
      if (generation >= summary.generation) {
        summary.value = source === "dictionary" ? readSummary(result.summary) : readCorpusSummary(result.summary);
        summary.generation = generation;
        summary.status = "ready";
      }
      Object.assign(state, { status: "ready", rows: state.rows.concat(rows), total, cursor, generation });
    } catch (error) {
      if (!ownsWindow()) return;
      if (more && isPlainRecord(error) && error.code === "query_cursor_stale") {
        void loadRows(target, choice, key, false);
        changed();
        return;
      }
      state.status = "error";
      console.error(error);
    }
    changed();
  }

  function show(owner: DictionaryInstance, revision: string, choice: QualitySelection, operation: "resume" | "retry" | "more" = "resume") {
    if (!current || current.owner !== owner || current.revision !== revision) {
      current?.controller.abort();
      current = session(owner, revision);
    }
    const { dictionary, corpus, windows } = current;
    const { source } = choice;
    const retry = operation === "retry";
    if (dictionary.status === "idle" || (retry && dictionary.status === "error")) {
      void loadSummary(current, dictionary, QUALITY_SOURCE, readSummary);
    }
    if (corpus.status === "idle" || (retry && corpus.status === "error")) {
      void loadSummary(current, corpus, corpusSource, readCorpusSummary);
    }
    const key = JSON.stringify([choice.group, choice.value]);
    const old = windows[source];
    if (old.key !== key || old.status === "idle") {
      void loadRows(current, choice, key, false);
    } else if (retry && old.status === "error") {
      void loadRows(current, choice, key, !!old.rows.length);
    } else if (operation === "more" && old.status === "ready" && old.rows.length < old.total && (source === "corpus" || !!old.cursor)) {
      void loadRows(current, choice, key, true);
    }
    const rows = windows[source];
    return { dictionary, corpus, rows, more: Math.min(limit, Math.max(0, rows.total - rows.rows.length)) };
  }

  return {
    show,
    forget(id?: string) {
      if (id && current?.owner.id !== id) return;
      current?.controller.abort();
      current = undefined;
    },
  };
}
