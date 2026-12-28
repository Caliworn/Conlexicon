#!/usr/bin/env node
import { element as stubElement } from "./app-test-fixtures.mts";
import { required } from "./test-assertions.mts";
import assert from "node:assert/strict";

import * as geometry from "../lib/liquid-glass-geometry.mts";
import {
  type EngineSurfaceOptions,
  ByteBudgetLru,
  DEFAULT_LIGHT_VECTOR,
  LiquidGlassEngine,
  ResilientMapRenderer,
  buildResourceKey,
  normalizeLightVector,
  COMPACT_CONTROL_SELECTOR,
  SURFACE_ROLE_DEFINITIONS,
  surfaceRoleDefinition,
} from "../lib/liquid-glass-engine.mts";

type Surface = Parameters<LiquidGlassEngine["surfaceOptions"]>[0];
type Resource = Awaited<ReturnType<LiquidGlassEngine["createResource"]>>;

// Only the DOM entry points are simulated. The engine, options, records and
// cache retain their production types even when rendering is held back.
function testWindow(fields: object) {
  return fields as LiquidGlassEngine["window"];
}

function testDocument(fields: object) {
  return fields as Document;
}

function surface(element: HTMLElement, fields: Partial<Surface> = {}): Surface {
  return {
    element, role: "continuous", overrides: {}, generation: 0, cacheKey: "", resource: null,
    observedSize: { width: 0, height: 0 }, mapped: false, registration: "manual", ...fields,
  };
}

function resource(key: string, filterId: string): Resource {
  return {
    key, filterId, filterElement: null, specularStrength: 0.48,
    lighting: { light: DEFAULT_LIGHT_VECTOR, slope: 1 }, normalRim: null, mapWidth: 1, mapHeight: 1,
    urls: [], highlightUrl: "", byteLength: 8,
  };
}

function childList(target: Node, added: Node[], removed: Node[] = []): MutationRecord {
  const list = (nodes: Node[]): NodeList => ({
    ...nodes, length: nodes.length, item: i => nodes[i] ?? null,
    [Symbol.iterator]: () => nodes.values(),
    forEach(callback, receiver) { nodes.forEach((node, i) => callback.call(receiver, node, i, this)); },
  });
  return {
    type: "childList", target, addedNodes: list(added), removedNodes: list(removed),
    nextSibling: null, previousSibling: null, attributeName: null, attributeNamespace: null, oldValue: null,
  };
}

function filterNodes(id: string, options: EngineSurfaceOptions) {
  class SvgNode {
    name: string;
    attrs: Record<string, string> = {};
    children: SvgNode[] = [];
    constructor(name: string) { this.name = name; }
    setAttribute(key: string, value: string) { this.attrs[key] = value; }
    append(...nodes: SvgNode[]) { this.children.push(...nodes); }
  }
  const host = new SvgNode("defs");
  const engine = new LiquidGlassEngine({
    document: testDocument({ createElementNS: (_namespace: string, name: string) => new SvgNode(name), querySelector: () => host }),
  });
  const result = engine.createFilter(id, "map", options);
  assert.equal(result, host.children[0]);
  return host.children[0].children;
}

// Ownership is structural, not dependent on a parent's transient optical state.
{
  const compact = SURFACE_ROLE_DEFINITIONS.find((item) => item.selector === COMPACT_CONTROL_SELECTOR);
  assert.ok(compact);
  const owner = (selector: string) => stubElement(Object.assign(new EventTarget(), {
    isConnected: true,
    matches: (query: string) => query.split(", ").includes(selector),
    dataset: {},
  }));
  const button = new class extends EventTarget {
    isConnected = true;
    parentElement: HTMLElement | null = null;
    matches(query: string) { return query.startsWith(COMPACT_CONTROL_SELECTOR); }
    querySelectorAll() { return []; }
  }();
  const control = stubElement(button);
  assert.equal(surfaceRoleDefinition(control), compact);
  for (const selector of [".dictionary-panel", ".entry-mail-tools", ".entry-search-control"]) {
    button.parentElement = owner(selector);
    for (const state of ["pending", "ready", "fallback"]) {
      button.parentElement.dataset.liquidGlassOptics = state;
      assert.equal(surfaceRoleDefinition(control), null, selector + " owns its nested controls in " + state);
    }
  }
  for (const selector of [".entry-display", ".modal-panel", ".network-panel", ".entry-search-config-menu"]) {
    button.parentElement = owner(selector);
    assert.equal(surfaceRoleDefinition(control), compact, selector + " is a Q1 shell that allows compact Q3 children");
  }
  const engine = new LiquidGlassEngine();
  const target = stubElement(new EventTarget());
  const addition = childList(target, [control]);
  assert.equal(engine.mappingChanged([addition]), true, "New eligible controls need registration");
  engine.surfaces.set(control, surface(control, { mapped: true, registration: "automatic", role: compact.role }));
  assert.equal(engine.mappingChanged([addition]), false, "Already registered controls do not trigger another sync");
  button.parentElement = owner(".dictionary-panel");
  assert.equal(engine.mappingChanged([addition]), true, "Moving into Q3 releases the child surface");
  engine.surfaces.clear();
  assert.equal(engine.mappingChanged([addition]), false, "New Q3-nested controls stay CSS-only");
  button.parentElement = null;
  assert.equal(engine.mappingChanged([addition]), true, "Moving out of Q3 makes a control eligible again");
  engine.surfaces.set(control, surface(control, { mapped: true, registration: "automatic", role: compact.role }));
  button.isConnected = false;
  assert.equal(engine.mappingChanged([childList(target, [], [control])]), true,
    "Removed controls release resources");
  assert.equal(engine.mappingChanged([childList(target, [new EventTarget() as Node])]),
    false, "Text changes do not schedule registry scans");
}

