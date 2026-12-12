// Names that lib/ classic scripts leave on the global object, as app/ modules use them
// (tsconfig.browser.json). Only the ones a TypeScript file reads have their types declared.

// lib/vendor/markdown-it.min.js (docs/APP_SHELL_SPEC.md 5.1).
declare function markdownit(options?: object): any;

interface Window {
  // TypeScript infers the shape from the UMD factory; its parameters are any.
  ConlexiconTags: typeof import("../lib/tag-model.js");
}
