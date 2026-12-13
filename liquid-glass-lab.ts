// The Liquid Glass Lab (liquid-glass-lab.html), which tunes the production engine on a stage surface.
// Served by the local server only: it is TypeScript, and the browser gets it with the types stripped.
import * as geometry from "./lib/liquid-glass-geometry.mts";
import * as engineApi from "./lib/liquid-glass-engine.mts";

// A node the page's markup provides; a missing or different node is a broken page.
function requiredElement<T extends Element>(selector: string, type: { new (): T; prototype: T }): T {
  const node = document.querySelector(selector);
  if (!(node instanceof type)) throw new Error(`${selector} is not a ${type.name}`);
  return node;
}

const elements = {
  root: document.documentElement,
  stage: requiredElement("#labStage", HTMLElement),
  photo: requiredElement("#labPhoto", HTMLElement),
  surface: requiredElement("#labSurface", HTMLElement),
  themeButton: requiredElement("#themeButton", HTMLButtonElement),
  sceneSelect: requiredElement("#sceneSelect", HTMLSelectElement),
  presetSelect: requiredElement("#presetSelect", HTMLSelectElement),
  productQualityControl: requiredElement("#productQualityControl", HTMLElement),
  mapLimitSelect: requiredElement("#mapLimitSelect", HTMLSelectElement),
  textToggle: requiredElement("#textToggle", HTMLInputElement),
  loupe: requiredElement("#labLoupe", HTMLElement),
  loupeContent: requiredElement("#labLoupeContent", HTMLElement),
  loupeToggle: requiredElement("#loupeToggle", HTMLInputElement),
  loupeZoomSelect: requiredElement("#loupeZoomSelect", HTMLSelectElement),
  loupeHint: requiredElement("#loupeHint", HTMLElement),
  geometryLockNote: requiredElement("#geometryLockNote", HTMLElement),
  liveStatus: requiredElement("#liveStatus", HTMLElement),
  displacementCanvas: requiredElement("#displacementCanvas", HTMLCanvasElement),
  normalCanvas: requiredElement("#normalCanvas", HTMLCanvasElement),
  qualityValue: requiredElement("#qualityValue", HTMLElement),
  surfaceStateValue: requiredElement("#surfaceStateValue", HTMLElement),
  sizeValue: requiredElement("#sizeValue", HTMLElement),
  bezelValue: requiredElement("#bezelValue", HTMLElement),
  mapValue: requiredElement("#mapValue", HTMLElement),
  cacheValue: requiredElement("#cacheValue", HTMLElement),
  secondaryMapLegend: requiredElement("#secondaryMapLegend", HTMLElement),
  cornerExponentInput: requiredElement("#cornerExponentInput", HTMLInputElement),
  cornerExponentOutput: requiredElement("#cornerExponentOutput", HTMLOutputElement),
  shapeNote: requiredElement("#shapeNote", HTMLElement),
  appearanceRoleSelect: requiredElement("#appearanceRoleSelect", HTMLSelectElement),
  appearanceStatus: requiredElement("#appearanceStatus", HTMLElement),
  dispersionInput: requiredElement("#dispersionInput", HTMLInputElement),
};

const photoScenes: Readonly<Partial<Record<string, string>>> = Object.freeze({
  "photo-interior": "assets/liquid-glass-lab/interior.jpg",
  "photo-flowers": "assets/liquid-glass-lab/diamond-valley-lake-poppies.jpg",
  "photo-forest": "assets/liquid-glass-lab/whangarei-falls-footbridge.jpg",
  "photo-water": "assets/liquid-glass-lab/turquoise-shallow-water-rocks.jpg",
  "photo-people": "assets/liquid-glass-lab/people-in-dry-grass-field.jpg",
});

// A slider and the output that shows its value.
interface RangeSpec {
  input: HTMLInputElement;
  output: HTMLOutputElement;
  suffix: string;
  digits: number;
}

const rangeSpec = (input: string, output: string, suffix: string, digits: number): RangeSpec => ({
  input: requiredElement(`#${input}`, HTMLInputElement),
  output: requiredElement(`#${output}`, HTMLOutputElement),
  suffix,
  digits,
});

const geometrySpecs = {
  width: rangeSpec("widthInput", "widthOutput", "px", 0),
  height: rangeSpec("heightInput", "heightOutput", "px", 0),
  radius: rangeSpec("radiusInput", "radiusOutput", "px", 0),
};
type GeometryName = keyof typeof geometrySpecs;

const rangeSpecs = {
  bezel: rangeSpec("bezelInput", "bezelOutput", "px", 0),
  thickness: rangeSpec("thicknessInput", "thicknessOutput", "px", 0),
  ior: rangeSpec("iorInput", "iorOutput", "", 2),
  maxDisplacement: rangeSpec("displacementInput", "displacementOutput", "px", 1),
  opticalBlur: rangeSpec("blurInput", "blurOutput", "px", 1),
  saturation: rangeSpec("saturationInput", "saturationOutput", "×", 2),
  tint: rangeSpec("tintInput", "tintOutput", "", 2),
  specularStrength: rangeSpec("specularInput", "specularOutput", "", 2),
  lightAngle: rangeSpec("lightAngleInput", "lightAngleOutput", "°", 0),
  lightStrength: rangeSpec("lightStrengthInput", "lightStrengthOutput", "", 2),
  surfaceBlur: rangeSpec("surfaceBlurInput", "surfaceBlurOutput", "px", 1),
  surfaceSaturation: rangeSpec("surfaceSaturationInput", "surfaceSaturationOutput", "×", 2),
};
type RangeName = keyof typeof rangeSpecs;

const PRODUCT_LAB_ROLE = "diagnostic";
const productLayerInputs = [...document.querySelectorAll<HTMLInputElement>("[data-product-layer]")];
// Fixtures live in control-gallery.html, the single copy of product structure.
// opticalRole is the role the production engine would give the fixture;
// CSS-only surfaces have none. size is the surface's default Lab geometry:
// panels have no fixed height in the product, so these are typical sizes from
// the product widths (styles.css), shrunk to the stage; "fixture" takes and
// locks the bounds of a gallery size fixture (toolbar capsule, compact controls).
interface AppearanceRole {
  viewport: ProbeViewport;
  selector: string;
  opticalRole: engineApi.SurfaceRole | null;
  label: string;
  size: { width: number; height: number } | "fixture";
}

type ProbeViewport = "desktop" | "mobile";

