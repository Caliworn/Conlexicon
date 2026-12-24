const fs = require("node:fs/promises");
const { stripTypeScriptTypes } = require("node:module");
const path = require("node:path");
const { sendText } = require("./http-utils");

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
  ".mts": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
};

const PUBLIC_STATIC_FILES = Object.freeze([
  "index.html",
  "liquid-glass-lab.html",
  "control-gallery.html",
  "layered-acrylic-lab.html",
  "boot.ts",
  "liquid-glass-lab.ts",
  "control-gallery.ts",
  "layered-acrylic-lab.ts",
  "app.js",
  "app/core/i18n.js",
  "app/core/dom.js",
  "app/core/config-form.ts",
  "app/core/page-registry.ts",
  "app/core/overlays.ts",
  "app/core/dialogs.js",
  "app/core/api.ts",
  "app/core/context-menu.js",
  "app/workspace/autosave-api.ts",
  "app/workspace/config-api.ts",
  "app/workspace/config-save.ts",
  "app/workspace/corpus-api.ts",
  "app/workspace/dictionaries.ts",
  "app/workspace/dictionary-api.ts",
  "app/workspace/draft-saves.ts",
  "app/workspace/entry-api.ts",
  "app/workspace/entry-conditions.ts",
  "app/workspace/entry-edit.ts",
  "app/workspace/entry-filters.ts",
  "app/workspace/entry-query-api.ts",
  "app/workspace/entry-query.ts",
  "app/workspace/entry-reads.ts",
  "app/workspace/entry-writes.ts",
  "app/workspace/query-windows.ts",
  "app/workspace/quick-entry.ts",
  "app/workspace/root-group-query-api.ts",
  "app/workspace/root-group-query.ts",
  "app/components/definition-form.js",
  "app/components/gloss-view.js",
  "app/components/lexical-network.js",
  "app/components/morphology-view.js",
  "app/components/quick-entry.js",
  "app/components/report-view.js",
  "app/components/source-editor.js",
  "app/pages/analysis-page.js",
  "app/pages/corpus-page.js",
  "app/pages/docs-page.js",
  "app/pages/editor-page.js",
  "app/pages/ipa-page.js",
  "app/pages/manager-page.js",
  "app/pages/morphology-functions-page.js",
  "app/pages/morphology-template-page.js",
  "app/pages/quality-page.js",
  "app/pages/settings-page.js",
  "app/pages/tags-page.ts",
  "styles.css",
  "theme-classic.css",
  "theme-layered-glass.css",
  "theme-liquid-glass.css",
  "lib/layered-acrylic.ts",
  "lib/search-normalization-model.mts",
  "lib/entity-id.mts",
  "lib/tag-model.mts",
  "lib/orthography-model.mts",
  "lib/plain-record.mts",
  "lib/morphology-model.mts",
  "lib/morphology-draft-model.mts",
  "lib/entry-search-model.mts",
  "lib/entry-query-model.mts",
  "lib/source-reference-model.mts",
  "lib/ipa-model.mts",
  "lib/gloss-model.mts",
  "lib/dictionary-data-model.mts",
  "lib/entry-edit-model.mts",
  "lib/query-page-cache.mts",
  "lib/exit-autosave.mts",
  "lib/liquid-glass-geometry.mts",
  "lib/liquid-glass-engine.mts",
  "lib/liquid-glass-map-worker.mts",
  "lib/vendor/markdown-it.min.js",
  "lib/entry-toolbar-menus.mts",
  "lib/entry-sort-control.mts",
  "lib/list-navigator.mts",
  "lib/query-window-heights.mts",
  "lib/root-group-layout.mts",
  "assets/fonts/noto-sans/NotoSans-Variable.ttf",
  "assets/fonts/noto-sans-mono/NotoSansMono-Variable.ttf",
  "assets/fonts/charis/Charis-Regular.ttf",
  "assets/fonts/charis/Charis-Bold.ttf",
  "assets/fonts/charis/Charis-Italic.ttf",
  "assets/fonts/charis/Charis-BoldItalic.ttf",
  "assets/layered-glass/acrylic-grain-light.png",
  "assets/layered-glass/acrylic-grain-dark.png",
  "assets/layered-glass/acrylic-grain-winui.png",
  "assets/liquid-glass-lab/interior.jpg",
  "assets/liquid-glass-lab/diamond-valley-lake-poppies.jpg",
  "assets/liquid-glass-lab/whangarei-falls-footbridge.jpg",
  "assets/liquid-glass-lab/turquoise-shallow-water-rocks.jpg",
  "assets/liquid-glass-lab/people-in-dry-grass-field.jpg",
]);

const TYPESCRIPT_EXTENSIONS = new Set([".ts", ".mts"]);

// The browser runs only JavaScript, so a TypeScript file is served with its types stripped
// (docs/TYPESCRIPT_PLAN.md 2.2). Strip mode replaces them with whitespace, so lines and columns
// stay those of the source. A result is kept until the file's modification time or size changes;
// a file that does not strip throws (a 500), and nothing is kept, so the next request after the
// fix strips again.
function createTypeScriptStripper() {
  const stripped = new Map();
  return async function readStripped(filePath) {
    const { mtimeMs, size } = await fs.stat(filePath);
    const cached = stripped.get(filePath);
    if (cached?.mtimeMs === mtimeMs && cached.size === size) {
      return cached.content;
    }
    const source = await fs.readFile(filePath, "utf8");
    const content = Buffer.from(stripTypeScriptTypes(source, { mode: "strip" }));
    stripped.set(filePath, { mtimeMs, size, content });
    return content;
  };
}

function createStaticFileServer({ rootDir, files }) {
  const publicPaths = new Map(files.map((file) => [`/${file}`, path.join(rootDir, file)]));
  publicPaths.set("/", path.join(rootDir, "index.html"));
  const readStripped = createTypeScriptStripper();
  return async function serveStatic(request, response, url) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendText(response, 405, "Method not allowed");
      return;
    }
    const filePath = publicPaths.get(url.pathname);
    if (!filePath) {
      sendText(response, 404, "Not found");
      return;
    }
    const content = TYPESCRIPT_EXTENSIONS.has(path.extname(filePath))
      ? await readStripped(filePath)
      : await fs.readFile(filePath);
    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(filePath)],
      "Content-Length": content.length,
    });
    response.end(request.method === "HEAD" ? undefined : content);
  };
}

module.exports = {
  createStaticFileServer,
  PUBLIC_STATIC_FILES,
};
