// Exercise the real viewport controller with deterministic geometry and
// manually delivered observer records. Browser interaction is checked in
// entry-list, virtual-lists, vue-list and corpus specs.
const assert = require("node:assert/strict");
const { SidebarLayout } = require("../app/components/sidebar-layout.ts");
const { VirtualList } = require("../app/components/virtual-list.ts");

const frames = new Map(), pending = [], observers = [];
let frameId = 0;
class Box extends EventTarget {
  constructor() {
    super();
    this.classList = new Set();
    this.classList.remove = this.classList.delete;
    this.clientHeight = 120;
    this.clientWidth = 480;
    this.scrollHeight = 4000;
    this.scrollTop = 0;
    this.rows = [];
  }
  querySelectorAll() { return this.rows; }
  hasAttribute() { return false; }
  contains(node) { return this.rows.includes(node); }
  scrollTo({ top }) { this.scrollTop = top; }
}
class Observer {
  constructor(send) {
    this.send = send;
    this.nodes = new Set();
    observers.push(this);
  }
  observe(node) { this.nodes.add(node); }
  disconnect() { this.nodes.clear(); }
}
globalThis.document = { activeElement: null };
globalThis.HTMLElement = Box;
globalThis.ResizeObserver = Observer;
globalThis.requestAnimationFrame = fn => {
  frames.set(++frameId, fn);
  return frameId;
};
globalThis.cancelAnimationFrame = id => frames.delete(id);

const box = new Box();
const surface = {
  view: { rows: [] },
  show(items, project, before, after) {
    this.view.rows = items.map(({ key, value }) => ({ key, label: project(value) }));
    box.rows = items.map(({ key, sizeCacheKey }) => {
      const row = new Box();
      row.dataset = { virtualKey: key, virtualSizeKey: sizeCacheKey };
      return row;
    });
    this.before = before;
    this.after = after;
  },
  clear() { box.rows = this.view.rows = []; },
};
let range;
const list = VirtualList.create(40, surface, { afterUpdate: fn => pending.push(fn), scheduleEdgeFade() {} });
const render = (items, token = "entries") => list.render(box, items, {
  getKey: value => String(value),
  renderItem: value => value,
  resetToken: token,
  onRangeChange(next) { range = next; },
});
const flush = () => pending.splice(0).forEach(fn => fn());
const rows = Array.from({ length: 100 }, (_, i) => i);

render(rows);
const previous = box.rows[0];
box.scrollTop = 205;
render(rows);
flush();
assert.equal(observers.length, 2);
assert.deepEqual(observers[0].nodes, new Set(box.rows));
assert.equal(observers[0].nodes.has(previous), false);
assert.deepEqual([range.visibleStart, range.visibleEnd], [5, 9]);
assert.ok(surface.view.rows.length < 30);
assert.equal(surface.before + surface.after + 40 * range.items.length, 4000);
const measure = (target, blockSize) => observers[0].send([{ target, borderBoxSize: [{ blockSize }] }]);
measure(previous, 150);
assert.equal(list.sizes.size, 0, "ignore a disconnected row reusing the same key");
measure(box.rows[0], 95);
assert.equal(list.sizes.get("0"), 95);
assert.equal(box.scrollTop, 260, "retain the same row and offset after a measurement above it");

render(rows.slice(1));
assert.equal(list.sizes.has("0"), false);
assert.equal(list.heightCache.size, 1);
render(rows);
assert.equal(list.sizes.get("0"), 95, "returning to the same width reuses a detached row height");
list.width = box.clientWidth;
observers[1].send([{ contentRect: { width: box.clientWidth + 100 } }]);
assert.equal(list.sizes.size, 0, "width buckets do not share measurements");
assert.equal(box.scrollTop, 205);

// The top row ends in a gap under the fade. It measures 62px here but
// the estimate at the next width is only 40. Anchoring 50px into the
// preceding row would turn 12px of breathing room into a clipped card.
box.hasAttribute = name => name === "data-edge-fade";
globalThis.getComputedStyle = () => ({ getPropertyValue: () => "12px" });
render(rows);
flush();
measure(box.rows[4], 62);
box.scrollTop = 210;
observers[1].send([{ contentRect: { width: box.clientWidth + 200 } }]);
assert.equal(list.offsets[5] - box.scrollTop, 12, "pin the first readable row during width changes");
render(rows);
flush();
measure(box.rows[4], 62);
assert.equal(list.offsets[5] - box.scrollTop, 12, "a measurement restores the same visible offset");
// Only the tail of this tall item is visible. After a density change
// the former offset would be in a different row. Keep the readable
// portion through the estimate and the observer's smaller measurement.
list.estimatedItemHeight = 160;
render(rows, "density");
flush();
box.scrollTop = 4 * 160 + 120;
list.estimatedItemHeight = 90;
render(rows, "density");
flush();
assert.equal(list.offsets[5] - box.scrollTop, 40, "the same row still ends at the same place");
measure(box.rows.find(row => row.dataset.virtualKey === "4"), 65);
assert.equal(list.offsets[5] - box.scrollTop, 40, "keep the tail through measurement");
box.hasAttribute = () => false;