const surfaceRole = (
  viewport: ProbeViewport,
  name: string,
  opticalRole: engineApi.SurfaceRole | null,
  label: string,
  size: AppearanceRole["size"],
): AppearanceRole => Object.freeze({
  viewport, selector: `[data-cg-role="${name}"]`, opticalRole, label, size,
});
const compactRole = (recipe: string, label: string) => surfaceRole("desktop", `compact-${recipe}`, "relationship", label, "fixture");
// Read by the appearance select's values; an unknown one is caught where it is read.
const productAppearanceRoles: Readonly<Record<string, AppearanceRole>> = Object.freeze({
  navigation: surfaceRole("desktop", "navigation", "continuous", "Navigation", { width: 280, height: 640 }),
  "navigation-drawer": surfaceRole("mobile", "navigation-drawer", "continuous", "Navigation drawer", { width: 320, height: 640 }),
  toolbar: surfaceRole("desktop", "toolbar", "toolbar", "Toolbar capsule", "fixture"),
  "focus-display": surfaceRole("desktop", "focus-display", null, "Focus display", { width: 640, height: 440 }),
  "focus-editor": surfaceRole("desktop", "focus-editor", null, "Focus editor", { width: 640, height: 440 }),
  floating: surfaceRole("desktop", "floating", null, "Floating menu", { width: 320, height: 360 }),
  "rich-tooltip": surfaceRole("desktop", "rich-tooltip", null, "Rich tooltip", { width: 260, height: 120 }),
  "quality-tooltip": surfaceRole("desktop", "quality-tooltip", null, "Quality tooltip", { width: 280, height: 96 }),
  toast: surfaceRole("desktop", "toast", null, "Toast", { width: 360, height: 56 }),
  modal: surfaceRole("desktop", "modal", null, "Modal", { width: 760, height: 480 }),
  network: surfaceRole("desktop", "network", null, "Network panel", { width: 1180, height: 720 }),
  "compact-neutral": compactRole("neutral", "Compact neutral"),
  "compact-accent-outline": compactRole("accent-outline", "Compact accent / outline"),
  "compact-accent-tinted": compactRole("accent-tinted", "Compact accent / tinted"),
  "compact-accent-solid": compactRole("accent-solid", "Compact accent / solid"),
  "compact-danger-outline": compactRole("danger-outline", "Compact danger / outline"),
  "compact-danger-tinted": compactRole("danger-tinted", "Compact danger / tinted"),
  "compact-danger-solid": compactRole("danger-solid", "Compact danger / solid"),
});
// Neutral Lab tints approximate the product: continuous takes the desktop
// navigation tint (the drawer is denser), and compact neutral/outline
// recipes paint with the floating material.
const presets = {
  continuous: { tintLight: 0.38, tintDark: 0.48 },
  toolbar: { tintLight: 0.34, tintDark: 0.34 },
  relationship: { tintLight: 0.28, tintDark: 0.32 },
};
type PresetName = keyof typeof presets;
type Preset = (typeof presets)[PresetName];

function isPresetName(name: string): name is PresetName {
  return Object.hasOwn(presets, name);
}

interface SurfaceFilter {
  blur: number;
  saturation: number;
}

interface Point {
  x: number;
  y: number;
}

const opticalEngine = engineApi.createEngine({
  workerUrl: "lib/liquid-glass-map-worker.mts",
  maxBytes: 64 * 1024 * 1024,
});
const reducedTransparencyQuery = window.matchMedia("(prefers-reduced-transparency: reduce)");
const forcedColorsQuery = window.matchMedia("(forced-colors: active)");
const supportsSuperellipse = Boolean(
  window.CSS?.supports?.("corner-shape", "superellipse(2)"),
);
let refreshTimer = 0;
let previewGeneration = 0;
let dragFrame = 0;
let dragState: { pointerId: number; startX: number; startY: number; surfaceX: number; surfaceY: number } | null = null;
let dragPosition: Point = { x: 0, y: 0 };
let pendingDragPosition: Point | null = null;
let appearanceProbePromise: Promise<HTMLIFrameElement[]> | null = null;
let currentProductAppearance: ProductAppearance | null = null;
// The appearance whose geometry and surface filter still wait for its fixture
// to be read.
let pendingAppearanceLink: string | null = null;
// The tint slider edits the product tint's opacity while a product appearance
// is shown; the Neutral Lab value waits here until Neutral Lab returns.
let tintOverride: number | null = null;
let neutralTint: number | null = null;
let neutralSurfaceFilter: SurfaceFilter | null = null;
// A new canvas always has a 2D context.
const tintProbe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
let geometryLocked = false;
// Loupe state: the stage point under its center, the copied surface, and
// whether the backdrop copy must be rebuilt (a photo scene changed).
let loupePoint: Point | null = null;
let loupeSurface: HTMLElement | null = null;
let loupeBackdropDirty = true;
let loupeFrame = 0;
let loupeDragPointer: number | null = null;
const appearanceProbeFrames = new Map<ProbeViewport, HTMLIFrameElement>();

// A probe is kept only once its same-origin document has loaded (createAppearanceProbe).
function probeDocument(frame: HTMLIFrameElement): Document {
  return frame.contentDocument!;
}

function probeWindow(frame: HTMLIFrameElement): Window {
  return frame.contentWindow!;
}

function setGeometryValue(name: GeometryName, value: number): void {
  geometrySpecs[name].input.value = String(value);
}

function readGeometryNumber(name: GeometryName): number {
  return Number(geometrySpecs[name].input.value);
}

function selectedOuterShape() {
  return supportsSuperellipse && cornerExponent() > 2 ? "superellipse" : "round";
}

function cornerExponent() {
  return Number(elements.cornerExponentInput.value);
}

function updateShapeControls() {
  if (!supportsSuperellipse) {
    elements.cornerExponentInput.value = "2";
  }
  elements.cornerExponentInput.disabled = !supportsSuperellipse || geometryLocked;
  elements.cornerExponentOutput.value = cornerExponent().toFixed(2);
  elements.shapeNote.textContent = supportsSuperellipse
    ? "指数 2 为传统圆角，与产品一致；4 对应 CSS 的 corner-shape: squircle（即 superellipse(2)），是常用的平滑圆角；2 以上都保留直边。Lab 按 superellipse(log₂ 指数) 换算。"
    : "当前浏览器不支持 CSS corner-shape，指数锁定为 2（传统圆角，与产品一致）。";
}

function formatGeometryRange(name: GeometryName): void {
  const spec = geometrySpecs[name];
  const value = Number(spec.input.value);
  const formatted = spec.digits === 0 ? String(Math.round(value)) : value.toFixed(spec.digits);
  spec.output.value = `${formatted}${spec.suffix}`;
}