// A virtual list registers individual controls on mount. Its neighbours
// need automatic registration, including overlays appended to the body.
{
  const watched = new Map<Node, MutationObserverInit>();
  let notify: MutationCallback | undefined;
  class Observer {
    constructor(callback: MutationCallback) { notify = callback; }
    observe(element: Node, options: MutationObserverInit) { watched.set(element, options); }
  }
  const body = stubElement(new EventTarget());
  const child = (parentElement: HTMLElement) => stubElement(Object.assign(new EventTarget(), { parentElement }));
  const workspace = child(body);
  const editor = child(workspace);
  const list = child(workspace);
  Object.assign(body, { children: [workspace] });
  Object.assign(workspace, { children: [list, editor] });
  const engine = new LiquidGlassEngine({
    window: testWindow({ MutationObserver: Observer }),
    document: testDocument({ body, querySelectorAll: (selector: string) => selector === "[data-glass-manual]" ? [list] : [] }),
  });
  engine.observeMappings();
  for (const ancestor of [body, workspace]) {
    assert.equal(required(watched.get(ancestor)).subtree, false, "Windowing the list must not schedule optical scans");
  }
  assert.equal(watched.has(list), false, "The virtual list owns its transient buttons");
  assert.equal(required(watched.get(editor)).subtree, true);
  const overlay = stubElement(Object.assign(new EventTarget(), { matches: () => false, querySelectorAll: () => [], isConnected: true }));
  required(notify)([childList(body, [overlay])], required(engine.mappingObserver));
  assert.equal(required(watched.get(overlay)).subtree, true, "Later changes inside the new sibling must remain observable");
}

function almostEqual(actual: number, expected: number, epsilon: number, message: string) {
  assert(
    Math.abs(actual - expected) <= epsilon,
    `${message}: expected ${expected} ± ${epsilon}, received ${actual}`,
  );
}

// Evaluate the actual generated RGB recombination nodes in premultiplied RGBA.
// A translucent backdrop root must not become darker merely by splitting RGB.
{
  const filter = filterNodes("alpha-test", {
    ...geometry.normalizeSurfaceOptions(),
    width: 120, height: 38, maxDisplacement: 4, opticalBlur: 1,
    saturation: 1, specularStrength: 0.48, chromaticDispersion: true,
  });
  const start = filter.findIndex((node) => node.attrs.result === "opticalRedChannel");
  const end = filter.findIndex((node) => node.attrs.result === "opticalColor");
  const nodes = filter.slice(start, end + 1);
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const evaluate = (samples: number[][]) => {
    const results: Record<string, number[]> = Object.fromEntries(["Red", "Green", "Blue"].map((channel, index) => [
      `opticalRefracted${channel}`, samples[index],
    ]));
    for (const { name, attrs } of nodes) {
      const input = results[attrs.in];
      let output: number[];
      if (name === "feColorMatrix") {
        if (attrs.type === "saturate") {
          assert.equal(Number(attrs.values), 1);
          output = input;
        } else {
          const matrix = attrs.values.split(" ").map(Number);
          const straight = input.slice(0, 3).map((v) => input[3] ? v / input[3] : 0);
          const vector = [...straight, input[3], 1];
          const rgba = Array.from({ length: 4 }, (_, row) => clamp(
            vector.reduce((sum, v, column) => sum + v * matrix[row * 5 + column], 0),
          ));
          output = [...rgba.slice(0, 3).map((v) => v * rgba[3]), rgba[3]];
        }
      } else if (name === "feBlend") {
        assert.equal(attrs.mode, "screen");
        const other = results[attrs.in2];
        output = input.map((v, index) => v + other[index] - v * other[index]);
      } else {
        assert.equal(name, "feComposite");
        assert.equal(attrs.operator, "in");
        output = input.map((v) => v * results[attrs.in2][3]);
      }
      results[attrs.result] = output;
    }
    return results.opticalColor;
  };
  for (const alpha of [0, 0.1, 0.3, 0.56, 1]) {
    for (const color of [[1, 1, 1], [0.06, 0.1, 0.12], [0.8, 0.45, 0.2]]) {
      const pixel = [...color.map((v) => v * alpha), alpha];
      evaluate([pixel, pixel, pixel]).forEach((value, channel) => {
        almostEqual(value, pixel[channel], 1e-12,
          `RGB reconstruction must preserve channel ${channel} at alpha ${alpha}`);
      });
    }
  }
  const colored = evaluate([[0.2, 0, 0, 0.25], [0, 0.3, 0, 0.5], [0, 0, 0.3, 0.75]]);
  [0.4, 0.3, 0.2, 0.5].forEach((expected, channel) => {
    almostEqual(colored[channel], expected, 1e-12,
      "Chromatic offsets retain each sampled color with baseline green coverage");
  });
}

const options = geometry.normalizeSurfaceOptions({
  width: 200,
  height: 100,
  radii: [48, 48, 48, 48],
  bezel: 46,
  thickness: 18,
  ior: 1.45,
  maxDisplacement: 15,
  mapWidth: 80,
  mapHeight: 40,
});

const center = geometry.sampleSurface(100, 50, options);
almostEqual(center.displacementX, 0, 1e-9, "Surface center X displacement must be neutral");
almostEqual(center.displacementY, 0, 1e-9, "Surface center Y displacement must be neutral");
assert.equal(center.rim, 0, "Surface center must not be part of the optical rim");

const left = geometry.sampleSurface(2, 50, options);
const right = geometry.sampleSurface(198, 50, options);
const top = geometry.sampleSurface(100, 2, options);
const bottom = geometry.sampleSurface(100, 98, options);
assert(left.displacementX > 0, "Left edge must sample inward instead of importing the exterior backdrop");
assert(right.displacementX < 0, "Right edge must sample inward instead of importing the exterior backdrop");
assert(top.displacementY > 0, "Top edge must sample inward instead of importing the exterior backdrop");
assert(bottom.displacementY < 0, "Bottom edge must sample inward instead of importing the exterior backdrop");
almostEqual(Math.abs(left.displacementX), Math.abs(right.displacementX), 1e-9, "Opposite horizontal edges must be symmetric");
almostEqual(Math.abs(top.displacementY), Math.abs(bottom.displacementY), 1e-9, "Opposite vertical edges must be symmetric");
assert.equal(left.normalX, -1, "Left-edge lighting normals must point out of the surface");
assert.equal(right.normalX, 1, "Right-edge lighting normals must point out of the surface");
assert.equal(top.normalY, -1, "Top-edge lighting normals must point out of the surface");
assert.equal(bottom.normalY, 1, "Bottom-edge lighting normals must point out of the surface");

