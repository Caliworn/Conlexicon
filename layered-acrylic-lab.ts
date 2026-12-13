// The Layered Acrylic Lab (layered-acrylic-lab.html), which compares the WinUI acrylic filter of
// lib/layered-acrylic.ts with its fallbacks. Served by the local server only.

type Theme = "light" | "dark";
type Size = "small" | "large";
type Engine = "winui" | "css" | "solid";
type Pair = [number, number];
type SettingKey = "luma" | "tint" | "opacity" | "blur" | "grain" | "brightness" | "saturation" | "color";
type Environment = "scene" | "theme" | "scrim";

// One panel's material. A WinUI recipe sets luma and tint; a CSS one sets opacity, brightness and
// saturation. paint() shows only the sliders of the recipe's engine.
interface Material {
  engine: Engine;
  color: string;
  matte: string;
  blur: number;
  grain: number;
  grainPeak: number;
  grainImage: string;
  luma?: number;
  tint?: number;
  opacity?: number;
  brightness?: number;
  saturation?: number;
}

interface Choice {
  preset: string;
  basis: string;
  drafts: Partial<Record<Theme, Partial<Record<Size, Material>>>>;
}

interface Setting {
  label: HTMLLabelElement;
  input: HTMLInputElement;
  output: HTMLOutputElement;
  unit: string | undefined;
}

interface Side {
  index: number;
  select: HTMLSelectElement;
  scene: HTMLElement;
  area: HTMLElement;
  effective: HTMLElement;
  samples: Partial<Record<Size, Sample>>;
}

interface Sample {
  size: Size;
  side: Side;
  filter: ConlexiconAcrylicFilter;
  surface: HTMLElement;
  handle: HTMLButtonElement;
  settings: Map<SettingKey, Setting>;
  space: Pair;
}

interface Drag {
  id: number;
  sample: Sample;
  start: Pair;
  latest: Pair;
  position: Pair;
  frame: number;
}

// A node the page's markup provides; a missing or different node is a broken page.
function requiredElement<T extends Element>(parent: ParentNode, selector: string, type: { new (): T; prototype: T }): T {
  const node = parent.querySelector(selector);
  if (!(node instanceof type)) throw new Error(`${selector} is not a ${type.name}`);
  return node;
}

