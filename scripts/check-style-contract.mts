#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { compile, isVNode, type VNode } from "vue";
import * as dialogs from "../app/core/dialogs.ts";
import * as i18n from "../app/core/i18n.ts";
import { handleSelectionKeydown } from "../app/core/selection.ts";
import * as liquidGlassGeometryApi from "../lib/liquid-glass-geometry.mts";
import * as liquidGlassEngineApi from "../lib/liquid-glass-engine.mts";
import { element as stubElement } from "./app-test-fixtures.mts";
import { record, required } from "./test-assertions.mts";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const classicPath = path.join(ROOT_DIR, "theme-classic.css");
const layeredGlassPath = path.join(ROOT_DIR, "theme-layered-glass.css");
const liquidGlassPath = path.join(ROOT_DIR, "theme-liquid-glass.css");
const liquidGlassEnginePath = path.join(ROOT_DIR, "lib", "liquid-glass-engine.mts");
const liquidGlassLabPath = path.join(ROOT_DIR, "liquid-glass-lab.html");
const stylesPath = path.join(ROOT_DIR, "styles.css");
const indexPath = path.join(ROOT_DIR, "index.html");
const appPath = path.join(ROOT_DIR, "workbench.ts");
const classic = fs.readFileSync(classicPath, "utf8");
const layeredGlass = fs.readFileSync(layeredGlassPath, "utf8");
const liquidGlass = fs.readFileSync(liquidGlassPath, "utf8");
const liquidGlassEngine = fs.readFileSync(liquidGlassEnginePath, "utf8");
const liquidGlassLab = fs.readFileSync(liquidGlassLabPath, "utf8");
const liquidGlassLabScript = fs.readFileSync(path.join(ROOT_DIR, "liquid-glass-lab.ts"), "utf8");
const styles = fs.readFileSync(stylesPath, "utf8");
const ui = (name: string) => fs.readFileSync(path.join(ROOT_DIR, "ui", name), "utf8");
const sources = fs.readdirSync(path.join(ROOT_DIR, "ui"), { recursive: true, encoding: "utf8" });
const templates = sources
  .filter(name => name.endsWith(".vue"))
  .map(name => fs.readFileSync(path.join(ROOT_DIR, "ui", name), "utf8")).join("\n");
const index = fs.readFileSync(indexPath, "utf8") + templates;
// The front-end scripts: workbench.ts and every file under app/, whose components and pages build
// their own controls.
const app = sources.filter(name => /\.(?:vue|ts)$/.test(name)).map(ui).join("\n") + "\n" + [appPath, ...["core", "components", "pages"].flatMap((layer) => fs.readdirSync(path.join(ROOT_DIR, "app", layer))
  .sort()
  .map((file) => path.join(ROOT_DIR, "app", layer, file)))]
  .map((file) => fs.readFileSync(file, "utf8"))
  .join("\n");

const sorting = ui("EntrySort.vue");
const filtering = ui("EntryFilter.vue");
assert(
  !/<select\b/.test(sorting + filtering)
    && sorting.includes('role="menuitemradio"') && sorting.includes(':aria-checked="row.selected"')
    && filtering.includes('role="radiogroup"') && filtering.includes('role="radio"')
    && filtering.includes(':aria-checked="draft === row.value"')
    && [sorting, filtering, ui("EntrySearch.vue")].every(panel =>
      panel.includes('<Teleport to="body">') && panel.includes('entry-workspace-menu')
      && panel.includes(':aria-expanded="expanded"') && panel.includes('@keydown="navigate"')),
  "Custom sort, search and part menus must share keyboard, selection and layer semantics across skins",
);
for (const methodName of [
  "normalizeSurfaceOptions",
  "mapDimensions",
  "sampleSurface",
  "generateSurfaceMaps",
  "buildCacheKey",
] as const) {
  assert.equal(
    typeof liquidGlassGeometryApi[methodName],
    "function",
    `Liquid Glass geometry API must expose ${methodName}`,
  );
}
assert.equal(typeof liquidGlassEngineApi.LiquidGlassEngine, "function", "Liquid Glass must expose its runtime engine");
assert.equal(typeof liquidGlassEngineApi.ByteBudgetLru, "function", "Liquid Glass must expose its byte-budget cache");
assert(
  liquidGlassLab.includes('id="liquidGlassFilterDefs"'),
  "The standalone lab hosts the production engine's SVG filters",
);

