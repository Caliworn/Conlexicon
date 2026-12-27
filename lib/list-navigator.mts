/* List navigator: a custom scrollbar for windowed virtual lists, positioned by
   result index instead of pixels (docs/LIST_NAVIGATOR_SPEC.md). Pixel offsets
   come from estimated and measured row heights and change as rows are measured;
   result indexes do not, so the thumb stays put while heights settle.

   A layout is { rows, offsets, total }: rows[r] = { start, count } covers result
   indexes [start, start + count) in result order (an entry row has count 1, an
   unloaded window placeholder covers its whole window), and offsets are the
   virtual list's prefix sums of row heights. */
export interface LayoutRow {
  start: number;
  count: number;
}

export interface NavigatorLayout {
  rows: readonly LayoutRow[];
  offsets: readonly number[];
  total: number;
}

// An overview segment: where it starts and how many layout units it covers, with its bubble
// (`full`) and tick (`short`) labels.
export interface OverviewBucket {
  start: number;
  count: number;
  full: string;
  short: string;
}

export interface NavigatorOverview<B extends OverviewBucket = OverviewBucket> {
  size: number;
  buckets: readonly B[];
}

export interface ThumbGeometry {
  thumbHeight: number;
  travel: number;
  maxIndex: number;
}

export interface Tick<B extends OverviewBucket = OverviewBucket> {
  y: number;
  labelY: number;
  first: B;
  last: B;
  start: number;
  end: number;
  members: B[];
  top: number;
  bottom: number;
}

export interface ListNavigatorOptions<B extends OverviewBucket = OverviewBucket> {
  frame: HTMLElement;
  list: HTMLElement;
  getLayout: () => NavigatorLayout;
  renderWindow: () => void;
  setLoadsHeld: (held: boolean) => void;
  requestOverview: () => void;
  jumpToSegment: (bucket: B) => void;
  formatCount: (buckets: B[]) => string;
  formatPosition: (index: number) => string;
  minThumb?: number;
  loadDelay?: number;
  tickThreshold?: number;
  tickGap?: number;
}

export interface ListNavigator<B extends OverviewBucket = OverviewBucket> {
  // Remains true during an in-place pause after the load hold ends.
  readonly dragging: boolean;
  setActive(next: boolean): void;
  setOverview(next: NavigatorOverview<B> | null): void;
  update(): void;
  dispose(): void;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function rowAtPosition(offsets: readonly number[], position: number): number {
  let low = 0;
  let high = Math.max(0, offsets.length - 2);
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (offsets[middle + 1] <= position) {
      low = middle + 1;
    } else if (offsets[middle] > position) {
      high = middle - 1;
    } else {
      return middle;
    }
  }
  return Math.min(low, Math.max(0, offsets.length - 2));
}

// The last row that starts at or before `index` and actually covers results.
function rowForIndex(rows: readonly LayoutRow[], index: number): number {
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (rows[middle].start <= index) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  while (low > 0 && rows[low].count === 0) {
    low -= 1;
  }
  return low;
}

// scrollTop -> fractional result index.
function indexAtScroll(layout: NavigatorLayout, position: number): number {
  const { rows, offsets, total } = layout;
  const end = offsets[offsets.length - 1] || 0;
  if (!rows.length || position >= end) {
    return total;
  }
  const r = rowAtPosition(offsets, Math.max(0, position));
  const height = offsets[r + 1] - offsets[r];
  const fraction = height > 0 ? clamp((position - offsets[r]) / height, 0, 1) : 0;
  return rows[r].start + fraction * rows[r].count;
}

// Fractional result index -> scrollTop; the inverse of indexAtScroll on the same layout.
function scrollTopForIndex(layout: NavigatorLayout, index: number): number {
  const { rows, offsets, total } = layout;
  const end = offsets[offsets.length - 1] || 0;
  if (!rows.length || index >= total) {
    return end;
  }
  const i = Math.max(0, index);
  const r = rowForIndex(rows, i);
  const row = rows[r];
  const fraction = row.count > 0 ? clamp((i - row.start) / row.count, 0, 1) : 0;
  return offsets[r] + fraction * (offsets[r + 1] - offsets[r]);
}