const root = requiredElement(document, "#acrylicLab", HTMLElement);
const acrylic = window.ConlexiconAcrylic;
const sizes: readonly Size[] = ["small", "large"];
const sharedInputs = [...root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-environment]")];
// The markup's data-environment values.
const environment = (input: HTMLElement) => input.dataset.environment as Environment;
const scrimValue = requiredElement(root, "[data-scrim-value]", HTMLOutputElement);
const forced = matchMedia("(forced-colors: active)");
const reduced = matchMedia("(prefers-reduced-transparency: reduce)");
const blurSupported = CSS.supports("backdrop-filter", "blur(1px)") || CSS.supports("-webkit-backdrop-filter", "blur(1px)");
const svgSupported = acrylic.supportsWinuiBackdrop();
const state: { theme: Theme; scene: string; scrim: number; sides: Choice[]; positions: Record<Size, Pair>; front: Size } = {
  theme: "light", scene: requiredElement(root, '[data-environment="scene"]', HTMLSelectElement).value, scrim: 0,
  sides: ["product", "fallback"].map(preset => ({ preset, basis: preset, drafts: {} })),
  positions: { small: [0.18, 0.08], large: [0.82, 0.94] },
  front: "large",
};
// [label, slider minimum, maximum, unit]; the color takes a picker, not a slider.
const labels: Readonly<Record<SettingKey, readonly [label: string, min?: number, max?: number, unit?: string]>> = {
  luma: ["亮度混合", 0, 100, "%"], tint: ["染色", 0, 100, "%"],
  opacity: ["底色不透明度", 0, 100, "%"], blur: ["模糊", 0, 60, "px"],
  grain: ["细噪点", 0, 20, "/255"], brightness: ["背景亮度", 50, 150, "%"],
  saturation: ["背景饱和度", 0, 200, "%"], color: ["底色"],
};
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const winuiBase: Record<Theme, Partial<Material>> = {
  light: { color: "#f3f3f3", matte: "#eeeeee", luma: 90, tint: 0 },
  dark: { color: "#202020", matte: "#1c1c1c", luma: 96, tint: 50 },
};
type Palette = ReturnType<typeof readPalette>;
let palette: Palette;
function readPalette() {
  const computed = getComputedStyle(document.body);
  const token = (name: string) => computed.getPropertyValue(name).trim();
  const hex = (name: string) => "#" + token(name).split(/\s+/)
    .map(channel => Number(channel).toString(16).padStart(2, "0")).join("");
  const solid = token("--material-panel-background");
  const grain = Number(token("--layered-acrylic-grain-peak"));
  const base = {
    engine: "css", matte: solid, opacity: parseFloat(token("--layered-acrylic-opacity")),
    grain, grainPeak: grain, grainImage: token("--layered-acrylic-grain"),
    brightness: 100, saturation: 100,
  } as const;
  const winuiPeak = Number(token("--layered-winui-acrylic-grain-peak"));
  const small: Material = { ...base, color: hex("--layered-acrylic-color"), blur: parseFloat(token("--layered-acrylic-blur")) };
  const large: Material = { ...base, color: hex("--layered-overlay-color"), blur: parseFloat(token("--layered-overlay-blur")) };
  return {
    solid,
    small,
    large,
    winui: { grain: winuiPeak, grainPeak: winuiPeak, grainImage: token("--layered-winui-acrylic-grain") },
  };
}
function recipe(name: string, size: Size, theme: Theme): Material {
  const fallback = palette[size];
  if (name === "solid") return { ...fallback, engine: "solid", color: palette.large.color };
  if (name === "fallback" || (name === "product" && !svgSupported)) return fallback;
  return {
    ...acrylic.winuiDefault[theme],
    ...(name === "winui-base" ? winuiBase[theme] : {}),
    ...palette.winui,
    engine: "winui",
  };
}
function model(index: number, size: Size): Material {
  const choice = state.sides[index], theme = state.theme;
  if (choice.preset === "custom") return choice.drafts[theme]?.[size] || recipe(choice.basis, size, theme);
  return recipe(choice.preset, size, theme);
}
let extraGrain: string | undefined;
function noiseTile() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!; // a new canvas always has a 2D context
  const grain = ctx.createImageData(256, 256);
  let seed = 20261110;
  for (let i = 0; i < grain.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    grain.data.fill(seed >>> 24, i, i + 3);
    grain.data[i + 3] = 255;
  }
  ctx.putImageData(grain, 0, 0);
  return 'url("' + canvas.toDataURL("image/png") + '")';
}
function addSetting(side: Side, sample: Sample, key: SettingKey, target: HTMLElement) {
  const [labelText, min, max, unit] = labels[key];
  const label = document.createElement("label");
  if (key === "color") label.className = "color-setting";
  const description = document.createElement("span");
  description.className = "setting-label";
  const text = document.createElement("span");
  text.textContent = labelText;
  const output = document.createElement("output");
  description.append(text, output);
  const input = document.createElement("input");
  input.type = unit ? "range" : "color";
  input.id = "cx-acrylic-setting-" + side.index + "-" + sample.size + "-" + key;
  input.setAttribute("aria-label", labelText);
  if (unit) {
    input.min = String(min);
    input.max = String(max);
  }
  output.htmlFor = input.id;
  input.addEventListener("input", () => {
    const chosen = state.sides[side.index];
    const theme = state.theme;
    const material = model(side.index, sample.size);
    if (chosen.preset !== "custom") {
      chosen.basis = chosen.preset;
      chosen.drafts[theme] = {};
    }
    (chosen.drafts[theme] ||= {})[sample.size] = { ...material, [key]: unit ? Number(input.value) : input.value };
    chosen.preset = "custom";
    paintSide(side);
  });
  label.append(description, input);
  target.append(label);
  sample.settings.set(key, { label, input, output, unit });
}
const panes = requiredElement(root, ".panes", HTMLElement);
const paneTemplate = requiredElement(root, ".pane-template", HTMLTemplateElement);
const sides: Side[] = state.sides.map((_, index) => {
  // The template holds one pane section, and a clone is the same kind of element.
  const node = paneTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
  node.dataset.side = String(index);
  const select = requiredElement(node, "[data-recipe]", HTMLSelectElement);
  const label = ["左侧配方", "右侧配方"][index];
  requiredElement(node, "[data-recipe-label]", HTMLElement).textContent = label;
  const side: Side = {
    index, select, scene: requiredElement(node, ".scene", HTMLElement), area: requiredElement(node, ".movement-area", HTMLElement),
    effective: requiredElement(node, "[data-effective]", HTMLElement), samples: {},
  };
  for (const size of sizes) {
    const filter = acrylic.createWinuiFilter("lab-acrylic-" + index + "-" + size);
    requiredElement(root, "defs", SVGDefsElement).append(filter.filter);
    const surface = requiredElement(node, '.sample[data-size="' + size + '"]', HTMLElement);
    const handle = requiredElement(surface, ".handle", HTMLButtonElement);
    handle.setAttribute("aria-label", ["左侧", "右侧"][index] + (size === "small" ? "小面板" : "大面板") + "，用方向键移动");
    const sample: Sample = { size, side, filter, surface, handle, settings: new Map(), space: [0, 0] };
    side.samples[size] = sample;
    const settings = requiredElement(node, '.parameters[data-size="' + size + '"] .settings', HTMLElement);
    // The record's own keys.
    for (const key of Object.keys(labels) as SettingKey[]) addSetting(side, sample, key, settings);
  }
  select.addEventListener("change", () => {
    const data = state.sides[index];
    if (select.value === "custom" && !data.drafts[state.theme] && data.preset !== "custom") data.basis = data.preset;
    data.preset = select.value;
    paintSide(side);
  });
  panes.append(node);
  return side;
});
// Every side has both samples once the loop above has run.
function sampleOf(side: Side, size: Size): Sample {
  return side.samples[size]!;
}
function paintSide(side: Side) {
  side.select.value = state.sides[side.index].preset;
  const summaries = sizes.map(size => paint(sampleOf(side, size)));
  const displayLabel = summaries[0] === summaries[1] ? summaries[0] : "大小面板独立配方";
  if (side.effective.textContent !== displayLabel) side.effective.textContent = displayLabel;
}
function paint(sample: Sample) {
  const { size, side, filter, surface } = sample;
  const settings = model(side.index, size);
  const activeEngine = forced.matches || reduced.matches || !blurSupported ? "solid"
    : settings.engine === "winui" && !svgSupported ? "css" : settings.engine;
  const shown = activeEngine === "css" && settings.engine === "winui"
    ? recipe("fallback", size, state.theme) : settings;
  const displayLabel = activeEngine === "winui" ? "SVG 亮度混合"
    : activeEngine === "css" ? (settings.engine === "winui" ? "CSS 模糊回退" : "CSS 背景模糊")
    : settings.engine === "solid" ? "实色" : "实色回退";
  const style = surface.style;
  const solid = side.select.value === "product" ? palette.solid
    : settings.engine === "solid" ? settings.color : settings.matte;
  style.setProperty("--sample-solid", solid);
  if (activeEngine === "winui") {
    // The WinUI engine paints only a WinUI recipe, which sets luma and tint (recipe).
    filter.setMaterial(shown as ConlexiconAcrylicMaterial);
    style.setProperty("--sample-fill", "transparent");
    style.setProperty("--sample-filter", 'url("#' + filter.filter.id + '")');
  } else if (activeEngine === "css") {
    const channels = [1, 3, 5].map(index => parseInt(shown.color.slice(index, index + 2), 16)).join(" ");
    style.setProperty("--sample-fill", "rgb(" + channels + " / " + shown.opacity + "%)");
    style.setProperty("--sample-filter", "blur(" + shown.blur + "px) brightness(" + shown.brightness + "%) saturate(" + shown.saturation + "%)");
  } else {
    style.setProperty("--sample-fill", solid);
    style.setProperty("--sample-filter", "none");
  }
  const useAsset = shown.grain <= shown.grainPeak;
  style.setProperty("--grain-tile", activeEngine === "solid" ? "none"
    : useAsset ? shown.grainImage : (extraGrain ||= noiseTile()));
  style.setProperty("--grain-opacity", String(activeEngine === "solid" ? 0
    : useAsset ? shown.grain / shown.grainPeak : shown.grain / 255));
  const keys: readonly SettingKey[] = {
    winui: ["luma", "tint", "blur", "grain", "color"] as const,
    css: ["opacity", "blur", "grain", "color", "brightness", "saturation"] as const,
    solid: ["color"] as const,
  }[settings.engine];
  for (const [key, { label, input, output, unit }] of sample.settings) {
    label.hidden = !keys.includes(key);
    if (label.hidden) continue;
    input.disabled = activeEngine !== settings.engine;
    input.value = String(settings[key]);
    output.value = `${settings[key]}${unit || ""}`;
    if (unit) input.setAttribute("aria-valuetext", output.value);
  }
  return displayLabel;
}
const pairs: Record<Size, Sample[]> = {
  small: sides.map(side => sampleOf(side, "small")),
  large: sides.map(side => sampleOf(side, "large")),
};
const pixels = (sample: Sample): Pair => [
  state.positions[sample.size][0] * sample.space[0],
  state.positions[sample.size][1] * sample.space[1],
];
function placePair(size: Size) {
  for (const sample of pairs[size]) {
    const [x, y] = pixels(sample);
    sample.surface.style.transform = "translate3d(" + x + "px," + y + "px,0)";
  }
}
function movePair(sample: Sample, point: Pair) {
  const position = state.positions[sample.size];
  for (const axis of [0, 1]) {
    const range = sample.space[axis];
    if (range) position[axis] = clamp(point[axis] / range, 0, 1);
  }
  placePair(sample.size);
}
let sceneHeight = 0;
function measureScenes() {
  const stackedHeight = Math.max(...sides.map(side =>
    sampleOf(side, "small").surface.offsetHeight + sampleOf(side, "large").surface.offsetHeight));
  // Allow for the stage insets and leave a gap between the parked panels.
  const requiredHeight = stackedHeight + 98;
  if (sceneHeight !== requiredHeight) {
    sceneHeight = requiredHeight;
    root.style.setProperty("--scene-height", sceneHeight + "px");
  }
  for (const size of sizes) {
    for (const sample of pairs[size]) {
      const { area } = sample.side;
      sample.space = [
        Math.max(0, area.clientWidth - sample.surface.offsetWidth),
        Math.max(0, area.clientHeight - sample.surface.offsetHeight),
      ];
    }
    placePair(size);
  }
}
function bringForward(size: Size) {
  state.front = size;
  for (const side of sides) side.scene.dataset.front = size;
}
let drag: Drag | undefined;
function drawDrag(current: Drag) {
  current.frame = 0;
  const { sample, position, start, latest } = current;
  movePair(sample, [position[0] + latest[0] - start[0], position[1] + latest[1] - start[1]]);
}
function endDrag(event?: PointerEvent) {
  if (!drag || (event && drag.id !== event.pointerId)) return;
  if (event?.type === "pointerup") drag.latest = [event.clientX, event.clientY];
  if (drag.frame) cancelAnimationFrame(drag.frame);
  drawDrag(drag);
  const { id, sample } = drag;
  drag = undefined;
  sample.surface.classList.remove("is-dragging");
  if (sample.surface.hasPointerCapture(id)) sample.surface.releasePointerCapture(id);
}
const directions: Partial<Record<string, Pair>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const observer = new ResizeObserver(measureScenes);
for (const side of sides) observer.observe(side.area);
for (const sample of Object.values(pairs).flat()) {
  observer.observe(sample.surface);
  sample.surface.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag) return;
    // Pointer events on the panel start at its own elements.
    const control = (event.target as Element).closest("button, input, textarea, select, a, label, [contenteditable], [data-sample-control]");
    if (control && control !== sample.handle) return;
    const start: Pair = [event.clientX, event.clientY];
    drag = { id: event.pointerId, sample, start, latest: start, position: pixels(sample), frame: 0 };
    bringForward(sample.size);
    sample.surface.classList.add("is-dragging");
    sample.surface.setPointerCapture(event.pointerId);
    if (control === sample.handle) sample.handle.focus({ preventScroll: true });
    event.preventDefault();
  });
  sample.surface.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const current = drag;
    current.latest = [event.clientX, event.clientY];
    if (!current.frame) current.frame = requestAnimationFrame(() => drawDrag(current));
  });
  sample.surface.addEventListener("pointerup", endDrag);
  sample.surface.addEventListener("pointercancel", endDrag);
  sample.surface.addEventListener("lostpointercapture", endDrag);
  sample.handle.addEventListener("keydown", event => {
    const delta = directions[event.key];
    if (!delta) return;
    event.preventDefault();
    bringForward(sample.size);
    const step = event.shiftKey ? 25 : 10;
    const [x, y] = pixels(sample);
    movePair(sample, [x + delta[0] * step, y + delta[1] * step]);
  });
}
window.addEventListener("blur", () => endDrag());
function render() {
  document.body.classList.toggle("dark-theme", state.theme === "dark");
  palette = readPalette();
  root.dataset.theme = state.theme;
  root.dataset.scene = state.scene;
  if (state.scene !== "swatches") root.style.setProperty("--scene-image", 'url("' + state.scene + '")');
  root.style.setProperty("--scrim", String(state.scrim / 100));
  scrimValue.value = state.scrim + "%";
  for (const input of sharedInputs) input.value = String(state[environment(input)]);
  for (const side of sides) paintSide(side);
  bringForward(state.front);
  measureScenes();
}
for (const input of sharedInputs) {
  const name = environment(input);
  if (name === "scrim") {
    input.addEventListener("input", () => {
      state.scrim = Number(input.value);
      root.style.setProperty("--scrim", String(state.scrim / 100));
      scrimValue.value = state.scrim + "%";
    });
  } else {
    input.addEventListener("change", () => {
      // The theme select's options are light and dark.
      if (name === "theme") state.theme = input.value as Theme;
      else state.scene = input.value;
      render();
    });
  }
}
[forced, reduced].forEach(media => media.addEventListener("change", render));
render();
