import { computed, shallowReactive, ref, nextTick } from "vue";
import { cachedAppearance, createPreferences, type Preferences } from "../app/workspace/preferences.ts";
import { formatText, setCurrentLanguage, t } from "../app/core/i18n.js";
import { showApiErrorToast } from "../app/core/api.ts";
import { appOverlays } from "../app/core/overlays.ts";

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
  function accept(ticket: number, snapshot: Preferences) {
    preferences.accept(ticket, snapshot);
    setCurrentLanguage(current.uiLanguage);
  }
  async function change<K extends Field>(key: K, value: Preferences[K]) {
    const changed = () => {
      if (key === "uiLanguage") {
        setCurrentLanguage(current.uiLanguage);
        effects.locale();
      } else if (key === "uiDensity") effects.density();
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
    startRead: preferences.startRead, accept, dispose: preferences.dispose,
    init(api: Effects) { effects = api; },
    language: () => change("uiLanguage", current.uiLanguage === "zh" ? "en" : "zh"),
    theme: () => change("uiTheme", current.uiTheme === "light" ? "dark" : "light"),
  };
}