// A real scroller applies the old maximum until the new spacer patch.
// Project row 88, never the temporary clamped location. A physical scroll
// after render always wins, even before the post-patch callback.
let physical = 0;
Object.defineProperty(box, "scrollTop", {
  get() { return physical; },
  set(value) { physical = Math.max(0, Math.min(value, box.scrollHeight - box.clientHeight)); },
  configurable: true,
});
for (const interrupt of [false, true]) {
  const token = "deep-" + interrupt;
  list.estimatedItemHeight = 50;
  box.scrollHeight = 5000;
  render(rows, token);
  flush();
  box.scrollTop = 4400;
  list.estimatedItemHeight = 145;
  render(rows, token);
  assert.equal(range.visibleStart, 88, "never request the spuriously clamped window");
  assert.equal(box.scrollTop, 4880);
  box.scrollHeight = 14500;
  if (interrupt) box.scrollTop = 2100;
  flush();
  assert.equal(box.scrollTop, interrupt ? 2100 : 88 * 145);
}
Object.defineProperty(box, "scrollTop", { writable: true, value: 0 });
box.scrollHeight = 4000;
list.estimatedItemHeight = 40;

render(rows.map(i => i + 100), "roots");
assert.equal(box.scrollTop, 0);
list.scrollStable("160");
assert.ok(frames.size > 0);
// A user or native scrollbar can move between landing and the next
// stabilization frame. Do not recenter on the old target.
const [correction, adjust] = [...frames].at(-1);
frames.delete(correction);
box.scrollTop = 500;
list.renderWindow();
adjust();
assert.equal(box.scrollTop, 500);
list.scrollStable("160");
list.dispose();
flush();
assert.equal(frames.size, 0);
assert.ok(observers.every(observer => !observer.nodes.size));
assert.equal(surface.view.rows.length + list.items.length + list.sizes.size + list.heightCache.size, 0);
render(rows);
box.dispatchEvent(new Event("scroll"));
observers[1].send([{ contentRect: { width: 999 } }]);
assert.equal(list.container, null);
assert.equal(frames.size, 0);
assert.equal(list.renderThrottleTimer, 0);
// Sticky height changes keep bottom-pinned lists at the end. A mid-list
// reader keeps the same scrollTop, including when a transition is extended.
const viewport = new Box();
viewport.offsetParent = {};
const values = new Map();
let widthChecks = 0, layouts = 0;
const style = {
  getPropertyValue: key => values.get(key),
  setProperty(key, value) {
    if (key === "--entry-browser-height") viewport.clientHeight = parseInt(value, 10);
    if (key === "--scrollbar-width") widthChecks++;
    values.set(key, value);
  },
  removeProperty: key => values.delete(key),
};
globalThis.window = Object.assign(new EventTarget(), { innerHeight: 640 });
globalThis.document = {
  documentElement: { style }, body: { append() {} },
  createElement: () => ({ style: {}, offsetWidth: 100, clientWidth: 90, remove() {} }),
};
globalThis.getComputedStyle = () => ({ paddingBottom: "20px" });
const sidebar = SidebarLayout.create({
  container: viewport, offsets: [0, 4000], clamp() {}, renderWindow() {},
}, {
  elements: () => ({
    workspace: {}, entryBrowser: { style }, entryBrowserSlot: { style }, contentGrid: { getBoundingClientRect: () => ({ top: 50 }) },
  }),
  mobile: () => false, editor: () => true, scrollTop: () => 130, updatePage: () => { layouts++; },
});
const owner = new AbortController();
sidebar.init(owner.signal);
assert.equal(values.get("--scrollbar-width"), "10px");
viewport.scrollTop = 3880;
sidebar.update();
assert.equal(values.get("--entry-browser-slot-min-height"), "440px");
assert.equal(viewport.scrollTop, 3430);
viewport.scrollTop = 300;
window.innerHeight = 740;
sidebar.schedule();
sidebar.duringTransition(10000);
sidebar.schedule();
sidebar.duringTransition(10000);
assert.equal(frames.size, 1);
const [frame, callback] = frames.entries().next().value;
frames.delete(frame);
callback();
assert.equal(layouts, 2);
assert.equal(viewport.scrollTop, 300);
assert.equal(frames.size, 1);
owner.abort();
window.dispatchEvent(new Event("resize"));
sidebar.schedule();
sidebar.duringTransition(10000);
assert.equal(widthChecks, 1);
assert.equal(frames.size, 0);
console.log("Virtual list ownership, sticky layout, measurements, anchor, window and disposal checks passed.");
