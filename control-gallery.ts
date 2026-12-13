// The control gallery (control-gallery.html): every control state in every skin and theme, painted
// with the production stylesheets. Served by the local server only, like the Lab.
import { createEngine } from "./lib/liquid-glass-engine.mts";

type Skin = "classic" | "layered-glass" | "liquid-glass";
type Theme = "light" | "dark";
// Attributes a specimen takes for its state.
type Attributes = Readonly<Record<string, string>>;
// [state id, column label, attributes applied to the specimen]
type SpecimenState = readonly [string, string, Attributes];

interface Recipe {
  id?: string;
  label?: string;
  tone: string;
  emphasis?: string;
  className: string;
  text: string;
  selection?: boolean;
  disclosure?: boolean;
}

interface Row {
  id: string;
  label: string;
  groupLabel?: string;
  states: readonly (SpecimenState | null)[];
  build: () => HTMLElement;
}

interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface Finding {
  level: "fail" | "warn";
  combo: string;
  where: string;
  check: string;
  detail: string;
}

const SKINS: readonly Skin[] = ["classic", "layered-glass", "liquid-glass"];
const SKIN_LABELS: Readonly<Record<Skin, string>> = { classic: "经典", "layered-glass": "层叠玻璃", "liquid-glass": "液态玻璃" };
const THEME_LABELS: Readonly<Record<Theme, string>> = { light: "浅色", dark: "暗色" };
const CONTEXT_LABELS: Readonly<Partial<Record<string, string>>> = { page: "页面底", shell: "内容外壳", glass: "玻璃工具栏", search: "列表搜索框", nav: "导航" };
const FORCED_STATES: readonly (readonly [RegExp, string])[] = [
  [/:hover\b/g, "[data-cg-hover]"],
  [/:active\b/g, "[data-cg-active]"],
  [/:focus-visible\b/g, "[data-cg-focus]"],
  // Text fields show focus on any :focus; keyboard focus implies both.
  [/:focus(?![-\w])/g, "[data-cg-focus]"],
];

const RECIPES: readonly (Recipe & { id: string; label: string })[] = [
  { id: "neutral", label: "neutral", tone: "neutral", className: "secondary-button", text: "取消" },
  { id: "accent-outline", label: "accent / outline", tone: "accent", emphasis: "outline", className: "secondary-button", text: "添加释义" },
  { id: "accent-tinted", label: "accent / tinted", tone: "accent", emphasis: "tinted", className: "secondary-button", text: "已建来源" },
  { id: "accent-solid", label: "accent / solid", tone: "accent", emphasis: "solid", className: "primary-button", text: "保存" },
  { id: "danger-outline", label: "danger / outline", tone: "danger", emphasis: "outline", className: "secondary-button", text: "解除关联" },
  { id: "danger-tinted", label: "danger / tinted", tone: "danger", emphasis: "tinted", className: "danger-button", text: "删除" },
  { id: "danger-solid", label: "danger / solid", tone: "danger", emphasis: "solid", className: "danger-button", text: "确认删除" },
];

const ACTION_STATES: readonly SpecimenState[] = [
  ["default", "默认", {}],
  ["hover", "悬浮", { "data-cg-hover": "" }],
  ["pressed", "按下", { "data-cg-hover": "", "data-cg-active": "" }],
  ["focus", "焦点", { "data-cg-focus": "" }],
  ["disabled", "禁用", { disabled: "" }],
  ["live", "实时", {}],
];

// Persistent-state rows follow the action columns (default, hover, pressed,
// focus, disabled, live); null leaves a column empty. The off/on and
// closed/open rows share one specimen group, so checks compare across them,
// and only the first row carries the live specimen, which toggles itself.
const persistentStates = (prefix: string, label: string, state: Attributes, live: boolean): (SpecimenState | null)[] => [
  [prefix, label, state],
  [`${prefix}-hover`, `${label}悬浮`, { ...state, "data-cg-hover": "" }],
  [`${prefix}-pressed`, `${label}按下`, { ...state, "data-cg-hover": "", "data-cg-active": "" }],
  [`${prefix}-focus`, `${label}焦点`, { ...state, "data-cg-focus": "" }],
  [`${prefix}-disabled`, `${label}禁用`, { ...state, disabled: "" }],
  live ? ["live", "实时（点击切换）", state] : null,
];

const ROWS: readonly Row[] = [
  ...RECIPES.map((recipe) => ({
    id: recipe.id,
    label: recipe.label,
    states: ACTION_STATES,
    build: () => controlButton(recipe),
  })),
  ...([["off", "未选中", "false", true], ["on", "选中", "true", false]] as const).map(([prefix, label, value, live]) => ({
    id: "selection",
    groupLabel: "neutral 选中／未选中",
    label: `neutral ${label}`,
    states: persistentStates(prefix, label, { "aria-pressed": value }, live),
    build: () => controlButton({ tone: "neutral", className: "secondary-button", text: "词根模式", selection: true }),
  })),
  ...([["closed", "收起", "false", true], ["open", "展开", "true", false]] as const).map(([prefix, label, value, live]) => ({
    id: "disclosure",
    groupLabel: "neutral 展开／收起",
    label: `neutral ${label}`,
    states: persistentStates(prefix, label, { "aria-expanded": value }, live),
    build: disclosureButton,
  })),
  // A native check box: `checked` sets its initial state, and the live one
  // toggles itself.
  ...([["off", "关", {}, true], ["on", "开", { checked: "" }, false]] as const).map(([prefix, label, state, live]) => ({
    id: "switch",
    groupLabel: "开关 开／关",
    label: `开关 ${label}`,
    states: persistentStates(prefix, label, state, live),
    build: () => switchInput("示例开关"),
  })),
];

