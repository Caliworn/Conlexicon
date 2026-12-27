import * as geometry from "./liquid-glass-geometry.mts";

type RuntimeWindow = Window & typeof globalThis;
type FullLightVector = Required<geometry.LightVector>;

// The highlight a resource was baked with.
interface Lighting {
  light: geometry.LightVector;
  slope: number;
}

interface SurfaceSize {
  width: number;
  height: number;
}

// Per-surface values that replace the role's defaults (the Lab's sliders and shape).
export type SurfaceOverrides = {
  outerShape?: geometry.OuterShape;
  cornerExponent?: number;
  bezel?: number;
  thickness?: number;
  ior?: number;
  maxDisplacement?: number;
  specularStrength?: number;
  maximumMapDimension?: number;
  opticalBlur?: number;
  saturation?: number;
  chromaticDispersion?: boolean;
};

export type EngineSurfaceOptions = geometry.SurfaceOptions & {
  opticalBlur: number;
  saturation: number;
  chromaticDispersion: boolean;
};

// What a renderer returns: a worker result, or the main thread's raw maps.
interface MapPayload {
  width: number;
  height: number;
  byteLength: number;
  highlightBlob?: Blob;
  displacementBlob?: Blob;
  highlightBuffer?: ArrayBuffer;
  displacementBuffer?: ArrayBuffer;
  specularBuffer?: ArrayBuffer;
  specular?: Uint8ClampedArray<ArrayBuffer>;
  displacement?: Uint8ClampedArray<ArrayBuffer> | null;
}

interface MapRenderer {
  render(options: EngineSurfaceOptions, lighting: Lighting, outputs: geometry.SurfaceMapOutputs): Promise<MapPayload>;
  dispose(): void;
}

interface SurfaceResource {
  key: string;
  filterId: string;
  filterElement: SVGElement | null;
  specularStrength: number;
  lighting: Lighting;
  normalRim: Uint8ClampedArray<ArrayBuffer> | null;
  mapWidth: number;
  mapHeight: number;
  urls: string[];
  highlightUrl: string;
  byteLength: number;
  highlightToken?: number;
  destroyed?: boolean;
}

interface SurfaceRecord {
  element: HTMLElement;
  role: SurfaceRole;
  overrides: SurfaceOverrides;
  generation: number;
  cacheKey: string;
  resource: SurfaceResource | null;
  observedSize: SurfaceSize;
  mapped: boolean;
  registration: SurfaceRegistration;
  requestedKey?: string | null;
}

type SurfaceRegistration = "manual" | "automatic";

interface RegistrationMetadata {
  mapped?: boolean;
  registration?: SurfaceRegistration;
  forceRefresh?: boolean;
}

// The engine detects q0, q2 or q3; the Lab can also ask for q1, a tint without a highlight.
export type OpticsQuality = "off" | "q0" | "q1" | "q2" | "q3";

export interface EngineOptions {
  window?: RuntimeWindow;
  document?: Document;
  workerUrl?: string;
  maxBytes?: number;
  refraction?: boolean;
}

export interface SurfaceRoleDefinition {
  role: SurfaceRole;
  selector: string;
  excludeInsideBackdrop?: boolean;
  controlsWithin?: string;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const DEFAULT_LIGHT_VECTOR = Object.freeze({ x: -0.55, y: -0.84, strength: 1 });
// RGB dispersion is opt-in. Red and blue sample at 1.06x and 0.94x of the green
// displacement, so they differ by about 0.12 x maxDisplacement (0.5-2.6px across
// roles) on an already blurred backdrop; it costs 8 of 12 filter nodes.
// Only roles the engine registers carry optical defaults. Content shells,
// popups and modals stay CSS-only (they sit over the page gradient or a static
// scrim), so they have no role here.
const CONTINUOUS_ROLE_DEFAULTS = Object.freeze({
  bezel: 44,
  thickness: 17,
  ior: 1.43,
  maxDisplacement: 12,
  specularStrength: 0.48,
  maximumMapDimension: 420,
  opticalBlur: 3,
  saturation: 1.06,
  chromaticDispersion: false,
});
// Q3 replaces a surface's own backdrop filter with the optical one, so each
// role's optical blur matches its surface blur and Q2 and Q3 differ only by
// refraction. Toolbar capsules and compact controls have no surface blur.
const ROLE_DEFAULTS = Object.freeze({
  // Navigation card and narrow drawer: one large surface each.
  continuous: CONTINUOUS_ROLE_DEFAULTS,
  // Thin search and tool capsules; starts equal to continuous, tuned apart.
  toolbar: Object.freeze({ ...CONTINUOUS_ROLE_DEFAULTS, opticalBlur: 0 }),
  relationship: Object.freeze({
    bezel: 8,
    thickness: 7,
    ior: 1.42,
    maxDisplacement: 4,
    specularStrength: 0.48,
    maximumMapDimension: 192,
    opticalBlur: 0,
    saturation: 1.04,
    chromaticDispersion: false,
  }),
  // The Lab stage surface; its values come from the Lab sliders.
  diagnostic: Object.freeze({
    bezel: 46,
    thickness: 21,
    ior: 1.46,
    maxDisplacement: 17,
    specularStrength: 0.64,
    maximumMapDimension: 480,
    opticalBlur: 4,
    saturation: 1.09,
    chromaticDispersion: false,
  }),
});
export type SurfaceRole = keyof typeof ROLE_DEFAULTS;
// Semantic recipes own eligibility; layout classes do not limit emphasis.
const COMPACT_CONTROL_SELECTOR = ':is(button, label):is([data-control-tone="neutral"]:not([data-control-emphasis]), :is([data-control-tone="accent"], [data-control-tone="danger"]):is([data-control-emphasis="outline"], [data-control-emphasis="tinted"], [data-control-emphasis="solid"])), .content-disclosure-button';
const SURFACE_ROLE_DEFINITIONS: readonly SurfaceRoleDefinition[] = Object.freeze([
  Object.freeze({
    role: "relationship",
    selector: COMPACT_CONTROL_SELECTOR,
    excludeInsideBackdrop: true,
  }),
  Object.freeze({
    role: "relationship",
    selector: "#docsModeControl, #tagManagerViewControl, .view-header-switch",
    excludeInsideBackdrop: true,
  }),
  Object.freeze({
    role: "relationship",
    selector: ".analysis-subpage-tabs button",
    excludeInsideBackdrop: true,
  }),
  Object.freeze({
    role: "relationship",
    selector: "#displayDerived .derived-link, #fullEditDerived .derived-link",
    excludeInsideBackdrop: true,
  }),
  // Edit-mode source cards match the display-mode source links. They stay
  // spans (the remove button sits inside), so the compact selector skips them.
  Object.freeze({
    role: "relationship",
    selector: ".source-reference-card",
    excludeInsideBackdrop: true,
  }),
  Object.freeze({
    role: "continuous",
    selector: ".dictionary-panel",
  }),
  Object.freeze({
    role: "toolbar",
    selector: ".entry-mail-search-surface",
    controlsWithin: ".entry-search-control",
  }),
  Object.freeze({
    role: "toolbar",
    selector: ".tag-manager-search-surface",
    controlsWithin: ".tag-manager-search",
  }),
  Object.freeze({
    role: "toolbar",
    selector: ".corpus-search-surface",
    controlsWithin: ".corpus-search",
  }),
]);

// Flat zones: controls inside paint as plain flat buttons, without a glass
// owner and without per-control optics (the Mail list header).
const FLAT_CONTROL_SCOPE = ".entry-mail-tools";

// Element nodes. The engine's Node checks pass plain objects with the same members.
function isElementNode(node: Node): node is Element {
  return "matches" in node && Boolean(node.matches);
}

function surfaceRoleDefinition(element: Element | null): SurfaceRoleDefinition | null {
  if (!element?.matches) {
    return null;
  }
  const definition = SURFACE_ROLE_DEFINITIONS.find((definition) => element.matches(definition.selector)) || null;
  if (definition?.excludeInsideBackdrop) {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (parent.matches(FLAT_CONTROL_SCOPE) || SURFACE_ROLE_DEFINITIONS.some((owner) => (
        parent.matches(owner.selector) || (owner.controlsWithin && parent.matches(owner.controlsWithin))))) {
        return null;
      }
    }
  }
  return definition;
}

