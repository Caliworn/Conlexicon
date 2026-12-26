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
  "styles.css",
  "theme-classic.css",
  "theme-layered-glass.css",
  "theme-liquid-glass.css",
  "lib/layered-acrylic.ts",
  "lib/liquid-glass-geometry.mts",
  "lib/liquid-glass-engine.mts",
  "lib/liquid-glass-map-worker.mts",
  "lib/vendor/markdown-it.min.js",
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

const CLIENT_DIR = "dist/conlexicon";
const CLIENT_SCRIPT = /^client\/[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]{8,}\.js$/;

// Re-read for watch builds. Never resolve a URL or an arbitrary manifest
// path against the repository. Only direct children of client/ are scripts.
async function clientScripts(rootDir) {
  const files = JSON.parse(await fs.readFile(path.join(rootDir, CLIENT_DIR, "client.json"), "utf8"));
  if (!Array.isArray(files) || !files.length || !files.every(file => typeof file === "string" && CLIENT_SCRIPT.test(file))) {
    throw new Error("Invalid client build. Run npm run build.");
  }
  return files;
}

function createStaticFileServer({ rootDir, files }) {
  const publicPaths = new Map(files.map((file) => [`/${file}`, path.join(rootDir, file)]));
  const clientRoot = path.join(rootDir, CLIENT_DIR);
  publicPaths.set("/", path.join(clientRoot, "index.html"));
  publicPaths.set("/index.html", publicPaths.get("/"));
  const readStripped = createTypeScriptStripper();
  return async function serveStatic(request, response, url) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendText(response, 405, "Method not allowed");
      return;
    }
    let filePath = publicPaths.get(url.pathname);
    const script = url.pathname.slice(1);
    if (url.pathname === "/" || url.pathname === "/index.html" || CLIENT_SCRIPT.test(script)) {
      try {
        const scripts = await clientScripts(rootDir);
        if (scripts.includes(script)) filePath = path.join(clientRoot, script);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        sendText(response, 503, "Conlexicon client missing. Run npm ci and npm run build.");
        return;
      }
    }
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
      "Cache-Control": "no-cache",
    });
    response.end(request.method === "HEAD" ? undefined : content);
  };
}

module.exports = {
  CLIENT_DIR,
  clientScripts,
  createStaticFileServer,
  PUBLIC_STATIC_FILES,
};