const FIELD_STATES: readonly SpecimenState[] = [
  ["default", "默认", {}],
  ["focus", "聚焦", { "data-cg-focus": "" }],
  ["disabled", "禁用", { disabled: "" }],
  ["live", "实时", {}],
];

const field = <K extends keyof HTMLElementTagNameMap>(tagName: K, setup: (element: HTMLElementTagNameMap[K]) => void) => () => {
  const element = document.createElement(tagName);
  setup(element);
  return element;
};

const FIELD_ROWS: readonly Row[] = [
  {
    id: "field-text",
    label: "单行输入",
    states: FIELD_STATES,
    build: field("input", (input) => { input.type = "text"; input.value = "示例文字"; }),
  },
  {
    id: "field-select",
    label: "下拉选择",
    states: FIELD_STATES,
    build: field("select", (select) => { select.innerHTML = "<option>选项一</option><option>选项二</option>"; }),
  },
  {
    id: "field-textarea",
    label: "多行输入",
    states: FIELD_STATES,
    build: field("textarea", (textarea) => { textarea.value = "示例文字"; textarea.rows = 2; }),
  },
];

// Pairs whose difference must be visible. [row ids or "*action", from, to, label]
const STATE_PAIRS: readonly (readonly [string, string, string, string])[] = [
  ["action", "default", "hover", "悬浮相对默认"],
  ["action", "hover", "pressed", "按下相对悬浮"],
  ["action", "default", "disabled", "禁用相对默认"],
  ["selection", "off", "on", "选中相对未选中"],
  ["selection", "off-hover", "on-hover", "选中悬浮相对未选中悬浮"],
  ["selection", "off-hover", "off-pressed", "未选中按下相对悬浮"],
  ["selection", "on", "on-hover", "选中悬浮相对选中"],
  ["selection", "on-hover", "on-pressed", "选中按下相对悬浮"],
  ["selection", "off-disabled", "on-disabled", "选中禁用相对未选中禁用"],
  ["disclosure", "closed", "open", "展开相对收起"],
  ["disclosure", "closed-hover", "closed-pressed", "收起按下相对悬浮"],
  ["disclosure", "open", "open-hover", "展开悬浮相对展开"],
  ["disclosure", "open-hover", "open-pressed", "展开按下相对悬浮"],
  ["switch", "off", "off-hover", "关悬浮相对关"],
  ["switch", "off-hover", "off-pressed", "关按下相对悬浮"],
  ["switch", "off", "on", "开相对关"],
  ["switch", "off-hover", "on-hover", "开悬浮相对关悬浮"],
  ["switch", "on", "on-hover", "开悬浮相对开"],
  ["switch", "on-hover", "on-pressed", "开按下相对悬浮"],
  ["switch", "off-disabled", "on-disabled", "开禁用相对关禁用"],
];

// A node the page's markup provides; a missing or different node is a broken page.
function requiredElement<T extends Element>(selector: string, type: { new (): T; prototype: T }): T {
  const node = document.querySelector(selector);
  if (!(node instanceof type)) throw new Error(`${selector} is not a ${type.name}`);
  return node;
}

// The theme is a two-way switch, so it is a segmented radio group. It keeps
// the interface of the select it replaced (a value property and a change
// event on user choice), which the Lab probe and the mobile view drive.
type ThemeSwitch = HTMLElement & { value: string };

function setUpThemeSwitch(group: HTMLElement): ThemeSwitch {
  const options = [...group.querySelectorAll<HTMLElement>("[data-theme-value]")];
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
    const option = (event.target as HTMLElement).closest<HTMLElement>("[data-theme-value]");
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
  // defineProperty adds the value property the type names.
  return Object.defineProperty(group, "value", {
    get: () => checked().dataset.themeValue,
    set: (value: string) => choose(options.find((option) => option.dataset.themeValue === value)),
  }) as ThemeSwitch;
}

const elements = {
  skin: requiredElement("#cgSkin", HTMLSelectElement),
  theme: setUpThemeSwitch(requiredElement("#cgTheme", HTMLElement)),
  backdrop: requiredElement("#cgBackdrop", HTMLSelectElement),
  run: requiredElement("#cgRunCheck", HTMLButtonElement),
  status: requiredElement("#cgStatus", HTMLElement),
  report: requiredElement("#cgReport", HTMLElement),
  glassSection: requiredElement("#cgGlassSection", HTMLElement),
  specials: requiredElement("#cgSpecials", HTMLElement),
  error: requiredElement("#cgError", HTMLElement),
};

// Probe mode: Liquid Glass Lab loads this page as its isolated appearance probe
// and writes optical states itself, so the page runs no engine and no motion.
const viewParams = new URLSearchParams(location.search);
const probe = viewParams.has("probe");
// Mobile view: the 480px embedded viewport of the top-level page.
const mobileView = viewParams.has("mobile");
if (mobileView) document.body.classList.add("cg-mobile-view");
if (probe) {
  const still = document.createElement("style");
  still.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
  document.head.append(still);
}
const engine = probe ? null : createEngine({
  workerUrl: "lib/liquid-glass-map-worker.mts",
  // Matches the application budget; the glass toolbar here is a large surface.
  maxBytes: 32 * 1024 * 1024,
  refraction: false,
});

function setAttributes<T extends Element>(element: T, attributes: Attributes): T {
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
  return element;
}