function surfaceOverridesEqual(left: Readonly<Record<string, unknown>> = {}, right: Readonly<Record<string, unknown>> = {}): boolean {
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])];
  return keys.every((key) => left[key] === right[key]);
}

function measuredSurfaceSize(element: HTMLElement, runtimeWindow: RuntimeWindow): SurfaceSize {
  if (!element.isConnected || !element.getClientRects().length) {
    return { width: 0, height: 0 };
  }
  const style = runtimeWindow.getComputedStyle(element);
  const pixels = (value: string) => Number.parseFloat(value) || 0;
  function borderSize(axis: "width" | "height", before: "Left" | "Top", after: "Right" | "Bottom"): number {
    const value = Number.parseFloat(style[axis]);
    if (!Number.isFinite(value)) {
      return axis === "width" ? element.offsetWidth : element.offsetHeight;
    }
    return Math.max(0, value + (style.boxSizing === "border-box" ? 0
      : pixels(style[`padding${before}` as const]) + pixels(style[`padding${after}` as const])
        + pixels(style[`border${before}Width` as const]) + pixels(style[`border${after}Width` as const])));
  }
  // Resolved CSS dimensions preserve fractional layout pixels without transforms.
  // Use this same measurement for registration, observation and filter geometry.
  return {
    width: borderSize("width", "Left", "Right"),
    height: borderSize("height", "Top", "Bottom"),
  };
}

function sameSurfaceSize(left: SurfaceSize | undefined, right: SurfaceSize | undefined): boolean {
  return left !== undefined && right !== undefined
    && left.width === right.width
    && left.height === right.height;
}

function hasSurfaceArea(size: SurfaceSize | undefined): boolean {
  return Boolean(size?.width && size?.height);
}

function buildResourceKey(options: EngineSurfaceOptions): string {
  return [
    options.opticalBlur,
    options.saturation,
    options.chromaticDispersion === true ? "rgb" : "mono",
    geometry.buildCacheKey(options),
  ].join(":");
}

function normalizeLightVector(x: unknown, y: unknown, strength: unknown = 1): FullLightVector {
  let lightX = Number(x);
  let lightY = Number(y);
  if (!Number.isFinite(lightX) || !Number.isFinite(lightY) || Math.hypot(lightX, lightY) < 0.001) {
    lightX = DEFAULT_LIGHT_VECTOR.x;
    lightY = DEFAULT_LIGHT_VECTOR.y;
  }
  const length = Math.hypot(lightX, lightY) || 1;
  return {
    x: lightX / length,
    y: lightY / length,
    strength: Math.min(1.35, Math.max(0, Number(strength) || 0)),
  };
}

function highlightLighting(light: FullLightVector, specularStrength: number): Lighting {
  return {
    light: { x: light.x, y: light.y },
    slope: Math.max(0, Math.min(1.35, Number(specularStrength) * light.strength)),
  };
}

function sameLighting(left: Lighting | undefined, right: Lighting): boolean {
  return left !== undefined
    && Math.abs(left.light.x - right.light.x) < 0.0005
    && Math.abs(left.light.y - right.light.y) < 0.0005
    && Math.abs(left.slope - right.slope) < 0.0005;
}

interface TaskDeadline {
  timeRemaining(): number;
}

function nextTask(callback: (deadline: TaskDeadline) => void, runtimeWindow: RuntimeWindow): number {
  if (typeof runtimeWindow.requestIdleCallback === "function") {
    return runtimeWindow.requestIdleCallback(callback, { timeout: 32 });
  }
  return runtimeWindow.setTimeout(() => callback({ timeRemaining: () => 0 }), 0);
}

function cancelTask(taskId: number, runtimeWindow: RuntimeWindow): void {
  if (typeof runtimeWindow.cancelIdleCallback === "function") {
    runtimeWindow.cancelIdleCallback(taskId);
    return;
  }
  runtimeWindow.clearTimeout(taskId);
}

interface CacheEntry<V> {
  value: V;
  bytes: number;
  refCount: number;
}

class ByteBudgetLru<V> {
  maxBytes: number;
  onEvict: (value: V, key: string) => void;
  entries: Map<string, CacheEntry<V>>;
  totalBytes: number;

  constructor(options: { maxBytes?: number; onEvict?: (value: V, key: string) => void } = {}) {
    this.maxBytes = Math.max(1, Number(options.maxBytes) || 32 * 1024 * 1024);
    this.onEvict = typeof options.onEvict === "function" ? options.onEvict : () => {};
    this.entries = new Map();
    this.totalBytes = 0;
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, bytes = 0): V {
    this.delete(key, true);
    this.entries.set(key, {
      value,
      bytes: Math.max(0, Number(bytes) || 0),
      refCount: 0,
    });
    this.totalBytes += Math.max(0, Number(bytes) || 0);
    return value;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  retain(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    entry.refCount += 1;
    this.get(key);
    return true;
  }

  release(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    entry.refCount = Math.max(0, entry.refCount - 1);
    return true;
  }

  delete(key: string, force = false): boolean {
    const entry = this.entries.get(key);
    if (!entry || (!force && entry.refCount > 0)) {
      return false;
    }
    this.entries.delete(key);
    this.totalBytes -= entry.bytes;
    this.onEvict(entry.value, key);
    return true;
  }

  evictOverflow(): number {
    let evicted = 0;
    while (this.totalBytes > this.maxBytes) {
      const candidate = [...this.entries.entries()]
        .find(([, entry]) => entry.refCount === 0);
      if (!candidate || !this.delete(candidate[0])) {
        break;
      }
      evicted += 1;
    }
    return evicted;
  }

  clear() {
    [...this.entries.keys()].forEach((key) => this.delete(key, true));
    this.totalBytes = 0;
  }

  stats() {
    return {
      entries: this.entries.size,
      bytes: this.totalBytes,
      retained: [...this.entries.values()].filter((entry) => entry.refCount > 0).length,
    };
  }
}

interface PendingRender {
  resolve: (result: geometry.SurfaceMapResult) => void;
  reject: (error: Error) => void;
}

class WorkerMapRenderer {
  worker: Worker;
  pending: Map<number, PendingRender>;
  nextId: number;
  disposed: boolean;