// The two Labs and the control gallery stay isolated from product data: neither their markup nor
// their page modules may call the product API, the network or persistent browser storage. Which
// modules they may import is checked by scripts/check-types.mts.
const ISOLATION_PATTERN = /(?:fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|navigator\.sendBeacon|localStorage|sessionStorage|indexedDB|caches\.|cookieStore|document\.cookie|\/api\/)/;
for (const [source, label] of [
  ['await fetch("/api/dictionaries")', "a product API request"],
  ['const raw = localStorage.getItem("conlexicon:ui-preferences");', "stored preferences"],
  ['indexedDB.open("conlexicon")', "IndexedDB"],
  ['new XMLHttpRequest()', "XMLHttpRequest"],
  ['document.cookie = "x=1"', "cookies"],
]) {
  assert(ISOLATION_PATTERN.test(source), `The helper-page isolation scan must catch ${label}`);
}
for (const page of ["liquid-glass-lab", "control-gallery", "layered-acrylic-lab"]) {
  for (const file of [`${page}.html`, `${page}.ts`]) {
    const match = fs.readFileSync(path.join(ROOT_DIR, file), "utf8").match(ISOLATION_PATTERN);
    assert(!match, `${file} must not access product data, APIs, or persistent browser storage (found ${match?.[0]})`);
  }
}
// Focus: one zero-specificity fallback gives every focusable element the skin's
// ring, so component focus rules (and a field's outline: none) always win.
// A prefix outside :where() would count and override them.
assert(/\n:where\(:focus-visible\) \{\n  outline: 2px solid var\(--ui-focus\);/.test(styles),
  "The focus fallback must be an unprefixed :where(:focus-visible) rule drawing --ui-focus");
// Rings and text fields share one color, in both themes of every skin, so moving
// between a field and a button changes the shape of the focus but not its hue.
for (const [name, source] of [["Classic", classic], ["Layered Glass", layeredGlass], ["Liquid Glass", liquidGlass]]) {
  const declarations = [...source.matchAll(/--ui-focus:\s*([^;]+);/g)].map(([, value]) => value);
  assert(declarations.length === 2 && declarations.every((value) => value === "var(--ui-field-focus)"),
    `${name} must point --ui-focus at --ui-field-focus in both themes`);
}
// --ui-focus means focus only; the warm palette accent it used to lend to search
// hits, quality badges and analysis charts is --ui-highlight.
for (const [, property] of `${styles}\n${classic}\n${layeredGlass}\n${liquidGlass}`.matchAll(/([a-z-]+)\s*:[^;{}]*var\(--ui-focus\)/g)) {
  assert(["outline", "outline-color", "--material-navigation-focus"].includes(property), `--ui-focus may only color focus outlines, not ${property}`);
}
assert(/\.dictionary-panel :focus-visible \{\n  outline-color: var\(--material-navigation-focus\);/.test(styles),
  "Navigation focus must draw --material-navigation-focus, the accent chosen for the navigation surface");
for (const [name, source] of [["Layered Glass", layeredGlass], ["Liquid Glass", liquidGlass]]) {
  assert(!/\.tool-button:focus-visible\s*\{[^}]*outline:/.test(source),
    `${name} must not redraw navigation focus; the shared navigation focus rule owns it`);
}

// The control gallery paints specimens only with production stylesheets, in the
// product's load order, and stays isolated from product data like the Lab.
const controlGallery = fs.readFileSync(path.join(ROOT_DIR, "control-gallery.html"), "utf8");
const controlGalleryScript = fs.readFileSync(path.join(ROOT_DIR, "control-gallery.ts"), "utf8");
const galleryStylesheets = [...controlGallery.matchAll(/<link rel="stylesheet" href="([^"]+)" data-product-style>/g)].map((match) => match[1]);
assert.deepEqual(
  galleryStylesheets,
  ["theme-classic.css", "theme-layered-glass.css", "theme-liquid-glass.css", "styles.css"],
  "The control gallery must load the production stylesheets in product order",
);

// The switch is a native check box whose state comes only from :checked,
// :disabled and aria-disabled; skins override recipe inputs, and the shared
// rules resolve them. Forced colors and reduced motion need their own paths
// because the track and thumb are drawn, not native.
const switchBase = scopedBlock(styles, 'input[type="checkbox"].switch');
assert(
  /min-width: 36px;/.test(switchBase[1]) && /max-width: 36px;/.test(switchBase[1]),
  "The switch track must keep its width: the shared input max-width would shrink it with its parent",
);
assert(
  switchBase
    && /border: 1px solid var\(--switch-current-border\);/.test(switchBase[1])
    && /background: var\(--switch-current-background\);/.test(switchBase[1])
    && /color: var\(--switch-current-thumb\);/.test(switchBase[1])
    && /appearance: none;/.test(switchBase[1])
    && /input\[type="checkbox"\]\.switch::before \{[^}]*background: var\(--switch-thumb-sheen\) currentColor;/.test(styles),
  "The switch paints its track from --switch-current-* and its thumb from its ink",
);
// Liquid Glass glazes the switch through recipe inputs only, and leaves forced
// colors to the shared system-color recipe.
assert(
  /@media not \(forced-colors: active\) \{\n  body\[data-ui-skin="liquid-glass"\] input\[type="checkbox"\]\.switch \{/.test(liquidGlass)
    && ![...liquidGlass.matchAll(/\.switch[^{]*\{([^}]*)\}/g)]
      .some((match) => /(?:^|[;\s])(?:background|border|color|box-shadow)\s*:/.test(match[1])),
  "Liquid Glass styles the switch through --switch-* inputs outside forced colors",
);
assert(
  /input\[type="checkbox"\]\.switch:is\(:disabled, \[aria-disabled="true"\]\) \{/.test(styles)
    && /input\[type="checkbox"\]\.switch:checked:is\(:disabled, \[aria-disabled="true"\]\) \{/.test(styles),
  "Native and ARIA-disabled switches share one disabled recipe that keeps the on state visible",
);
assert(
  /@media \(forced-colors: active\) \{\n  input\[type="checkbox"\]\.switch \{\n    forced-color-adjust: none;/.test(styles)
    && /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?input\[type="checkbox"\]\.switch::before \{\n    transition: none;/.test(styles),
  "The drawn switch needs a forced-colors recipe and no motion under reduced motion",
);
assert(
  controlGalleryScript.includes('id: "switch"') && controlGalleryScript.includes('["switch", "off", "on", "开相对关"]'),
  "The control gallery must show and check the switch states",
);
assert(
  liquidGlassLabScript.includes('new URL("control-gallery.html?probe", window.location.href)')
    && !liquidGlassLabScript.includes("srcdoc")
    && liquidGlassLabScript.includes("getComputedStyle(fixture)")
    && liquidGlassLabScript.includes('createAppearanceProbe("desktop"')
    && liquidGlassLabScript.includes('createAppearanceProbe("mobile"'),
  "Product quality-level appearance comparisons must read the control gallery's fixtures, the single copy of product structure, in isolated desktop and mobile probes",
);
assert(
  liquidGlassLab.includes('id="productQualityControl" class="lab-segmented" role="radiogroup"')
    && liquidGlassLab.includes('aria-checked="true" tabindex="0" data-value="q3"')
    && liquidGlassLab.includes('data-value="q2"')
    && liquidGlassLab.includes('data-value="q1"')
    && liquidGlassLabScript.includes("activateRequestedProductQuality()")
    && liquidGlassLabScript.includes('opticalEngine.stats().quality !== "q3"'),
  "The Product lab must switch between real Q3 optics, Q2 highlights and Q1, rendering diagnostic maps only for Q3",
);

function numericLayer(name: string) {
  const match = styles.match(new RegExp(`${name}:\\s*(\\d+)`));
  return match ? Number(match[1]) : Number.NaN;
}

function customPropertyMap(block: string) {
  return new Map(
    [...block.matchAll(/(--(?:ui|material|radius)-[a-z0-9-]+)\s*:\s*([^;]+);/g)]
      .map((match) => [match[1], match[2].trim()]),
  );
}

const classicLinkPosition = index.indexOf('href="theme-classic.css"');
const layeredGlassLinkPosition = index.indexOf('href="theme-layered-glass.css"');
const liquidGlassLinkPosition = index.indexOf('href="theme-liquid-glass.css"');
const stylesLinkPosition = index.indexOf('href="styles.css"');
assert(classicLinkPosition >= 0, "index.html must load theme-classic.css");
assert(layeredGlassLinkPosition >= 0, "index.html must load theme-layered-glass.css");
assert(liquidGlassLinkPosition >= 0, "index.html must load theme-liquid-glass.css");
assert(stylesLinkPosition >= 0, "index.html must load styles.css");
assert(
  classicLinkPosition < layeredGlassLinkPosition
    && layeredGlassLinkPosition < liquidGlassLinkPosition
    && liquidGlassLinkPosition < stylesLinkPosition,
  "Skin stylesheets must load Classic, Layered Glass, and Liquid Glass before component styles",
);

const skinTokenPattern = /--(?:ui|material|radius)-[a-z0-9-]+/g;
const roleRadiusTokens = [
  "--radius-control",
  "--radius-floating",
  "--radius-mobile-control",
  "--radius-panel",
  "--radius-pill",
];
assert(
  roleRadiusTokens.every((tokenName) => styles.includes(`var(${tokenName})`)),
  "Every role-based radius token must have a component consumer",
);

const classicScope = 'body:not(:is([data-ui-skin="layered-glass"], [data-ui-skin="liquid-glass"]))';
const classicDarkScope = `body.dark-theme${classicScope.slice(4)}`;
function scopedBlock(source: string, selector: string) {
  return required(findBlock(source, selector), "Missing CSS selector " + selector);
}
function findBlock(source: string, selector: string) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return source.match(new RegExp(`(?:^|\\n)[ \\t]*${escapedSelector}\\s*\\{([\\s\\S]*?)\\n\\}`));
}

const classicLightTheme = scopedBlock(classic, classicScope);
const classicDarkTheme = scopedBlock(classic, classicDarkScope);
assert(classicLightTheme, "Classic must define a light fallback scope");
assert(classicDarkTheme, "Classic must define a dark fallback scope");
assert(!/:root\b/.test(classic), "Classic skin values must not modify the shared root scope");
const classicLightTokenValues = customPropertyMap(classicLightTheme[1]);
const classicDarkTokenValues = customPropertyMap(classicDarkTheme[1]);
// Palette resolution checks all three skins without requiring browser fixtures.
// This is not a substitute for computed-style/visual acceptance.
const controlProperties = (block: string): Record<string, string> => Object.fromEntries(
  [...block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]),
);
const controlDefaults = scopedBlock(styles, ':where([data-control-tone="neutral"]:not([data-control-emphasis]), [data-control-tone][data-control-emphasis])');
assert(controlDefaults, "Semantic control defaults must be opt-in and lower-specificity than tone/emphasis recipes");
// Only explicitly supported recipes are public; tone and emphasis are
// not independent enums whose Cartesian product is automatically supported.
const controlRecipes = [
  ["neutral", undefined],
  ["accent", "outline"], ["accent", "tinted"], ["accent", "solid"],
  ["danger", "outline"], ["danger", "tinted"], ["danger", "solid"],
] as const;
const supportsControlRecipe = (tone: string | undefined, emphasis?: string) =>
  controlRecipes.some(([t, e]) => t === tone && e === emphasis);
for (const [source, lightSelector, darkSelector] of [
  [classic, classicScope, classicDarkScope],
  [layeredGlass, 'body[data-ui-skin="layered-glass"]', 'body.dark-theme[data-ui-skin="layered-glass"]'],
  [liquidGlass, 'body[data-ui-skin="liquid-glass"]', 'body.dark-theme[data-ui-skin="liquid-glass"]'],
]) {
  for (const dark of [false, true]) {
    const skin = {
      ...controlProperties(scopedBlock(source, lightSelector)[1]),
      ...(dark ? controlProperties(scopedBlock(source, darkSelector)[1]) : {}),
    };
    for (const [tone, emphasis] of controlRecipes) {
      const toneBlock = scopedBlock(styles, `[data-control-tone="${tone}"]`)?.[1];
      assert(toneBlock !== undefined, `Missing control tone: ${tone}`);
        const emphasisBlock = emphasis === undefined ? ["", ""] : scopedBlock(styles, `[data-control-emphasis="${emphasis}"]`);
        assert(emphasisBlock, `Missing control emphasis: ${emphasis}`);
        const values = { ...skin, ...controlProperties(controlDefaults[1]),
          ...controlProperties(toneBlock), ...controlProperties(emphasisBlock[1]) };
        const resolve = (name: string, depth = 0): string => {
          assert(depth < 20 && values[name] !== undefined, `Unresolved semantic control alias: ${name}`);
          return values[name].replace(/var\((--[a-z0-9-]+)\)/g, (_, token: string) => resolve(token, depth + 1));
        };
        const colorToken = tone === "neutral" ? "--ui-text" : `--ui-${tone}`;
        // Tinted ink sits on the tone's weak fill, so it uses the deeper hover ink.
        assert.equal(resolve("--control-color"), resolve(emphasis === "solid" ? "--control-tone-on-solid"
          : emphasis === "tinted" ? "--control-tone-hover-color" : colorToken));
        assert.equal(resolve("--control-border"), tone === "neutral" ? resolve("--ui-border")
          : emphasis === "outline" ? resolve(colorToken) : "transparent");
        const background = emphasis === undefined ? "--material-panel-background" : { outline: "--material-panel-background",
          tinted: "--control-tone-tint", solid: "--control-tone-solid" }[emphasis];
        assert.equal(resolve("--control-background"), resolve(background));
        if (tone === "neutral") {
          assert.equal(resolve("--control-hover-background"), resolve("--material-inset-background"));
          assert.equal(resolve("--control-hover-border"), resolve("--ui-border-strong"));
          assert.equal(resolve("--control-hover-color"), resolve("--ui-text"));
        }
        assert.equal(resolve("--control-pressed-color"), resolve("--control-hover-color"));
        if (emphasis === "solid") {
          assert.equal(resolve("--control-disabled-background"), resolve("--material-inset-background"),
            "Disabled solid actions neutralize the fill as well as the text");
          assert.equal(resolve("--control-disabled-color"), resolve("--ui-text"),
            "Disabled solid actions retain readable foreground instead of muted text on accent fill");
        }
        if (tone === "danger" && emphasis !== "solid") {
          assert.equal(resolve("--control-hover-color"), resolve("--ui-danger"), "Danger interactions retain danger ink");
          assert.equal(resolve("--control-hover-background"), resolve("--ui-danger-soft"));
        }
    }
  }
}
const currentDictionaryState = scopedBlock(styles, ".current-dictionary-button[data-control-tone]:disabled");
assert(currentDictionaryState, "Current dictionary is a selected status, not an unavailable action");
const currentDictionaryPaint = controlProperties(currentDictionaryState[1]);
assert.equal(currentDictionaryPaint["--control-disabled-background"], "var(--control-background)");
assert.equal(currentDictionaryPaint["--control-disabled-color"], "var(--control-color)",
  "Current status must retain its solid foreground/fill pair");
const mailControlPaint = liquidGlass.match(
  /body\[data-ui-skin="liquid-glass"\] \.entry-list-toolbar :where\(([\s\S]*?)\)\s*\{([^}]+)\}/,
);
assert(mailControlPaint, "Mail controls must consume their shared outer glass material");
assert(mailControlPaint[1].includes(".entry-mail-primary-tools > button")
  && mailControlPaint[1].includes(".entry-mail-primary-tools > div > button"),
  "Mail list controls, bare or inside their menu wrappers, must keep the shared outer glass material");
const mailControlProperties = controlProperties(mailControlPaint[2]);
assert.equal(mailControlProperties["--control-background"], "transparent",
  "Semantic controls inside Mail must not paint an independent panel block");
assert(mailControlProperties["--control-hover-background"].includes("--control-tone-color"),
  "Mail hover tint must follow the control tone");
function dynamicConfirmTone(tag: string) {
  return tag.includes('id="confirmAcceptButton"') && tag.includes(`:data-control-tone="prompt?.tone ?? 'accent'"`);
}
for (const match of `${app}\n${index}`.matchAll(/<[^>]+\bdata-control-(?:tone|emphasis)="[^"]*"[^>]*>/g)) {
  const tone = match[0].match(/data-control-tone="([^"]+)"/)?.[1];
  const emphasis = match[0].match(/data-control-emphasis="([^"]+)"/)?.[1];
  // A recipe chosen inside a template expression cannot be read from the source.
  if (`${tone}${emphasis}`.includes("${")) continue;
  if (dynamicConfirmTone(match[0])) {
    for (const value of ["accent", "danger"]) assert(supportsControlRecipe(value, emphasis));
    continue;
  }
  assert(supportsControlRecipe(tone, emphasis),
    `Controls must use a supported semantic recipe: ${tone}/${emphasis}`);
}
for (const match of app.matchAll(/([\w.]+)\.dataset\.controlTone = "(\w+)";\s*\1\.dataset\.controlEmphasis = "(\w+)";/g)) {
  assert(supportsControlRecipe(match[2], match[3]), "Dynamic controls must use supported semantic recipes");
}
for (const match of `${app}\n${index}`.matchAll(/<button\b([^>]*class="([^"]+)"[^>]*)>/g)) {
  const [, attributes, classList] = match;
  const classes = new Set(classList.split(/\s+/));
  let expected: ["accent" | "danger", "solid" | "outline" | "tinted"] | undefined;
  // A confirmation of a deletion paints its primary button danger, as the shared confirmation
  // dialog does with options.danger.
  if (classes.has("primary-button")) expected = attributes.includes('data-control-tone="danger"') ? ["danger", "solid"] : ["accent", "solid"];
  else if (classes.has("danger-button")) expected = ["danger", "solid"];
  else if (classes.has("additive-button")) expected = ["accent", "outline"];
  else if (classes.has("icon-danger-button") || classes.has("danger-ghost")) {
    expected = ["danger", "tinted"];
  }
  if (!expected) continue;
  assert((attributes.includes(`data-control-tone="${expected[0]}"`) || (expected[0] === "accent" && dynamicConfirmTone(attributes)))
    && attributes.includes(`data-control-emphasis="${expected[1]}"`),
  `Migrated button family must explicitly declare its semantic paint: ${classList}`);
}
// The shared paint has no class-based fallback: a standard button without a
// semantic tone would render with browser defaults.
for (const match of `${app}\n${index}`.matchAll(/<button\b([^>]*class="([^"]+)"[^>]*)>/g)) {
  const [, attributes, classList] = match;
  if (/\b(?:primary-button|secondary-button|danger-button|danger-ghost)\b/.test(classList)) {
    assert(attributes.includes("data-control-tone="), `Standard buttons must declare a semantic tone: ${classList}`);
  }
}
assert.equal(
  [...app.matchAll(/\.className = "[^"]*\b(?:primary-button|secondary-button|danger-button|danger-ghost)\b/g)].length,
  [...app.matchAll(/(\w+)\.className = "[^"]*\b(?:primary-button|secondary-button|danger-button|danger-ghost)\b[^"]*";\s*\1\.dataset\.controlTone = "\w+";/g)].length,
  "Dynamic standard buttons must declare a semantic tone",
);
// Standard buttons are raised; the emphasis, not the class name, picks the shadow family.
const standardButtonShadows = [
  [':is(.primary-button, .secondary-button, .danger-button):where([data-control-tone="neutral"]:not([data-control-emphasis]), [data-control-emphasis="outline"])', "control"],
  [':is(.primary-button, .secondary-button, .danger-button):where([data-control-emphasis="solid"])', "action"],
];
for (const [selector, family] of standardButtonShadows) {
  const shadows = controlProperties(scopedBlock(styles, selector)?.[1] || "");
  for (const state of ["", "hover-", "pressed-"]) {
    assert.equal(shadows[`--control-${state}shadow`], `var(--material-${family}-${state}shadow)`,
      `Standard button emphasis must select the ${family} shadow family`);
  }
}
// Exercise the real typed dialog session. The SFC must apply its selected
// tone with solid emphasis, including after a previous dangerous action.
{
  const button = ui("Dialogs.vue").match(/<button[^>]+id="confirmAcceptButton"[^>]*>/)?.[0];
  assert(button && dynamicConfirmTone(button) && button.includes('data-control-emphasis="solid"'));
  let current: dialogs.Prompt | null = null;
  const dispose = dialogs.initDialogs({
    confirmElement: stubElement(new EventTarget()), infoElement: stubElement(new EventTarget()),
    prompt(view) { current = view; }, focus() {}, drawer() {}, toast() {}, info() {},
  });
  const shown = () => required(current);
  for (const [prompt, tone] of [
    [() => dialogs.appConfirm("delete", { danger: true }), "danger"],
    [() => dialogs.appConfirm("confirm"), "accent"],
    [() => dialogs.appConfirm("delete", { danger: true }), "danger"],
    [() => dialogs.appEditSwitchPrompt("save"), "accent"],
  ] as const) {
    prompt();
    assert.equal(shown().tone, tone, "Reused dialog must update its semantic tone");
    assert(supportsControlRecipe(shown().tone, "solid"), "Reused prompts must resolve to a supported recipe");
  }
  dispose();
  assert.equal(current, null);
}
const classicDefinitions = new Set(classicLightTokenValues.keys());
// Selection keyboard behavior is tested independently of layout or data loading.
{
  for (const role of ["tab", "radio"]) {
    let focused = -1;
    let clicked = -1;
    const items = [0, 1, 2].map((i) => ({
      disabled: i === 1, tabIndex: i === 0 ? 0 : -1,
      getAttribute(name: string) { return name === "role" ? role : null; },
      focus() { focused = i; }, click() { clicked = i; },
      closest(): object { return group; },
    }));
    const group = { querySelectorAll() { return items; } };
    function keydown(event: { key: string; target: { closest(): object }; preventDefault(): void }) {
      const key: Pick<KeyboardEvent, "key" | "target" | "preventDefault"> = {
        ...event, target: Object.assign(new EventTarget(), event.target),
      };
      handleSelectionKeydown(key as KeyboardEvent);
    }
    let prevented = false;
    keydown({ key: "ArrowRight",
      target: { closest() { return items[0]; } }, preventDefault() { prevented = true; } });
    assert(prevented && focused === 2, "Selection arrows skip disabled items");
    assert.equal(clicked, role === "radio" ? 2 : -1, "Tabs use manual activation; radios activate with arrows");
    keydown({ key: "Home",
      target: { closest() { return items[2]; } }, preventDefault() {} });
    assert.equal(focused, 0, "Home returns to first enabled item");
    for (const reason of [{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
      keydown({ ...reason, key: "End",
        target: { closest() { return items[0]; } }, preventDefault() { assert.fail("Cannot intercept this key"); } });
      assert.equal(focused, 0, "A composition or handled key leaves the selection untouched");
    }
  }
}
const selectedSelector = '[data-control-selection][data-control-tone="neutral"]';
const selectedRecipe = controlProperties(scopedBlock(styles, selectedSelector)[1]);
const segmentedBase = controlProperties(scopedBlock(styles,
  '.segmented-control > button[data-control-tone="neutral"]')[1]);
assert.equal(segmentedBase["--control-background"], "transparent",
  "Unselected segments expose their shared shell rather than adding a panel fill");
const segmentedSeparator = scopedBlock(styles,
  '.segmented-control > button:not(:last-child)::after')?.[1] || "";
assert(segmentedSeparator.includes("background: var(--ui-border)")
  && segmentedSeparator.includes("pointer-events: none"),
  "Segment separators use structural neutral paint independent of control selection");
assert.notEqual(selectedRecipe["--control-selected-background"], selectedRecipe["--control-selected-hover-background"]);
assert.notEqual(selectedRecipe["--control-selected-hover-background"], selectedRecipe["--control-selected-pressed-background"]);
const disabledSelection = scopedBlock(styles, selectedSelector
  + ':is([aria-selected="true"], [aria-checked="true"], [aria-pressed="true"], :has(> input:checked)):is(:disabled, [aria-disabled="true"], :has(> input:disabled))');
assert(disabledSelection?.[1].includes("--control-current-shadow: none")
  && disabledSelection[1].includes("--control-selected-disabled-background"),
  "Disabled selection retains selection paint but no interactive shadow");
// Ordinary commands share neutral paint even inside optical parents; registration
// remains the engine's responsibility, not an implication of semantic attributes.
const ordinaryCommandIds = new Set([
  "mobileNavButton", "mobileEntryListButton", "navCollapseButton",
  "skinToggleButton", "themeToggleButton", "languageToggleButton", "rootModeToggleButton",
  "entrySearchClearButton", "entrySearchConfigButton", "entrySortButton", "entryFilterButton",
  "expandAllRootsButton", "collapseAllRootsButton",
  "focusEntryListButton", "openLexicalNetworkButton", "editEntryButton", "autoIpaButton",
  "cancelEditButton", "applyTagSortOrderButton", "closeLexicalNetworkButton",
  "closeInfoDialogButton", "confirmCancelButton", "entrySearchDefaultButton",
  "entryFilterResetButton", "entryFilterCancelButton",
]);
const ordinaryActions = new Set([
  "config", "export", "activate", "cancel-partial-edit", "partial-auto-ipa",
]);
for (const [tag] of `${index}\n${app}`.matchAll(/<(?:button|label)\b[^>]*>/g)) {
  const id = tag.match(/\bid="([^"]+)"/)?.[1] || "";
  const action = tag.match(/data-action="([^"]+)"/)?.[1];
  if (ordinaryCommandIds.has(id)
    || (action !== undefined && ordinaryActions.has(action)) || /\b(?:info-button|file-trigger|analysis-quality-view-button)\b/.test(tag)
    || /\bdata-analysis-(?:[\w-]*retry|tag-sets-more)\b/.test(tag)) {
    assert(tag.includes('data-control-tone="neutral"') && !tag.includes("data-control-emphasis="),
      `Ordinary commands must use the single neutral recipe: ${id || action || tag}`);
  }
}
assert(scopedBlock(styles, ".file-trigger:has(input:focus-visible)")?.[1].includes("outline:"),
  "The native import input must expose keyboard focus on its visible trigger");
for (const host of ["views/EditorView.vue", "PartialEdit.vue"]) {
  assert(/<IpaKeyboard\s[^>]*@insert=/.test(ui(host)), host + " uses the shared IPA keyboard");
}
assert(/<button[^>]*class="ipa-key"[^>]*data-control-tone="neutral"/.test(ui("IpaKeyboard.vue")),
  "Full and partial IPA keyboards must share the neutral state resolver");
const popupStateSelector = ':where(.entry-search-config-button, .entry-filter-button, #entrySortButton, [data-control-disclosure])[data-control-tone][aria-expanded="true"]:not(:disabled):not([aria-disabled="true"])';
assert(scopedBlock(styles, popupStateSelector)?.[1].includes("--control-current-background: var(--control-open-background"),
  "Popup expansion must map to persistent paint without changing command semantics");
for (const id of ["mobileNavButton", "mobileEntryListButton", "navCollapseButton",
  "skinToggleButton"]) {
  const markup = index.match(new RegExp('<button[^>]*id="' + id + '"[^>]*>'))?.[0] || "";
  assert(markup.includes("data-control-disclosure") && markup.includes("aria-expanded="),
    id + " must resolve disclosure paint from its existing expanded state");
}
for (const id of ["rootModeToggleButton"]) {
  const markup = index.match(new RegExp('<button[^>]*id="' + id + '"[^>]*>'))?.[0] || "";
  assert(markup.includes("data-control-selection") && markup.includes("aria-pressed="),
    id + " must opt into the shared toggle selection resolver");
}
assert(ui("EntryToolbar.vue").includes(':aria-pressed="control.root"')
  && ui("EntryToolbar.vue").includes(`:aria-label="tr('rootMode')"`)
  && ui("EntryToolbar.vue").includes(`<span>{{ tr('rootMode') }}</span>`),
  "Root mode uses a stable setting name and application-owned pressed state in every layout");
assert(ui("EntryRows.vue").includes("<RootEntryGroup "),
  "The virtual window must present root groups through the disclosure host");
const rootToggle = ui("RootEntryGroup.vue").match(/<button[^>]*root-toggle-button[^>]*>/)?.[0] || "";
assert(rootToggle.includes('data-control-tone="neutral"')
  && rootToggle.includes("data-control-disclosure") && rootToggle.includes("v-glass"),
  "Virtual root disclosures must use the same neutral expanded recipe as morphology disclosures");
const navigationRecipe = controlProperties(scopedBlock(styles,
  '.dictionary-panel :is(.utility-button, .nav-collapse-button)[data-control-tone="neutral"]')[1]);
assert.equal(navigationRecipe["--control-hover-background"], "var(--material-navigation-control-hover-background)");
assert.equal(navigationRecipe["--control-hover-shadow"], "var(--material-navigation-control-hover-shadow)");
assert.equal(navigationRecipe["--control-pressed-shadow"], "var(--material-navigation-control-pressed-shadow)");
const effectiveConfig = controlProperties(scopedBlock(styles,
  ':where(.entry-search-config-button, .entry-filter-button)[data-control-tone].active')[1]);
assert.equal(effectiveConfig["--control-color"], "var(--ui-accent-hover)",
  "Effective filter/custom search settings retain an independent persistent indicator");
assert(!findBlock(styles, ".file-trigger input")?.[1].includes("display: none"),
  "The import input must stay in native keyboard navigation");
for (const marker of [
  'id="mobileNewEntryButton"', 'id="entryListNewEntryButton"', 'id="addIpaMappingButton"',
  'id="activeFilterRefreshButton"', 'id="activeFilterCycleButton"',
  'data-action="write-new-example"',
]) {
  const opening = [...`${index}\n${app}`.matchAll(/<button\b[^>]*>/g)]
    .find(([tag]) => tag.includes(marker))?.[0];
  assert(opening?.includes('data-control-tone="accent"')
    && opening.includes('data-control-emphasis="outline"'),
  `Add/link and outlined quick actions must share the accent outline recipe: ${marker}`);
}
for (const [marker, emphasis] of [
  [`:data-action="item.itemId ? 'unlink-example' : 'remove-new-example'"`, "tinted"],
  ['data-action="delete-corpus-item"', "tinted"],
  ['id="activeFilterExitButton"', "outline"],
  ['id="confirmAlternateButton"', "tinted"],
]) {
  const opening = [...`${index}\n${app}`.matchAll(/<button\b[^>]*>/g)]
    .find(([tag]) => tag.includes(marker))?.[0];
  assert(opening?.includes('data-control-tone="danger"')
    && opening.includes(`data-control-emphasis="${emphasis}"`),
  `Destructive/removal controls must declare their semantic recipe: ${marker}`);
}
const opticalOutlineSelector = 'body[data-ui-skin="liquid-glass"] [data-liquid-glass-role="relationship"]:is([data-control-tone="neutral"]:not([data-control-emphasis]), [data-control-tone][data-control-emphasis="outline"])';
const opticalOutline = controlProperties(scopedBlock(liquidGlass, opticalOutlineSelector)[1]);
// The recipe owns the compact shadow; registration, Q3 readiness or fallback must
// not change it. Nested controls are flat because their CSS owner says so.
const compactGlassShadows = controlProperties(scopedBlock(liquidGlass,
  'body[data-ui-skin="liquid-glass"] :is([data-control-tone="neutral"]:not([data-control-emphasis]), [data-control-tone][data-control-emphasis])')[1]);
for (const state of ["", "hover-", "pressed-"]) {
  assert.equal(compactGlassShadows[`--control-${state}shadow`], "var(--liquid-glass-compact-control-shadow)",
    "Every liquid semantic recipe resolves one compact shadow");
}
assert(!/--(?:material-)?control-(?:hover-|pressed-)?shadow/.test(
  scopedBlock(liquidGlass, 'body[data-ui-skin="liquid-glass"] [data-liquid-glass-role="relationship"]')[1]
    + scopedBlock(liquidGlass, opticalOutlineSelector)[1]),
"Optical registration must not supply control shadows");
{
  const ownerBlock = liquidGlass.match(/body\[data-ui-skin="liquid-glass"\] :is\(([^)]*)\) \{\n  --liquid-glass-compact-control-shadow: none;\n\}/);
  assert(ownerBlock, "Controls inside a glass owner must resolve a flat compact shadow");
  const cssOwners = new Set(ownerBlock[1].split(",").map((value) => value.trim()));
  const leafSurfaces = new Set([
    liquidGlassEngineApi.COMPACT_CONTROL_SELECTOR,
    ".analysis-subpage-tabs button",
    "#displayDerived .derived-link, #fullEditDerived .derived-link",
    // A source card only holds its remove button, which is part of the card
    // and carries no semantic recipe.
    ".source-reference-card",
  ]);
  const removeButton = ui("SourceField.vue").match(/<button[^>]*class="source-reference-remove"[^>]*>/)?.[0];
  assert(removeButton && !removeButton.includes("data-control-tone") && removeButton.includes(":aria-label"),
    "The source card's remove button must stay part of the card, without its own recipe");
  const engineOwners = liquidGlassEngineApi.SURFACE_ROLE_DEFINITIONS
    .filter(({ selector }) => !leafSurfaces.has(selector))
    .flatMap(({ selector, controlsWithin }) => (controlsWithin || selector).split(",").map((value) => value.trim()))
    .concat(liquidGlassEngineApi.FLAT_CONTROL_SCOPE);
  assert.deepEqual([...cssOwners].sort(), [...new Set(engineOwners)].sort(),
    "Flat nested controls must follow exactly the engine's backdrop owners and flat scopes that contain controls");
}
assert.equal(opticalOutline["--control-background"], "var(--material-floating-background)",
  "Optical outlines use the translucent role material, not an opaque panel");
assert(scopedBlock(liquidGlass, opticalOutlineSelector)[1].includes("border-color: var(--control-current-border)"),
  "Optical outlines preserve semantic edges");
assert.equal(opticalOutline["--liquid-glass-surface-tint"], "var(--control-current-background)",
  "Optical paint must consume the shared resolved state, including disabled");
const semanticPaintSelector = ':is([data-control-tone="neutral"]:not([data-control-emphasis]), [data-control-tone][data-control-emphasis])';
for (const [suffix, state] of [
  [":hover:not(:disabled):not([aria-disabled=\"true\"]):not(:has(> input:disabled))", "hover"],
  [":active:not(:disabled):not([aria-disabled=\"true\"]):not(:has(> input:disabled))", "pressed"],
  [":is(:disabled, [aria-disabled=\"true\"])", "disabled"],
]) {
  const block = controlProperties(scopedBlock(styles, semanticPaintSelector + suffix)[1]);
  for (const property of ["background", "border", "color", "shadow"]) {
    assert.equal(block[`--control-current-${property}`], `var(--control-${state}-${property})`,
      "Shared state resolver must choose all three paint channels");
  }
}
const neutralRecipe = controlProperties(scopedBlock(styles, '[data-control-tone="neutral"]')[1]);
assert(neutralRecipe["--control-open-background"] && neutralRecipe["--control-pressed-background"],
  "Neutral material must explicitly distinguish popup-open and pressed fills");
assert.notEqual(neutralRecipe["--control-open-background"], neutralRecipe["--control-hover-background"]);
assert.notEqual(neutralRecipe["--control-pressed-background"], neutralRecipe["--control-hover-background"]);
assert(controlProperties(scopedBlock(styles, '[data-control-emphasis="outline"]')[1])["--control-pressed-background"],
  "Ordinary outlines need an explicit pressed recipe");
assert.equal(controlProperties(controlDefaults[1])["--control-disabled-shadow"], "none",
  "Both native and ARIA-disabled semantic controls resolve to no shadow");
assert(scopedBlock(styles, semanticPaintSelector)[1].includes("box-shadow: var(--control-current-shadow)"),
  "Ordinary semantic controls must paint the resolved shadow");
assert(scopedBlock(liquidGlass, opticalOutlineSelector)[1].includes("box-shadow: var(--control-current-shadow)"),
  "Optical surfaces must honor disabled and interaction shadow resolution");
const tokenDefinitions = new Set(classicDefinitions);
const tokenReferences = new Set(
  [...`${classic}\n${layeredGlass}\n${liquidGlass}\n${styles}`.matchAll(/var\(\s*(--(?:ui|material|radius)-[a-z0-9-]+)/g)]
    .map((match) => match[1]),
);
const undefinedTokens = [...tokenReferences]
  .filter((tokenName) => !tokenDefinitions.has(tokenName))
  .sort();
assert.deepEqual(undefinedTokens, [], `Undefined skin tokens: ${undefinedTokens.join(", ")}`);

const layeredGlassDefinitions = new Set(
  [...layeredGlass.matchAll(/(--(?:ui|material|radius)-[a-z0-9-]+)\s*:/g)]
    .map((match) => match[1]),
);
const unknownLayeredGlassTokens = [...layeredGlassDefinitions]
  .filter((tokenName) => !tokenDefinitions.has(tokenName))
  .sort();
assert.deepEqual(
  unknownLayeredGlassTokens,
  [],
  `Layered Glass may only define standard skin tokens: ${unknownLayeredGlassTokens.join(", ")}`,
);
const liquidGlassDefinitions = new Set(
  [...liquidGlass.matchAll(/(--(?:ui|material|radius)-[a-z0-9-]+)\s*:/g)]
    .map((match) => match[1]),
);
const unknownLiquidGlassTokens = [...liquidGlassDefinitions]
  .filter((tokenName) => !tokenDefinitions.has(tokenName))
  .sort();
assert.deepEqual(
  unknownLiquidGlassTokens,
  [],
  `Liquid Glass may only define standard skin tokens: ${unknownLiquidGlassTokens.join(", ")}`,
);

const layeredLightTheme = layeredGlass.match(/body\[data-ui-skin="layered-glass"\]\s*\{([\s\S]*?)\n\}/);
const liquidLightTheme = liquidGlass.match(/body\[data-ui-skin="liquid-glass"\]\s*\{([\s\S]*?)\n\}/);
assert(layeredLightTheme, "Layered Glass must define a light skin scope");
assert(liquidLightTheme, "Liquid Glass must define a light skin scope");
const layeredLightTokenValues = customPropertyMap(layeredLightTheme[1]);
const liquidLightTokenValues = customPropertyMap(liquidLightTheme[1]);
const requiredSkinTokens = [...classicDefinitions].sort();
for (const [skinName, lightTokenValues] of [
  ["Layered Glass", layeredLightTokenValues],
  ["Liquid Glass", liquidLightTokenValues],
] as const) {
  const lightDefinitions = new Set(lightTokenValues.keys());
  const missingTokens = requiredSkinTokens.filter((tokenName) => !lightDefinitions.has(tokenName));
  assert.deepEqual(missingTokens, [], `${skinName} light scope is missing standard tokens: ${missingTokens.join(", ")}`);
}
assert.equal(
  classicLightTokenValues.get("--material-navigation-control-pressed-transform"),
  "scale(0.985)",
  "Classic navigation controls must retain their scale press feedback",
);
assert.equal(
  layeredLightTokenValues.get("--material-navigation-control-pressed-transform"),
  "none",
  "Layered Glass navigation press feedback must leave the row geometry stable",
);
assert.equal(
  liquidLightTokenValues.get("--material-navigation-control-pressed-transform"),
  "none",
  "Liquid Glass navigation controls must not use scale press feedback",
);
for (const tokenName of [
  "--material-entry-detail-background",
  "--material-entry-detail-mobile-background",
  "--material-entry-detail-border",
  "--material-entry-detail-shadow",
  "--material-entry-detail-section-background",
  "--material-entry-detail-section-border",
  "--material-navigation-drawer-background",
  "--material-overlay-panel-background",
]) {
  assert(
    classicDarkTheme[1].includes(`${tokenName}:`),
    `Classic dark theme must override scoped material token: ${tokenName}`,
  );
}
// The accent's hover shade is lighter in dark mode but reads as black in a 2px line
// in light mode, so focus deliberately points at a different token in each theme.
const classicDarkAliasOverrides = new Map([["--ui-field-focus", "var(--ui-accent-hover)"]]);
for (const [tokenName, lightValue] of classicLightTokenValues) {
  const aliasMatch = lightValue.match(/^var\((--(?:ui|material|radius)-[a-z0-9-]+)\)$/);
  if (!aliasMatch || !classicDarkTokenValues.has(aliasMatch[1])) {
    continue;
  }
  assert.equal(
    classicDarkTokenValues.get(tokenName),
    classicDarkAliasOverrides.get(tokenName) ?? lightValue,
    `Classic dark theme must rebind ${tokenName} to its dark-scoped dependency ${aliasMatch[1]}`,
  );
}
assert(
  layeredGlass.includes('body[data-ui-skin="layered-glass"]'),
  "Layered Glass tokens must use the layered-glass skin scope",
);
assert(!/:root\b/.test(layeredGlass), "Skin overrides must not modify the root token scope");
assert(
  liquidGlass.includes('body[data-ui-skin="liquid-glass"]'),
  "Liquid Glass tokens must use the liquid-glass skin scope",
);
assert(!/:root\b/.test(liquidGlass), "Liquid Glass overrides must not modify the root token scope");
assert(
  /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/.test(liquidGlass),
  "Liquid Glass must provide a no-backdrop-filter fallback",
);
assert(
  /@media \(prefers-reduced-transparency: reduce\)/.test(liquidGlass),
  "Liquid Glass must provide a reduced-transparency fallback",
);
assert(
  /@media \(forced-colors: active\)/.test(liquidGlass),
  "Liquid Glass must provide a forced-colors fallback",
);
const liquidGlassStyleBlocks = [...liquidGlass.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((match) => ({ selector: match[1].trim(), declarations: match[2] }));
const liquidGlassNavigationRowRules = liquidGlassStyleBlocks.filter(({ selector }) => (
  selector.includes('.dictionary-panel') && selector.includes('.tool-button')
));
assert(
  liquidGlassNavigationRowRules.some(({ selector, declarations }) => (
    selector.endsWith('.dictionary-panel .tool-button')
      && /background:\s*transparent;/.test(declarations)
      && /box-shadow:\s*none;/.test(declarations)
  ))
    && liquidGlassNavigationRowRules.every(({ declarations }) => !/backdrop-filter\s*:/.test(declarations))
    && liquidGlassNavigationRowRules.some(({ selector, declarations }) => (
      selector.endsWith('.dictionary-panel .tool-button.active')
        && /background:\s*var\(--liquid-glass-navigation-active-background\);/.test(declarations)
        && !/(?:linear|radial|conic)-gradient\(/.test(declarations)
    )),
  "Liquid Glass navigation must remain one optical surface with flat rows and a non-optical active state",
);
const repeatedSurfaceSelectorPattern = /(?:^|[\s,>+~])(?:\.entry-card|\.table-row|td|th)(?:$|[\s,:.#\[>+~])/i;
assert.deepEqual(
  liquidGlassStyleBlocks
    .filter(({ selector, declarations }) => (
      repeatedSurfaceSelectorPattern.test(selector) && /backdrop-filter\s*:/.test(declarations)
    ))
    .map(({ selector }) => selector),
  [],
  "Repeated content surfaces must not receive Liquid Glass backdrop blur",
);
assert(
  !/(?:transition|animation)[^;]*(?:backdrop-filter|blur\(|box-shadow)/i.test(liquidGlass),
  "Liquid Glass must not animate blur or large material shadows",
);
const liquidGlassFilterDefs = index.match(
  /<svg id="liquidGlassFilterDefs"[\s\S]*?<\/svg>/,
);
assert(liquidGlassFilterDefs, "Liquid Glass must retain a page-level runtime SVG filter host");
assert.equal(
  (liquidGlassFilterDefs[0].match(/<filter\b/g) || []).length,
  0,
  "LQ-6 must leave the SVG host empty until geometry filters are registered at runtime",
);
assert(
  /@supports \(\(backdrop-filter: url\("#liquid-glass-optical-probe"\)\) or \(-webkit-backdrop-filter: url\("#liquid-glass-optical-probe"\)\)\)/.test(liquidGlass),
  "Liquid Glass refraction must be a progressive enhancement behind a URL-filter support query",
);
const liquidGlassSurfaceDefinitions = liquidGlassEngineApi.SURFACE_ROLE_DEFINITIONS;
for (const emphasis of ["outline", "tinted", "solid"]) {
  assert(liquidGlassEngineApi.COMPACT_CONTROL_SELECTOR.includes(
    `[data-control-emphasis="${emphasis}"]`,
  ), "Every supported colored recipe must participate in semantic optical eligibility");
}
for (const emphasis of ["tinted", "solid"]) {
  const recipe = controlProperties(scopedBlock(liquidGlass,
    `body[data-ui-skin="liquid-glass"] [data-control-emphasis="${emphasis}"]`)[1]);
  assert(recipe["--control-background"] && recipe["--control-hover-background"]
    && recipe["--control-pressed-background"], "Colored glass needs explicit default, hover and pressed paint");
}
assert(
  liquidGlassSurfaceDefinitions.find(({ selector }) => selector === liquidGlassEngineApi.COMPACT_CONTROL_SELECTOR)?.excludeInsideBackdrop,
  "Unified compact controls must exclude intended Q3 ancestors, independent of runtime readiness",
);
assert(
  [...liquidGlass.matchAll(/--material-control-background:\s*([^;]+);/g)]
    .every((match) => !match[1].includes("gradient(")),
  "Ordinary controls excluded from nested Q3 must retain a neutral CSS fallback",
);
assert(
  liquidGlassSurfaceDefinitions.some(({ selector }) => (
    selector === liquidGlassEngineApi.COMPACT_CONTROL_SELECTOR
      && selector.includes(".content-disclosure-button")
  )),
  "Content disclosure controls must share one Q3 registration boundary",
);
assert(
  rootToggle.includes(':aria-expanded="row.expanded"')
    && styles.includes('.content-disclosure-button[aria-expanded="true"] .content-disclosure-icon'),
  "Disclosure direction must follow the accessible expanded state",
);
assert(
  liquidGlassSurfaceDefinitions.some(({ role, selector }) => (
    role === "relationship" && selector === ".analysis-subpage-tabs button"
  )),
  "Compact Q3 tab experiment must cover the analysis subpage tabs",
);
assert(
  liquidGlassSurfaceDefinitions.some(({ role, selector }) => (
    role === "relationship" && selector === "#displayDerived .derived-link, #fullEditDerived .derived-link"
  )),
  "Derived-card Q3 must cover both relation views without registering generic editor controls",
);
assert(liquidGlassSurfaceDefinitions.length > 0, "Liquid Glass must define its formal surface registry");
for (const definition of liquidGlassSurfaceDefinitions) {
  assert(
    typeof definition.selector === "string"
      && definition.selector.trim()
      && Object.hasOwn(liquidGlassEngineApi.ROLE_DEFAULTS, definition.role),
    `Liquid Glass surface registration must reference a configured role: ${definition.selector}`,
  );
}
const liquidGlassSelectorsForRole = (name: liquidGlassEngineApi.SurfaceRole) => new Set(
  liquidGlassSurfaceDefinitions.filter(({ role }) => role === name).map(({ selector }) => selector),
);
assert.deepEqual(liquidGlassSelectorsForRole("continuous"), new Set([".dictionary-panel"]),
  "The continuous role must cover the navigation card and drawer");
assert.deepEqual(
  liquidGlassSelectorsForRole("toolbar"),
  new Set([".entry-mail-search-surface", ".tag-manager-search-surface", ".corpus-search-surface"]),
  "The toolbar role must cover the search capsules as independent optical surfaces",
);
assert(
  ["entry-mail-search-surface", "tag-manager-search-surface", "corpus-search-surface"].every((name) => index.includes(`<div class="${name}" aria-hidden="true"></div>`)),
  "Mail optical surfaces must be decorative leaves, not backdrop-filter ancestors of popup menus",
);
assert(
  /@media \(min-width: 800px\) \{[\s\S]*?body\[data-ui-skin="liquid-glass"\] \.app-shell[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\);[\s\S]*?body\[data-ui-skin="liquid-glass"\] \.dictionary-panel\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?inset:[\s\S]*?border:\s*1px solid var\(--material-navigation-action-border\);[\s\S]*?border-radius:\s*var\(--liquid-glass-navigation-radius\);/.test(liquidGlass)
    && /body\[data-ui-skin="liquid-glass"\] \.workspace\s*\{[^}]*padding-left:\s*calc\(var\(--liquid-glass-navigation-width\)/s.test(liquidGlass)
    && !/body\[data-ui-skin="liquid-glass"\] \.dictionary-panel\s*\{[^}]*border-right:/s.test(liquidGlass),
  "Liquid Glass desktop navigation must float as one inset card above a full-width canvas",
);
assert(
  /--material-mobile-bar-background:\s*transparent;\s*--material-mobile-bar-shadow:\s*none;\s*--material-mobile-bar-filter:\s*none;/.test(liquidGlass)
    && /@media \(max-width: 799\.98px\) \{[\s\S]*?body\[data-ui-skin="liquid-glass"\] \.mobile-app-bar\s*\{[^}]*border-bottom-color:\s*var\(--ui-border\);/s.test(liquidGlass)
    && /body\[data-ui-skin="liquid-glass"\] \.app-nav\[data-nav-state="drawer"\][\s\S]*?inset:[\s\S]*?border-radius:\s*var\(--liquid-glass-mobile-navigation-radius\);/s.test(liquidGlass),
  "Liquid Glass compact navigation must keep a flat app bar and an inset drawer",
);
assert(
  /\.dictionary-panel \.utility-actions\s*\{[^}]*border-top:\s*1px solid var\(--material-navigation-control-border\);[^}]*background:\s*transparent;/s.test(liquidGlass),
  "Liquid Glass utility commands must use flat grouping inside the single navigation surface",
);
const liquidGlassHighlightRoleRule = liquidGlassStyleBlocks.find(({ selector }) => (
  selector.includes('[data-liquid-glass-optics-quality="q2"]')
    && selector.includes('[data-liquid-glass-optics-quality="q3"]')
    && selector.includes('[data-liquid-glass-optics="ready"]')
));
assert(liquidGlassHighlightRoleRule, "Q2 and Q3 must paint baked highlights on ready runtime roles");
assert(
  liquidGlassHighlightRoleRule.declarations.includes("background: var(--liquid-glass-surface-tint);")
    && liquidGlassHighlightRoleRule.declarations.includes("background-image: var(--liquid-glass-specular-layer, none);")
    && liquidGlassHighlightRoleRule.declarations.includes("background-origin: border-box;")
    && liquidGlassHighlightRoleRule.declarations.includes("backdrop-filter: var(--liquid-glass-surface-filter);"),
  "Ready surfaces must paint the role tint and the baked rim highlight over the whole border box, with the surface's own backdrop filter",
);
// Q2 must not depend on URL backdrop-filter support; only the Q3 optics rule may.
assert(
  !/@supports[^{]*url\([^{]*\{\s*body\[data-ui-skin="liquid-glass"\]:is\(\[data-liquid-glass-optics-quality="q2"\]/.test(liquidGlass),
  "The Q2 highlight rule must not sit inside the URL backdrop-filter @supports block",
);
const liquidGlassOpticalRoleRule = liquidGlassStyleBlocks.find(({ selector, declarations }) => (
  selector.includes('[data-liquid-glass-optics-quality="q3"]')
    && !selector.includes('[data-liquid-glass-optics-quality="q2"]')
    && selector.includes('[data-liquid-glass-optics="ready"]')
    && declarations.includes("backdrop-filter: var(--liquid-glass-optical-filter, var(--liquid-glass-surface-filter));")
));
assert(liquidGlassOpticalRoleRule, "Only Q3 may apply generated optics to ready runtime roles");
assert(!/blur\(/.test(liquidGlassOpticalRoleRule.declarations), "Q3 optics must not add a material blur");
assert(
  /--liquid-glass-light-x:\s*-?[\d.]+;/.test(liquidGlass)
    && /--liquid-glass-light-y:\s*-?[\d.]+;/.test(liquidGlass)
    && (liquidGlass.match(/--liquid-glass-edge-(?:panel|card):[^;]*var\(--liquid-glass-light-x\)[^;]*var\(--liquid-glass-light-y\)/g) || []).length === 4
    && liquidGlassEngine.includes('"--liquid-glass-light-x"')
    && liquidGlassEngine.includes('"--liquid-glass-light-y"'),
  "The Q1 CSS edge and the engine's baked highlight must take their light direction from the same skin variables",
);
const liquidGlassQ1RuntimeRule = liquidGlassStyleBlocks.find(({ selector, declarations }) => (
  selector.includes('[data-liquid-glass-optics="pending"]')
    && selector.includes('[data-liquid-glass-optics="fallback"]')
    && declarations.includes("background: var(--liquid-glass-surface-tint);")
    && declarations.includes("backdrop-filter: var(--liquid-glass-surface-filter);")
));
assert(
  liquidGlassQ1RuntimeRule,
  "Q1 pending and fallback surfaces must consume one semantic tint/filter interface",
);
// The narrow drawer's CSS blur stays equal to the continuous role's optical blur,
// so it reads the same whether or not refraction is on.
{
  const defaults = liquidGlassEngineApi.ROLE_DEFAULTS.continuous;
  assert(
    liquidGlass.includes(`--liquid-glass-continuous-filter: blur(${defaults.opticalBlur}px) saturate(${defaults.saturation});`),
    "The continuous CSS blur must match the continuous role parameters",
  );
}
for (const [materialToken, surfaceTintToken] of [
  ["--material-content-shell-background", "--liquid-glass-focus-surface-tint"],
  ["--material-floating-background", "--liquid-glass-floating-surface-tint"],
  ["--material-navigation-background", "--liquid-glass-navigation-surface-tint"],
  ["--material-navigation-drawer-background", "--liquid-glass-navigation-drawer-surface-tint"],
  ["--material-rich-tooltip-background", "--liquid-glass-tooltip-surface-tint"],
  ["--material-overlay-panel-background", "--liquid-glass-modal-surface-tint"],
]) {
  assert(
    liquidGlass.includes(`${materialToken}: var(${surfaceTintToken});`),
    `${materialToken} must consume a quality-neutral Liquid Glass surface tint`,
  );
}
assert(
  /:is\(\.modal-panel, \.network-panel\)\s*\{[^}]*backdrop-filter:\s*var\(--liquid-glass-modal-filter\);/s.test(liquidGlass),
  "Q1 modal and network surfaces must consume the modal role blur instead of the floating filter",
);
for (const role of new Set(
  liquidGlassSurfaceDefinitions.map(({ role }) => role),
)) {
  assert(
    liquidGlassOpticalRoleRule.selector.includes(`[data-liquid-glass-role="${role}"]`),
    `Q3 ready-state styling must cover the ${role} surface role`,
  );
}
for (const materialToken of [
  "--material-content-shell-background",
  "--material-entry-detail-mobile-background",
  "--material-floating-background",
  "--liquid-glass-toolbar-surface-tint",
  "--material-navigation-background",
  "--material-navigation-drawer-background",
  "--material-rich-tooltip-background",
  "--material-overlay-panel-background",
]) {
  const values = [...liquidGlass.matchAll(new RegExp(`${materialToken}:\\s*([^;]+);`, "g"))]
    .map((match) => match[1]);
  assert(values.length >= 2, `Liquid Glass must define light and dark values for ${materialToken}`);
  assert(
    values.every((value) => !/gradient\(/i.test(value)),
    `${materialToken} must remain a pure tint instead of painted component lighting`,
  );
}
const liquidGlassProductBackgrounds = [...liquidGlass.matchAll(/--ui-page-background:\s*([^;]+);/g)]
  .map((match) => match[1])
  .filter((value) => /gradient\(/.test(value));
assert(
  liquidGlassProductBackgrounds.length === 2
    && liquidGlassProductBackgrounds.every((value) => !/repeating-linear-gradient\(/.test(value)),
  "Liquid Glass light and dark product backgrounds must not paint diagnostic grid textures",
);
for (const definition of liquidGlassSurfaceDefinitions) {
  for (const selector of (definition.role === "relationship" ? [] : definition.selector.split(",").map((value) => value.trim()))) {
    assert(
      liquidGlass.includes(selector),
      `Liquid Glass CSS must configure the ${definition.role} registry selector: ${selector}`,
    );
  }
  assert(
    liquidGlass.includes(`[data-liquid-glass-role="${definition.role}"]`),
    `Liquid Glass optical CSS must consume the ${definition.role} runtime role`,
  );
}
// Text popups, content shells and large panels stay CSS-only: popups sit over
// the dense entry list where refraction reads as seams, shells over the page
// gradient, and panels over a static scrim. None may become an engine surface.
for (const selector of [
  ".entry-search-config-menu",
  ".entry-filter-menu",
  ".source-suggestions",
  ".skin-picker-menu",
  ".entry-context-menu",
  ".app-tooltip.chip-list-tooltip",
  ".app-tooltip.tag-info-tooltip",
  ".app-tooltip.rich-tooltip",
  ".entry-quality-issue-tooltip",
  ".toast",
  '[data-surface="content-shell"]',
  ".modal-panel",
  ".network-panel",
]) {
  const element = stubElement(Object.assign(new EventTarget(), {
    matches: (selectors: string) => selectors.split(",").map((item) => item.trim()).includes(selector),
  }));
  const engine = new liquidGlassEngineApi.LiquidGlassEngine();
  engine.active = true;
  assert.equal(liquidGlassEngineApi.surfaceRoleDefinition(element), null, `${selector} must stay CSS-only`);
  assert.equal(
    engine.registerMappedSurface(element),
    false,
    `${selector} must stay CSS-only even when explicitly requested through the mapped surface API`,
  );
}
assert(
  index.includes('<article class="entry-display" data-surface="content-shell"')
    && index.includes('<form class="editor-panel" data-surface="content-shell"')
    && /\[data-surface="content-shell"\] \{[\s\S]*?background:\s*var\(--material-content-shell-background\);[\s\S]*?backdrop-filter:\s*var\(--material-content-shell-filter\);/.test(liquidGlass),
  "Entry display, primary form and tool cards must share the content shell material",
);
assert.deepEqual(
  liquidGlassStyleBlocks
    .filter(({ selector, declarations }) => (
      /(?:^|[\s,>+~])(?:\.entry-card|\.analysis-card|\.table-row|\.network-node)(?:$|[\s,:.#\[>+~])/i.test(selector)
        && /(?:--liquid-glass-optical-filter|data-liquid-glass-optics)/.test(declarations)
    ))
    .map(({ selector }) => selector),
  [],
  "Repeated surfaces must not receive Liquid Glass SVG refraction",
);
assert(
  /@supports \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\) \{\s*@media \(not \(prefers-reduced-transparency: reduce\)\) and \(not \(forced-colors: active\)\)/.test(layeredGlass),
  "Layered Glass Acrylic must opt in only when blur is available and transparency is allowed",
);
const layeredGlassStyleBlocks = [...layeredGlass.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((match) => ({ selector: match[1].trim(), declarations: match[2] }));
assert.deepEqual(
  layeredGlassStyleBlocks
    .filter(({ selector, declarations }) => (
      repeatedSurfaceSelectorPattern.test(selector) && /backdrop-filter\s*:/.test(declarations)
    ))
    .map(({ selector }) => selector),
  [],
  "Repeated content surfaces must not receive Layered Glass backdrop blur",
);
assert(
  !/(?:transition|animation)[^;]*(?:backdrop-filter|blur\(|box-shadow)/i.test(layeredGlass),
  "Layered Glass must not animate blur or large material shadows",
);
const overlayAnimationBlock = styles.slice(
  styles.indexOf("@keyframes overlayIn"),
  styles.indexOf("@keyframes networkIn"),
);
const networkAnimationBlock = styles.slice(
  styles.indexOf("@keyframes networkIn"),
  styles.indexOf("@keyframes tooltipIn"),
);
assert(
  overlayAnimationBlock.includes("background-color: transparent")
    && !overlayAnimationBlock.includes("opacity"),
  "Overlay entry animation must fade the scrim color without creating an opacity backdrop root",
);
assert(
  networkAnimationBlock.includes("transform:")
    && !networkAnimationBlock.includes("opacity"),
  "Network panel entry animation must preserve backdrop sampling while moving the panel",
);
const componentStyleBlocks = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((match) => ({ selector: match[1].trim(), declarations: match[2] }));
for (const [backgroundToken, filterToken] of [
  ["--material-floating-background", "--material-floating-filter"],
  ["--material-overlay-panel-background", "--material-floating-filter"],
  ["--material-rich-tooltip-background", "--material-rich-tooltip-filter"],
  ["--material-entry-detail-background", "--material-entry-detail-filter"],
  ["--material-entry-detail-mobile-background", "--material-entry-detail-mobile-filter"],
  ["--material-mobile-bar-background", "--material-mobile-bar-filter"],
  ["--material-navigation-drawer-background", "--material-navigation-drawer-filter"],
]) {
  const consumers = componentStyleBlocks.filter(({ declarations }) => (
    declarations.includes(`background: var(${backgroundToken});`)
  ));
  assert(consumers.length > 0, `Material background must have an active consumer: ${backgroundToken}`);
  for (const { selector, declarations } of consumers) {
    assert(
      declarations.includes(`backdrop-filter: var(${filterToken});`),
      `${selector} must pair ${backgroundToken} with ${filterToken}`,
    );
  }
}
assert(
  scopedBlock(layeredGlass, 'body[data-ui-skin="layered-glass"] [data-surface="content-shell"]')[1]
    .includes("background: var(--material-content-shell-background);"),
  "Layered Glass detail, primary editor and tool cards must share the solid content shell",
);
assert(
  index.includes('aria-controls="skinPickerMenu"')
    && index.includes('id="skinPickerMenu" role="menu"'),
  "The skin selector must expose a top-level menu controlled by its navigation trigger",
);
assert(
  styles.includes(".skin-picker-preview {")
    && !styles.includes(".skin-picker-preview-classic")
    && !styles.includes(".skin-picker-preview-layered-glass")
    && !styles.includes(".skin-picker-preview-liquid-glass"),
  "Shared component styles must own only the skin preview frame",
);
for (const [skinName, source, previewClass] of [
  ["Classic", classic, "classic"],
  ["Layered Glass", layeredGlass, "layered-glass"],
  ["Liquid Glass", liquidGlass, "liquid-glass"],
]) {
  assert(
    source.includes(`.skin-picker-preview.skin-picker-preview-${previewClass}`),
    `${skinName} must own its skin picker preview appearance`,
  );
  // The picker lists every skin under whichever skin is active; a preview that reads the
  // active skin's tokens shows the wrong candidate, so it must be a token scope of its own skin.
  assert(
    source.includes(`.skin-picker-preview-${previewClass},
body`)
      && source.includes(`body.dark-theme .skin-picker-preview-${previewClass},
body.dark-theme`),
    `${skinName} preview must share its skin's light and dark token scopes`,
  );
}
assert(
  numericLayer("--layer-drawer") < numericLayer("--layer-floating-menu")
    && numericLayer("--layer-floating-menu") < numericLayer("--layer-network-overlay"),
  "Top-level floating menus must render above mobile drawers and below full overlays",
);
assert(
  styles.includes("box-shadow: var(--material-navigation-control-hover-shadow);"),
  "Navigation controls must use the navigation hover shadow instead of generic control hover styling",
);
assert(
  styles.includes("box-shadow: var(--material-navigation-control-pressed-shadow);"),
  "Navigation controls must use the navigation pressed shadow instead of generic control pressed styling",
);
assert(
  styles.includes("background: var(--material-navigation-drawer-background);")
    && styles.includes("backdrop-filter: var(--material-navigation-drawer-filter);"),
  "Mobile navigation drawers must consume their dedicated overlay material",
);
assert(
  styles.includes("background: var(--material-entry-detail-background);")
    && styles.includes("backdrop-filter: var(--material-entry-detail-filter);"),
  "Entry detail must use its focused-object shell",
);
// Skins differ in how detail sections separate (outlined cards, glass bands,
// hairlines), so the shared section rule and its hover/editing states must read
// every separation channel from skin tokens instead of fixed component values.
{
  const sectionBlock = scopedBlock(styles, ".display-section")[1];
  for (const declaration of [
    "border: 1px solid var(--material-entry-detail-section-outline);",
    "padding: var(--material-entry-detail-section-padding);",
    "background: var(--material-entry-detail-section-surface);",
    "box-shadow: var(--material-entry-detail-section-edge);",
  ]) {
    assert(sectionBlock.includes(declaration), `Detail sections must consume skin separation tokens: ${declaration}`);
  }
  assert(
    scopedBlock(styles, ".display-section::before")[1].includes("border-top: 1px solid var(--material-entry-detail-section-divider);"),
    "Hairline section dividers must come from the skin divider token",
  );
  for (const [state, selector] of [
    ["hover", ".display-section[data-edit-section]:hover"],
    ["editing", ".display-section[data-edit-section].partial-editing"],
  ]) {
    const block = scopedBlock(styles, selector)[1];
    for (const channel of ["surface", "outline", "edge"]) {
      assert(
        block.includes(`var(--material-entry-detail-section-${state}-${channel})`),
        `Editable section ${state} state must use the skin ${channel} token`,
      );
    }
  }
  assert(
    /--material-control-background:\s*var\(--material-entry-detail-section-background\)/.test(liquidGlass)
      && /--material-entry-detail-section-surface:\s*transparent;/.test(liquidGlass),
    "Liquid Glass fields keep the opaque section material while detail sections use a separate transparent surface",
  );
}
assert(
  styles.includes("background: var(--material-rich-tooltip-background);")
    && styles.includes("backdrop-filter: var(--material-rich-tooltip-filter);")
    && /--material-rich-tooltip-filter:\s*none;/.test(classic)
    && ui("NetworkOverlay.vue").includes('<NetworkGraph v-if="scene" :scene="scene"')
    && /<g [^>]*class="network-svg-node"[^>]*data-app-tooltip-variant="rich"[^>]*v-hint="node.tooltip"/.test(ui("NetworkGraph.vue")),
  "Structured tag tooltips must use a skin-scoped, degradable backdrop filter",
);
assert(
  classic.includes("--material-rich-tooltip-muted: var(--ui-text-muted);")
    && layeredGlass.includes("--material-rich-tooltip-muted: var(--ui-text-muted);")
    && liquidGlass.includes("--material-rich-tooltip-muted: var(--ui-text-muted);")
    && layeredGlass.includes("--material-rich-tooltip-muted: CanvasText;")
    && liquidGlass.includes("--material-rich-tooltip-muted: CanvasText;")
    && styles.includes(".tag-tooltip-label {\n  color: var(--material-rich-tooltip-muted);")
    && /\.app-tooltip \.network-tooltip-content > span,[\s\S]*?color:\s*var\(--material-rich-tooltip-muted\);/.test(styles)
    && /\.chip\.part-chip\s*\{[^}]*color:\s*var\(--ui-warning-badge-text\);/s.test(styles)
    && /\.entry-quality-issue\.medium\s*\{[^}]*color:\s*var\(--ui-warning-badge-text\);/s.test(styles)
    && !styles.includes("var(--text)"),
  "Structured tooltips and compact warning badges must use theme-aware readable text contracts",
);
assert(
  /input:is\(\[type="checkbox"\], \[type="radio"\]\)\s*\{[^}]*box-shadow:\s*none;/s.test(styles)
    && /input:is\(\[type="checkbox"\], \[type="radio"\]\):focus-visible/.test(styles)
    && /body\[data-input-modality="pointer"\][^{]*input:is\(\[type="checkbox"\], \[type="radio"\]\):focus-visible/.test(styles),
  "Native choice controls must avoid text-control material shadows and retain keyboard focus visibility",
);

// Check the controls Vue would render. Class order and equivalent template
// expressions are irrelevant to the button's state and accessible name.
function checkAppearanceButtons() {
  const navigation = ui("Navigation.vue");
  const button = (id: string) => {
    const source = navigation.match(new RegExp(`<button\\b[^>]*\\sid\\s*=\\s*["']${id}["'][\\s\\S]*?</button>`))?.[0];
    assert(source, `Missing navigation button ${id}`);
    // Keep the SVG and its groups as nodes instead of one static HTML string.
    const render = compile(source, { hoistStatic: false });
    return (scope: object) => {
      const node: unknown = Reflect.apply(render, undefined, [scope, []]);
      assert.ok(isVNode(node) && node.props, "Expected a button VNode with properties");
      return { node, props: record(node.props) };
    };
  };
  const theme = button("themeToggleButton");
  const language = button("languageToggleButton");
  function children(node: VNode) {
    assert.ok(Array.isArray(node.children));
    const nodes = node.children.filter(isVNode);
    assert.equal(nodes.length, node.children.length);
    return nodes;
  }
  function hasClasses(node: VNode, ...names: string[]) {
    const actual = new Set(String(node.props?.class ?? "").split(/\s+/));
    return names.every(name => actual.has(name));
  }
  const previous = i18n.currentLanguage;
  try {
    for (const locale of ["zh", "en"] as const) {
      i18n.setCurrentLanguage(locale);
      for (const uiTheme of ["light", "dark"]) {
        const scope = { current: { uiTheme }, screen: { language: locale }, busy: new Set<string>(), appearance: {}, tr: i18n.t };
        const toggle = theme(scope);
        assert(hasClasses(toggle.node, "secondary-button", "utility-button", "theme-toggle-button"), "Theme button classes");
        assert.equal(toggle.props.type, "button");
        assert.equal(toggle.props["data-theme-state"], uiTheme);
        assert.equal(String(toggle.props["aria-pressed"]), String(uiTheme === "dark"));
        assert.equal(toggle.props["aria-label"], i18n.t("darkMode"));
        assert.equal(children(toggle.node).find(child => child.props?.id === "themeToggleLabel")?.children, i18n.t("darkMode"));
        const icon = children(toggle.node).find(child => hasClasses(child, "nav-icon", "theme-toggle-icon"));
        assert(icon, "Theme icon");
        for (const glyph of ["sun", "moon"]) {
          assert(children(icon).some(child => hasClasses(child, "theme-toggle-glyph", `theme-toggle-${glyph}`)), glyph);
        }
        const translate = language(scope);
        assert.equal(translate.props["aria-label"], locale === "zh" ? "English" : "中文");
        assert(!Object.hasOwn(translate.props, "aria-pressed"), "Language button must expose a plain action");
      }
    }
  } finally {
    i18n.setCurrentLanguage(previous);
  }
}
checkAppearanceButtons();
const themeToggleMotionStart = styles.indexOf(".theme-toggle-icon {");
const themeToggleMotionEnd = styles.indexOf(".nav-collapse-icon {");
const themeToggleMotion = styles.slice(themeToggleMotionStart, themeToggleMotionEnd);
assert(
  themeToggleMotionStart >= 0
    && themeToggleMotionEnd > themeToggleMotionStart
    && themeToggleMotion.includes("transform-box: fill-box;")
    && themeToggleMotion.includes("transform-origin: center;")
    && /transition:[^;]*opacity[^;]*transform|transition:[^;]*transform[^;]*opacity/.test(themeToggleMotion)
    && themeToggleMotion.includes('.theme-toggle-button[data-theme-state="light"] .theme-toggle-sun')
    && themeToggleMotion.includes('.theme-toggle-button[data-theme-state="dark"] .theme-toggle-moon')
    && !/(?:color|filter|animation)\s*:/.test(themeToggleMotion),
  "Theme glyphs must use a shared color-neutral opacity and transform transition",
);
const finalReducedMotionBlock = styles.slice(styles.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
assert(
  /body\.app-booting :where\([^)]*\.theme-toggle-glyph/.test(styles)
    && /body\.app-boot-settling :where\([^)]*\.theme-toggle-glyph/.test(styles)
    && finalReducedMotionBlock.includes(".theme-toggle-glyph {")
    && finalReducedMotionBlock.includes("transition: none;"),
  "Theme glyph motion must be suppressed during boot and when reduced motion is requested",
);

const layeredGlassDarkTokens = new Map([
  ...layeredLightTokenValues,
  ...customPropertyMap(scopedBlock(layeredGlass, 'body.dark-theme[data-ui-skin="layered-glass"]')[1]),
]);
for (const tokens of [layeredLightTokenValues, layeredGlassDarkTokens]) {
  for (const [name, value] of tokens) {
    if (name.startsWith("--material-") && name.endsWith("-filter")) {
      assert(value === "none" || /^var\(--material-[-a-z]+-filter\)$/.test(value),
        `Layered Glass must keep ${name} unfiltered by default and apply blur only to the eligible popover`);
    }
  }
}

const componentTokenDefinitions = [...styles.matchAll(new RegExp(`(${skinTokenPattern.source})\\s*:`, "g"))]
  .map((match) => match[1]);
assert.deepEqual(
  componentTokenDefinitions,
  [],
  `Component styles must not declare skin tokens: ${componentTokenDefinitions.join(", ")}`,
);

assert(!/body\.dark-theme/.test(styles), "Component CSS must not contain theme branches");
assert(
  !/(?:^|[\s:(,])#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch)\(/im.test(styles),
  "Theme color literals belong in skin files",
);
assert(
  !/(?:backdrop-filter\s*:\s*blur\(|filter\s*:\s*drop-shadow\()/i.test(styles),
  "Material blur and drop shadows belong in skin files",
);

for (const match of styles.matchAll(/box-shadow\s*:\s*([^;]+);/gi)) {
  const value = match[1].trim();
  assert(
    value === "none" || value.startsWith("var(") || /^inset\b.*var\(--ui-/.test(value),
    `Material box shadow belongs in skin files: ${value}`,
  );
}

// Density tokens (docs/LAPTOP_DENSITY_PLAN.md): the compact values in
// styles.css replace the comfortable ones for every skin. A skin that declares
// a density token itself shadows the compact value, so skins feed their
// comfortable values through --skin-* inputs only.
const densityTokenPattern = /(--(?:shell-gutter|view-header-[a-z-]+|nav-[a-z-]+))\s*:/g;
for (const [name, source] of [["classic", classic], ["layered glass", layeredGlass], ["liquid glass", liquidGlass]]) {
  const declared = [...source.matchAll(densityTokenPattern)].map((match) => match[1]);
  assert.deepEqual(declared, [], `The ${name} skin must feed density through --skin-* inputs, not declare ${declared.join(", ")}`);
}
// Explicit density overrides the viewport. Only auto uses the media query.
assert(
  !/@media[^{]*max-height:\s*920px/.test(styles),
  "Compact density rules must key on body[data-density], not on the window height",
);
assert(
  ui("appearance.ts").includes('window.matchMedia("(min-width: 800px) and (max-height: 920px)")')
    && /document\.body\.dataset\.density = resolvedUiDensity\(\);/.test(ui("appearance.ts")),
  "Appearance must resolve automatic density with the compact media query and set body[data-density]",
);
// Navigation rows shrink with the window down to --nav-item-min-height, so a
// coarse pointer must raise that floor at every size; the utility row is only
// compacted in the compact density.
const coarseBlock = styles.match(/@media \(pointer: coarse\) \{\s*body \{([^}]*)\}\s*body\[data-density="compact"\] \{([^}]*)\}/);
assert(coarseBlock, "Coarse pointers must restore the navigation's touch targets");
assert(/--nav-item-min-height:\s*44px;/.test(coarseBlock[1]), "Coarse pointers must keep --nav-item-min-height at 44px");
assert(/--nav-utility-min-height:\s*44px;/.test(coarseBlock[2]), "Coarse pointers must keep --nav-utility-min-height at 44px in the compact density");

console.log("Style skin contract checks passed.");