function controlButton({ tone, emphasis, className, text, selection = false, disclosure = false }: Recipe): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.dataset.controlTone = tone;
  if (emphasis) button.dataset.controlEmphasis = emphasis;
  if (selection) button.dataset.controlSelection = "";
  if (disclosure) button.dataset.controlDisclosure = "";
  button.textContent = text;
  return button;
}

function switchInput(name: string): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "checkbox";
  input.className = "switch";
  input.setAttribute("role", "switch");
  input.setAttribute("aria-label", name);
  return input;
}

// The product's content disclosure (morphology tables, root folding), as app.js
// writes it: the chevron turns with aria-expanded.
function disclosureButton(): HTMLButtonElement {
  const button = controlButton({ tone: "neutral", className: "content-disclosure-button", text: "", disclosure: true });
  button.setAttribute("aria-label", "展开内容");
  button.innerHTML = '<svg class="content-disclosure-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>';
  return button;
}

function specimenCell(row: Row, [stateId, stateLabel, attributes]: SpecimenState, context: string): HTMLElement {
  const cell = document.createElement("div");
  cell.className = "cg-cell";
  const label = document.createElement("span");
  label.className = "cg-cell-state";
  label.textContent = stateLabel;
  const specimen = setAttributes(row.build(), attributes);
  specimen.dataset.cgSpecimen = `${context}/${row.id}/${stateId}`;
  if (stateId === "live" || stateId.startsWith("live-")) specimen.dataset.cgLive = "";
  const metric = document.createElement("span");
  metric.className = "cg-metric";
  cell.append(label, specimen, metric);
  return cell;
}

function buildMatrix(container: HTMLElement, context: string, rows: readonly Row[]): void {
  const columns = Math.max(...rows.map((row) => row.states.length));
  container.style.setProperty("--cg-columns", String(columns));
  rows.forEach((row) => {
    const label = document.createElement("div");
    label.className = "cg-row-label";
    label.textContent = row.label;
    container.append(label);
    row.states.forEach((state) => container.append(state ? specimenCell(row, state, context) : document.createElement("div")));
    for (let index = row.states.length; index < columns; index += 1) {
      container.append(document.createElement("div"));
    }
  });
}

// Switch labels as a product page would write them; all live.
function buildSwitchLabels(container: HTMLElement): void {
  ([
    ["行内", "switch-label", "释义标签", {}],
    ["行内 · 英文", "switch-label", "Definition tags", { checked: "" }],
    ["行内 · 长文字", "switch-label", "在词条列表中点击标签时启用筛选，并在筛选菜单中显示原始标签", {}],
    ["行内 · aria-disabled（开）", "switch-label", "释义标签（清空所有释义标签后才能关闭）", { checked: "", "aria-disabled": "true" }],
    ["行内 · disabled（关）", "switch-label", "释义标签", { disabled: "" }],
    ["设置行 · 长文字", "toggle-row", "Show the raw tag instead of its display replacement in the entry list", {}],
  ] satisfies [string, string, string, Attributes][]).forEach(([caption, className, text, attributes]) => {
    const label = document.createElement("label");
    label.className = className;
    const span = document.createElement("span");
    span.textContent = text;
    const input = setAttributes(switchInput(text), attributes);
    input.removeAttribute("aria-label");
    input.dataset.cgLive = "";
    if (className === "toggle-row") label.append(span, input);
    else label.append(input, span);
    container.append(figure(caption, label));
  });
}

// Navigation destinations as index.html writes them, one per state.
function buildNav(list: HTMLElement): void {
  const icon = '<span class="tool-icon" aria-hidden="true"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"></path><path d="M14 2v6h6M8 13h8M8 17h6"></path></svg></span>';
  ([
    ["default", "默认", {}],
    ["hover", "悬浮", { "data-cg-hover": "" }],
    ["current", "当前", { class: "tool-button active", "aria-current": "page" }],
    ["focus", "焦点", { "data-cg-focus": "" }],
    ["current-focus", "当前 + 焦点", { class: "tool-button active", "aria-current": "page", "data-cg-focus": "" }],
    ["live", "实时（可悬浮、Tab）", {}],
  ] satisfies SpecimenState[]).forEach(([id, label, attributes]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tool-button";
    setAttributes(button, attributes);
    button.dataset.cgSpecimen = `nav/tool/${id}`;
    if (id === "live") button.dataset.cgLive = "";
    button.innerHTML = `${icon}<span class="tool-label"></span>`;
    button.querySelector(".tool-label")!.textContent = label; // written just above
    list.append(button);
  });
}

// The list toolbar search control as index.html writes it; skins style it
// inside .entry-list-toolbar.
function buildSearchFields(container: HTMLElement): void {
  FIELD_STATES.forEach(([stateId, stateLabel, attributes]) => {
    const cell = document.createElement("div");
    cell.className = "cg-search-cell";
    const label = document.createElement("span");
    label.className = "cg-cell-state";
    label.textContent = stateLabel;
    const toolbar = document.createElement("div");
    toolbar.className = "entry-list-toolbar";
    toolbar.innerHTML = `
      <div class="entry-search-control">
        <div class="entry-mail-search-surface" aria-hidden="true"></div>
        <svg class="nav-icon entry-mail-search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="m16 16 4 4"></path></svg>
        <input type="search" placeholder="搜索词形、释义、标签" value="lemma">
      </div>`;
    const input = setAttributes(toolbar.querySelector("input")!, attributes); // written just above
    input.dataset.cgSpecimen = `search/mail-search/${stateId}`;
    if (stateId === "live") input.dataset.cgLive = "";
    const metric = document.createElement("span");
    metric.className = "cg-metric";
    cell.append(label, toolbar, metric);
    container.append(cell);
  });
}