const cornerA = geometry.sampleSurface(10, 20, options);
const cornerB = geometry.sampleSurface(20, 10, options);
almostEqual(
  Math.hypot(cornerA.displacementX, cornerA.displacementY),
  Math.hypot(cornerB.displacementX, cornerB.displacementY),
  0.12,
  "Rounded-corner displacement must remain continuous across the diagonal",
);
almostEqual(
  Math.abs(cornerA.displacementX),
  Math.abs(cornerB.displacementY),
  0.12,
  "Rounded-corner normals must mirror across the diagonal",
);
assert(
  options.effectiveBezel > 0 && options.effectiveBezel <= options.requestedBezel,
  "Normalized geometry must not enlarge the requested optical bezel",
);
const topOuterOptics = geometry.sampleSurface(options.width / 2, 1, options);
const topQuarterOptics = geometry.sampleSurface(options.width / 2, options.bezel / 4, options);
const topMiddleOptics = geometry.sampleSurface(options.width / 2, options.bezel / 2, options);
assert(
  Math.abs(topOuterOptics.displacementY) > Math.abs(topQuarterOptics.displacementY)
    && Math.abs(topQuarterOptics.displacementY) > Math.abs(topMiddleOptics.displacementY),
  "Reference-aligned convex-squircle refraction must decay continuously toward the readable center",
);
assert(
  Math.abs(topMiddleOptics.displacementY) > 0,
  "The middle of the requested bezel must remain optically active instead of being hard-clipped",
);

const continuousFieldOptions = geometry.normalizeSurfaceOptions({
  width: 194,
  height: 146,
  radii: [24, 24, 24, 24],
  bezel: 30,
  mapWidth: 194,
  mapHeight: 146,
});
const formerActivationX = continuousFieldOptions.bezel;
const formerActivationY = continuousFieldOptions.bezel / 2;
const continuityStep = 0.25;
const normalBefore = geometry.sampleSurface(
  formerActivationX - continuityStep,
  formerActivationY,
  continuousFieldOptions,
);
const normalAt = geometry.sampleSurface(
  formerActivationX,
  formerActivationY,
  continuousFieldOptions,
);
const normalAfter = geometry.sampleSurface(
  formerActivationX + continuityStep,
  formerActivationY,
  continuousFieldOptions,
);
assert(
  Math.hypot(
    normalBefore.normalX - 2 * normalAt.normalX + normalAfter.normalX,
    normalBefore.normalY - 2 * normalAt.normalY + normalAfter.normalY,
  ) < 0.002,
  "The full-support optical field must remain smooth across the wide-bezel interior",
);

const tinySurface = geometry.normalizeSurfaceOptions({
  width: 80,
  height: 10,
  radius: 5,
  bezel: 22,
  mapWidth: 80,
  mapHeight: 10,
});
assert.equal(tinySurface.rimEligible, false, "Surfaces without a usable optical rim must select Q1");
assert.deepEqual(
  geometry.sampleSurface(1, 1, tinySurface),
  { displacementX: 0, displacementY: 0, normalX: 0, normalY: 0, rim: 0 },
  "Ineligible surfaces must not emit malformed displacement or lighting data",
);

const invalid = geometry.normalizeSurfaceOptions({
  width: -50,
  height: Number.NaN,
  radius: 9999,
  bezel: 0,
  thickness: -1,
  ior: 0,
  maxDisplacement: 999,
});
assert(invalid.width >= 8 && invalid.height >= 8, "Invalid surface dimensions must be clamped");
assert(invalid.ior > 1, "Invalid IOR must be clamped above air");
assert(invalid.requestedBezel >= 2, "Invalid requested bezel width must be clamped");
assert.equal(invalid.rimEligible, false, "A normalized zero-radius surface must fall back instead of crossing its medial seam");
assert(invalid.radii.every((radius) => radius <= Math.min(invalid.width, invalid.height) / 2), "Corner radii must fit the surface");

const keyA = geometry.buildCacheKey(options);
const keyB = geometry.buildCacheKey({ ...options });
const keyC = geometry.buildCacheKey({ ...options, width: options.width + 8 });
const keyWithMovedLight = geometry.buildCacheKey({ ...options, lightX: 0.92, lightY: 0.38 });
assert.equal(keyA, keyB, "Equivalent geometry must produce a stable cache key");
assert.notEqual(keyA, keyC, "Materially different geometry must not share a cache key");
assert.equal(
  keyA,
  keyWithMovedLight,
  "The unified light vector must rebake highlights without regenerating geometry maps",
);
const byRole = (role: string) => ({ ...options, opticalBlur: 4, saturation: 1.09, chromaticDispersion: false, role });
assert.equal(
  buildResourceKey(byRole("focus")),
  buildResourceKey(byRole("diagnostic")),
  "Equivalent resolved optical output must share one engine resource key across semantic roles",
);
assert.notEqual(
  buildResourceKey({ ...options, opticalBlur: 4, saturation: 1.09, chromaticDispersion: false }),
  buildResourceKey({ ...options, opticalBlur: 5.5, saturation: 1.12, chromaticDispersion: false }),
  "Different filter output parameters must not share an engine resource key",
);
for (const [name, change] of Object.entries({
  width: { width: options.width + 0.1 },
  radius: { radii: [48.1, 48, 48, 48] },
  bezel: { bezel: options.bezel + 0.1 },
  thickness: { thickness: options.thickness + 0.1 },
  ior: { ior: options.ior + 0.001 },
  displacement: { maxDisplacement: options.maxDisplacement + 0.01 },
  specular: { specularStrength: options.specularStrength + 0.001 },
})) {
  assert.notEqual(keyA, geometry.buildCacheKey({ ...options, ...change }),
    `Distinct effective ${name} values must not reuse the first request's output`);
}
const fractionalOptions = { ...options, width: 200.1 };
const normalizedFractionalOptions = geometry.normalizeSurfaceOptions(fractionalOptions);
assert.equal(geometry.buildCacheKey(fractionalOptions), geometry.buildCacheKey(normalizedFractionalOptions));
assert.deepEqual(geometry.generateSurfaceMaps(fractionalOptions), geometry.generateSurfaceMaps(normalizedFractionalOptions),
  "Raw and normalized requests with the same key must generate identical maps");

