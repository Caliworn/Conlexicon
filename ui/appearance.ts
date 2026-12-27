import { computed, shallowReactive, ref, nextTick, type ObjectDirective } from "vue";
import { cachedAppearance, createPreferences, type Preferences } from "../app/workspace/preferences.ts";
import { formatText, setCurrentLanguage, t } from "../app/core/i18n.ts";
import { showApiErrorToast } from "../app/core/api.ts";
import { appOverlays } from "../app/core/overlays.ts";
import { createEngine } from "../lib/liquid-glass-engine.mts";

type Field = keyof Preferences;
export const skins = [
  { id: "classic", name: "classicSkin" },
  { id: "layered-glass", name: "layeredGlassSkin" },
  { id: "liquid-glass", name: "liquidGlassSkin" },
] as const;
export const densities = [
  { id: "auto", name: "densityAuto" },
  { id: "compact", name: "densityCompact" },
  { id: "comfortable", name: "densityComfortable" },
] as const;
const errors = { uiSkin: "skinSaveFailed", uiTheme: "themeSaveFailed", uiDensity: "densitySaveFailed", uiLanguage: "languageSaveFailed" };
interface Effects {
  online(): boolean;
  appearance(): void;
  density(): void;
  locale(): void;
  hideTooltip(): void;
}

function animate(paint: () => void) {
  const root = document.documentElement;
  const motion = !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    && typeof document.startViewTransition === "function"
    && CSS.supports("mask-image", "linear-gradient(black, transparent)");
  const scope = motion ? "theme-switching" : "theme-switching-instant";
  let started = false;
  root.classList.add(scope);
  try {
    if (motion) {
      const transition = document.startViewTransition(async () => { paint(); await nextTick(); });
      started = true;
      return {
        applied: transition.updateCallbackDone,
        finished: transition.finished.finally(() => root.classList.remove(scope)),
      };
    }
    paint();
    void document.body.offsetHeight;
  } finally {
    if (!started) root.classList.remove(scope);
  }
}

export function createAppearance() {
  const current = shallowReactive(cachedAppearance());
  const busy = shallowReactive(new Set<Field>());
  const preferences = createPreferences(current, busy);
  const pickerBusy = computed(() => busy.has("uiSkin") || busy.has("uiDensity"));
  const label = computed(() => formatText("appearanceCurrent", {
    skin: t(skins.find(option => option.id === current.uiSkin)!.name, current.uiLanguage),
    density: t(densities.find(option => option.id === current.uiDensity)!.name, current.uiLanguage),
  }));
  const opened = ref<symbol | null>(null);
  const trigger = ref<HTMLButtonElement>();
  let effects: Effects;

  const compactDensityMediaQuery = window.matchMedia("(min-width: 800px) and (max-height: 920px)");
  const glass = createEngine({
    workerUrl: "lib/liquid-glass-map-worker.mts",
    maxBytes: 32 * 1024 * 1024,
    // The product keeps baked highlights only. Refraction stays in the Lab.
    refraction: false,
  });
  const vGlass: ObjectDirective<HTMLElement> = {
    mounted: element => glass.registerMappedSurface(element),
    beforeUnmount: element => glass.unregisterMappedSurface(element),
  };

  function resolvedUiDensity() {
    return current.uiDensity === "auto"
      ? compactDensityMediaQuery.matches ? "compact" : "comfortable"
      : current.uiDensity;
  }
  function applyUiDensity() {
    document.body.dataset.density = resolvedUiDensity();
  }
  function syncDensity() {
    applyUiDensity();
    effects.density();
  }
  function updateGlass() {
    glass.setEnabled(current.uiSkin === "liquid-glass");
  }
  function apply() {
    document.documentElement.lang = current.uiLanguage === "zh" ? "zh-CN" : "en";
    document.body.classList.toggle("english-locale", current.uiLanguage === "en");
    document.body.classList.toggle("dark-theme", current.uiTheme === "dark");
    if (current.uiSkin === "classic") delete document.body.dataset.uiSkin;
    else document.body.dataset.uiSkin = current.uiSkin;
    applyUiDensity();
    updateGlass();
  }
  function init(api: Effects, signal: AbortSignal) {
    effects = api;
    setCurrentLanguage(current.uiLanguage);
    compactDensityMediaQuery.addEventListener("change", syncDensity, { signal });
    for (const query of ["(prefers-reduced-transparency: reduce)", "(forced-colors: active)"]) {
      window.matchMedia(query).addEventListener("change", updateGlass, { signal });
    }
    signal.addEventListener("abort", () => {
      preferences.dispose();
      glass.destroy();
    }, { once: true });
    apply();
  }

  function accept(ticket: number, snapshot: Preferences) {
    preferences.accept(ticket, snapshot);
    setCurrentLanguage(current.uiLanguage);
  }
  async function change<K extends Field>(key: K, value: Preferences[K]) {
    const changed = () => {
      if (key === "uiLanguage") {
        setCurrentLanguage(current.uiLanguage);
        effects.locale();
      } else if (key === "uiDensity") syncDensity();
      else effects.appearance();
    };
    try {
      await preferences.change(key, value, effects.online(), changed, key === "uiTheme" ? animate : undefined);
      return true;
    } catch (error) {
      showApiErrorToast(error, errors[key]);
      return false;
    }
  }
  function toggle() {
    if (pickerBusy.value) return;
    effects.hideTooltip();
    opened.value = opened.value ? null : Symbol();
  }
  function close(restore = false) {
    if (!opened.value) return;
    opened.value = null;
    if (restore) void nextTick(() => {
      if (!opened.value && !appOverlays.top()) trigger.value?.focus({ preventScroll: true });
    });
  }
  return {
    current, busy, pickerBusy, opened, label, trigger, toggle, close, change,
    startRead: preferences.startRead, accept, init, apply, resolvedUiDensity, vGlass,
    syncGlassSurfaces: () => glass.syncMappedSurfaces(),
    language: () => change("uiLanguage", current.uiLanguage === "zh" ? "en" : "zh"),
    theme: () => change("uiTheme", current.uiTheme === "light" ? "dark" : "light"),
  };
}
