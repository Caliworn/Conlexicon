// Names that classic scripts leave on the global object (tsconfig.browser.json). Only the ones a
// TypeScript file reads have their types declared.

// lib/vendor/markdown-it.min.js (docs/APP_SHELL_SPEC.md 5.1).
// Narrow subset of the bundled markdown-it API used for safe block rendering.
interface MarkdownToken {
  type: string;
  nesting: -1 | 0 | 1;
  level: number;
  map: [number, number] | null;
  hidden: boolean;
  attrSet(name: string, value: string): void;
}
interface MarkdownOptions { html: false; linkify: false; typographer: false }
interface MarkdownRenderer {
  rules: {
    link_open?: (tokens: MarkdownToken[], index: number, options: MarkdownOptions,
      env: object, renderer: MarkdownRenderer) => string;
  };
  renderToken(tokens: MarkdownToken[], index: number, options: MarkdownOptions): string;
  render(tokens: MarkdownToken[], options: MarkdownOptions, env: object): string;
}
declare function markdownit(options: MarkdownOptions): {
  options: MarkdownOptions;
  renderer: MarkdownRenderer;
  validateLink(url: string): boolean;
  parse(input: string, env: object): MarkdownToken[];
};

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