  constructor(runtimeWindow: RuntimeWindow, workerUrl: string) {
    // A module worker imports the geometry module itself.
    this.worker = new runtimeWindow.Worker(workerUrl, { type: "module" });
    this.pending = new Map();
    this.nextId = 1;
    this.disposed = false;
    this.worker.addEventListener("message", (event) => this.handleMessage(event));
    this.worker.addEventListener("error", (event) => this.handleFailure(
      new Error(event.message || "Liquid Glass map worker failed."),
    ));
  }

  handleMessage(event: MessageEvent<geometry.SurfaceMapReply>): void {
    const reply = event.data;
    const pending = this.pending.get(reply.id);
    if (!pending) {
      return;
    }
    this.pending.delete(reply.id);
    if ("error" in reply) {
      pending.reject(new Error(reply.error));
      return;
    }
    pending.resolve(reply);
  }

  handleFailure(error: Error): void {
    [...this.pending.values()].forEach((pending) => pending.reject(error));
    this.pending.clear();
  }

  render(options: EngineSurfaceOptions, lighting: Lighting, outputs: geometry.SurfaceMapOutputs): Promise<geometry.SurfaceMapResult> {
    if (this.disposed) {
      return Promise.reject(new Error("Liquid Glass map worker is disposed."));
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const request: geometry.SurfaceMapRequest = { id, options, lighting, outputs };
      this.worker.postMessage(request);
    });
  }

  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.worker.terminate();
    this.handleFailure(new Error("Liquid Glass map worker was stopped."));
  }
}

interface ChunkTask {
  id: number;
  reject: (error: Error) => void;
}

class ChunkedMapRenderer {
  window: RuntimeWindow;
  tasks: Set<ChunkTask>;
  disposed: boolean;

  constructor(runtimeWindow: RuntimeWindow) {
    this.window = runtimeWindow;
    this.tasks = new Set();
    this.disposed = false;
  }

  render(options: EngineSurfaceOptions, outputs: geometry.SurfaceMapOutputs): Promise<geometry.SurfaceMaps> {
    if (this.disposed) {
      return Promise.reject(new Error("Liquid Glass fallback renderer is disposed."));
    }
    const generator = geometry.createSurfaceMapGenerator(options, outputs);
    return new Promise((resolve, reject) => {
      const task: ChunkTask = { id: 0, reject };
      this.tasks.add(task);
      const run = (deadline: TaskDeadline) => {
        if (this.disposed || !this.tasks.has(task)) {
          reject(new Error("Liquid Glass fallback rendering was cancelled."));
          return;
        }
        const started = Date.now();
        let complete = false;
        do {
          complete = generator.step(4);
        } while (
          !complete
          && Date.now() - started < 7
          && (typeof deadline.timeRemaining !== "function" || deadline.timeRemaining() > 1)
        );
        if (complete) {
          this.tasks.delete(task);
          resolve(generator.result());
          return;
        }
        task.id = nextTask(run, this.window);
      };
      task.id = nextTask(run, this.window);
    });
  }

  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    [...this.tasks].forEach((task) => {
      cancelTask(task.id, this.window);
      task.reject(new Error("Liquid Glass fallback renderer was stopped."));
    });
    this.tasks.clear();
  }
}

class ResilientMapRenderer implements MapRenderer {
  workerRenderer: WorkerMapRenderer | null;
  fallbackRenderer: ChunkedMapRenderer;

  constructor(runtimeWindow: RuntimeWindow, workerUrl: string) {
    this.workerRenderer = null;
    this.fallbackRenderer = new ChunkedMapRenderer(runtimeWindow);
    if (typeof runtimeWindow.Worker === "function") {
      try {
        this.workerRenderer = new WorkerMapRenderer(runtimeWindow, workerUrl);
      } catch (error) {
        this.workerRenderer = null;
      }
    }
  }

  async render(options: EngineSurfaceOptions, lighting: Lighting, outputs: geometry.SurfaceMapOutputs): Promise<MapPayload> {
    const workerRenderer = this.workerRenderer;
    if (workerRenderer) {
      try {
        return await workerRenderer.render(options, lighting, outputs);
      } catch (error) {
        // A worker failure rejects every in-flight request at once; each of
        // them still falls back, while only the first retires the worker.
        if (this.workerRenderer === workerRenderer) {
          workerRenderer.dispose();
          this.workerRenderer = null;
        }
      }
    }
    return this.fallbackRenderer.render(options, outputs);
  }

  dispose() {
    this.workerRenderer?.dispose();
    this.fallbackRenderer.dispose();
  }
}