const superellipseOptions = geometry.normalizeSurfaceOptions({
  ...options,
  outerShape: "superellipse",
  cornerExponent: 4,
});
const superellipseExponentOptions = geometry.normalizeSurfaceOptions({
  ...options,
  outerShape: "superellipse",
  cornerExponent: 8,
});
const exponentTwoOptions = geometry.normalizeSurfaceOptions({
  ...options,
  outerShape: "superellipse",
  cornerExponent: 2,
});
assert.equal(options.outerShape, "round", "Product geometry must keep rounded rectangles as its default");
assert.equal(exponentTwoOptions.outerShape, "round", "Exponent two must use the Product round fast path");
assert.equal(
  keyA,
  geometry.buildCacheKey({ ...options, outerShape: "round", cornerExponent: 8 }),
  "The inactive superellipse exponent must not change the established Product round cache key",
);
assert.equal(
  keyA,
  geometry.buildCacheKey({ ...options, outerShape: "superellipse", cornerExponent: 2 }),
  "Exponent two must reuse the established Product round cache entry",
);
assert.equal(superellipseOptions.cornerExponent, 4, "Product superellipse exponents must be normalized");
assert.equal(
  superellipseOptions.effectiveBezel,
  options.effectiveBezel,
  "Product superellipse corners must not narrow the requested optical bezel",
);
assert.notEqual(keyA, geometry.buildCacheKey(superellipseOptions), "Product outline modes must not share cache entries");
assert.notEqual(
  geometry.buildCacheKey(superellipseOptions),
  geometry.buildCacheKey(superellipseExponentOptions),
  "Different active Product superellipse exponents must not share cache entries",
);
const squircleDiagonalCoordinate = 48 - 48 * Math.pow(0.5, 1 / 4);
const squircleBoundary = geometry.roundedRectMetrics(
  squircleDiagonalCoordinate,
  squircleDiagonalCoordinate,
  superellipseOptions,
);
almostEqual(squircleBoundary.edgeDistance, 0, 0.02, "The Product squircle diagonal must lie on its analytic boundary");
almostEqual(
  Math.abs(squircleBoundary.normalX),
  Math.abs(squircleBoundary.normalY),
  1e-6,
  "The Product squircle diagonal normal must remain symmetric",
);
const roundCornerProbe = geometry.sampleSurface(8, 8, {
  ...options,
  outerShape: "superellipse",
  cornerExponent: 2,
});
const squircleCornerProbe = geometry.sampleSurface(8, 8, superellipseOptions);
assert.equal(roundCornerProbe.rim, 0, "The exponent-two outline must retain the rounded corner exclusion");
assert(squircleCornerProbe.rim > 0, "The exponent-four squircle must include its characteristically fuller corner");
const squircleTop = geometry.sampleSurface(options.width / 2, 1, superellipseOptions);
assert.equal(squircleTop.normalX, 0, "The Product squircle top edge must remain horizontally tangent");
assert.equal(squircleTop.normalY, -1, "The Product squircle top edge must retain its outward normal");

const mapsA = geometry.generateSurfaceMaps(options);
const mapsB = geometry.generateSurfaceMaps(options);
const exponentTwoMaps = geometry.generateSurfaceMaps({
  ...options,
  outerShape: "superellipse",
  cornerExponent: 2,
});
assert.ok(mapsA.displacement);
assert.equal(mapsA.displacement.length, options.mapWidth * options.mapHeight * 4);
assert.equal(mapsA.specular.length, options.mapWidth * options.mapHeight * 4);
assert.equal(mapsA.byteLength, mapsA.displacement.byteLength + mapsA.specular.byteLength);
assert.deepEqual(mapsA.displacement, mapsB.displacement, "Displacement generation must be deterministic");
assert.deepEqual(mapsA.specular, mapsB.specular, "Specular generation must be deterministic");
assert.deepEqual(
  mapsA.displacement,
  exponentTwoMaps.displacement,
  "Exponent two must preserve the Product round displacement bytes",
);
assert.deepEqual(
  mapsA.specular,
  exponentTwoMaps.specular,
  "Exponent two must preserve the Product round normal/rim bytes",
);
assert(
  mapsA.specular.some((value) => value > 0),
  "The generated lighting map must not be empty",
);

const continuousMaps = geometry.generateSurfaceMaps(continuousFieldOptions);
assert.ok(continuousMaps.displacement);
const centerMapOffset = (
  Math.floor(continuousMaps.height / 2) * continuousMaps.width
  + Math.floor(continuousMaps.width / 2)
) * 4;
assert.deepEqual(
  Array.from(continuousMaps.displacement.slice(centerMapOffset, centerMapOffset + 4)),
  [128, 128, 0, 255],
  "The displacement map must be neutral outside the active optical bezel",
);
assert.deepEqual(
  Array.from(continuousMaps.specular.slice(centerMapOffset, centerMapOffset + 4)),
  [128, 128, 0, 255],
  "The normal/rim map must not retain meaningless direction partitions outside the optical bezel",
);

for (let offset = 0; offset < continuousMaps.displacement.length; offset += 4) {
  const rim = continuousMaps.displacement[offset + 2];
  const displacementX = continuousMaps.displacement[offset] - 128;
  const displacementY = continuousMaps.displacement[offset + 1] - 128;
  const normalX = continuousMaps.specular[offset] - 128;
  const normalY = continuousMaps.specular[offset + 1] - 128;
  const displacementLength = Math.hypot(displacementX, displacementY);
  const normalLength = Math.hypot(normalX, normalY);
  if (rim < 8 || displacementLength < 8 || normalLength < 32) {
    continue;
  }
  const alignment = (displacementX * normalX + displacementY * normalY)
    / (displacementLength * normalLength);
  assert(
    alignment < -0.97,
    "Displacement and specular maps must encode opposite directions from one shared optical field",
  );
}

for (const [mapX, mapY] of [[4, 73], [30, 15], [97, 4], [164, 15]]) {
  const surfaceX = (mapX + 0.5) / continuousMaps.width * continuousFieldOptions.width;
  const surfaceY = (mapY + 0.5) / continuousMaps.height * continuousFieldOptions.height;
  const expected = geometry.sampleSurface(surfaceX, surfaceY, continuousFieldOptions);
  const offset = (mapY * continuousMaps.width + mapX) * 4;
  const expectedRed = Math.round(128 + expected.displacementX
    / continuousFieldOptions.maxDisplacement * 127);
  const expectedGreen = Math.round(128 + expected.displacementY
    / continuousFieldOptions.maxDisplacement * 127);
  assert(
    Math.abs(continuousMaps.displacement[offset] - expectedRed) <= 1
      && Math.abs(continuousMaps.displacement[offset + 1] - expectedGreen) <= 1,
    "The generated refraction lookup must remain visually equivalent to the analytic profile",
  );
}

