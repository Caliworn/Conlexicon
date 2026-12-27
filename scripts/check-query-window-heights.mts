// The view's record of a query's windows (lib/query-window-heights.mts): a placeholder is as tall
// as its window was, and a window that replaces its placeholder takes up the same height.
import assert from "node:assert/strict";
import { createQueryWindowHeights } from "../lib/query-window-heights.mts";

const ESTIMATE = 1000;
const window = (index: number, loaded: boolean) => ({ index, status: loaded ? "success" : "unloaded" });

function setup() {
  const heights = createQueryWindowHeights();
  const measuredAt: number[] = [];
  // One draw: which windows are loaded, and what the list shows of them beforehand.
  const draw = (loaded: number[], shown: Record<number, number> = {}, query = 1) => heights.sync(query, [0, 1, 2].map((index) => window(index, loaded.includes(index))), {
    shownHeight(index) { measuredAt.push(index); return shown[index] || 0; },
    estimate: () => ESTIMATE,
  });
  return { heights, draw, measuredAt };
}

function checkFirstDraw() {
  const { heights, draw, measuredAt } = setup();
  draw([0], { 0: 777 });
  assert.deepEqual(measuredAt, [], "the rows on screen belong to the previous query");
  assert.deepEqual(heights.unsettled(), []);
  assert.equal(heights.scale(0), 1);
  assert.equal(heights.measured(1), 0, "a window that was never shown has only its estimate");
}

function checkReplacement() {
  const { heights, draw } = setup();
  draw([0]);
  draw([0, 1], { 0: 900, 1: 1200 });
  assert.deepEqual(heights.unsettled(), [1]);
  // 300 of the 1200 are rows with a known height; the other 600 estimated make up 900.
  assert.equal(heights.settle(1, { cached: 300, uncached: 600 }), 1.5);
  assert.deepEqual(heights.unsettled(), []);
  draw([0, 1], { 0: 1, 1: 1 });
  assert.equal(heights.scale(1), 1.5, "drawing the same windows again keeps the scale");
  assert.deepEqual(heights.unsettled(), []);
}

function checkEviction() {
  const { heights, draw } = setup();
  draw([0, 1]);
  draw([1], { 0: 1340, 1: 900 });
  assert.equal(heights.measured(0), 1340);
  assert.equal(heights.measured(1), 0);
  draw([1], { 0: 5 });
  assert.equal(heights.measured(0), 1340, "a placeholder is not measured again");
  // The list showed the other mode while the window came back.
  draw([0, 1]);
  assert.equal(heights.settle(0, { cached: 1340, uncached: 0 }), 1, "rows that are all measured need no scale");
  draw([1], { 0: 1500 });
  assert.equal(heights.measured(0), 1500);
}

function checkUnseenWindow() {
  const { heights, draw } = setup();
  draw([0]);
  // Neither shown nor measured: the estimate it stood for.
  draw([0, 2]);
  assert.equal(heights.settle(2, { cached: 0, uncached: 500 }), ESTIMATE / 500);
  // More measured height than the placeholder had: nothing sensible to scale.
  draw([0]);
  draw([0, 2], { 2: 800 });
  assert.equal(heights.settle(2, { cached: 900, uncached: 100 }), 1);
}

function checkIdentity() {
  const { heights, draw, measuredAt } = setup();
  draw([0]);
  draw([0, 1], { 1: 1200 });
  heights.settle(1, { cached: 0, uncached: 600 });
  draw([1], { 0: 1340 });
  measuredAt.length = 0;
  draw([0], { 0: 1, 1: 1 }, 2);
  assert.deepEqual(measuredAt, []);
  assert.equal(heights.measured(0), 0);
  assert.equal(heights.scale(1), 1, "another query's windows share nothing with these");

  // Expanding all groups or another density: the same query, estimated afresh.
  draw([], { 0: 1340 }, 2);
  heights.reset();
  draw([0], { 0: 1 }, 2);
  assert.equal(heights.measured(0), 0);
  assert.deepEqual(heights.unsettled(), []);
}

checkFirstDraw();
checkReplacement();
checkEviction();
checkUnseenWindow();
checkIdentity();
console.log("Query window height checks passed.");