function updateGeometryOutputs() {
  (Object.keys(geometrySpecs) as GeometryName[]).forEach(formatGeometryRange); // the object's own keys
}

function syncGeometryBounds() {
  const maximumRadius = Math.floor(Math.min(
    readGeometryNumber("width"),
    readGeometryNumber("height"),
  ) / 2);
  geometrySpecs.radius.input.max = String(maximumRadius);
  if (readGeometryNumber("radius") > maximumRadius) {
    setGeometryValue("radius", maximumRadius);
  }
  updateGeometryOutputs();
}

// Product surface filters are a blur and a saturation (or none); anything else
// would not survive the Lab's two settings, so it fails loudly.
function parseSurfaceFilter(value: string): SurfaceFilter {
  if (value === "none" || value === "") {
    return { blur: 0, saturation: 1 };
  }
  const blur = value.match(/blur\(([\d.]+)px\)/);
  const saturation = value.match(/saturate\(([\d.]+)\)/);
  if (value.replace(/blur\([^)]*\)|saturate\([^)]*\)/g, "").trim()) {
    throw new Error(`Unsupported product surface filter: ${value}`);
  }
  return { blur: blur ? Number(blur[1]) : 0, saturation: saturation ? Number(saturation[1]) : 1 };
}

function setSurfaceFilter({ blur, saturation }: SurfaceFilter): void {
  setRangeValue("surfaceBlur", blur);
  setRangeValue("surfaceSaturation", saturation);
  formatRange("surfaceBlur");
  formatRange("surfaceSaturation");
}

function colorAlpha(color: string): number {
  tintProbe.clearRect(0, 0, 1, 1);
  tintProbe.fillStyle = color;
  tintProbe.fillRect(0, 0, 1, 1);
  return tintProbe.getImageData(0, 0, 1, 1).data[3] / 255;
}

// Presets and the theme set the Neutral Lab tint; while a product appearance
// owns the slider they only update the stored Neutral value.
function setNeutralTint(value: number): void {
  if (productAppearanceSelected()) {
    neutralTint = value;
    return;
  }
  setRangeValue("tint", value);
  formatRange("tint");
}

// The theme-dependent preset tint.
function presetTint(preset: Preset, theme: string | undefined): number {
  return theme === "dark" ? preset.tintDark : preset.tintLight;
}

function setRangeValue(name: RangeName, value: number | string): void {
  rangeSpecs[name].input.value = String(value);
}

function readNumber(name: RangeName): number {
  return Number(rangeSpecs[name].input.value);
}

function formatRange(name: RangeName): void {
  const spec = rangeSpecs[name];
  const value = Number(spec.input.value);
  const formatted = spec.digits === 0 ? String(Math.round(value)) : value.toFixed(spec.digits);
  spec.output.value = `${name === "lightAngle" && value < 0 ? "−" : ""}${name === "lightAngle" ? Math.abs(value) : formatted}${spec.suffix}`;
}

function updateAllOutputs() {
  (Object.keys(rangeSpecs) as RangeName[]).forEach(formatRange); // the object's own keys
}

function applyPreset(name: string): void {
  if (!isPresetName(name)) {
    return;
  }
  const preset = presets[name];
  const defaults = engineApi.ROLE_DEFAULTS[name];
  elements.mapLimitSelect.value = String(defaults.maximumMapDimension);
  setRangeValue("bezel", defaults.bezel);
  setRangeValue("thickness", defaults.thickness);
  setRangeValue("ior", defaults.ior);
  setRangeValue("maxDisplacement", defaults.maxDisplacement);
  setRangeValue("opticalBlur", defaults.opticalBlur);
  setRangeValue("saturation", defaults.saturation);
  setNeutralTint(presetTint(preset, elements.root.dataset.theme));
  setRangeValue("specularStrength", defaults.specularStrength);
  elements.dispersionInput.checked = defaults.chromaticDispersion;
  updateAllOutputs();
  scheduleRefresh();
}

function currentConfig() {
  const bounds = elements.surface.getBoundingClientRect();
  const mapDimensions = geometry.mapDimensions(
    bounds.width || readGeometryNumber("width"),
    bounds.height || readGeometryNumber("height"),
    window.devicePixelRatio || 1,
    Number(elements.mapLimitSelect.value),
  );
  const normalized = geometry.normalizeSurfaceOptions({
    width: bounds.width || readGeometryNumber("width"),
    height: bounds.height || readGeometryNumber("height"),
    radius: readGeometryNumber("radius"),
    outerShape: selectedOuterShape(),
    cornerExponent: cornerExponent(),
    bezel: readNumber("bezel"),
    thickness: readNumber("thickness"),
    ior: readNumber("ior"),
    maxDisplacement: readNumber("maxDisplacement"),
    specularStrength: readNumber("specularStrength"),
    mapWidth: mapDimensions.width,
    mapHeight: mapDimensions.height,
  });
  return {
    ...normalized,
    role: PRODUCT_LAB_ROLE,
    maximumMapDimension: Number(elements.mapLimitSelect.value),
    opticalBlur: readNumber("opticalBlur"),
    saturation: readNumber("saturation"),
  };
}

function setProbeSelect(frame: HTMLIFrameElement, id: string, value: string): void {
  // The gallery's skin and theme selects. instanceof would test against this page's
  // HTMLSelectElement, not the frame's.
  const select = probeDocument(frame).getElementById(id) as HTMLSelectElement | null;
  if (!select) {
    throw new Error(`The control gallery probe has no #${id}.`);
  }
  select.value = value;
  select.dispatchEvent(new Event("change"));
}

function createAppearanceProbe(viewport: ProbeViewport, width: number, height: number): Promise<HTMLIFrameElement> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    const timeout = window.setTimeout(() => {
      frame.remove();
      reject(new Error(`Timed out loading the ${viewport} Product appearance probe.`));
    }, 5000);
    frame.className = "lab-appearance-probe";
    frame.title = `${viewport} Product appearance probe`;
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.width = String(width);
    frame.height = String(height);
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    frame.addEventListener("load", () => {
      window.clearTimeout(timeout);
      const body = frame.contentDocument?.body;
      if (!body) {
        frame.remove();
        reject(new Error(`The ${viewport} Product appearance probe has no document body.`));
        return;
      }
      try {
        setProbeSelect(frame, "cgSkin", "liquid-glass");
      } catch (error) {
        frame.remove();
        reject(error);
        return;
      }
      appearanceProbeFrames.set(viewport, frame);
      resolve(frame);
    }, { once: true });
    frame.src = new URL("control-gallery.html?probe", window.location.href).href;
    document.body.append(frame);
  });
}