function hashKey(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function radiusPixels(value: string): number {
  const parsed = Number.parseFloat(String(value || "0"));
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function svgElement(documentRef: Document, name: string, attributes: Record<string, string | number> = {}): SVGElement {
  const element = documentRef.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}

class LiquidGlassEngine {
  window: RuntimeWindow;
  document: Document;
  workerUrl: string;
  maxBytes: number;
  refraction: boolean;
  active: boolean;
  quality: OpticsQuality;
  sessionGeneration: number;
  renderer: MapRenderer | null;
  resizeObserver: ResizeObserver | null;
  resizeTimers: Map<Element, number>;
  reconcileTargets: Set<Node>;
  reconcileFrame: number | null;
  visibilityObserver: MutationObserver | null;
  visibilityTargets: WeakSet<Node>;
  mappingObserver: MutationObserver | null;
  mappingFrame: number | null;
  onGeometryTransition: (event: TransitionEvent) => void;
  surfaces: Map<Element, SurfaceRecord>;
  inFlight: Map<string, Promise<SurfaceResource>>;
  skinLightVector: FullLightVector;
  lightVector: FullLightVector;
  cache: ByteBudgetLru<SurfaceResource>;

  constructor(options: EngineOptions = {}) {
    // Only the engine's Node checks create it without a window or document; activate() then
    // stays off, and the methods they call directly get stand-ins for what they read.
    this.window = (options.window || (typeof window !== "undefined" ? window : null)) as RuntimeWindow;
    this.document = (options.document || this.window?.document || null) as Document;
    this.workerUrl = String(options.workerUrl || "lib/liquid-glass-map-worker.mts");
    this.maxBytes = Math.max(1024 * 1024, Number(options.maxBytes) || 32 * 1024 * 1024);
    // Without refraction the engine stops at Q2: surfaces keep their baked
    // highlight and their CSS backdrop filter, with no SVG displacement filter.
    this.refraction = options.refraction !== false;
    this.active = false;
    this.quality = "off";
    this.sessionGeneration = 0;
    this.renderer = null;
    this.resizeObserver = null;
    this.resizeTimers = new Map();
    this.reconcileTargets = new Set();
    this.reconcileFrame = null;
    this.visibilityObserver = null;
    this.visibilityTargets = new WeakSet();
    this.mappingObserver = null;
    this.mappingFrame = null;
    this.onGeometryTransition = (event) => {
      // Transitions run on elements.
      if (this.isGeometryTransition(event.propertyName)) this.queueReconcile(event.target as Node);
    };
    this.surfaces = new Map();
    this.inFlight = new Map();
    this.skinLightVector = { ...DEFAULT_LIGHT_VECTOR };
    this.lightVector = { ...DEFAULT_LIGHT_VECTOR };
    this.cache = new ByteBudgetLru({
      maxBytes: this.maxBytes,
      onEvict: (resource) => this.destroyResource(resource),
    });
  }

  detectQuality(): OpticsQuality {
    if (!this.window || !this.document) {
      return "off";
    }
    if (
      this.window.matchMedia?.("(prefers-reduced-transparency: reduce)").matches
      || this.window.matchMedia?.("(forced-colors: active)").matches
    ) {
      return "q0";
    }
    // Baked highlights need nothing beyond canvas encoding, and a surface whose
    // maps fail falls back on its own. Only refraction needs URL backdrop filters.
    if (!this.refraction) {
      return "q2";
    }
    const css = this.window.CSS;
    const supportsUrl = Boolean(css?.supports?.("backdrop-filter", 'url("#liquid-glass-optical-probe")'))
      || Boolean(css?.supports?.("-webkit-backdrop-filter", 'url("#liquid-glass-optical-probe")'));
    return supportsUrl ? "q3" : "q2";
  }

  bakesHighlights() {
    return this.quality === "q2" || this.quality === "q3";
  }

  setLightVector(x: unknown, y: unknown, strength: unknown = 1): boolean {
    const next = normalizeLightVector(x, y, strength);
    if (
      Math.abs(next.x - this.lightVector.x) < 0.0005
      && Math.abs(next.y - this.lightVector.y) < 0.0005
      && Math.abs(next.strength - this.lightVector.strength) < 0.0005
    ) {
      return false;
    }
    this.lightVector = next;
    this.cache.entries.forEach((entry) => this.rebakeHighlight(entry.value));
    return true;
  }

  resetLightVector() {
    return this.setLightVector(
      this.skinLightVector.x,
      this.skinLightVector.y,
      this.skinLightVector.strength,
    );
  }

  // The skin owns the light direction so its CSS edge and the baked highlight
  // agree; pages without the skin variables (the Lab) keep the default.
  readSkinLightVector(): FullLightVector {
    const style = this.window.getComputedStyle(this.document.body);
    const x = Number.parseFloat(style.getPropertyValue("--liquid-glass-light-x"));
    const y = Number.parseFloat(style.getPropertyValue("--liquid-glass-light-y"));
    return Number.isFinite(x) && Number.isFinite(y)
      ? normalizeLightVector(x, y, DEFAULT_LIGHT_VECTOR.strength)
      : { ...DEFAULT_LIGHT_VECTOR };
  }

  // Only a light change rebakes; backdrop changes never touch the highlight.
  async rebakeHighlight(resource: SurfaceResource | undefined): Promise<void> {
    if (!resource?.normalRim) {
      return;
    }
    const lighting = highlightLighting(this.lightVector, resource.specularStrength);
    if (sameLighting(resource.lighting, lighting)) {
      return;
    }
    resource.lighting = lighting;
    const token = (resource.highlightToken || 0) + 1;
    resource.highlightToken = token;
    const bytes = geometry.bakeSpecularHighlight(
      resource.normalRim,
      resource.mapWidth,
      resource.mapHeight,
      lighting.light,
      lighting.slope,
    );
    let url;
    try {
      url = this.window.URL.createObjectURL(
        await this.bufferToBlob(bytes.buffer, resource.mapWidth, resource.mapHeight),
      );
    } catch (error) {
      console.warn("Liquid Glass could not rebake a rim highlight.", error);
      return;
    }
    if (resource.destroyed || resource.highlightToken !== token) {
      this.window.URL.revokeObjectURL(url);
      return;
    }
    const previousUrl = resource.highlightUrl;
    resource.highlightUrl = url;
    this.surfaces.forEach((record) => {
      if (record.resource === resource) {
        record.element.style.setProperty("--liquid-glass-specular-layer", `url("${url}")`);
      }
    });
    if (previousUrl) {
      this.window.URL.revokeObjectURL(previousUrl);
    }
  }

  setEnabled(enabled: boolean): void {
    if (!enabled) {
      this.deactivate();
      return;
    }
    const nextQuality = this.detectQuality();
    if (this.active && this.quality === nextQuality) {
      this.syncMappedSurfaces();
      return;
    }
    if (this.active) {
      this.deactivate();
    }
    this.activate(nextQuality);
  }

  activate(quality: OpticsQuality = this.detectQuality()): void {
    if (!this.document || !this.window || this.active) {
      return;
    }
    this.active = true;
    this.quality = quality;
    this.sessionGeneration += 1;
    this.skinLightVector = this.readSkinLightVector();
    this.lightVector = { ...this.skinLightVector };
    this.document.body.dataset.liquidGlassOpticsQuality = quality;
    if (quality === "q2" || quality === "q3") {
      if (typeof this.window.MutationObserver === "function") {
        this.visibilityObserver = new this.window.MutationObserver((mutations) => {
          mutations.forEach(({ target }) => this.queueReconcile(target));
        });
      }
      this.document.addEventListener?.("transitionend", this.onGeometryTransition, true);
      this.document.addEventListener?.("transitioncancel", this.onGeometryTransition, true);
      this.resizeObserver = typeof this.window.ResizeObserver === "function"
        ? new this.window.ResizeObserver((entries) => this.handleResize(entries))
        : null;
      this.surfaces.forEach((record) => {
        this.observeSurfaceAncestors(record.element);
        record.observedSize = measuredSurfaceSize(record.element, this.window);
        this.resizeObserver?.observe(record.element, { box: "border-box" });
        this.refresh(record.element);
      });
    }
    this.syncMappedSurfaces();
    if (typeof this.window.MutationObserver === "function") this.observeMappings();
  }

  observeMappings() {
    // The app keeps the list hosts mounted. Their transient controls register
    // directly. On the way down to a host, watch each level's own changes
    // and only use subtree observation for its other branches.
    const manual = new Set(this.document.querySelectorAll("[data-glass-manual]"));
    const ancestors = new Set<Node>();
    for (const host of manual) {
      for (let node = host.parentElement; node; node = node.parentElement) ancestors.add(node);
    }
    const observe = (node: Element) => {
      if (manual.has(node)) return;
      const subtree = !ancestors.has(node);
      observer.observe(node, {
        subtree, childList: true, attributes: true, attributeFilter: ["class", "data-control-tone", "data-control-emphasis"],
      });
      if (!subtree) for (const child of node.children) observe(child);
    };
    const observer = new this.window.MutationObserver((mutations) => {
      // New siblings include floating controls teleported directly to body.
      for (const mutation of mutations) {
        if (mutation.type !== "childList" || !ancestors.has(mutation.target)) continue;
        for (const child of mutation.addedNodes) {
          if (isElementNode(child) && child.isConnected) observe(child);
        }
      }
      if (this.mappingFrame !== null || !this.mappingChanged(mutations)) return;
      this.mappingFrame = this.window.requestAnimationFrame(() => {
        this.mappingFrame = null;
        this.syncMappedSurfaces();
      });
    });
    this.mappingObserver = observer;
    observe(this.document.body);
  }

  deactivate() {
    if (!this.active && this.quality === "off") {
      return;
    }
    this.active = false;
    this.quality = "off";
    this.sessionGeneration += 1;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.visibilityObserver?.disconnect();
    this.visibilityObserver = null;
    this.visibilityTargets = new WeakSet();
    this.mappingObserver?.disconnect();
    this.mappingObserver = null;
    if (this.mappingFrame !== null) this.window.cancelAnimationFrame(this.mappingFrame);
    this.mappingFrame = null;
    this.document.removeEventListener?.("transitionend", this.onGeometryTransition, true);
    this.document.removeEventListener?.("transitioncancel", this.onGeometryTransition, true);
    if (this.reconcileFrame !== null) this.window.cancelAnimationFrame(this.reconcileFrame);
    this.reconcileFrame = null;
    this.reconcileTargets.clear();
    this.resizeTimers.forEach((timer) => this.window.clearTimeout(timer));
    this.resizeTimers.clear();
    this.renderer?.dispose();
    this.renderer = null;
    this.inFlight.clear();
    this.surfaces.forEach((record) => this.releaseSurfaceResource(record));
    this.cache.clear();
    this.lightVector = { ...DEFAULT_LIGHT_VECTOR };
    this.unregisterMappedSurfaces();
    if (this.document?.body) {
      delete this.document.body.dataset.liquidGlassOpticsQuality;
    }
  }

  destroy() {
    this.deactivate();
    [...this.surfaces.keys()].forEach((element) => this.unregister(element));
  }

  register(element: HTMLElement, role: SurfaceRole, overrides: SurfaceOverrides = {}, metadata: RegistrationMetadata = {}): () => boolean {
    if (!(element instanceof this.window.Element)) {
      throw new TypeError("Liquid Glass surfaces must be DOM elements.");
    }
    if (!ROLE_DEFAULTS[role]) {
      throw new TypeError(`Unknown Liquid Glass surface role: ${role}`);
    }
    const existing = this.surfaces.get(element);
    if (existing) {
      this.observeSurfaceAncestors(element);
      const roleChanged = existing.role !== role;
      const overridesChanged = !surfaceOverridesEqual(existing.overrides, overrides);
      existing.role = role;
      existing.overrides = { ...overrides };
      existing.mapped = existing.mapped || Boolean(metadata.mapped);
      existing.registration = metadata.registration || existing.registration;
      element.dataset.liquidGlassRole = role;
      if (
        this.active
        && this.bakesHighlights()
        && (roleChanged || overridesChanged || metadata.forceRefresh)
      ) {
        this.refresh(element);
      }
      return () => this.unregister(element);
    }
    const record: SurfaceRecord = {
      element,
      role,
      overrides: { ...overrides },
      generation: 0,
      cacheKey: "",
      resource: null,
      observedSize: measuredSurfaceSize(element, this.window),
      mapped: Boolean(metadata.mapped),
      registration: metadata.registration || "manual",
    };
    this.surfaces.set(element, record);
    this.observeSurfaceAncestors(element);
    element.dataset.liquidGlassRole = role;
    if (this.active && this.bakesHighlights()) {
      this.resizeObserver?.observe(element, { box: "border-box" });
      this.refresh(element);
    } else {
      element.dataset.liquidGlassOptics = "fallback";
    }
    return () => this.unregister(element);
  }

  registerMappedSurface(element: HTMLElement): boolean {
    if (!this.active) {
      return false;
    }
    const definition = surfaceRoleDefinition(element);
    if (!definition) {
      return false;
    }
    this.register(element, definition.role, {}, {
      mapped: true,
      registration: "automatic",
      forceRefresh: true,
    });
    return true;
  }

  unregisterMappedSurface(element: Element): boolean {
    const record = this.surfaces.get(element);
    return record?.mapped ? this.unregister(element) : false;
  }

  mappingChanged(mutations: readonly MutationRecord[]): boolean {
    // Optical SVG updates and text-only edits cannot change surface ownership. The observer
    // watches the attributes and children of body's subtree, so each target is an element.
    const relevant = mutations.filter((mutation) => (
      (mutation.target as Element).namespaceURI !== SVG_NS
      && (mutation.type === "attributes"
        || [...mutation.addedNodes, ...mutation.removedNodes].some(isElementNode))
    ));
    if (!relevant.length) return false;
    const selector = SURFACE_ROLE_DEFINITIONS.map((definition) => definition.selector).join(", ");
    const roots = new Set<Node>();
    for (const mutation of relevant) {
      if (mutation.type === "attributes") roots.add(mutation.target);
      else for (const node of mutation.addedNodes) roots.add(node);
    }
    // Removed or reclassified surfaces must release their references too.
    for (const [element, record] of this.surfaces) {
      if (!record.mapped) continue;
      if (!element.isConnected) return true;
      if (record.registration === "automatic"
        && surfaceRoleDefinition(element)?.role !== record.role) return true;
    }
    for (const root of roots) {
      if (!isElementNode(root) || !root.isConnected) continue;
      const candidates = [...root.querySelectorAll(selector)];
      if (root.matches(selector)) candidates.push(root);
      for (const element of candidates) {
        const definition = surfaceRoleDefinition(element);
        if (!definition) continue;
        if (this.surfaces.get(element)?.role !== definition.role) return true;
      }
    }
    return false;
  }

  syncMappedSurfaces(root: Document | Element = this.document): number {
    if (!this.active || !root?.querySelectorAll) {
      return 0;
    }
    const matched = new Set<Element>();
    SURFACE_ROLE_DEFINITIONS.forEach((definition) => {
      // The role selectors match HTML controls and panels.
      const candidates: HTMLElement[] = [];
      if (root instanceof this.window.Element && root.matches(definition.selector)) {
        candidates.push(root as HTMLElement);
      }
      candidates.push(...root.querySelectorAll<HTMLElement>(definition.selector));
      candidates.forEach((element) => {
        if (surfaceRoleDefinition(element) !== definition) return;
        matched.add(element);
        this.register(element, definition.role, {}, {
          mapped: true,
          registration: "automatic",
        });
      });
    });
    [...this.surfaces.entries()].forEach(([element, record]) => {
      if (
        record.mapped
        && (!element.isConnected || (record.registration === "automatic" && !matched.has(element)))
      ) {
        this.unregister(element);
      }
    });
    return matched.size;
  }

  unregisterMappedSurfaces() {
    [...this.surfaces.entries()].forEach(([element, record]) => {
      if (record.mapped) {
        this.unregister(element);
      }
    });
  }

  unregister(element: Element): boolean {
    const record = this.surfaces.get(element);
    if (!record) {
      return false;
    }
    this.resizeObserver?.unobserve(element);
    this.invalidateSurface(record);
    record.element.style.removeProperty("--liquid-glass-optical-filter");
    element.removeAttribute("data-liquid-glass-optics");
    element.removeAttribute("data-liquid-glass-role");
    this.surfaces.delete(element);
    // The observer and its deduplication set hold nodes weakly. Rebuilding
    // them on every removal would discard pending visibility changes on
    // surviving surfaces. queueReconcile ignores targets with no live surface.
    return true;
  }

  observeSurfaceAncestors(element: HTMLElement): void {
    if (!this.visibilityObserver) return;
    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
      if (this.visibilityTargets.has(node)) continue;
      this.visibilityTargets.add(node);
      this.visibilityObserver.observe(node, {
        attributes: true, attributeFilter: ["hidden", "class", "style"],
      });
    }
  }

  isGeometryTransition(property: string): boolean {
    return /^(width|height|min-width|max-width|min-height|max-height|grid-template-columns|grid-template-rows|padding(?:-(?:top|right|bottom|left))?|border(?:-(?:top-left|top-right|bottom-left|bottom-right))?-radius)$/.test(property);
  }

  queueReconcile(target: Node): void {
    if (!this.active || !this.bakesHighlights()) return;
    if (![...this.surfaces.keys()].some((element) => target === element || target.contains?.(element))) return;
    this.reconcileTargets.add(target);
    if (this.reconcileFrame !== null) return;
    this.reconcileFrame = this.window.requestAnimationFrame(() => {
      this.reconcileFrame = null;
      const targets = [...this.reconcileTargets];
      this.reconcileTargets.clear();
      this.surfaces.forEach((record, element) => {
        if (!targets.some((target) => target === element || target.contains?.(element))) return;
        const options = this.surfaceOptions(record);
        const key = options ? buildResourceKey(options) : null;
        // Visibility loss must cancel ownership even during a running transition.
        if (options) {
          for (let node: Element | null = element; node; node = node.parentElement) {
            if (node.getAnimations?.().some((animation) => (
              animation.playState === "running"
              && "transitionProperty" in animation && this.isGeometryTransition(String(animation.transitionProperty))
            ))) return;
          }
        }
        if (key !== record.requestedKey || this.resizeTimers.has(element)) this.refresh(record.element);
      });
    });
  }

  handleResize(entries: readonly ResizeObserverEntry[]): void {
    entries.forEach((entry) => {
      const record = this.surfaces.get(entry.target);
      if (!record) {
        return;
      }
      const previousSize = record.observedSize;
      const nextSize = measuredSurfaceSize(record.element, this.window);
      if (sameSurfaceSize(previousSize, nextSize)) {
        return;
      }
      this.refresh(record.element, { debounce: hasSurfaceArea(previousSize) && hasSurfaceArea(nextSize) });
    });
  }

  surfaceOptions(record: SurfaceRecord, bounds: SurfaceSize = measuredSurfaceSize(record.element, this.window)): EngineSurfaceOptions | null {
    if (!bounds.width || !bounds.height) {
      return null;
    }
    const computed = this.window.getComputedStyle(record.element);
    if (computed.display === "none" || computed.visibility === "hidden" || computed.visibility === "collapse") {
      return null;
    }
    const defaults = ROLE_DEFAULTS[record.role];
    const maximumMapDimension = Number(
      record.overrides.maximumMapDimension || defaults.maximumMapDimension,
    );
    const dimensions = geometry.mapDimensions(
      bounds.width,
      bounds.height,
      this.window.devicePixelRatio || 1,
      maximumMapDimension,
    );
    const normalized = geometry.normalizeSurfaceOptions({
      ...defaults,
      ...record.overrides,
      width: bounds.width,
      height: bounds.height,
      radii: [
        radiusPixels(computed.borderTopLeftRadius),
        radiusPixels(computed.borderTopRightRadius),
        radiusPixels(computed.borderBottomRightRadius),
        radiusPixels(computed.borderBottomLeftRadius),
      ],
      mapWidth: dimensions.width,
      mapHeight: dimensions.height,
    });
    return {
      ...normalized,
      opticalBlur: Number(record.overrides.opticalBlur ?? defaults.opticalBlur),
      saturation: Number(record.overrides.saturation ?? defaults.saturation),
      chromaticDispersion: (record.overrides.chromaticDispersion ?? defaults.chromaticDispersion) === true,
    };
  }

  async refresh(element: HTMLElement, { debounce = false }: { debounce?: boolean } = {}): Promise<void> {
    const record = this.surfaces.get(element);
    if (!record || !this.active) {
      return;
    }
    this.clearResizeTimer(element);
    const generation = ++record.generation;
    record.observedSize = measuredSurfaceSize(element, this.window);
    if (!this.bakesHighlights()) {
      this.releaseSurfaceResource(record);
      element.dataset.liquidGlassOptics = "fallback";
      return;
    }
    const options = this.surfaceOptions(record, record.observedSize);
    record.requestedKey = options ? buildResourceKey(options) : null;
    if (!options) {
      this.invalidateSurface(record);
      element.dataset.liquidGlassOptics = "pending";
      return;
    }
    if (!options.rimEligible) {
      this.invalidateSurface(record);
      element.dataset.liquidGlassOptics = "fallback";
      return;
    }
    const key = buildResourceKey(options);
    if (record.cacheKey === key && record.resource) {
      return;
    }
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.retain(key);
      this.attachSurfaceResource(record, key, cached);
      return;
    }
    // A different geometry must not keep sampling through the old filter.
    this.releaseSurfaceResource(record);
    element.dataset.liquidGlassOptics = "pending";
    if (debounce && !this.inFlight.has(key)) {
      const timer = this.window.setTimeout(() => {
        this.resizeTimers.delete(element);
        this.refresh(element);
      }, 80);
      this.resizeTimers.set(element, timer);
      return;
    }
    if (!this.renderer) {
      this.renderer = new ResilientMapRenderer(this.window, this.workerUrl);
    }
    const session = this.sessionGeneration;
    try {
      const resource = await this.acquireResource(key, options, session);
      if (
        !this.active
        || session !== this.sessionGeneration
        || this.surfaces.get(element) !== record
        || record.generation !== generation
        || !element.isConnected
      ) {
        this.cache.release(key);
        this.cache.evictOverflow();
        return;
      }
      const currentOptions = this.surfaceOptions(record);
      if (!currentOptions || !currentOptions.rimEligible || buildResourceKey(currentOptions) !== key) {
        this.cache.release(key);
        this.invalidateSurface(record);
        element.dataset.liquidGlassOptics = currentOptions && !currentOptions.rimEligible ? "fallback" : "pending";
        if (currentOptions?.rimEligible) {
          this.refresh(element);
        }
        return;
      }
      this.attachSurfaceResource(record, key, resource);
    } catch (error) {
      if (record.generation !== generation || !this.active || session !== this.sessionGeneration
        || this.surfaces.get(element) !== record) {
        return;
      }
      element.dataset.liquidGlassOptics = record.resource ? "ready" : "fallback";
      console.warn("Liquid Glass optical surface fell back to ordinary material blur.", error);
    }
  }

  attachSurfaceResource(record: SurfaceRecord, key: string, resource: SurfaceResource): void {
    // The caller owns a retained reference before the old one can be evicted.
    const previousKey = record.cacheKey;
    record.cacheKey = key;
    record.resource = resource;
    if (resource.filterId) {
      record.element.style.setProperty("--liquid-glass-optical-filter", `url("#${resource.filterId}")`);
    }
    record.element.style.setProperty("--liquid-glass-specular-layer", `url("${resource.highlightUrl}")`);
    record.element.dataset.liquidGlassOptics = "ready";
    if (previousKey) this.cache.release(previousKey);
    this.cache.evictOverflow();
  }

  refreshAll(): void {
    if (!this.active) {
      return;
    }
    this.surfaces.forEach((record) => this.refresh(record.element));
  }

  async acquireResource(key: string, options: EngineSurfaceOptions, session: number): Promise<SurfaceResource> {
    let resource = this.cache.get(key);
    if (resource) {
      this.cache.retain(key);
      return resource;
    }
    let pending = this.inFlight.get(key);
    if (!pending) {
      pending = this.createResource(key, options, session);
      this.inFlight.set(key, pending);
      pending.finally(() => {
        if (this.inFlight.get(key) === pending) {
          this.inFlight.delete(key);
        }
      }).catch(() => {});
    }
    resource = await pending;
    if (!this.cache.has(key)) {
      this.cache.set(key, resource, resource.byteLength);
    } else if (this.cache.get(key) !== resource) {
      this.destroyResource(resource);
    }
    this.cache.retain(key);
    this.cache.evictOverflow();
    // Retained just above, so evictOverflow() kept it.
    return this.cache.get(key)!;
  }

  // Q2 keeps only the highlight. Q3 adds the displacement map and keeps the
  // normal/rim bytes, so a light change can rebake without new geometry.
  mapOutputs(): geometry.SurfaceMapOutputs {
    const refracts = this.quality === "q3";
    return { displacement: refracts, normalMap: refracts };
  }

  async createResource(key: string, options: EngineSurfaceOptions, session: number): Promise<SurfaceResource> {
    const requestedLighting = highlightLighting(this.lightVector, options.specularStrength);
    const outputs = this.mapOutputs();
    // refresh() creates the renderer before it asks for a resource.
    const payload = await this.renderer!.render(options, requestedLighting, outputs);
    if (!this.active || session !== this.sessionGeneration) {
      throw new Error("Liquid Glass map generation belongs to an inactive session.");
    }
    const maps = await this.materializePayload(payload, requestedLighting);
    const urls = [maps.displacementUrl, maps.highlightUrl].filter(Boolean);
    if (!this.active || session !== this.sessionGeneration) {
      urls.forEach((url) => this.window.URL.revokeObjectURL(url));
      throw new Error("Liquid Glass map materialization belongs to an inactive session.");
    }
    try {
      const filterId = maps.displacementUrl ? `liquid-glass-optical-${hashKey(key)}` : "";
      const filterElement = filterId ? this.createFilter(filterId, maps.displacementUrl, options) : null;
      // With normalMap a worker result carries specularBuffer; the main thread's maps always
      // carry specular.
      const normalRim = outputs.normalMap
        ? new Uint8ClampedArray(payload.specularBuffer || payload.specular!.buffer)
        : null;
      const resource: SurfaceResource = {
        key,
        filterId,
        filterElement,
        specularStrength: options.specularStrength,
        lighting: requestedLighting,
        normalRim,
        mapWidth: payload.width,
        mapHeight: payload.height,
        urls: [maps.displacementUrl].filter(Boolean),
        highlightUrl: maps.highlightUrl,
        byteLength: Math.max(0, Number(payload.byteLength) || 0) + (normalRim?.byteLength || 0) + 4096,
      };
      // The light may have moved while the maps were rendering.
      this.rebakeHighlight(resource);
      return resource;
    } catch (error) {
      urls.forEach((url) => this.window.URL.revokeObjectURL(url));
      throw error;
    }
  }

  async materializePayload(payload: MapPayload, lighting: Lighting): Promise<{ highlightUrl: string; displacementUrl: string }> {
    const objectUrl = (blob: Blob | null | undefined) => (blob ? this.window.URL.createObjectURL(blob) : "");
    if (payload.highlightBlob) {
      return {
        highlightUrl: objectUrl(payload.highlightBlob),
        displacementUrl: objectUrl(payload.displacementBlob),
      };
    }
    // The chunked fallback renderer returns raw maps, specular included, and bakes on this thread.
    const highlight = payload.highlightBuffer
      ? new Uint8ClampedArray(payload.highlightBuffer)
      : geometry.bakeSpecularHighlight(payload.specular!, payload.width, payload.height, lighting.light, lighting.slope);
    const displacement = payload.displacementBuffer || payload.displacement?.buffer;
    const [highlightBlob, displacementBlob] = await Promise.all([
      this.bufferToBlob(highlight.buffer, payload.width, payload.height),
      displacement ? this.bufferToBlob(displacement, payload.width, payload.height) : null,
    ]);
    return {
      highlightUrl: objectUrl(highlightBlob),
      displacementUrl: objectUrl(displacementBlob),
    };
  }

  bufferToBlob(buffer: ArrayBuffer | undefined, width: number, height: number): Promise<Blob> {
    if (!buffer) {
      return Promise.reject(new Error("Liquid Glass renderer returned an empty map."));
    }
    const canvas = this.document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) {
      return Promise.reject(new Error("Liquid Glass could not create a 2D canvas context."));
    }
    const bytes = new Uint8ClampedArray(buffer);
    const imageData = typeof this.window.ImageData === "function"
      ? new this.window.ImageData(bytes, width, height)
      : context.createImageData(width, height);
    if (imageData.data !== bytes) {
      imageData.data.set(bytes);
    }
    context.putImageData(imageData, 0, 0);
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Liquid Glass could not encode a generated map."));
        }
      }, "image/png");
    });
  }

  createFilter(filterId: string, displacementUrl: string, options: EngineSurfaceOptions): SVGElement {
    const host = this.document.querySelector("#liquidGlassFilterDefs defs");
    if (!host) {
      throw new Error("Liquid Glass SVG filter host is missing.");
    }
    const blurExpansion = Math.ceil(options.opticalBlur * 3);
    const expansionX = Math.max(
      6,
      Math.ceil((options.maxDisplacement * 1.1 + blurExpansion + 4) / options.width * 100),
    );
    const expansionY = Math.max(
      6,
      Math.ceil((options.maxDisplacement * 1.1 + blurExpansion + 4) / options.height * 100),
    );
    const filter = svgElement(this.document, "filter", {
      id: filterId,
      x: `-${expansionX}%`,
      y: `-${expansionY}%`,
      width: `${100 + expansionX * 2}%`,
      height: `${100 + expansionY * 2}%`,
      "color-interpolation-filters": "sRGB",
      primitiveUnits: "userSpaceOnUse",
    });
    const displace = (scale: number, result: string) => svgElement(this.document, "feDisplacementMap", {
      in: "opticalPreSoft",
      in2: "opticalDisplacement",
      scale,
      xChannelSelector: "R",
      yChannelSelector: "G",
      result,
    });
    // The rim highlight is a separate baked layer (see bakeSpecularHighlight),
    // so this chain only holds the backdrop-dependent refraction.
    filter.append(
      svgElement(this.document, "feGaussianBlur", {
        in: "SourceGraphic",
        stdDeviation: options.opticalBlur,
        edgeMode: "duplicate",
        result: "opticalPreSoft",
      }),
      svgElement(this.document, "feImage", {
        href: displacementUrl,
        x: 0,
        y: 0,
        width: options.width,
        height: options.height,
        preserveAspectRatio: "none",
        result: "opticalDisplacement",
      }),
    );
    if (options.chromaticDispersion !== true) {
      filter.append(
        displace(options.maxDisplacement * 2, "opticalRefracted"),
        svgElement(this.document, "feColorMatrix", {
          in: "opticalRefracted",
          type: "saturate",
          values: options.saturation || 1.1,
          result: "opticalColor",
        }),
      );
    } else {
      filter.append(
        displace(options.maxDisplacement * 2.12, "opticalRefractedRed"),
        displace(options.maxDisplacement * 2, "opticalRefractedGreen"),
        displace(options.maxDisplacement * 1.88, "opticalRefractedBlue"),
        // Recombine straight RGB at full alpha, then restore coverage once.
        // Screening three translucent channels otherwise unions their alpha and
        // turns light backdrops dark inside a translucent ancestor backdrop root.
        svgElement(this.document, "feColorMatrix", {
          in: "opticalRefractedRed",
          values: "1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1",
          result: "opticalRedChannel",
        }),
        svgElement(this.document, "feColorMatrix", {
          in: "opticalRefractedGreen",
          values: "0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 1",
          result: "opticalGreenChannel",
        }),
        svgElement(this.document, "feColorMatrix", {
          in: "opticalRefractedBlue",
          values: "0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 1",
          result: "opticalBlueChannel",
        }),
        svgElement(this.document, "feBlend", {
          in: "opticalRedChannel",
          in2: "opticalGreenChannel",
          mode: "screen",
          result: "opticalRedGreen",
        }),
        svgElement(this.document, "feBlend", {
          in: "opticalRedGreen",
          in2: "opticalBlueChannel",
          mode: "screen",
          result: "opticalRgbRim",
        }),
        svgElement(this.document, "feColorMatrix", {
          in: "opticalRgbRim",
          type: "saturate",
          values: options.saturation || 1.1,
          result: "opticalStraightColor",
        }),
        svgElement(this.document, "feComposite", {
          in: "opticalStraightColor",
          in2: "opticalRefractedGreen",
          operator: "in",
          result: "opticalColor",
        }),
      );
    }
    host.append(filter);
    return filter;
  }

  destroyResource(resource: SurfaceResource | undefined): void {
    if (!resource) {
      return;
    }
    resource.destroyed = true;
    resource.filterElement?.remove();
    resource.urls?.forEach((url) => this.window?.URL?.revokeObjectURL(url));
    if (resource.highlightUrl) {
      this.window?.URL?.revokeObjectURL(resource.highlightUrl);
    }
  }

  clearResizeTimer(element: Element): void {
    const timer = this.resizeTimers.get(element);
    if (timer !== undefined) {
      this.window.clearTimeout(timer);
      this.resizeTimers.delete(element);
    }
  }

  invalidateSurface(record: SurfaceRecord): void {
    record.generation += 1;
    this.clearResizeTimer(record.element);
    this.releaseSurfaceResource(record);
  }

  releaseSurfaceResource(record: SurfaceRecord): void {
    if (record.resource && record.cacheKey) {
      this.cache.release(record.cacheKey);
    }
    record.element.style.removeProperty("--liquid-glass-optical-filter");
    record.element.style.removeProperty("--liquid-glass-specular-layer");
    record.element.removeAttribute("data-liquid-glass-optics");
    record.cacheKey = "";
    record.resource = null;
    this.cache.evictOverflow();
  }

  stats() {
    const roles: Partial<Record<SurfaceRole, number>> = {};
    this.surfaces.forEach((record) => {
      roles[record.role] = (roles[record.role] || 0) + 1;
    });
    return {
      active: this.active,
      quality: this.quality,
      surfaces: this.surfaces.size,
      inFlight: this.inFlight.size,
      cache: this.cache.stats(),
      lightVector: { ...this.lightVector },
      roles,
    };
  }
}

function createEngine(options: EngineOptions = {}): LiquidGlassEngine {
  return new LiquidGlassEngine(options);
}

export {
  COMPACT_CONTROL_SELECTOR,
  FLAT_CONTROL_SCOPE,
  ROLE_DEFAULTS,
  SURFACE_ROLE_DEFINITIONS,
  surfaceRoleDefinition,
  DEFAULT_LIGHT_VECTOR,
  normalizeLightVector,
  buildResourceKey,
  ByteBudgetLru,
  ResilientMapRenderer,
  LiquidGlassEngine,
  createEngine,
};