// Size fixtures for the Lab: every recipe with the same text, so their bounds
// differ only where the recipe itself changes the geometry.
function buildCompactFixtures(container: HTMLElement): void {
  RECIPES.forEach((recipe) => {
    const button = controlButton({ ...recipe, text: "示例文字" });
    button.dataset.cgRole = `compact-${recipe.id}`;
    button.dataset.cgNaturalSize = "";
    container.append(button);
  });
}

// Special cases mirror the markup app.js and entry-sort-control.mts generate.
function buildSpecials(container: HTMLElement): void {
  const cardStates: SpecimenState[] = [
    ["default", "默认", {}],
    ["hover", "悬浮", { "data-cg-hover": "" }],
    ["active", "当前", { class: "entry-card active", "aria-current": "true" }],
    ["active-hover", "当前 + 悬浮", { class: "entry-card active", "aria-current": "true", "data-cg-hover": "" }],
    ["focus", "焦点", { "data-cg-focus": "" }],
    ["active-focus", "当前 + 焦点", { class: "entry-card active", "aria-current": "true", "data-cg-focus": "" }],
    ["live", "实时（点击切换当前）", {}],
  ];
  const cards = document.createElement("div");
  cards.className = "entry-list cg-cards";
  cardStates.forEach(([id, label, attributes]) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "entry-card compact-entry-card";
    setAttributes(card, attributes);
    if (attributes.class) card.className = `${attributes.class} compact-entry-card`;
    card.dataset.cgSpecimen = `special/entry-card/${id}`;
    if (id === "live") card.dataset.cgLive = "";
    card.innerHTML = `
      <div class="entry-card-header"><strong>lemma</strong><small>${label}</small></div>
      <div class="entry-card-footer"><div class="chip-row"><span class="chip" data-entry-tag-index="0">标签</span></div></div>`;
    cards.append(card);
  });
  container.append(figure("词条卡片", cards));

  const sortMenu = document.createElement("div");
  sortMenu.className = "entry-search-config-menu entry-sort-menu cg-static";
  sortMenu.setAttribute("role", "menu");
  ([["default", "默认", "false", {}], ["hover", "悬浮", "false", { "data-cg-hover": "" }],
    ["checked", "已选", "true", {}], ["checked-hover", "已选 + 悬浮", "true", { "data-cg-hover": "" }],
    ["focus", "焦点", "false", { "data-cg-focus": "" }], ["checked-focus", "已选 + 焦点", "true", { "data-cg-focus": "" }],
    ["live", "实时（点击切换）", "false", {}]] satisfies [string, string, string, Attributes][])
    .forEach(([id, label, checked, attributes]) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "entry-sort-option";
      option.setAttribute("role", "menuitemradio");
      option.setAttribute("aria-checked", checked);
      setAttributes(option, attributes);
      option.dataset.cgSpecimen = `special/sort-option/${id}`;
      if (id === "live") option.dataset.cgLive = "";
      option.innerHTML = '<span class="entry-sort-check" aria-hidden="true"></span><span class="entry-sort-option-label"></span>';
      option.querySelector(".entry-sort-option-label")!.textContent = label; // written just above
      sortMenu.append(option);
    });
  container.append(figure("排序菜单项", sortMenu));

  const contextMenu = document.createElement("div");
  contextMenu.className = "entry-context-menu cg-static";
  contextMenu.setAttribute("role", "menu");
  ([["default", "默认", "", {}], ["hover", "悬浮", "", { "data-cg-hover": "" }],
    ["danger", "删除", "danger", {}], ["danger-hover", "删除 + 悬浮", "danger", { "data-cg-hover": "" }],
    ["focus", "焦点", "", { "data-cg-focus": "" }], ["danger-focus", "删除 + 焦点", "danger", { "data-cg-focus": "" }],
    ["live", "实时", "", {}], ["danger-live", "实时删除", "danger", {}]] satisfies [string, string, string, Attributes][])
    .forEach(([id, label, className, attributes]) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = className;
      item.setAttribute("role", "menuitem");
      setAttributes(item, attributes);
      item.dataset.cgSpecimen = `special/context-item/${id}`;
      if (id.endsWith("live")) item.dataset.cgLive = "";
      item.textContent = label;
      contextMenu.append(item);
    });
  container.append(figure("右键菜单项", contextMenu));

  const skinMenu = document.createElement("div");
  skinMenu.className = "skin-picker-menu cg-static";
  skinMenu.setAttribute("role", "menu");
  ([["default", "默认", "false", {}], ["hover", "悬浮", "false", { "data-cg-hover": "" }],
    ["checked", "已选", "true", {}], ["focus", "焦点", "false", { "data-cg-focus": "" }],
    ["checked-focus", "已选 + 焦点", "true", { "data-cg-focus": "" }], ["live", "实时（点击切换）", "false", {}]] satisfies [string, string, string, Attributes][])
    .forEach(([id, label, checked, attributes]) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "skin-picker-option";
      option.setAttribute("role", "menuitemradio");
      option.setAttribute("aria-checked", checked);
      setAttributes(option, attributes);
      option.dataset.cgSpecimen = `special/skin-option/${id}`;
      if (id === "live") option.dataset.cgLive = "";
      option.innerHTML = `
        <span class="skin-picker-preview skin-picker-preview-classic" aria-hidden="true"></span>
        <span class="skin-picker-option-label"></span>
        <svg class="skin-picker-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"></path></svg>`;
      option.querySelector(".skin-picker-option-label")!.textContent = label; // written just above
      skinMenu.append(option);
    });
  container.append(figure("皮肤菜单项", skinMenu));

  const detail = document.createElement("article");
  detail.className = "entry-display";
  detail.dataset.surface = "content-shell";
  const tags = document.createElement("div");
  tags.className = "chip-row";
  ([["part-badge", "default", "默认", {}], ["part-badge", "hover", "悬浮", { "data-cg-hover": "" }], ["part-badge", "live", "实时", {}],
    ["outline-chip", "default", "默认", {}], ["outline-chip", "hover", "悬浮", { "data-cg-hover": "" }], ["outline-chip", "live", "实时", {}]] satisfies [string, string, string, Attributes][])
    .forEach(([className, id, label, attributes], index) => {
      const tag = document.createElement("span");
      tag.className = className;
      tag.dataset.entryTagIndex = String(index);
      setAttributes(tag, attributes);
      tag.dataset.cgSpecimen = `special/detail-${className}/${id}`;
      if (id === "live") tag.dataset.cgLive = "";
      tag.textContent = `${className === "part-badge" ? "词性" : "标签"} · ${label}`;
      tags.append(tag);
    });
  detail.append(tags);
  // Clickable tags are spans without tabindex or role: keyboard focus cannot
  // reach them in the product, so a forced focus cell would show a ring that
  // never occurs. The caption says so instead.
  container.append(figure("详情标签（不可键盘聚焦，无焦点格）", detail));
}