function ensureAppearanceProbes() {
  if (!appearanceProbePromise) {
    appearanceProbePromise = Promise.all([
      createAppearanceProbe("desktop", 1024, 768),
      createAppearanceProbe("mobile", 480, 800),
    ]).catch((error) => {
      appearanceProbeFrames.forEach((frame) => frame.remove());
      appearanceProbeFrames.clear();
      appearanceProbePromise = null;
      throw error;
    });
  }
  return appearanceProbePromise;
}

function destroyAppearanceProbes() {
  appearanceProbeFrames.forEach((frame) => frame.remove());
  appearanceProbeFrames.clear();
  appearanceProbePromise = null;
}

// Product fixtures draw their CSS edge from the skin's light variables. The
// Lab light overrides them, so the edge turns with the baked highlight.
function syncAppearanceProbeLight() {
  const light = opticalEngine.stats().lightVector;
  appearanceProbeFrames.forEach((frame) => {
    const style = probeDocument(frame).body.style;
    style.setProperty("--liquid-glass-light-x", String(light.x));
    style.setProperty("--liquid-glass-light-y", String(light.y));
  });
}

function syncAppearanceProbeTheme() {
  const theme = elements.root.dataset.theme === "dark" ? "dark" : "light";
  appearanceProbeFrames.forEach((frame) => setProbeSelect(frame, "cgTheme", theme));
}

function requestedProductQuality(): engineApi.OpticsQuality {
  if (assistedOpticsSuppressed()) {
    return "q0";
  }
  const selected = productQuality.value;
  // The control's options are q1, q2 and q3 (liquid-glass-lab.html).
  return selected === "q3" ? opticalEngine.detectQuality() : selected as engineApi.OpticsQuality;
}

function activateRequestedProductQuality() {
  const quality = requestedProductQuality();
  const stats = opticalEngine.stats();
  if (stats.active && stats.quality === quality) {
    return quality;
  }
  opticalEngine.deactivate();
  opticalEngine.activate(quality);
  return quality;
}

function syncAppearanceProbeQuality() {
  const quality = requestedProductQuality();
  appearanceProbeFrames.forEach((frame, viewport) => {
    const probe = probeDocument(frame);
    probe.body.dataset.liquidGlassOpticsQuality = quality;
    // Write what the engine would: the role and the optics state. The probe
    // generates no maps, so it leaves the optical filter unset and a Q3
    // fixture falls back to (and computes) its own surface filter.
    Object.values(productAppearanceRoles)
      .filter((role) => role.viewport === viewport)
      .forEach((role) => {
        const fixture = probe.querySelector<HTMLElement>(role.selector);
        if (!fixture) {
          throw new Error(`The control gallery has no fixture for ${role.label}: ${role.selector}`);
        }
        if (!role.opticalRole) {
          return;
        }
        fixture.dataset.liquidGlassRole = role.opticalRole;
        fixture.dataset.liquidGlassOptics = quality === "q2" || quality === "q3" ? "ready" : "fallback";
      });
  });
  return quality;
}

function countShadowLayers(value: string): number {
  if (!value || value === "none") {
    return 0;
  }
  let depth = 0;
  let count = 1;
  for (const character of value) {
    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth = Math.max(0, depth - 1);
    } else if (character === "," && depth === 0) {
      count += 1;
    }
  }
  return count;
}

type ProductAppearance = ReturnType<typeof readProductAppearance>;

function readProductAppearance(roleName: string) {
  const role = productAppearanceRoles[roleName];
  const frame = role && appearanceProbeFrames.get(role.viewport);
  const fixture = frame?.contentDocument?.querySelector(role.selector);
  if (!role || !frame || !fixture) {
    throw new Error(`Unknown Product appearance role: ${roleName}`);
  }
  const computed = probeWindow(frame).getComputedStyle(fixture);
  const bounds = fixture.getBoundingClientRect();
  const appearance = {
    role: roleName,
    label: role.label,
    width: bounds.width,
    height: bounds.height,
    radius: Number.parseFloat(computed.borderTopLeftRadius),
    paddingInline: computed.paddingLeft,
    fontFamily: computed.fontFamily,
    fontSize: computed.fontSize,
    fontWeight: computed.fontWeight,
    letterSpacing: computed.letterSpacing,
    backgroundColor: computed.backgroundColor,
    tintAlpha: colorAlpha(computed.backgroundColor),
    // The computed filter, so overrides such as the desktop navigation's
    // important none are included.
    surfaceFilter: parseSurfaceFilter(computed.backdropFilter),
    borderColor: computed.borderTopColor,
    borderWidth: computed.borderTopWidth,
    borderStyle: computed.borderTopStyle,
    boxShadow: computed.boxShadow,
    shadowLayers: countShadowLayers(computed.boxShadow),
    color: computed.color,
  };
  if (!appearance.backgroundColor || appearance.backgroundColor === "rgba(0, 0, 0, 0)") {
    throw new Error(`Product ${role.label} did not resolve a surface tint.`);
  }
  return appearance;
}

function productAppearanceSelected() {
  return elements.appearanceRoleSelect.value !== "neutral";
}

function updateAppearanceStatus() {
  if (!productAppearanceSelected()) {
    elements.appearanceStatus.textContent = "Neutral Lab · 使用 Lab 自己的中性 tint、边框、阴影与文字色。";
    return;
  }
  if (!currentProductAppearance) {
    elements.appearanceStatus.textContent = `Product ${requestedProductQuality().toUpperCase()} · 正在读取正式计算样式…`;
    return;
  }
  const appearance = currentProductAppearance;
  const tint = tintOverride === null
    ? appearance.backgroundColor
    : `${appearance.backgroundColor} → 不透明度 ${tintOverride.toFixed(2)}`;
  const describeFilter = (blur: number, saturation: number) => (blur === 0 && saturation === 1 ? "none" : `blur(${blur}px) saturate(${saturation})`);
  const productFilter = describeFilter(appearance.surfaceFilter.blur, appearance.surfaceFilter.saturation);
  const labFilter = describeFilter(readNumber("surfaceBlur"), readNumber("surfaceSaturation"));
  const filter = productFilter === labFilter ? productFilter : `${productFilter} → ${labFilter}`;
  elements.appearanceStatus.textContent = `Product ${requestedProductQuality().toUpperCase()} · ${appearance.label} · tint ${tint} · filter ${filter} · border ${appearance.borderWidth} ${appearance.borderColor} · shadow ${appearance.shadowLayers} 层`;
}