// Thumb size and travel. `visible` is the number of results in the viewport.
function thumbGeometry({ trackHeight, total, visible, minThumb }: {
  trackHeight: number;
  total: number;
  visible: number;
  minThumb: number;
}): ThumbGeometry {
  const thumbHeight = clamp(total > 0 ? (visible / total) * trackHeight : trackHeight, Math.min(minThumb, trackHeight), trackHeight);
  return {
    thumbHeight,
    travel: Math.max(0, trackHeight - thumbHeight),
    maxIndex: Math.max(0, total - visible),
  };
}

// Ticks for the overview segments. A segment starts where the thumb's middle
// is when its first result is at the top (`y`), the same mapping the hover
// preview and drags use. Segments closer than `gap` merge into one tick, so
// every band is at least `gap` tall. Each tick's band is its segment's own
// stretch of the track, from its start to the next tick's start (the first and
// last reach the rail's ends), so a press lands in the segment the track shows
// there; the label sits in the band's middle (`labelY`).
function layoutTicks<B extends OverviewBucket>({ buckets, trackHeight, thumbHeight, travel, maxIndex, gap }: ThumbGeometry & {
  buckets: readonly B[];
  trackHeight: number;
  gap: number;
}): Tick<B>[] {
  const yOf = (start: number) => (maxIndex > 0 ? clamp(start / maxIndex, 0, 1) : 0) * travel + thumbHeight / 2;
  const ticks: { y: number; members: B[] }[] = [];
  buckets.forEach((bucket) => {
    const y = yOf(bucket.start);
    const last = ticks[ticks.length - 1];
    if (last && y < last.y + gap) {
      last.members.push(bucket);
    } else {
      ticks.push({ y, members: [bucket] });
    }
  });
  // The last band runs to the rail's end and can be as short as half a thumb;
  // below `gap` it joins the tick before it.
  if (ticks.length > 1 && trackHeight - ticks[ticks.length - 1].y < gap) {
    const merged = ticks.pop();
    // Checked above: there were at least two.
    ticks[ticks.length - 1].members.push(...merged!.members);
  }
  return ticks.map((tick, index) => {
    const top = index === 0 ? 0 : tick.y;
    const bottom = index === ticks.length - 1 ? trackHeight : ticks[index + 1].y;
    return {
      y: tick.y,
      labelY: (top + bottom) / 2,
      first: tick.members[0],
      last: tick.members[tick.members.length - 1],
      start: tick.members[0].start,
      end: tick.members[tick.members.length - 1].start + tick.members[tick.members.length - 1].count,
      members: tick.members,
      top,
      bottom,
    };
  });
}

/* Browser controller. The navigator sits beside the scroll container (inside
   `frame`) because the virtual list removes any child it did not render.
   It is aria-hidden and takes no focus, like a native scrollbar; the list's own
   scrolling stays native. Options:
     getLayout()        current { rows, offsets, total }
     renderWindow()     render the virtual list window at the current scrollTop
     setLoadsHeld(held) pause window loading while a drag keeps moving
     requestOverview()  ask for segments; they arrive through setOverview()
     jumpToSegment(bucket)  land precisely on a segment's start (a tick press)
     formatCount(buckets)   the size of a tick's segments, for its tip
     formatPosition(index)  the bubble's position text for a layout index
     minThumb, loadDelay, tickThreshold, tickGap

   An overview is { size, buckets: [{ start, count, full, short }] }: the
   segments in result order, placed in the layout's own units (`start`,
   `count`), with their bubble (`full`) and tick (`short`) labels. Ticks
   show once `size` reaches the threshold; what a layout unit and a size stand
   for is the caller's business, so it also words the position and the counts. */