const evicted: string[] = [];
const cache = new ByteBudgetLru<{ id: string }>({
  maxBytes: 10,
  onEvict: (value) => evicted.push(value.id),
});
cache.set("a", { id: "a" }, 6);
cache.retain("a");
cache.set("b", { id: "b" }, 6);
cache.evictOverflow();
assert(cache.has("a"), "Retained optical resources must not be evicted");
assert(!cache.has("b"), "Unretained optical resources must be evicted under byte pressure");
cache.release("a");
cache.set("c", { id: "c" }, 6);
cache.evictOverflow();
assert(!cache.has("a") && cache.has("c"), "Released resources must become LRU eviction candidates");
cache.clear();
assert.deepEqual(cache.stats(), { entries: 0, bytes: 0, retained: 0 });
assert.deepEqual(evicted, ["b", "a", "c"], "Optical resource cleanup must run for eviction and clear");

const movedLight = normalizeLightVector(4, 3, 1.08);
almostEqual(movedLight.x, 0.8, 1e-9, "Unified light X must be normalized");
almostEqual(movedLight.y, 0.6, 1e-9, "Unified light Y must be normalized");
assert.equal(movedLight.strength, 1.08, "Unified light strength must remain independently tunable");

// The rim highlight is baked from the normal/rim map and lives outside the
// backdrop filter, so backdrop changes never rerun it.
{
  const maps = geometry.generateSurfaceMaps(options);
  const light = normalizeLightVector(-0.55, -0.84, 1);
  const highlight = geometry.bakeSpecularHighlight(maps.specular, maps.width, maps.height, light, 0.64);
  assert.equal(highlight.length, maps.specular.length, "The baked highlight must match the map dimensions");
  const alphaAt = (x: number, y: number) => highlight[(y * maps.width + x) * 4 + 3];
  const middleX = Math.floor(maps.width / 2);
  const middleY = Math.floor(maps.height / 2);
  assert.equal(alphaAt(middleX, middleY), 0, "The surface interior outside the rim must stay unlit");
  assert(
    alphaAt(middleX, 0) > alphaAt(middleX, maps.height - 1),
    "An edge facing the light must be brighter than the opposite edge",
  );
  const unlit = geometry.bakeSpecularHighlight(maps.specular, maps.width, maps.height, light, 0);
  assert(unlit.every((value, index) => index % 4 !== 3 || value === 0), "Zero strength must bake no highlight");
}
{
  const base = {
    ...geometry.normalizeSurfaceOptions({ width: 120, height: 38, maxDisplacement: 4 }),
    opticalBlur: 1, saturation: 1.04, chromaticDispersion: false,
  };
  const rgb = filterNodes("rgb-test", { ...base, chromaticDispersion: true }).map(node => node.name);
  const mono = filterNodes("mono-test", base).map(node => node.name);
  for (const chain of [rgb, mono]) {
    assert(!chain.includes("feFlood") && !chain.includes("feComponentTransfer"),
      "Backdrop filters must not recompute the background-independent rim highlight");
  }
  assert.equal(rgb.filter((name) => name === "feDisplacementMap").length, 3, "Opt-in dispersion splits RGB");
  assert.deepEqual(mono, ["feGaussianBlur", "feImage", "feDisplacementMap", "feColorMatrix"],
    "Without an explicit opt-in, surfaces refract once");
  assert.notEqual(
    buildResourceKey({ ...options, opticalBlur: 1, saturation: 1.04, chromaticDispersion: false }),
    buildResourceKey({ ...options, opticalBlur: 1, saturation: 1.04, chromaticDispersion: true }),
    "Dispersion changes the filter and must not share a resource key",
  );
}

function qualityEngine({ url = true, assisted = false, refraction = true } = {}) {
  const runtimeWindow = {
    CSS: {
      supports: (_property: string, value: string) => (value.startsWith("url") ? url : true),
    },
    matchMedia: () => ({ matches: assisted }),
  };
  const document = {
    createElement: () => ({ getContext: () => ({}) }),
  };
  return new LiquidGlassEngine({ window: testWindow(runtimeWindow), document: testDocument(document), refraction });
}

assert.equal(qualityEngine().detectQuality(), "q3", "Refraction with URL-filter support must select Q3");
assert.equal(qualityEngine({ url: false }).detectQuality(), "q2", "Without URL filters, refraction falls back to baked highlights");
assert.equal(qualityEngine({ refraction: false }).detectQuality(), "q2", "With refraction off, highlights alone are Q2");
assert.equal(qualityEngine({ assisted: true }).detectQuality(), "q0", "Assisted display modes must select solid Q0");

{
  const surface = { width: 120, height: 38, radius: 12, bezel: 8, mapWidth: 60, mapHeight: 19, maxDisplacement: 4 };
  const full = geometry.generateSurfaceMaps(surface);
  const highlightOnly = geometry.generateSurfaceMaps(surface, { displacement: false });
  assert.equal(highlightOnly.displacement, null, "Highlight-only maps skip the displacement map");
  assert.deepEqual(Array.from(highlightOnly.specular), Array.from(full.specular),
    "Skipping displacement must not change the normal/rim map the highlight is baked from");
}

class SurfaceElement extends EventTarget {
  size: { width: number; height: number };
  isConnected = true;
  visibility = "visible";
  parentElement: HTMLElement | null = null;
  dataset: Record<string, string> = {};
  computedOverrides: Partial<CSSStyleDeclaration> = {};
  style = { setProperty(_name: string, _value: string) {}, removeProperty(_name: string) {} };
  getAnimations?: () => { playState: AnimationPlayState; transitionProperty: string }[];

  constructor(width: number, height: number) {
    super();
    this.size = { width, height };
  }

  get node() { return stubElement(this); }

  removeAttribute(name: string) {
    if (name === "data-liquid-glass-optics") delete this.dataset.liquidGlassOptics;
  }

  getClientRects() {
    return this.isConnected && this.size.width && this.size.height ? [{}] : [];
  }

  getBoundingClientRect() {
    throw new Error("Optical layout measurement must not read transformed bounds");
  }
}

function observation(target: SurfaceElement, borderBoxSize: readonly ResizeObserverSize[] = []): ResizeObserverEntry {
  const { width, height } = target.size;
  return {
    target: target.node, borderBoxSize, contentBoxSize: [], devicePixelContentBoxSize: [],
    contentRect: { x: 0, y: 0, left: 0, top: 0, bottom: height, right: width, width, height, toJSON: () => target.size },
  };
}

function transition(target: EventTarget, propertyName: string) {
  return { target, propertyName } as TransitionEvent;
}