async function refreshProductAppearance() {
  if (!productAppearanceSelected()) {
    currentProductAppearance = null;
    updateSurfaceAppearance();
    updateAppearanceStatus();
    return;
  }
  currentProductAppearance = null;
  updateAppearanceStatus();
  updateSurfaceAppearance();
  try {
    await ensureAppearanceProbes();
    if (!productAppearanceSelected()) {
      return;
    }
    syncAppearanceProbeTheme();
    syncAppearanceProbeQuality();
    syncAppearanceProbeLight();
    currentProductAppearance = readProductAppearance(elements.appearanceRoleSelect.value);
    if (pendingAppearanceLink === elements.appearanceRoleSelect.value) {
      pendingAppearanceLink = null;
      applyRoleGeometry(productAppearanceRoles[currentProductAppearance.role], currentProductAppearance);
      setSurfaceFilter(currentProductAppearance.surfaceFilter);
    }
    updateSurfaceAppearance();
    updateAppearanceStatus();
  } catch (error) {
    console.warn("Product appearance probe is unavailable; using Neutral Lab.", error);
    elements.appearanceRoleSelect.value = "neutral";
    currentProductAppearance = null;
    updateAppearanceControls();
    elements.appearanceStatus.textContent = `Product appearance unavailable（${error instanceof Error ? error.message : String(error)}）· 已恢复 Neutral Lab。`;
  }
}

// A product appearance moves the Lab to match the product: the quality level
// becomes the one the product ships for it (Q2 for engine surfaces, Q1 for
// CSS-only ones, which have no baked highlight), engine roles load their
// preset unless the parameters are Custom, and the geometry and surface
// filter take the product's once the fixture has been read.
function applyAppearanceLinks(roleName: string): void {
  const role = productAppearanceRoles[roleName];
  productQuality.value = role.opticalRole ? "q2" : "q1";
  activateRequestedProductQuality();
  scheduleRefresh();
  if (role.opticalRole && elements.presetSelect.value !== "custom") {
    elements.presetSelect.value = role.opticalRole;
    applyPreset(role.opticalRole);
  }
  setGeometryLocked(role.size === "fixture");
  pendingAppearanceLink = roleName;
}

// Size fixtures lock the geometry to the product's; other surfaces only start
// from a typical size.
function setGeometryLocked(locked: boolean): void {
  geometryLocked = locked;
  Object.values(geometrySpecs).forEach((spec) => {
    spec.input.disabled = locked;
  });
  elements.geometryLockNote.hidden = !locked;
  updateShapeControls();
}

function applyRoleGeometry(role: AppearanceRole, appearance: ProductAppearance): void {
  const fixture = role.size === "fixture";
  const size = role.size === "fixture" ? appearance : role.size;
  const stageHeight = Number.parseFloat(getComputedStyle(elements.stage).minHeight);
  const even = (value: number) => Math.max(24, Math.round(value / 2) * 2);
  setGeometryValue("width", even(Math.min(size.width, Number(geometrySpecs.width.input.max), elements.stage.clientWidth - 40)));
  setGeometryValue("height", even(Math.min(size.height, Number(geometrySpecs.height.input.max), stageHeight - 40)));
  syncGeometryBounds();
  setGeometryValue("radius", Math.min(Math.round(appearance.radius), Number(geometrySpecs.radius.input.max)));
  syncGeometryBounds();
  if (fixture) {
    elements.cornerExponentInput.value = "2";
  }
  updateShapeControls();
  scheduleRefresh();
}

function updateAppearanceControls() {
  const product = productAppearanceSelected();
  tintOverride = null;
  if (product && neutralTint === null) {
    neutralTint = readNumber("tint");
  }
  if (!product && neutralTint !== null) {
    setRangeValue("tint", neutralTint);
    formatRange("tint");
    neutralTint = null;
  }
  if (product && neutralSurfaceFilter === null) {
    neutralSurfaceFilter = { blur: readNumber("surfaceBlur"), saturation: readNumber("surfaceSaturation") };
  }
  if (!product && neutralSurfaceFilter !== null) {
    setSurfaceFilter(neutralSurfaceFilter);
    neutralSurfaceFilter = null;
  }
  if (product) {
    applyAppearanceLinks(elements.appearanceRoleSelect.value);
    refreshProductAppearance();
  } else {
    pendingAppearanceLink = null;
    setGeometryLocked(false);
    currentProductAppearance = null;
    updateSurfaceAppearance();
    updateAppearanceStatus();
  }
}

function updateSurfaceAppearance() {
  const requestedWidth = readGeometryNumber("width");
  const availableWidth = Math.max(120, elements.stage.clientWidth - 40);
  const width = Math.min(requestedWidth, availableWidth);
  const height = readGeometryNumber("height");
  const radius = readGeometryNumber("radius");
  const actualOuterShape = selectedOuterShape();
  const tint = readNumber("tint");
  const light = elements.root.dataset.theme === "light";
  elements.surface.style.width = `${width}px`;
  elements.surface.style.height = `${height}px`;
  elements.surface.style.borderRadius = `${radius}px`;
  elements.surface.dataset.textTier = !elements.textToggle.checked || width < 56
    ? "none"
    : width >= 240 && height >= 140
    ? "panel"
    : width >= 200
    ? "bar"
    : "button";
  elements.surface.style.setProperty(
    "--lab-panel-padding",
    `${Math.round(Math.min(44, Math.max(18, Math.min(width, height) * 0.16)))}px`,
  );
  elements.surface.style.setProperty(
    "corner-shape",
    actualOuterShape === "superellipse"
      ? `superellipse(${Math.log2(cornerExponent()).toFixed(6)})`
      : "round",
  );
  elements.surface.dataset.outerShape = actualOuterShape;
  elements.surface.style.removeProperty("border-width");
  elements.surface.style.removeProperty("border-style");
  elements.surface.style.removeProperty("border-color");
  elements.surface.style.removeProperty("box-shadow");
  elements.surface.style.removeProperty("color");
  elements.surface.style.removeProperty("--lab-surface-border");
  ["--lab-line-padding", "--lab-line-font-family", "--lab-line-font-size", "--lab-line-font-weight", "--lab-line-letter-spacing"]
    .forEach((name) => elements.surface.style.removeProperty(name));
  const productMaterial = productAppearanceSelected()
    ? currentProductAppearance
    : null;
  if (productMaterial) {
    setRangeValue("tint", (tintOverride ?? productMaterial.tintAlpha).toFixed(2));
    formatRange("tint");
    elements.surface.style.backgroundColor = tintOverride === null
      ? productMaterial.backgroundColor
      : `rgb(from ${productMaterial.backgroundColor} r g b / ${tintOverride})`;
    elements.surface.style.borderWidth = productMaterial.borderWidth;
    elements.surface.style.borderStyle = productMaterial.borderStyle;
    elements.surface.style.borderColor = productMaterial.borderColor;
    elements.surface.style.boxShadow = productMaterial.boxShadow;
    elements.surface.style.color = productMaterial.color;
    elements.surface.style.setProperty("--lab-surface-border", productMaterial.borderColor);
    // Single-line tiers take the fixture's type, so a compact control reads
    // as the product button; a padless fixture (the toolbar leaf) keeps the
    // Lab inset.
    if (Number.parseFloat(productMaterial.paddingInline) > 0) {
      elements.surface.style.setProperty("--lab-line-padding", productMaterial.paddingInline);
    }
    elements.surface.style.setProperty("--lab-line-font-family", productMaterial.fontFamily);
    elements.surface.style.setProperty("--lab-line-font-size", productMaterial.fontSize);
    elements.surface.style.setProperty("--lab-line-font-weight", productMaterial.fontWeight);
    elements.surface.style.setProperty("--lab-line-letter-spacing", productMaterial.letterSpacing);
  } else {
    elements.surface.style.backgroundColor = light
      ? `rgba(235, 247, 249, ${tint})`
      : `rgba(12, 26, 32, ${tint})`;
  }
  const surfaceBlur = readNumber("surfaceBlur");
  const surfaceSaturation = readNumber("surfaceSaturation");
  elements.surface.style.setProperty(
    "--lab-surface-filter",
    surfaceBlur === 0 && surfaceSaturation === 1 ? "none" : `blur(${surfaceBlur}px) saturate(${surfaceSaturation})`,
  );
  window.requestAnimationFrame(clampSurfacePosition);
}