function createListNavigator<B extends OverviewBucket = OverviewBucket>({
  frame,
  list,
  getLayout,
  renderWindow,
  setLoadsHeld,
  requestOverview,
  jumpToSegment,
  formatCount,
  formatPosition,
  minThumb = 32,
  loadDelay = 50,
  tickThreshold = 100,
  tickGap = 20,
}: ListNavigatorOptions<B>): ListNavigator<B> {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const doc = frame.ownerDocument;
  const nav = doc.createElement("div");
  nav.className = "list-navigator";
  nav.setAttribute("aria-hidden", "true");
  nav.hidden = true;
  const rail = doc.createElement("div");
  rail.className = "list-navigator-rail";
  rail.hidden = true;
  const band = doc.createElement("div");
  band.className = "list-navigator-band";
  band.hidden = true;
  const thumb = doc.createElement("div");
  thumb.className = "list-navigator-thumb";
  nav.append(rail, thumb);
  const bubble = doc.createElement("div");
  bubble.className = "list-navigator-bubble";
  bubble.setAttribute("aria-hidden", "true");
  bubble.hidden = true;
  const bubbleLabel = doc.createElement("strong");
  const bubbleCount = doc.createElement("small");
  bubble.append(bubbleLabel, bubbleCount);
  const tip = doc.createElement("div");
  tip.className = "list-navigator-tip";
  tip.setAttribute("aria-hidden", "true");
  tip.hidden = true;
  frame.append(nav, bubble, tip);

  // A drawn tick: its label element and tooltip text.
  type DrawnTick = Tick<B> & { label: HTMLSpanElement; tip: string };

  let active = false;
  let frameRequest = 0;
  let drag: { grab: number; visible: number; fraction: number; target: number } | null = null;
  let dragFrame = 0;
  let loadTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let bubbleTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let overview: NavigatorOverview<B> | null = null;
  let ticks: DrawnTick[] = [];
  let tickSignature: unknown[] = [];
  let hovering = false;

  const scrollMax = () => Math.max(0, list.scrollHeight - list.clientHeight);
  const showsTicks = () => overview !== null && overview.size >= tickThreshold;

  function measure(layout: NavigatorLayout): { top: number; visible: number } {
    const top = indexAtScroll(layout, list.scrollTop);
    const visible = Math.max(0.0001, indexAtScroll(layout, list.scrollTop + list.clientHeight) - top);
    return { top, visible };
  }

  function fractionFromScroll(top: number, maxIndex: number): number {
    if (list.scrollTop <= 0) return 0;
    if (list.scrollTop >= scrollMax() - 1) return 1;
    return maxIndex > 0 ? clamp(top / maxIndex, 0, 1) : 0;
  }

  // Only called while there is an overview.
  function bucketAt(overview: NavigatorOverview<B>, index: number): B {
    const { buckets } = overview;
    let low = 0;
    let high = buckets.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (buckets[middle].start <= index) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return buckets[low];
  }

  function setRailWidth(width: number): void {
    frame.style.setProperty("--list-navigator-rail-width", `${width}px`);
  }

  // The geometry the thumb, the ticks and the hover preview all read, so a tick
  // and the preview at the same height name the same segment.
  function currentGeometry(): ThumbGeometry & { top: number; visible: number } {
    const layout = getLayout();
    const { top, visible } = measure(layout);
    return { top, visible, ...thumbGeometry({ trackHeight: nav.clientHeight, total: layout.total, visible, minThumb }) };
  }

  // Tick positions follow the thumb's scale (`maxIndex`, `travel`), which moves
  // as row heights are measured even while the thumb stays at its minimum size.
  function renderTicks(geometry: ThumbGeometry): void {
    const signature = [
      overview ? overview.buckets : null,
      nav.clientHeight,
      Math.round(geometry.thumbHeight * 10),
      Math.round(geometry.travel * 10),
      Math.round(geometry.maxIndex * 100),
    ];
    if (signature.every((value, index) => value === tickSignature[index])) {
      return;
    }
    tickSignature = signature;
    rail.replaceChildren(band);
    band.hidden = true;
    rail.hidden = !showsTicks();
    if (!overview || rail.hidden) {
      ticks = [];
      setRailWidth(0);
      return;
    }
    ticks = layoutTicks({ buckets: overview.buckets, trackHeight: nav.clientHeight, gap: tickGap, ...geometry }).map((tick) => {
      const label = doc.createElement("span");
      label.className = "list-navigator-label";
      label.style.top = `${tick.labelY}px`;
      const merged = tick.first !== tick.last;
      label.textContent = merged ? `${tick.first.short}–${tick.last.short}` : tick.first.short;
      label.classList.toggle("merged", merged);
      rail.append(label);
      return {
        ...tick,
        label,
        tip: `${merged ? `${tick.first.full} – ${tick.last.full}` : tick.first.full} · ${formatCount(tick.members)}`,
      };
    });
    // The rail is as wide as its widest label; a fixed width clips merged date labels.
    const widest = Math.max(...ticks.map((tick) => tick.label.getBoundingClientRect().width));
    setRailWidth(Math.max(22, Math.ceil(widest + 8)));
  }

  function highlightTick(index: number): void {
    ticks.forEach((tick) => tick.label.classList.toggle("current", index >= tick.start && index < tick.end));
  }

  function showBubble(index: number, centerY: number): void {
    if (!overview) {
      return;
    }
    clearTimeout(bubbleTimer);
    bubbleLabel.textContent = bucketAt(overview, index).full;
    bubbleCount.textContent = formatPosition(index);
    bubble.hidden = false;
    // Kept inside the frame, which clips its children.
    const height = bubble.offsetHeight;
    bubble.style.top = `${clamp(nav.offsetTop + centerY - height / 2, 0, frame.clientHeight - height)}px`;
  }

  function hideBubble(delay = 0) {
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => {
      bubble.hidden = true;
    }, delay);
  }

  function update() {
    frameRequest = 0;
    const layout = getLayout();
    const end = layout.offsets[layout.offsets.length - 1] || 0;
    nav.hidden = !active || layout.total <= 0 || end <= list.clientHeight + 1;
    if (nav.hidden || drag) {
      return;
    }
    const geometry = currentGeometry();
    thumb.style.height = `${geometry.thumbHeight}px`;
    thumb.style.transform = `translateY(${fractionFromScroll(geometry.top, geometry.maxIndex) * geometry.travel}px)`;
    // Ticks are laid out only while they can be seen (hover or drag).
    if (hovering) {
      renderTicks(geometry);
      highlightTick(geometry.top);
    }
  }

  function scheduleUpdate() {
    if (!signal.aborted && !frameRequest) {
      frameRequest = requestAnimationFrame(update);
    }
  }

  function releaseLoads() {
    clearTimeout(loadTimer);
    loadTimer = 0;
    setLoadsHeld(false);
    renderWindow();
  }

  function dragTo(event: PointerEvent): void {
    // Only called while a drag is in progress.
    const current = drag!;
    const layout = getLayout();
    const geometry = thumbGeometry({ trackHeight: nav.clientHeight, total: layout.total, visible: current.visible, minThumb });
    const thumbTop = clamp(event.clientY - nav.getBoundingClientRect().top - current.grab, 0, geometry.travel);
    current.fraction = geometry.travel > 0 ? thumbTop / geometry.travel : 0;
    current.target = current.fraction * geometry.maxIndex;
    thumb.style.height = `${geometry.thumbHeight}px`;
    thumb.style.transform = `translateY(${thumbTop}px)`;
    showBubble(current.target, thumbTop + geometry.thumbHeight / 2);
    highlightTick(current.target);
    if (!dragFrame) {
      dragFrame = requestAnimationFrame(applyDrag);
    }
    // Load windows only once the pointer pauses, not for every window passed.
    // The hold ends with the pause and starts again with the next move: what
    // a paused drag loads may need further requests once it arrives (a root
    // window's expanded groups), and those must not wait for the release.
    setLoadsHeld(true);
    clearTimeout(loadTimer);
    loadTimer = setTimeout(releaseLoads, loadDelay);
  }

  function applyDrag() {
    dragFrame = 0;
    // The frame is cancelled or applied before the drag ends.
    const current = drag!;
    list.scrollTop = current.fraction >= 1 ? scrollMax() : scrollTopForIndex(getLayout(), current.target);
    renderWindow();
  }

  function endDrag() {
    if (!drag) return;
    // A quick click can release before the scheduled frame; apply it now.
    if (dragFrame) {
      cancelAnimationFrame(dragFrame);
      applyDrag();
    }
    drag = null;
    nav.classList.remove("dragging");
    releaseLoads();
    hideBubble(350);
    // Only the thumb resyncs to the list; the list itself does not move.
    scheduleUpdate();
  }

  function tickAt(event: MouseEvent): DrawnTick | null {
    const y = event.clientY - rail.getBoundingClientRect().top;
    return ticks.find((tick) => y >= tick.top && y < tick.bottom) || null;
  }

  function hoverTick(tick: DrawnTick | null): void {
    ticks.forEach((candidate) => candidate.label.classList.toggle("hovered", candidate === tick));
    band.hidden = !tick;
    tip.hidden = !tick;
    if (!tick) return;
    band.style.top = `${tick.top}px`;
    band.style.height = `${tick.bottom - tick.top}px`;
    tip.textContent = tick.tip;
    tip.style.top = `${nav.offsetTop + tick.labelY}px`;
  }

  // Segments are only needed once the pointer reaches the navigator: the ticks
  // and the bubble appear on hover or drag.
  nav.addEventListener("pointerenter", () => {
    hovering = true;
    requestOverview();
    scheduleUpdate();
  }, { signal });

  nav.addEventListener("pointerdown", (event) => {
    // Pointer events target nodes.
    if (event.button !== 0 || rail.contains(event.target as Node | null)) return;
    event.preventDefault();
    const { top, visible, ...geometry } = currentGeometry();
    const thumbTop = fractionFromScroll(top, geometry.maxIndex) * geometry.travel;
    const y = event.clientY - nav.getBoundingClientRect().top;
    const onThumb = y >= thumbTop && y <= thumbTop + geometry.thumbHeight;
    // A track press jumps proportionally, then keeps dragging from the thumb's middle.
    drag = { grab: onThumb ? y - thumbTop : geometry.thumbHeight / 2, visible, fraction: 0, target: 0 };
    nav.classList.add("dragging");
    nav.setPointerCapture(event.pointerId);
    dragTo(event);
  }, { signal });
  nav.addEventListener("pointermove", (event) => {
    if (drag) {
      dragTo(event);
      return;
    }
    const geometry = currentGeometry();
    renderTicks(geometry);
    if (rail.contains(event.target as Node | null)) { // a node, as above
      hideBubble();
      hoverTick(tickAt(event));
      return;
    }
    hoverTick(null);
    if (event.pointerType === "touch") return;
    // Hover preview: where a press here would land, with the thumb centred on the pointer.
    const thumbTop = clamp(event.clientY - nav.getBoundingClientRect().top - geometry.thumbHeight / 2, 0, geometry.travel);
    showBubble((geometry.travel > 0 ? thumbTop / geometry.travel : 0) * geometry.maxIndex, thumbTop + geometry.thumbHeight / 2);
  }, { signal });
  nav.addEventListener("pointerleave", () => {
    hovering = false;
    hoverTick(null);
    if (!drag) hideBubble();
  }, { signal });
  nav.addEventListener("pointerup", endDrag, { signal });
  nav.addEventListener("pointercancel", endDrag, { signal });
  nav.addEventListener("lostpointercapture", endDrag, { signal });

  rail.addEventListener("click", (event) => {
    renderTicks(currentGeometry());
    const tick = tickAt(event);
    if (tick) jumpToSegment(tick.first);
  }, { signal });

  // Wheel events over the navigator do not reach the list beside it.
  nav.addEventListener("wheel", (event) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? list.clientHeight : 1;
    list.scrollBy({ top: event.deltaY * unit });
  }, { signal, passive: false });

  list.addEventListener("scroll", scheduleUpdate, { signal, passive: true });

  // A bubble or tip left from the previous query or mode must not linger.
  function hideFloating() {
    hoverTick(null);
    clearTimeout(bubbleTimer);
    bubble.hidden = true;
  }

  return {
    get dragging() { return drag !== null; },
    setActive(next) {
      active = Boolean(next);
      frame.classList.toggle("has-list-navigator", active);
      if (!active) {
        if (drag) endDrag();
        hideFloating();
      }
      scheduleUpdate();
    },
    setOverview(next) {
      overview = next;
      if (!next) hideFloating();
      scheduleUpdate();
    },
    update: scheduleUpdate,
    dispose() {
      lifetime.abort();
      cancelAnimationFrame(frameRequest);
      cancelAnimationFrame(dragFrame);
      clearTimeout(loadTimer);
      clearTimeout(bubbleTimer);
      if (drag) setLoadsHeld(false);
      drag = null;
      overview = null;
      ticks = [];
      tickSignature = [];
      nav.remove();
      tip.remove();
      bubble.remove();
      frame.classList.remove("has-list-navigator");
      frame.style.removeProperty("--list-navigator-rail-width");
    },
  };
}

export {
  indexAtScroll,
  scrollTopForIndex,
  thumbGeometry,
  layoutTicks,
  createListNavigator,
};
