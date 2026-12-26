// Selection and scrolling are separate. A later manual movement can leave
// a successful detail selected without giving it any viewport authority.
import type { EntryQuery } from "../workspace/entry-query.ts";
import type { RootGroupQuery } from "../workspace/root-group-query.ts";

export interface EntryScrollOptions {
  rootId?: string;
  nearGroupIndex?: number;
  reportMissing?: boolean;
}
type Outcome = "loaded" | "missing" | "failed";
interface Context {
  entries: Pick<EntryQuery, "locate" | "abandonLocation">;
  groups: Pick<RootGroupQuery, "locate" | "abandonLocation" | "current">;
  rootMode(): boolean;
  canScroll(): boolean;
  nearestGroup(): number;
  openGroup(root: string): void;
  cancelSegment(): void;
  render(): void;
  missing(): void;
  align(key: string, current: () => boolean): boolean;
}

function create(options: Context) {
  let group = "";
  let pending: { id: string; settings: EntryScrollOptions } | null = null;
  let revision = 0;
  let frame = 0;

  function selectGroup(id: string, rootId: string) {
    group = rootId;
    if (rootId !== id) options.openGroup(rootId);
  }

  // A derived entry can have several roots. Only a card chosen from
  // a particular group can name its root without asking the server.
  function prepare(id: string, settings: EntryScrollOptions = {}) {
    if (!options.rootMode()) return settings;
    const rootId = settings.rootId || (options.groups.current()?.windows.some(window =>
      window.items.some(item => item.root.id === id)) ? id : "");
    if (!rootId) return settings;
    selectGroup(id, rootId);
    return { ...settings, rootId };
  }

  function flush() {
    if (!pending) return;
    const { id, settings } = pending;
    if (options.rootMode()) {
      const rootId = options.groups.locate(id, {
        rootId: settings.rootId,
        near: () => (settings.nearGroupIndex ??= options.nearestGroup()),
      });
      if (rootId) selectGroup(id, rootId);
    } else {
      options.entries.locate(id);
    }
    const token = ++revision;
    const current = () => token === revision;
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!current() || !pending || !options.canScroll()) return;
      const key = !options.rootMode() ? `entry:${id}`
        : settings.rootId && settings.rootId !== id
          ? `derived:${settings.rootId}:${id}` : `root:${settings.rootId || id}`;
      // Keep the intent until the window AND any derived rows are mounted.
      if (options.align(key, current) && current()) pending = null;
    });
  }

  function schedule(id: string, settings: EntryScrollOptions = {}) {
    options.cancelSegment();
    if (!id) return;
    pending = { id, settings: { ...settings } };
    flush();
  }

  function located(id: string, outcome: Outcome, rootId?: string) {
    if (pending?.id !== id) return;
    if (outcome !== "loaded") {
      if (outcome === "missing" && pending.settings.reportMissing) options.missing();
      pending = null;
      return;
    }
    if (rootId) {
      selectGroup(id, rootId);
      pending.settings.rootId = rootId;
    }
    options.render();
    flush();
  }

  function abandon() {
    pending = null;
    ++revision;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    options.entries.abandonLocation();
    options.groups.abandonLocation();
  }

  return {
    prepare, flush, schedule, located, abandon,
    get pending() { return pending !== null; },
    get ticket() { return revision; },
    get group() { return group; },
    restoreGroup(id = "") { group = id; },
  };
}

export const EntryLocation = { create };