function updateProductLayerState() {
  productLayerInputs.forEach((input) => {
    const layer = input.dataset.productLayer!; // selected by the attribute
    elements.surface.dataset[`product${layer[0].toUpperCase()}${layer.slice(1)}`] = input.checked ? "on" : "off";
  });
}

// The copied surface mirrors the live one attribute by attribute: size, paint,
// drag transform and the engine's optics state and resources all live there.
function syncLoupeSurface(loupeSurface: HTMLElement): void {
  for (const { name, value } of elements.surface.attributes) {
    if (name !== "id" && loupeSurface.getAttribute(name) !== value) {
      loupeSurface.setAttribute(name, value);
    }
  }
  for (const { name } of [...loupeSurface.attributes]) {
    if (!elements.surface.hasAttribute(name)) {
      loupeSurface.removeAttribute(name);
    }
  }
}

function renderLoupe() {
  loupeFrame = 0;
  if (!elements.loupeToggle.checked) {
    return;
  }
  if (loupeBackdropDirty || !loupeSurface) {
    loupeBackdropDirty = false;
    // The stage's markup has a backdrop, and a clone is the same kind of element as its original.
    const backdrop = elements.stage.querySelector(".lab-backdrop")!.cloneNode(true) as Element;
    backdrop.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
    loupeSurface = elements.surface.cloneNode(true) as HTMLElement;
    loupeSurface.removeAttribute("id");
    elements.loupeContent.replaceChildren(backdrop, loupeSurface);
  }
  syncLoupeSurface(loupeSurface);
  // The loupe is on, and updateLoupeToggle() placed it before scheduling this frame.
  const point = loupePoint!;
  const radius = elements.loupe.offsetWidth / 2;
  const zoom = Number(elements.loupeZoomSelect.value);
  elements.loupeContent.style.width = `${elements.stage.clientWidth}px`;
  elements.loupeContent.style.height = `${elements.stage.clientHeight}px`;
  elements.loupe.style.transform = `translate(${point.x - radius}px, ${point.y - radius}px)`;
  elements.loupeContent.style.transform = `translate(${radius - point.x * zoom}px, ${radius - point.y * zoom}px) scale(${zoom})`;
}

function scheduleLoupe(rebuildBackdrop = false) {
  if (rebuildBackdrop) {
    loupeBackdropDirty = true;
  }
  if (!loupeFrame && elements.loupeToggle.checked) {
    loupeFrame = window.requestAnimationFrame(renderLoupe);
  }
}

// The loupe starts over the surface's upper-left corner, where the default
// light falls, so it shows the rim and the highlight.
function defaultLoupePoint(): Point {
  const stage = elements.stage.getBoundingClientRect();
  const surface = elements.surface.getBoundingClientRect();
  return {
    x: surface.left - stage.left + Math.min(24, surface.width / 4),
    y: surface.top - stage.top + Math.min(24, surface.height / 4),
  };
}

function updateLoupeToggle() {
  const on = elements.loupeToggle.checked;
  elements.loupe.hidden = !on;
  elements.loupeZoomSelect.disabled = !on;
  elements.loupeHint.hidden = !on;
  elements.stage.dataset.loupe = on ? "on" : "off";
  if (on) {
    loupePoint = loupePoint || defaultLoupePoint();
    scheduleLoupe(true);
  } else {
    elements.loupeContent.replaceChildren();
    loupeSurface = null;
  }
}

function moveLoupeTo(event: PointerEvent): void {
  const stage = elements.stage.getBoundingClientRect();
  loupePoint = {
    x: Math.max(0, Math.min(stage.width, event.clientX - stage.left)),
    y: Math.max(0, Math.min(stage.height, event.clientY - stage.top)),
  };
  scheduleLoupe();
}

function handleStagePointerDown(event: PointerEvent): void {
  // Pointer events target nodes.
  if (!elements.loupeToggle.checked || event.button !== 0 || elements.surface.contains(event.target as Node | null)) {
    return;
  }
  loupeDragPointer = event.pointerId;
  moveLoupeTo(event);
  event.preventDefault();
  elements.stage.setPointerCapture(event.pointerId);
}

function handleStagePointerMove(event: PointerEvent): void {
  if (event.pointerId === loupeDragPointer) {
    moveLoupeTo(event);
  }
}

function finishLoupeDrag(event: PointerEvent): void {
  if (event.pointerId !== loupeDragPointer) {
    return;
  }
  if (elements.stage.hasPointerCapture(event.pointerId)) {
    elements.stage.releasePointerCapture(event.pointerId);
  }
  loupeDragPointer = null;
}

function surfaceDragLimits() {
  return {
    x: Math.max(0, (elements.stage.clientWidth - elements.surface.offsetWidth) / 2),
    y: Math.max(0, (elements.stage.clientHeight - elements.surface.offsetHeight) / 2),
  };
}