function figure(caption: string, content: HTMLElement): HTMLElement {
  const element = document.createElement("figure");
  const label = document.createElement("figcaption");
  label.textContent = caption;
  element.append(label, content);
  return element;
}

// Clone every production rule that depends on a forced pseudo-class, right after
// the original so the cascade order is unchanged.
function cloneForcedStateRules() {
  let cloned = 0;
  const walk = (group: CSSStyleSheet | CSSGroupingRule) => {
    const rules = group.cssRules;
    for (let index = rules.length - 1; index >= 0; index -= 1) {
      const rule = rules[index];
      if (!(rule instanceof CSSStyleRule)) {
        if (rule instanceof CSSGroupingRule) walk(rule);
        continue;
      }
      const selector = rule.selectorText;
      if (!FORCED_STATES.some(([pattern]) => pattern.test(selector))) continue;
      FORCED_STATES.forEach(([pattern]) => { pattern.lastIndex = 0; });
      const forced = FORCED_STATES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), selector);
      group.insertRule(`${forced} { ${rule.style.cssText} }`, index + 1);
      cloned += 1;
    }
  };
  document.querySelectorAll<HTMLLinkElement>("link[data-product-style]").forEach((link) => {
    if (!link.sheet) throw new Error(`Production stylesheet did not load: ${link.getAttribute("href")}`);
    walk(link.sheet);
  });
  return cloned;
}

// Color math. Computed colors arrive as rgb()/rgba() or, for color-mix(), color(srgb …).
const colorProbe = document.createElement("span");
colorProbe.style.display = "none";

function parseColor(value: string): Color {
  const text = value.trim();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  let match = text.match(/^rgba?\(([^)]+)\)$/);
  if (match) {
    const [r, g, b, a = "1"] = match[1].split(/[\s,/]+/).filter(Boolean);
    return { r: Number(r), g: Number(g), b: Number(b), a: Number(a) };
  }
  match = text.match(/^color\(srgb\s+([^)]+)\)$/);
  if (match) {
    const [r, g, b, a = "1"] = match[1].split(/[\s/]+/).filter(Boolean);
    return { r: Number(r) * 255, g: Number(g) * 255, b: Number(b) * 255, a: Number(a) };
  }
  throw new Error(`Unsupported computed color: ${value}`);
}

function resolveColor(expression: string): Color {
  colorProbe.style.backgroundColor = "";
  colorProbe.style.backgroundColor = expression;
  if (!colorProbe.style.backgroundColor) throw new Error(`Not a color expression: ${expression}`);
  return parseColor(getComputedStyle(colorProbe).backgroundColor);
}

function over(top: Color, bottom: Color): Color {
  const alpha = top.a + bottom.a * (1 - top.a);
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const channel = (name: "r" | "g" | "b") => (top[name] * top.a + bottom[name] * bottom.a * (1 - top.a)) / alpha;
  return { r: channel("r"), g: channel("g"), b: channel("b"), a: alpha };
}