const resizeTimers = new Map<number, () => void>();
let nextResizeTimer = 1;
const resizeWindow = {
  Element: SurfaceElement,
  getComputedStyle(element: SurfaceElement) {
    return {
      width: `${element.size.width}px`, height: `${element.size.height}px`,
      boxSizing: "border-box", display: "block", visibility: element.visibility,
      borderTopLeftRadius: "8px", borderTopRightRadius: "8px",
      borderBottomLeftRadius: "8px", borderBottomRightRadius: "8px",
      ...element.computedOverrides,
    };
  },
  setTimeout(callback: () => void) {
    const id = nextResizeTimer;
    nextResizeTimer += 1;
    resizeTimers.set(id, callback);
    return id;
  },
  clearTimeout(id: number) {
    resizeTimers.delete(id);
  },
};
const resizeEngine = new LiquidGlassEngine({ window: testWindow(resizeWindow), document: testDocument({}) });
const resizeElement = new SurfaceElement(320, 180);
const resizeRecord = surface(resizeElement.node, {
  cacheKey: "floating-cache-key",
  resource: resource("floating-cache-key", "floating"),
  observedSize: { width: 320, height: 180 },
});
resizeEngine.active = true;
resizeEngine.quality = "q3";
resizeEngine.surfaces.set(resizeElement.node, resizeRecord);
let resizeRefreshes = 0;
const originalRefresh = resizeEngine.refresh.bind(resizeEngine);
resizeEngine.renderer = { render: () => assert.fail("Unexpected rendering"), dispose() {} };
resizeEngine.createResource = () => new Promise(() => {});
resizeEngine.refresh = (...args) => {
  resizeRefreshes += 1;
  return originalRefresh(...args);
};
resizeEngine.handleResize([observation(resizeElement)]);
assert.equal(resizeRefreshes, 0, "The first ResizeObserver report must not duplicate an eager surface refresh");
assert.equal(resizeTimers.size, 0, "An unchanged initial observation must not create an 80ms pending timer");
assert(resizeRecord.resource, "An unchanged observation must retain the current optical resource");
resizeEngine.handleResize([observation(resizeElement, [{ inlineSize: 320.1, blockSize: 180.1 }])]);
assert.equal(resizeRefreshes, 0, "Observer delivery precision must not override the shared layout measurement");

resizeElement.size = { width: 0, height: 0 };
resizeEngine.handleResize([observation(resizeElement)]);
assert.equal(resizeRefreshes, 1, "Hiding a surface must pass through shared eligibility cleanup");
assert.equal(resizeTimers.size, 0, "Hiding a surface must not leave a delayed refresh behind");
assert.equal(resizeRecord.resource, null, "Hidden surfaces must release their active cache reference");

resizeElement.size = { width: 320, height: 180 };
resizeEngine.handleResize([observation(resizeElement)]);
assert.equal(resizeRefreshes, 2, "Revealing a surface must query the session cache immediately");
assert.equal(resizeTimers.size, 0, "A visibility transition must bypass the resize debounce");

resizeElement.size = { width: 340, height: 180 };
resizeEngine.handleResize([observation(resizeElement)]);
assert.equal(resizeRefreshes, 3, "A genuine visible resize must check the cache before scheduling generation");
assert.equal(resizeTimers.size, 1, "A genuine visible resize must retain one coalescing timer");
const [resizeCallback] = resizeTimers.values();
resizeCallback();
assert.equal(resizeRefreshes, 4, "The coalesced visible resize must refresh exactly once");

