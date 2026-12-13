// Before the first paint: the theme and skin the last session chose, and the Layered Glass acrylic
// filters where the browser paints them. A classic script after lib/layered-acrylic.ts in
// index.html (a module would run after the first paint); it imports and exports nothing.
(() => {
  try {
    const raw = localStorage.getItem("conlexicon:ui-preferences");
    const stored: unknown = raw ? JSON.parse(raw) : {};
    const preferences = typeof stored === "object" && stored !== null ? stored : {};
    if ("uiTheme" in preferences && preferences.uiTheme === "dark") {
      document.body.classList.add("dark-theme");
    }
    const skin = "uiSkin" in preferences ? preferences.uiSkin : undefined;
    if (skin === "layered-glass" || skin === "liquid-glass") {
      document.body.dataset.uiSkin = skin;
    }
  } catch {
    // Unreadable preferences start with the default theme and skin.
    document.body.classList.remove("dark-theme");
    delete document.body.dataset.uiSkin;
  }
  const acrylic = window.ConlexiconAcrylic;
  if (acrylic.supportsWinuiBackdrop()) {
    // index.html declares the filter host before this script.
    const defs = document.getElementById("layeredAcrylicFilterDefs")!;
    for (const [theme, material] of Object.entries(acrylic.winuiDefault)) {
      const { filter, setMaterial } = acrylic.createWinuiFilter("layered-acrylic-" + theme);
      setMaterial(material);
      defs.append(filter);
    }
    document.body.dataset.layeredAcrylic = "winui";
  }
})();
