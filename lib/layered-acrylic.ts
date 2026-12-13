// The WinUI acrylic filter of the Layered Glass skin. A classic script that runs before the first
// paint of index.html and of the Layered Acrylic Lab: it imports and exports nothing and leaves
// its factory on window.ConlexiconAcrylic, whose type the browser globals declare. The function
// keeps its names off the global scope the page's classic scripts share.
(() => {
  const NS = "http://www.w3.org/2000/svg";
  const winuiDefault: ConlexiconAcrylic["winuiDefault"] = Object.freeze({
    light: Object.freeze({ color: "#fcfcfc", matte: "#f9f9f9", blur: 30, luma: 85, tint: 0 }),
    dark: Object.freeze({ color: "#2c2c2c", matte: "#2c2c2c", blur: 30, luma: 96, tint: 15 }),
  });

  function supportsWinuiBackdrop(): boolean {
    // Some engines accept the syntax without painting an SVG backdrop.
    return /\b(?:Headless)?Chrom(?:e|ium)\/\d/.test(navigator.userAgent)
      && CSS.supports("backdrop-filter", 'url("#layered-acrylic-light")');
  }

  function createSvgElement(name: string, attributes: Record<string, string>): SVGElement {
    const element = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }

  function createWinuiFilter(id: string): ConlexiconAcrylicFilter {
    const filter = createSvgElement("filter", {
      id, x: "-50%", y: "-75%", width: "200%", height: "250%", "color-interpolation-filters": "sRGB",
    });
    const matte = createSvgElement("feFlood", { result: "matte" });
    const opaque = createSvgElement("feComposite", { in: "SourceGraphic", in2: "matte", operator: "over", result: "opaque" });
    const blur = createSvgElement("feGaussianBlur", { in: "opaque", edgeMode: "duplicate", result: "blurred" });
    const luminosity = createSvgElement("feFlood", { result: "luminosity" });
    const balance = createSvgElement("feBlend", { in: "luminosity", in2: "blurred", mode: "luminosity", result: "balanced" });
    const tint = createSvgElement("feFlood", { result: "tint" });
    const color = createSvgElement("feBlend", { in: "tint", in2: "balanced", mode: "color" });
    filter.append(matte, opaque, blur, luminosity, balance);

    // WinUI quantizes each layer's opacity to an eight-bit alpha.
    const alpha = (percent: number) => String(Math.round(percent * 255 / 100) / 255);
    function setMaterial(material: ConlexiconAcrylicMaterial): void {
      matte.setAttribute("flood-color", material.matte);
      blur.setAttribute("stdDeviation", String(material.blur));
      luminosity.setAttribute("flood-color", material.color);
      luminosity.setAttribute("flood-opacity", alpha(material.luma));
      if (material.tint > 0) {
        tint.setAttribute("flood-color", material.color);
        tint.setAttribute("flood-opacity", alpha(material.tint));
        if (!tint.parentNode) filter.append(tint, color);
      } else {
        tint.remove();
        color.remove();
      }
    }
    return { filter, setMaterial };
  }

  window.ConlexiconAcrylic = Object.freeze({ winuiDefault, supportsWinuiBackdrop, createWinuiFilter });
})();