function luminance({ r, g, b }: Color): number {
  const linear = (value: number) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(first: Color, second: Color): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

// CIE76 ΔE in Lab (D65): catches hue changes that luminance contrast misses,
// such as accent ink turning muted gray at a similar lightness.
function toLab({ r, g, b }: Color): [number, number, number] {
  const linear = (value: number) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const xyz = [
    (0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047,
    0.2126 * lr + 0.7152 * lg + 0.0722 * lb,
    (0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883,
  ].map((value) => (value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116));
  return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
}

function deltaE(first: Color, second: Color): number {
  const [a, b] = [toLab(first), toLab(second)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// A surface's own paint: what is actually painted, so a skin rule that bypasses
// the recipe still shows. A transparent surface may instead carry the tint the
// Liquid Glass optical layer paints.
function surfaceColor(element: Element): Color {
  const computed = getComputedStyle(element);
  const background = parseColor(computed.backgroundColor);
  if (background.a > 0) return background;
  const tint = computed.getPropertyValue("--liquid-glass-surface-tint").trim();
  return tint ? resolveColor(tint) : background;
}

function containerSurface(element: Element): Element {
  // The Mail search control paints through a decorative surface leaf.
  const leaf = element.querySelector?.(":scope > .entry-mail-search-surface");
  return leaf && getComputedStyle(leaf).display !== "none" ? leaf : element;
}

// Composite every ancestor's paint from the skin canvas upward.
function backdropFor(element: Element): Color {
  const canvas = resolveColor(getComputedStyle(document.body).getPropertyValue("--ui-canvas-bg").trim());
  const chain: Element[] = [];
  for (let node = element.parentElement; node; node = node.parentElement) chain.push(node);
  return chain.reverse().reduce((color, node) => {
    const paint = surfaceColor(containerSurface(node));
    return paint.a > 0 ? over(paint, color) : color;
  }, canvas);
}

type Reading = ReturnType<typeof readSpecimen>;

function readSpecimen(element: HTMLElement) {
  const computed = getComputedStyle(element);
  const backdrop = backdropFor(element);
  const background = over(surfaceColor(element), backdrop);
  const borderWidth = parseFloat(computed.borderTopWidth);
  const border = borderWidth > 0 ? over(parseColor(computed.borderTopColor), backdrop) : background;
  const color = over(parseColor(computed.color), background);
  const outlineVisible = computed.outlineStyle !== "none" && parseFloat(computed.outlineWidth) > 0;
  // Focus shows as an outline ring, except on text fields, which mark it with
  // their painted edge (--ui-field-focus) instead.
  let focusColor: Color | null = null;
  if (outlineVisible) {
    focusColor = parseColor(computed.outlineColor);
  } else if (element.matches("input, select, textarea")) {
    focusColor = parseColor(computed.borderTopColor);
  }
  return {
    background,
    border,
    color,
    shadow: computed.boxShadow,
    filter: computed.filter,
    transform: computed.transform,
    textContrast: contrast(color, background),
    // Icon-only controls are non-text graphics: WCAG 1.4.11 asks 3:1, not 4.5:1.
    // A switch's thumb is a state graphic, not text, so it also takes 3:1.
    inkThreshold: element.matches(".switch") ? 3
      : element.matches("input, select, textarea") || element.textContent.trim() ? 4.5 : 3,
    // A disclosure's state shows in its turning chevron, not in its own box.
    iconTransform: [...element.querySelectorAll("svg")].map((icon) => getComputedStyle(icon).transform).join(" "),
    focusContrast: focusColor ? contrast(over(focusColor, backdrop), backdrop) : null,
    // A switch's track edge marks the control against its surroundings (WCAG 1.4.11).
    edgeContrast: contrast(border, backdrop),
    disabled: element.matches(":disabled"),
  };
}

function difference(from: Reading, to: Reading): { level: "same" | "ok" | "faint"; detail: string } {
  const background = deltaE(from.background, to.background);
  const border = deltaE(from.border, to.border);
  const color = deltaE(from.color, to.color);
  const shadowChanged = from.shadow !== to.shadow;
  const filterChanged = from.filter !== to.filter;
  const transformChanged = from.transform !== to.transform;
  const iconChanged = from.iconTransform !== to.iconTransform;
  if (background < 0.5 && border < 0.5 && color < 0.5 && !shadowChanged && !filterChanged && !transformChanged && !iconChanged) {
    return { level: "same", detail: "完全相同" };
  }
  const detail = `ΔE 底 ${background.toFixed(1)} · 边 ${border.toFixed(1)} · 字 ${color.toFixed(1)}`
    + `${shadowChanged ? " · 阴影变" : ""}${filterChanged ? " · 滤镜变" : ""}${transformChanged ? " · 位移变" : ""}${iconChanged ? " · 图标转动" : ""}`;
  const visible = background >= 5 || border >= 15 || color >= 15 || shadowChanged || transformChanged || iconChanged;
  return { level: visible ? "ok" : "faint", detail };
}

function specimens() {
  // Live specimens follow the real pointer, so they would contaminate the check.
  return new Map([...document.querySelectorAll<HTMLElement>("[data-cg-specimen]:not([data-cg-live])")]
    .filter((element) => element.getClientRects().length)
    .map((element) => [element.dataset.cgSpecimen!, element])); // selected by the attribute
}

function applyCombination(skin: string, theme: string): void {
  document.body.dataset.uiSkin = skin;
  document.body.classList.toggle("dark-theme", theme === "dark");
  elements.glassSection.hidden = skin !== "liquid-glass";
  engine?.setEnabled(skin === "liquid-glass");
}

function annotateMetrics(readings: Map<string, Reading>): void {
  document.querySelectorAll<HTMLElement>("[data-cg-specimen]").forEach((element) => {
    const metric = element.closest(".cg-cell, .cg-search-cell")?.querySelector<HTMLElement>(":scope > .cg-metric");
    if (!metric) return;
    const reading = readings.get(element.dataset.cgSpecimen!); // selected by the attribute
    if (!reading) {
      metric.textContent = element.hasAttribute("data-cg-live") ? "可操作" : "";
      metric.dataset.level = "info";
      return;
    }
    const focus = element.hasAttribute("data-cg-focus");
    const value = focus ? reading.focusContrast : reading.textContrast;
    const threshold = focus ? 3 : reading.inkThreshold;
    metric.textContent = value === null ? "无焦点环" : `${focus ? "环 " : ""}${value.toFixed(2)}`;
    metric.dataset.level = reading.disabled ? "info" : value === null || value < threshold ? "fail" : "ok";
    metric.title = focus
      ? "焦点环或聚焦边框与背后底色的对比度（≥ 3）"
      : element.matches(".switch") ? "滑块与轨道的对比度（≥ 3）；轨道边界与背后底色另需 ≥ 3，见自检"
        : reading.inkThreshold === 3 ? "图标与底色的对比度（≥ 3）" : "文字与底色的对比度（≥ 4.5）";
  });
}

function readAll(): Map<string, Reading> {
  const readings = new Map<string, Reading>();
  specimens().forEach((element, id) => readings.set(id, readSpecimen(element)));
  return readings;
}

// Disabled controls must ignore hover. Every disabled specimen gets a hovered
// twin in the same place, is read against it, and the twin is removed, so the
// page shows no extra column for a state that should look identical.
function disabledHoverChanges(): { id: string; detail: string }[] {
  return [...specimens()].filter(([id]) => id.endsWith("disabled")).flatMap(([id, element]) => {
    const twin = element.cloneNode(true) as HTMLElement; // a clone is the same kind of element
    twin.removeAttribute("data-cg-specimen");
    twin.setAttribute("data-cg-hover", "");
    element.after(twin);
    const result = difference(readSpecimen(element), readSpecimen(twin));
    twin.remove();
    return result.level === "same" ? [] : [{ id, detail: result.detail }];
  });
}

function evaluate(readings: Map<string, Reading>, skin: Skin, theme: Theme, hoverOnDisabled: { id: string; detail: string }[]): Finding[] {
  const findings: Finding[] = [];
  const combo = `${SKIN_LABELS[skin]} ${THEME_LABELS[theme]}`;
  const push = (level: Finding["level"], where: string, check: string, detail: string) => findings.push({ level, combo, where, check, detail });
  readings.forEach((reading, id) => {
    const [context, row, state] = id.split("/");
    const where = `${CONTEXT_LABELS[context] || "特例"} · ${row} · ${state}`;
    if (state === "focus" || state.endsWith("-focus")) {
      if (reading.focusContrast === null) {
        // Some components mark focus with fill instead of a ring (context menu
        // items); compare with the same state unfocused.
        const base = readings.get(`${context}/${row}/${state.replace(/-?focus$/, "") || "default"}`);
        const change = base && difference(base, reading);
        if (!change || change.level !== "ok") push("fail", where, "焦点", change ? `无焦点环，相对未聚焦：${change.detail}` : "未显示焦点环");
      } else if (reading.focusContrast < 3) {
        push("fail", where, "焦点环对比度", reading.focusContrast.toFixed(2));
      }
    } else if (!reading.disabled && reading.textContrast < reading.inkThreshold) {
      push("fail", where, row === "switch" ? "滑块对比度" : reading.inkThreshold === 3 ? "图标对比度" : "文字对比度", reading.textContrast.toFixed(2));
    }
    if (row === "switch" && !reading.disabled && !state.endsWith("focus") && reading.edgeContrast < 3) {
      push("fail", where, "轨道边界对比度", reading.edgeContrast.toFixed(2));
    }
  });
  const contexts = [...new Set([...readings.keys()].map((id) => id.split("/")[0]))];
  contexts.filter((context) => context !== "special").forEach((context) => {
    // One pass per specimen group: split rows (off/on, closed/open) share theirs.
    [...new Map(ROWS.map((row): [string, Row] => [row.id, { ...row, label: row.groupLabel || row.label }])).values()].forEach((row) => {
      const kind = RECIPES.some((recipe) => recipe.id === row.id) ? "action" : row.id;
      STATE_PAIRS.filter(([pairKind]) => pairKind === kind).forEach(([, from, to, label]) => {
        const first = readings.get(`${context}/${row.id}/${from}`);
        const second = readings.get(`${context}/${row.id}/${to}`);
        if (!first || !second) return;
        const result = difference(first, second);
        if (result.level !== "ok") {
          push(result.level === "same" ? "fail" : "warn", `${CONTEXT_LABELS[context]} · ${row.label}`, label, result.detail);
        }
      });
    });
  });
  const specialPairs = [
    ["entry-card", "default", "hover", "词条卡片悬浮相对默认"],
    ["entry-card", "hover", "active", "词条卡片悬浮相对当前"],
    ["entry-card", "active", "active-hover", "词条卡片当前 + 悬浮相对当前"],
    // Checked menu items are marked by their check glyph, not by paint.
    ["sort-option", "default", "hover", "排序菜单项悬浮"],
    ["context-item", "default", "hover", "右键菜单项悬浮"],
    ["context-item", "danger", "danger-hover", "右键菜单危险项悬浮"],
    ["skin-option", "default", "hover", "皮肤菜单项悬浮"],
    ["detail-part-badge", "default", "hover", "详情词性标签悬浮"],
    ["detail-outline-chip", "default", "hover", "详情描边标签悬浮"],
  ];
  specialPairs.forEach(([row, from, to, label]) => {
    const first = readings.get(`special/${row}/${from}`);
    const second = readings.get(`special/${row}/${to}`);
    if (!first || !second) return;
    const result = difference(first, second);
    if (result.level !== "ok") push(result.level === "same" ? "fail" : "warn", "特例", label, result.detail);
  });
  hoverOnDisabled.forEach(({ id, detail }) => {
    const [context, row, state] = id.split("/");
    push("fail", `${CONTEXT_LABELS[context] || "特例"} · ${row} · ${state}`, "禁用时不应有悬浮反馈", detail);
  });
  return findings;
}

function renderReport(findings: Finding[], combos: number): void {
  const fails = findings.filter((finding) => finding.level === "fail").length;
  const warns = findings.length - fails;
  const summary = document.createElement("p");
  summary.className = "cg-summary";
  summary.textContent = `已检查 ${combos} 种皮肤与主题组合：${fails} 项未达标，${warns} 项难以察觉。`;
  elements.report.replaceChildren(summary);
  if (!findings.length) return;
  const table = document.createElement("table");
  table.innerHTML = "<thead><tr><th>级别</th><th>组合</th><th>位置</th><th>检查</th><th>数值</th></tr></thead>";
  const body = document.createElement("tbody");
  findings.forEach((finding) => {
    const row = document.createElement("tr");
    [finding.level === "fail" ? "未达标" : "难以察觉", finding.combo, finding.where, finding.check, finding.detail]
      .forEach((text, index) => {
        const cell = document.createElement("td");
        cell.textContent = text;
        if (index === 0) cell.dataset.level = finding.level;
        row.append(cell);
      });
    body.append(row);
  });
  table.append(body);
  elements.report.append(table);
}

function render() {
  applyCombination(elements.skin.value, elements.theme.value);
  document.body.classList.toggle("cg-photo", elements.backdrop.value === "photo");
  annotateMetrics(readAll());
  syncMobileFrame();
}

// Only the top-level page embeds the mobile view; probes and the view itself do not.
const mobileFrame = probe || mobileView ? null : createMobileFrame();

function createMobileFrame() {
  const frame = document.createElement("iframe");
  frame.title = "移动端视口（480px）";
  frame.src = "control-gallery.html?mobile";
  frame.addEventListener("load", syncMobileFrame);
  const caption = document.createElement("figcaption");
  caption.textContent = "抽屉与移动顶栏（480px 视口）";
  const holder = document.createElement("figure");
  holder.className = "cg-mobile-frame";
  holder.append(caption, frame);
  document.querySelector(".cg-roles")!.append(holder); // in the page's markup
  return frame;
}

function syncMobileFrame() {
  if (!mobileFrame) return;
  const frameDocument = mobileFrame.contentDocument;
  // Before the embedded page finishes loading there is nothing to sync; its load
  // event syncs again.
  if (!frameDocument?.getElementById("cgSkin")) return;
  ([["cgSkin", elements.skin], ["cgTheme", elements.theme], ["cgBackdrop", elements.backdrop]] as const).forEach(([id, source]) => {
    // The embedded page's selects and theme switch, which all take a value.
    const select = frameDocument.getElementById(id) as ThemeSwitch;
    if (select.value === source.value) return;
    select.value = source.value;
    select.dispatchEvent(new Event("change"));
  });
  // The frame's height includes its border; the content height does not.
  const border = mobileFrame.offsetHeight - mobileFrame.clientHeight;
  mobileFrame.style.height = `${frameDocument.documentElement.scrollHeight + border}px`;
}

function runAllChecks() {
  const findings: Finding[] = [];
  let combos = 0;
  SKINS.forEach((skin) => {
    (["light", "dark"] as const).forEach((theme) => {
      applyCombination(skin, theme);
      findings.push(...evaluate(readAll(), skin, theme, disabledHoverChanges()));
      combos += 1;
    });
  });
  render();
  renderReport(findings, combos);
  console.table(findings);
}

document.body.append(colorProbe);
document.querySelectorAll<HTMLElement>("[data-cg-context]").forEach((container) => {
  buildMatrix(container, container.dataset.cgContext!, container.dataset.cgRows === "fields" ? FIELD_ROWS : ROWS);
});
buildSearchFields(requiredElement("#cgSearchFields", HTMLElement));
buildCompactFixtures(requiredElement("#cgCompactFixtures", HTMLElement));
buildNav(requiredElement("#cgNavList", HTMLElement));
buildSpecials(elements.specials);
buildSwitchLabels(requiredElement("#cgSwitchLabels", HTMLElement));
// Fixed-state specimens ignore the pointer and keyboard, so moving the mouse
// never changes a column and Tab reaches only the live column.
document.querySelectorAll<HTMLElement>("[data-cg-specimen]:not([data-cg-live])").forEach((element) => { element.inert = true; });
// Live specimens flip their own persistent state, as the product component would.
document.addEventListener("click", (event) => {
  // Clicks start at elements.
  const target = event.target as Element;
  // aria-disabled only changes the paint; its owner cancels the toggle.
  const label = target.closest("label");
  if (label?.querySelector(':scope > .switch[aria-disabled="true"]') || target.matches('.switch[aria-disabled="true"]')) {
    event.preventDefault();
    return;
  }
  const live = target.closest("[data-cg-live]");
  if (!live) return;
  for (const name of ["aria-pressed", "aria-expanded", "aria-checked"]) {
    if (live.hasAttribute(name)) live.setAttribute(name, String(live.getAttribute(name) !== "true"));
  }
  if (live.classList.contains("entry-card")) live.classList.toggle("active");
});
// Switching never depends on rule cloning, so a cloning failure cannot freeze the page.
[elements.skin, elements.theme, elements.backdrop].forEach((select) => select.addEventListener("change", render));
elements.run.addEventListener("click", runAllChecks);
try {
  const cloned = cloneForcedStateRules();
  elements.status.textContent = `已复制 ${cloned} 条状态规则；${probe ? "探针模式，不运行光学引擎" : "光学引擎可用"}。`;
} catch (error) {
  console.error("Control gallery could not force hover, pressed and focus states.", error);
  elements.error.textContent = `悬浮、按下、焦点三列无法强制显示：${error instanceof Error ? error.message : String(error)}`;
  elements.error.hidden = false;
  elements.status.textContent = "状态规则未复制，悬浮、按下、焦点三列只在真实操作时显示。";
}
render();
