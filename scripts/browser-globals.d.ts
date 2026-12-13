// Names that classic scripts leave on the global object (tsconfig.browser.json). Only the ones a
// TypeScript file reads have their types declared.

// lib/vendor/markdown-it.min.js (docs/APP_SHELL_SPEC.md 5.1).
declare function markdownit(options?: object): any;

// lib/layered-acrylic.ts, read by boot.ts and the Layered Acrylic Lab.
interface ConlexiconAcrylicMaterial {
  color: string;
  matte: string;
  blur: number;
  luma: number;
  tint: number;
}

interface ConlexiconAcrylicFilter {
  filter: SVGElement;
  setMaterial(material: ConlexiconAcrylicMaterial): void;
}

interface ConlexiconAcrylic {
  winuiDefault: Readonly<Record<"light" | "dark", Readonly<ConlexiconAcrylicMaterial>>>;
  supportsWinuiBackdrop(): boolean;
  createWinuiFilter(id: string): ConlexiconAcrylicFilter;
}

interface Window {
  ConlexiconAcrylic: ConlexiconAcrylic;
}
