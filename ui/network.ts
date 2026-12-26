import type { EntryHint } from "./tooltips.ts";
import { nextTick, ref, shallowRef } from "vue";
import { appOverlays, type Layer } from "../app/core/overlays.ts";
import type { DictionaryInstance } from "../app/workspace/entry-writes.ts";
import type { EntryReads } from "../app/workspace/entry-reads.ts";
import type { EntryDetail } from "../lib/api-contract.mts";
import { edgePath, layoutScene, type Graph, type NetworkEntry } from "./network-layout.ts";

type Relations = ReturnType<EntryReads["relationState"]>;
interface NetworkContext {
  activeDictionaryInstance(): DictionaryInstance | undefined;
  isEditor(): boolean;
  closePendingEditsForPageSwitch(): Promise<boolean>;
  setDisplayMode(): void;
  selectEntryForDisplay(id: string): void;
  prepareRootModeEntryNavigation(id: string): { rootId?: string };
  scheduleEntryCardScroll(id: string, options: { rootId?: string }): void;
  loadSelectedDetail: EntryReads["loadSelected"];
  waitForDetailFocus(pending?: ReturnType<EntryReads["loadSelected"]>): Promise<EntryDetail | null>;
  renderEditorEntrySelection(): void;
  selectedEntry: EntryReads["selectedEntry"];
  loadRelations: EntryReads["loadRelations"];
  relationState: EntryReads["relationState"];
  entryPartText(entry: NetworkEntry): string;
  entrySummaryHint(entry: NetworkEntry): EntryHint;
  hideAppTooltip(): void;
}

const edgeKey = (from: string, to: string) => JSON.stringify([from, to]);
function graph(entry: NetworkEntry, relation: Relations, previous: string, old?: Graph): Graph {
  const { id } = entry;
  const nodes: Graph["nodes"] = new Map([[id, { id, entry, role: "focus" }]]);
  const edges: Graph["edges"] = new Map();
  function connect(other: NetworkEntry | null, role: "source" | "derived") {
    if (!other || other.id === id) return;
    if (!nodes.has(other.id)) nodes.set(other.id, { id: other.id, entry: other, role });
    const [from, to] = role === "source" ? [other.id, id] : [id, other.id];
    edges.set(edgeKey(from, to), { from, to });
  }
  if (relation.status === "success") {
    relation.relation.sources.forEach(row => connect(row.matchedEntry, "source"));
    relation.relation.derivedEntries.forEach(row => connect(row, "derived"));
  } else {
    // Keep a way back while the destination is loading or if its read failed.
    const neighbor = old?.nodes.get(previous);
    if (neighbor && old?.edges.has(edgeKey(previous, id))) connect(neighbor.entry, "source");
    else if (neighbor && old?.edges.has(edgeKey(id, previous))) connect(neighbor.entry, "derived");
  }
  return { focusEntryId: id, nodes, edges };
}

function truncate(value: string, width: number, size: number) {
  const limit = Math.max(8, Math.floor((width - 28) / (size * 0.62)));
  const points = Array.from(value);
  return points.length > limit ? points.slice(0, limit - 1).join("") + "…" : value;
}

function describe(shell: NetworkContext, current: Graph, width: number, relation: Relations) {
  const layout = layoutScene(current, width);
  const position = (id: string) => layout.positions.get(id)!;
  const nodes = [...current.nodes.values()].map(({ id, entry, role }) => {
    const box = position(id);
    const part = shell.entryPartText(entry);
    const count = Number(Boolean(entry.pronunciation)) + Number(Boolean(part));
    const focus = role === "focus";
    const [lemmaY, pronunciationY, partY] = count === 0 ? [5, 0, 0]
      : count === 1 ? (focus ? [-10, 24, 24] : [-8, 21, 21]) : (focus ? [-20, 10, 32] : [-17, 8, 28]);
    return {
      id, box, role, lemmaY, pronunciationY, partY,
      label: [entry.lemma, entry.pronunciation, part].filter(Boolean).join(", "),
      tooltip: shell.entrySummaryHint(entry),
      lemma: truncate(entry.lemma, box.width, focus ? 24 : 16),
      pronunciation: truncate(entry.pronunciation, box.width, 12),
      part: truncate(part, box.width, 12),
    };
  });
  const edges = [...current.edges].map(([key, { from, to }]) => ({
    key, path: edgePath(position(from), position(to), layout.orientation),
  }));
  const center = position(current.focusEntryId);
  return {
    graph: current, layout, nodes, edges, status: relation.status,
    title: current.nodes.get(current.focusEntryId)!.entry.lemma,
    center: `translate(${center.x}px, ${center.y}px)`,
    sources: nodes.filter(node => node.role === "source").length,
    derived: nodes.filter(node => node.role === "derived").length,
  };
}