async function checkAsyncSurfaceLifecycle() {
  function fixture() {
    const engine = new LiquidGlassEngine({ window: testWindow(resizeWindow), document: testDocument({}) });
    engine.active = true;
    engine.quality = "q3";
    engine.renderer = { render: () => assert.fail("Unexpected rendering"), dispose() {} };
    const jobs: { key: string; parameters: EngineSurfaceOptions; resolve(): void }[] = [];
    engine.createResource = (key, parameters) => new Promise((resolve) => {
      jobs.push({ key, parameters, resolve: () => resolve(resource(key, `fixture-${jobs.length}`)) });
    });
    const element = new SurfaceElement(320.125, 180.25);
    return { engine, element, jobs };
  }
  const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

  {
    const { engine, element, jobs } = fixture();
    const frames: FrameRequestCallback[] = [];
    engine.window = testWindow({ ...resizeWindow, requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback) });
    const ancestor = stubElement(Object.assign(new EventTarget(), { contains: (candidate: Node) => candidate === element.node }));
    element.parentElement = ancestor;
    const observations: { node: Node; options: MutationObserverInit }[] = [];
    engine.visibilityObserver = {
      observe: (node, options) => observations.push({ node, options: required(options) }),
      disconnect() {}, takeRecords: () => [],
    };
    element.visibility = "hidden";
    engine.register(element.node, "continuous");
    assert.deepEqual(observations.map(({ node }) => node), [element, ancestor]);
    observations.forEach(({ options }) => {
      assert.equal(options.attributes, true);
      assert.deepEqual(options.attributeFilter, ["hidden", "class", "style"]);
      assert(!options.subtree && !options.childList, "Visibility tracking must not observe virtualized descendants or content churn");
    });
    assert.equal(jobs.length, 0);
    element.visibility = "visible";
    engine.queueReconcile(ancestor);
    engine.queueReconcile(ancestor);
    assert.equal(frames.length, 1, "Ancestor visibility mutations must coalesce");
    required(frames.shift())(0);
    assert.equal(jobs.length, 1, "Visibility restoration without resize must request optics");
    jobs[0].resolve(); await flush();
    assert.equal(element.dataset.liquidGlassOptics, "ready");
    const generation = required(engine.surfaces.get(element.node)).generation;
    engine.queueReconcile(element.node);
    required(frames.shift())(0);
    assert.equal(required(engine.surfaces.get(element.node)).generation, generation, "Engine style writes must not restart unchanged requests");
    element.computedOverrides = { borderTopLeftRadius: "20px" };
    element.getAnimations = () => [{ playState: "running", transitionProperty: "border-top-left-radius" }];
    engine.queueReconcile(element.node);
    required(frames.shift())(0);
    assert.equal(jobs.length, 1, "A running corner transition must not generate every intermediate geometry");
    element.getAnimations = () => [];
    engine.onGeometryTransition(transition(element.node, "border-top-left-radius"));
    required(frames.shift())(0);
    assert.equal(jobs.length, 2, "Radius-only transition completion must request the final shape without resize");
    jobs[1].resolve(); await flush();
    element.size.width += 10;
    engine.handleResize([observation(element)]);
    assert.equal(engine.resizeTimers.size, 1);
    engine.onGeometryTransition(transition(ancestor, "padding-left"));
    required(frames.shift())(0);
    assert.equal(engine.resizeTimers.size, 0, "Geometry completion must flush the remaining resize debounce");
    assert.equal(jobs.length, 3);
    jobs[2].resolve(); await flush();
    engine.onGeometryTransition(transition(element.node, "opacity"));
    engine.onGeometryTransition(transition(element.node, "transform"));
    assert.equal(frames.length, 0, "Pure visual transitions must not queue optical work");
    element.visibility = "hidden";
    engine.queueReconcile(ancestor);
    required(frames.shift())(0);
    assert.equal(engine.cache.stats().retained, 0, "Visibility loss without resize must release ownership");
    const button = new SurfaceElement(30, 30);
    button.parentElement = ancestor;
    button.visibility = "hidden";
    engine.register(button.node, "relationship");
    engine.unregister(button.node);
    assert.deepEqual(observations.map(({ node }) => node), [element, ancestor, button],
      "Recycling a row must not resubscribe every remaining control and its ancestors");
    engine.unregister(element.node);
  }

  {
    const { engine, element, jobs } = fixture();
    const writes: string[] = [];
    element.style = {
      setProperty: (_name, value) => writes.push(value),
      removeProperty: () => writes.push("removed"),
    };
    engine.register(element.node, "continuous");
    jobs[0].resolve(); await flush();
    const keyA = required(engine.surfaces.get(element.node)).cacheKey;
    element.size.width += 20;
    const pendingB = engine.refresh(element.node);
    jobs[1].resolve(); await pendingB;
    const keyB = required(engine.surfaces.get(element.node)).cacheKey;
    writes.length = 0;
    element.size.width -= 20;
    engine.handleResize([observation(element)]);
    assert.equal(required(engine.surfaces.get(element.node)).cacheKey, keyA, "Resize cache hits must attach synchronously");
    assert.equal(element.dataset.liquidGlassOptics, "ready");
    assert.equal(engine.resizeTimers.size, 0, "A cached size must bypass debounce");
    assert(!writes.includes("removed"), "A cache hit must not clear the active filter");
    assert.equal(required(engine.cache.entries.get(keyA)).refCount, 1);
    assert.equal(required(engine.cache.entries.get(keyB)).refCount, 0);
    assert.equal(jobs.length, 2, "A-B-A must not regenerate A");
    writes.length = 0;
    await engine.refresh(element.node);
    assert.equal(writes.length, 0, "An identical resource refresh must not mutate the filter");
    element.size.width += 40;
    engine.handleResize([observation(element)]);
    assert.equal(engine.resizeTimers.size, 1);
    element.size.width -= 40;
    engine.handleResize([observation(element)]);
    assert.equal(engine.resizeTimers.size, 0, "Returning to cached geometry must cancel a pending resize");
    assert.equal(element.dataset.liquidGlassOptics, "ready");
    const sibling = new SurfaceElement(element.size.width, element.size.height);
    engine.register(sibling.node, "continuous");
    assert.equal(sibling.dataset.liquidGlassOptics, "ready", "New registrations must also attach cache hits synchronously");
    assert.equal(required(engine.cache.entries.get(keyA)).refCount, 2);
    engine.unregister(element.node);
    engine.unregister(sibling.node);
    assert.equal(engine.cache.stats().retained, 0);
  }

  {
    const { engine, element, jobs } = fixture();
    engine.register(element.node, "continuous");
    assert.equal(jobs[0].parameters.width, 320.125);
    assert.equal(jobs[0].parameters.height, 180.25);
    engine.handleResize([observation(element, [{ inlineSize: 320.125, blockSize: 180.25 }])]);
    assert.equal(engine.resizeTimers.size, 0, "Registration and initial observation must agree during transform animation");
    assert.equal(jobs.length, 1);
    element.size.width = 320.25;
    engine.handleResize([observation(element)]);
    assert.equal(engine.resizeTimers.size, 1, "A real fractional layout change must invalidate exact-size resources");
    const latest = engine.refresh(element.node);
    assert.equal(engine.resizeTimers.size, 0, "An explicit refresh supersedes a scheduled resize refresh");
    assert.equal(jobs.length, 2);
    jobs[1].resolve(); await latest;
    jobs[0].resolve(); await flush();
    assert.equal(required(engine.surfaces.get(element.node)).cacheKey, jobs[1].key, "Older geometry must not replace the newer result");
    assert.equal(engine.cache.stats().retained, 1);
    element.size.width += 10;
    engine.handleResize([observation(element)]);
    assert.equal(required(engine.surfaces.get(element.node)).resource, null, "Resizing a ready surface must release stale geometry immediately");
    assert.equal(element.dataset.liquidGlassOptics, "pending");
    assert.equal(engine.cache.stats().retained, 0);
    engine.unregister(element.node);
  }

  for (const explicitRefresh of [true, false]) {
    const { engine, element, jobs } = fixture();
    engine.register(element.node, "continuous");
    element.visibility = "hidden";
    if (explicitRefresh) await engine.refresh(element.node);
    jobs[0].resolve(); await flush();
    assert.notEqual(element.dataset.liquidGlassOptics, "ready", "A hidden surface must reject late completion even before observer delivery");
    assert.equal(engine.cache.stats().retained, 0);
    element.visibility = "visible";
    await engine.refresh(element.node);
    assert.equal(jobs.length, 1, "Reopening the same geometry must reuse the unretained cache resource");
    assert.equal(element.dataset.liquidGlassOptics, "ready");
    engine.unregister(element.node);
  }

  {
    const { engine, element, jobs } = fixture();
    engine.register(element.node, "continuous");
    element.size = { width: 0, height: 0 };
    await engine.refresh(element.node);
    jobs[0].resolve(); await flush();
    assert.notEqual(element.dataset.liquidGlassOptics, "ready", "A no-box refresh must invalidate pending completion");
    assert.equal(engine.cache.stats().retained, 0);
    engine.unregister(element.node);
  }

  {
    const { engine, element, jobs } = fixture();
    engine.register(element.node, "continuous");
    engine.unregister(element.node);
    engine.register(element.node, "continuous");
    jobs[0].resolve(); await flush();
    assert.equal(jobs.length, 1, "Re-registration may join the same in-flight generation");
    assert.equal(element.dataset.liquidGlassOptics, "ready");
    assert.equal(required(engine.cache.entries.get(jobs[0].key)).refCount, 1, "Only the current registration may retain the result");
    engine.unregister(element.node);
  }

  {
    const { engine, element, jobs } = fixture();
    engine.register(element.node, "continuous");
    // A geometry change may precede the next ResizeObserver delivery.
    element.size.width += 0.125;
    jobs[0].resolve(); await flush();
    assert.notEqual(element.dataset.liquidGlassOptics, "ready");
    assert.equal(jobs.length, 2, "Commit must reject obsolete geometry and request the current geometry");
    jobs[1].resolve(); await flush();
    assert.equal(element.dataset.liquidGlassOptics, "ready");
    engine.unregister(element.node);
  }

  {
    const { engine, element } = fixture();
    element.computedOverrides = {
      boxSizing: "content-box", paddingLeft: "2.25px", paddingRight: "3.5px",
      borderLeftWidth: "1px", borderRightWidth: "1px", writingMode: "vertical-rl",
    };
    const parameters = required(engine.surfaceOptions(surface(element.node)));
    assert.equal(parameters.width, 327.875, "Content-box inputs must include padding and border on physical axes");
    assert.equal(parameters.height, 180.25);
    element.isConnected = false;
    assert.equal(engine.surfaceOptions(surface(element.node)), null);
  }
}

