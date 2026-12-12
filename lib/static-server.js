const fs = require("node:fs/promises");
const path = require("node:path");
const { sendText } = require("./http-utils");

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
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
  "app.js",
  "app/core/i18n.js",
  "app/core/dom.js",
  "app/core/page-registry.js",
  "app/core/overlays.js",
  "app/core/dialogs.js",
  "app/core/api.js",
  "app/core/context-menu.js",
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
  "app/pages/tags-page.js",
  "styles.css",
  "theme-classic.css",
  "theme-layered-glass.css",
  "theme-liquid-glass.css",
  "lib/layered-acrylic.js",
  "lib/search-normalization-model.js",
  "lib/entity-id.js",
  "lib/tag-model.js",
  "lib/orthography-model.js",
  "lib/morphology-model.js",
  "lib/morphology-draft-model.js",
  "lib/entry-search-model.js",
  "lib/entry-query-model.js",
  "lib/source-reference-model.js",
  "lib/etymology-graph-model.js",
  "lib/ipa-model.js",
  "lib/gloss-model.js",
  "lib/dictionary-data-model.js",
  "lib/query-page-cache.js",
  "lib/exit-autosave.js",
  "lib/liquid-glass-geometry.js",
  "lib/liquid-glass-engine.js",
  "lib/liquid-glass-map-worker.js",
  "lib/vendor/markdown-it.min.js",
  "lib/entry-toolbar-menus.js",
  "lib/entry-sort-control.js",
  "lib/list-navigator.js",
  "lib/root-group-layout.js",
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

function createStaticFileServer({ rootDir, files }) {
  const publicPaths = new Map(files.map((file) => [`/${file}`, path.join(rootDir, file)]));
  publicPaths.set("/", path.join(rootDir, "index.html"));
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
    const content = await fs.readFile(filePath);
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