function setSurfacePosition(x: number, y: number): void {
  const limits = surfaceDragLimits();
  dragPosition = {
    x: Math.max(-limits.x, Math.min(limits.x, x)),
    y: Math.max(-limits.y, Math.min(limits.y, y)),
  };
  elements.surface.style.transform = `translate3d(${dragPosition.x}px, ${dragPosition.y}px, 0)`;
}

function clampSurfacePosition() {
  setSurfacePosition(dragPosition.x, dragPosition.y);
}

function flushSurfaceDrag() {
  dragFrame = 0;
  if (!pendingDragPosition) {
    return;
  }
  setSurfacePosition(pendingDragPosition.x, pendingDragPosition.y);
  pendingDragPosition = null;
}

function handleSurfacePointerDown(event: PointerEvent): void {
  if (event.button !== 0) {
    return;
  }
  dragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    surfaceX: dragPosition.x,
    surfaceY: dragPosition.y,
  };
  elements.surface.classList.add("is-dragging");
  elements.surface.setPointerCapture(event.pointerId);
  event.preventDefault();
}

function handleSurfacePointerMove(event: PointerEvent): void {
  if (!dragState || event.pointerId !== dragState.pointerId) {
    return;
  }
  pendingDragPosition = {
    x: dragState.surfaceX + event.clientX - dragState.startX,
    y: dragState.surfaceY + event.clientY - dragState.startY,
  };
  if (!dragFrame) {
    dragFrame = window.requestAnimationFrame(flushSurfaceDrag);
  }
}

function finishSurfaceDrag(event: PointerEvent): void {
  if (!dragState || event.pointerId !== dragState.pointerId) {
    return;
  }
  if (elements.surface.hasPointerCapture(event.pointerId)) {
    elements.surface.releasePointerCapture(event.pointerId);
  }
  clearSurfaceDrag();
}

function clearSurfaceDrag() {
  dragState = null;
  elements.surface.classList.remove("is-dragging");
}

function registerSurface() {
  updateSurfaceAppearance();
  opticalEngine.unregister(elements.surface);
  opticalEngine.register(elements.surface, PRODUCT_LAB_ROLE, {
    bezel: readNumber("bezel"),
    thickness: readNumber("thickness"),
    ior: readNumber("ior"),
    maxDisplacement: readNumber("maxDisplacement"),
    specularStrength: readNumber("specularStrength"),
    maximumMapDimension: Number(elements.mapLimitSelect.value),
    opticalBlur: readNumber("opticalBlur"),
    saturation: readNumber("saturation"),
    chromaticDispersion: elements.dispersionInput.checked,
    outerShape: selectedOuterShape(),
    cornerExponent: cornerExponent(),
  }, { forceRefresh: true });
}

function assistedOpticsSuppressed() {
  return reducedTransparencyQuery.matches || forcedColorsQuery.matches;
}

function clearMapPreviews() {
  previewGeneration += 1;
  [elements.displacementCanvas, elements.normalCanvas].forEach((canvas) => {
    canvas.width = 1;
    canvas.height = 1;
    canvas.getContext("2d")?.clearRect(0, 0, 1, 1);
  });
}

function drawMap(canvas: HTMLCanvasElement, bytes: Uint8ClampedArray, width: number, height: number): void {
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: true })!; // as for the tint probe
  const image = context.createImageData(width, height);
  image.data.set(bytes);
  context.putImageData(image, 0, 0);
}

type LabConfig = ReturnType<typeof currentConfig>;

function renderMapPreviews(config: LabConfig): void {
  const generation = previewGeneration + 1;
  previewGeneration = generation;
  window.setTimeout(() => {
    if (generation !== previewGeneration) {
      return;
    }
    const previewDimensions = geometry.mapDimensions(config.width, config.height, 1, 220);
    const maps = geometry.generateSurfaceMaps({
      ...config,
      mapWidth: previewDimensions.width,
      mapHeight: previewDimensions.height,
    });
    if (generation !== previewGeneration) {
      return;
    }
    drawMap(elements.displacementCanvas, maps.displacement!, maps.width, maps.height); // built by default
    drawMap(elements.normalCanvas, maps.specular, maps.width, maps.height);
  }, 0);
}

function updateReadout(config: LabConfig = currentConfig()): void {
  const stats = opticalEngine.stats();
  const surfaceState = elements.surface.dataset.liquidGlassOptics || "unregistered";
  const suppressed = assistedOpticsSuppressed();
  elements.qualityValue.textContent = stats.quality.toUpperCase();
  elements.surfaceStateValue.textContent = suppressed ? "solid fallback" : surfaceState;
  elements.sizeValue.textContent = `${config.width.toFixed(0)} × ${config.height.toFixed(0)}`;
  elements.bezelValue.textContent = `${config.effectiveBezel.toFixed(1)}px / guard ${config.bezelGuard.toFixed(1)}`;
  elements.mapValue.textContent = suppressed || (stats.quality !== "q2" && stats.quality !== "q3")
    ? "disabled"
    : `${config.mapWidth} × ${config.mapHeight}`;
  elements.cacheValue.textContent = `${stats.cache.entries} · ${(stats.cache.bytes / 1048576).toFixed(2)} MiB`;
  elements.liveStatus.textContent = suppressed
    ? "Q0 · transparency disabled"
    : stats.quality === "q1"
    ? "Q1 · tint without highlight"
    : config.rimEligible
    ? `${surfaceState} · ${PRODUCT_LAB_ROLE}`
    : "Q1 fallback · safe bezel 不足";
}

function refresh() {
  window.clearTimeout(refreshTimer);
  registerSurface();
  const config = currentConfig();
  if (assistedOpticsSuppressed() || opticalEngine.stats().quality !== "q3") {
    clearMapPreviews();
  } else {
    renderMapPreviews(config);
  }
  updateReadout(config);
  window.setTimeout(() => updateReadout(currentConfig()), 180);
}

function scheduleRefresh() {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(refresh, 90);
}

function updateLight() {
  const radians = readNumber("lightAngle") * Math.PI / 180;
  opticalEngine.setLightVector(
    Math.cos(radians),
    Math.sin(radians),
    readNumber("lightStrength"),
  );
  // Re-read the product fixture in place; a full refresh would flash the
  // neutral look on every slider step.
  if (currentProductAppearance) {
    syncAppearanceProbeLight();
    currentProductAppearance = readProductAppearance(elements.appearanceRoleSelect.value);
    updateSurfaceAppearance();
    updateAppearanceStatus();
  }
  updateReadout();
}