export type NetworkScene = ReturnType<typeof describe>;

export function createNetwork() {
  let shell: NetworkContext;
  let layer: Layer | null = null;
  let owner: DictionaryInstance | undefined;
  let previous = "";
  let frame = 0;
  let panel: HTMLElement | undefined;
  let viewport: HTMLElement | undefined;
  let trigger: HTMLElement | undefined;
  const visible = ref(false);
  const scene = shallowRef<NetworkScene>();
  function dispose() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    layer?.close();
    layer = null;
    owner = undefined;
    previous = "";
    visible.value = false;
    scene.value = undefined;
    shell?.hideAppTooltip();
  }
  function render(entry?: NetworkEntry) {
    if (!layer) return;
    const old = scene.value?.graph;
    const current = entry ?? (old && old.nodes.get(old.focusEntryId)?.entry) ?? shell.selectedEntry();
    if (!current || owner !== shell.activeDictionaryInstance()) return dispose();
    const relation = shell.relationState(current.id);
    scene.value = describe(shell, graph(current, relation, previous, old), viewport?.clientWidth || 960, relation);
  }
  function scheduleLayout() {
    if (!layer || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; render(); });
  }
  async function close() {
    const entryId = scene.value?.graph.focusEntryId;
    if (!layer || !entryId || layer !== appOverlays.top()) return;
    const dictionary = owner;
    const options = shell.prepareRootModeEntryNavigation(entryId);
    shell.selectEntryForDisplay(entryId);
    dispose();
    const pending = shell.loadSelectedDetail();
    shell.renderEditorEntrySelection();
    shell.scheduleEntryCardScroll(entryId, options);
    const entry = shell.selectedEntry() || await shell.waitForDetailFocus(pending);
    await nextTick();
    if (entry && dictionary === shell.activeDictionaryInstance() && shell.isEditor()
      && !appOverlays.top() && entry === shell.selectedEntry()) trigger?.focus();
  }
  async function open() {
    const dictionary = shell.activeDictionaryInstance();
    const initial = shell.selectedEntry()?.id;
    if (!dictionary || layer || !(await shell.closePendingEditsForPageSwitch())) return;
    const entry = shell.selectedEntry() || await shell.waitForDetailFocus();
    if (!entry || !panel || layer || appOverlays.top() || !shell.isEditor()
      || dictionary !== shell.activeDictionaryInstance() || (initial && entry.id !== initial)) return;
    owner = dictionary;
    const opened = appOverlays.open({
      element: panel, trapFocus: true, onEscape: close,
      shortcuts: { newEntry: "swallow", app: "pass", pageSave: "pass" },
    });
    layer = opened;
    visible.value = true;
    shell.setDisplayMode();
    shell.loadRelations(entry.id);
    await nextTick();
    if (layer !== opened) return;
    render(entry);
    if (appOverlays.top() === layer) panel.focus();
  }
  function navigate(id: string) {
    const current = scene.value?.graph;
    const entry = current?.nodes.get(id)?.entry;
    if (!layer || appOverlays.top() !== layer || !current || !entry || current.focusEntryId === id) return;
    shell.hideAppTooltip();
    previous = current.focusEntryId;
    shell.loadRelations(id);
    render(entry);
  }
  function resumeRelations() {
    if (layer && scene.value) shell.loadRelations(scene.value.graph.focusEntryId);
  }
  function relationLoaded(id: string) {
    if (scene.value?.graph.focusEntryId === id) render();
  }
  function init(context: NetworkContext) { shell = context; }
  function bindPanel(element: unknown) { panel = element instanceof HTMLElement ? element : undefined; }
  function bindViewport(element: unknown) { viewport = element instanceof HTMLElement ? element : undefined; }
  function bindTrigger(element: unknown) { trigger = element instanceof HTMLElement ? element : undefined; }
  return {
    init, scene, visible, bindPanel, bindViewport, bindTrigger, open, close, navigate, dispose, render, scheduleLayout,
    resumeRelations, relationLoaded,
  };
}