// A failing worker rejects every in-flight map at once; all of them must still
// render on the main-thread fallback instead of surfacing a renderer error.
async function checkConcurrentWorkerFailure() {
  const workers: FailingWorker[] = [];
  type Listener = (event: { message: string }) => void;
  class FailingWorker {
    listeners: Record<string, Listener> = {};
    terminated = false;
    constructor() { workers.push(this); }
    addEventListener(type: string, listener: Listener) { this.listeners[type] = listener; }
    postMessage() {
      setTimeout(() => this.listeners.error?.({ message: "worker script failed to load" }), 0);
    }
    terminate() { this.terminated = true; }
  }
  const runtimeWindow = { Worker: FailingWorker, setTimeout, clearTimeout };
  const renderer = new ResilientMapRenderer(testWindow(runtimeWindow), "lib/liquid-glass-map-worker.mjs");
  const surface = geometry.normalizeSurfaceOptions({
    width: 48, height: 32, radius: 12, bezel: 8, mapWidth: 24, mapHeight: 16,
  });
  const input = { ...surface, opticalBlur: 1, saturation: 1, chromaticDispersion: false };
  const results = await Promise.allSettled([0, 1, 2].map(() =>
    renderer.render(input, { light: DEFAULT_LIGHT_VECTOR, slope: 1 }, { displacement: true, normalMap: true })));
  assert.deepEqual(results.map(({ status }) => status), ["fulfilled", "fulfilled", "fulfilled"],
    "Concurrent requests rejected by one worker failure must all use the fallback renderer");
  assert.equal(results[0].status, "fulfilled");
  assert.equal(results[0].value.width, 24);
  assert.equal(workers.length, 1);
  assert.ok(workers[0].terminated, "The failed worker must be retired once");
  assert.equal(renderer.workerRenderer, null);
  renderer.dispose();
}

// The skin's light variables are the single source for the CSS edge and the
// baked highlight; pages without them keep the engine default.
{
  const values: Record<string, string> = { "--liquid-glass-light-x": " 0.6", "--liquid-glass-light-y": "-0.8" };
  const runtimeWindow = { getComputedStyle: () => ({ getPropertyValue: (name: string) => values[name] || "" }) };
  const engine = new LiquidGlassEngine({ window: testWindow(runtimeWindow), document: testDocument({ body: {} }) });
  const fromSkin = engine.readSkinLightVector();
  almostEqual(fromSkin.x, 0.6, 1e-9, "The light x component must come from the skin");
  almostEqual(fromSkin.y, -0.8, 1e-9, "The light y component must come from the skin");
  delete values["--liquid-glass-light-x"];
  assert.deepEqual(engine.readSkinLightVector(), { ...DEFAULT_LIGHT_VECTOR },
    "Without skin variables the engine keeps its default light");
}

// The product turns refraction off: a resource keeps only its baked highlight
// and the surface falls back to its CSS Q1 backdrop filter.
async function checkHighlightOnlyResource() {
  const engine = new LiquidGlassEngine({ refraction: false });
  engine.active = true;
  engine.quality = "q2";
  let requestedOutputs: geometry.SurfaceMapOutputs | null = null;
  engine.renderer = {
    dispose() {},
    render: async (_options, _lighting, outputs) => {
      requestedOutputs = outputs;
      return { width: 2, height: 2, byteLength: 0 };
    },
  };
  engine.materializePayload = async () => ({ highlightUrl: "highlight", displacementUrl: "", normalUrl: "" });
  engine.createFilter = () => {
    throw new Error("Without refraction no SVG displacement filter may be built");
  };
  const resource = await engine.createResource("highlight-only", {
    ...options, specularStrength: 0.48, opticalBlur: 1, saturation: 1, chromaticDispersion: false,
  }, engine.sessionGeneration);
  assert.deepEqual(requestedOutputs, { displacement: false, normalMap: false },
    "Q2 must ask the renderer for the highlight only");
  assert.equal(resource.filterId, "");
  assert.equal(resource.filterElement, null);
  assert.equal(resource.normalRim, null, "Q2 keeps no normal/rim bytes while the light stays fixed");
  assert.equal(resource.highlightUrl, "highlight");
  const properties = new Map<string, string>();
  const target = new SurfaceElement(120, 38);
  target.style.setProperty = (name, value) => { properties.set(name, value); };
  const record = surface(target.node);
  engine.attachSurfaceResource(record, "highlight-only", resource);
  assert.equal(properties.has("--liquid-glass-optical-filter"), false,
    "Highlight-only surfaces must leave the optical filter unset so CSS uses the Q1 filter");
  assert.equal(properties.get("--liquid-glass-specular-layer"), 'url("highlight")');
  assert.equal(record.element.dataset.liquidGlassOptics, "ready");
}

checkConcurrentWorkerFailure().then(checkAsyncSurfaceLifecycle).then(checkHighlightOnlyResource).then(() => {
  console.log("Liquid Glass geometry, deterministic map, and byte-budget cache checks passed.");
}).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