function updateProductQuality() {
  activateRequestedProductQuality();
  if (productAppearanceSelected()) {
    refreshProductAppearance();
  }
  refresh();
}

elements.presetSelect.addEventListener("change", () => {
  if (elements.presetSelect.value !== "custom") {
    applyPreset(elements.presetSelect.value);
  }
});
document.querySelectorAll("[data-geometry-control]").forEach((control) => {
  control.addEventListener("input", () => {
    syncGeometryBounds();
    scheduleRefresh();
  });
  control.addEventListener("change", scheduleRefresh);
});
document.querySelectorAll("[data-shape-control]").forEach((control) => {
  control.addEventListener("input", () => {
    updateShapeControls();
    scheduleRefresh();
  });
  control.addEventListener("change", () => {
    updateShapeControls();
    scheduleRefresh();
  });
});
document.querySelectorAll("[data-optic-control]").forEach((control) => {
  control.addEventListener("input", () => {
    elements.presetSelect.value = "custom";
    updateAllOutputs();
    scheduleRefresh();
  });
  control.addEventListener("change", scheduleRefresh);
});
elements.textToggle.addEventListener("change", updateSurfaceAppearance);
elements.loupeToggle.addEventListener("change", updateLoupeToggle);
elements.loupeZoomSelect.addEventListener("change", () => scheduleLoupe());
elements.stage.addEventListener("pointerdown", handleStagePointerDown);
elements.stage.addEventListener("pointermove", handleStagePointerMove);
elements.stage.addEventListener("pointerup", finishLoupeDrag);
elements.stage.addEventListener("pointercancel", finishLoupeDrag);
productLayerInputs.forEach((input) => {
  input.addEventListener("change", () => updateProductLayerState());
});
elements.appearanceRoleSelect.addEventListener("change", updateAppearanceControls);
// The segmented radio group: the checked option's data-value is its value, and choosing another
// option dispatches change on the group.
function setUpSegmented(group: HTMLElement): { value: string } {
  const options = [...group.querySelectorAll<HTMLElement>("[data-value]")];
  // One option is always checked: the markup starts with one and choosing keeps one.
  const checked = () => options.find((option) => option.getAttribute("aria-checked") === "true")!;
  const choose = (option: HTMLElement | undefined) => {
    options.forEach((item) => {
      item.setAttribute("aria-checked", String(item === option));
      item.tabIndex = item === option ? 0 : -1;
    });
  };
  const pick = (option: HTMLElement) => {
    if (option === checked()) return;
    choose(option);
    group.dispatchEvent(new Event("change"));
  };
  group.addEventListener("click", (event) => {
    // Clicks in the group start at its own elements.
    const option = (event.target as HTMLElement).closest<HTMLElement>("[data-value]");
    if (option) pick(option);
  });
  const steps: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
  group.addEventListener("keydown", (event) => {
    const step = steps[event.key];
    if (step === undefined && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const index = options.indexOf(checked());
    const next = event.key === "Home" ? 0
      : event.key === "End" ? options.length - 1
        : (index + step + options.length) % options.length;
    pick(options[next]);
    options[next].focus();
  });
  return {
    get value() {
      return checked().dataset.value!; // selected by the attribute
    },
    set value(value) {
      choose(options.find((option) => option.dataset.value === value));
    },
  };
}
const productQuality = setUpSegmented(elements.productQualityControl);
elements.productQualityControl.addEventListener("change", updateProductQuality);
rangeSpecs.tint.input.addEventListener("input", () => {
  formatRange("tint");
  if (productAppearanceSelected()) {
    tintOverride = readNumber("tint");
    updateAppearanceStatus();
  }
  updateSurfaceAppearance();
});
(["surfaceBlur", "surfaceSaturation"] as const).forEach((name) => {
  rangeSpecs[name].input.addEventListener("input", () => {
    formatRange(name);
    updateSurfaceAppearance();
    updateAppearanceStatus();
  });
});
rangeSpecs.lightAngle.input.addEventListener("input", () => {
  formatRange("lightAngle");
  updateLight();
});
rangeSpecs.lightStrength.input.addEventListener("input", () => {
  formatRange("lightStrength");
  updateLight();
});
function applyScene() {
  const scene = elements.sceneSelect.value;
  const photoUrl = photoScenes[scene];
  elements.stage.dataset.scene = scene;
  elements.photo.hidden = !photoUrl;
  elements.photo.style.backgroundImage = photoUrl ? `url("${photoUrl}")` : "";
}

elements.sceneSelect.addEventListener("change", applyScene);
elements.themeButton.addEventListener("click", () => {
  const nextTheme = elements.root.dataset.theme === "dark" ? "light" : "dark";
  elements.root.dataset.theme = nextTheme;
  elements.themeButton.setAttribute("aria-pressed", String(nextTheme === "dark"));
  elements.themeButton.textContent = nextTheme === "dark" ? "切换浅色场景" : "切换暗色场景";
  const presetName = elements.presetSelect.value;
  if (isPresetName(presetName)) {
    setNeutralTint(presetTint(presets[presetName], nextTheme));
  }
  if (productAppearanceSelected()) {
    refreshProductAppearance();
  } else {
    updateSurfaceAppearance();
  }
});
elements.surface.addEventListener("pointerdown", handleSurfacePointerDown);
elements.surface.addEventListener("pointermove", handleSurfacePointerMove);
elements.surface.addEventListener("pointerup", finishSurfaceDrag);
elements.surface.addEventListener("pointercancel", finishSurfaceDrag);
elements.surface.addEventListener("lostpointercapture", clearSurfaceDrag);
window.addEventListener("mouseup", clearSurfaceDrag);
window.addEventListener("blur", clearSurfaceDrag);
[reducedTransparencyQuery, forcedColorsQuery].forEach((query) => {
  query.addEventListener("change", () => {
    updateProductQuality();
  });
});

new MutationObserver(() => updateReadout()).observe(elements.surface, {
  attributes: true,
  attributeFilter: ["data-liquid-glass-optics"],
});
new ResizeObserver(() => {
  scheduleRefresh();
  scheduleLoupe();
}).observe(elements.stage);
new MutationObserver(() => scheduleLoupe()).observe(elements.surface, { attributes: true });
new MutationObserver(() => scheduleLoupe(true)).observe(elements.photo, { attributes: true });

syncGeometryBounds();
updateShapeControls();
applyPreset("continuous");
updateProductLayerState();
updateAppearanceControls();
applyScene();
activateRequestedProductQuality();
updateLight();
refresh();
window.addEventListener("beforeunload", () => {
  opticalEngine.destroy();
  destroyAppearanceProbes();
}, { once: true });
