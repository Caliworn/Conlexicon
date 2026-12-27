import { hash } from "node:crypto";
import type { Stats } from "node:fs";
import * as fs from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import * as path from "node:path";
import { sendText } from "./http-utils.mts";
import { isPlainRecord } from "./plain-record.mts";

const contentTypes: Record<string, string> = {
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

export const FIRST_PAINT_SCRIPTS = Object.freeze(["lib/layered-acrylic.ts", "boot.ts"]);
export const FIRST_PAINT_CACHE = "first-paint.json";

// Keep the classic scripts at their original URLs and positions. The
// server can skip starting Node's type stripper on the first page load.
function firstPaintKey(source: string, script: string) {
  return hash("sha256", JSON.stringify([source, script]));
}

export function prepareFirstPaintScript(source: string) {
  const script = stripTypeScriptTypes(source, { mode: "strip" });
  return { key: firstPaintKey(source, script), script };
}

async function firstPaintScript(clientRoot: string, name: string, source: string) {
  let cache: unknown;
  try {
    cache = JSON.parse(await fs.readFile(path.join(clientRoot, FIRST_PAINT_CACHE), "utf8"));
  } catch (error) {
    // Watch builds may replace the cache between reads. Strip the current
    // source in that case, just as when it has changed since the build.
    if (error instanceof SyntaxError || (isPlainRecord(error) && error.code === "ENOENT")) return;
    throw error;
  }
  const item = isPlainRecord(cache) ? cache[name] : null;
  if (isPlainRecord(item) && typeof item.script === "string" && item.key === firstPaintKey(source, item.script)) {
    return item.script;
  }
}

export const PUBLIC_STATIC_FILES = Object.freeze([
  "index.html",
  "liquid-glass-lab.html",
  "control-gallery.html",
  "layered-acrylic-lab.html",
  ...FIRST_PAINT_SCRIPTS,
  "liquid-glass-lab.ts",
  "control-gallery.ts",
  "layered-acrylic-lab.ts",
  "styles.css",
  "theme-classic.css",
  "theme-layered-glass.css",
  "theme-liquid-glass.css",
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
// (docs/API_CONTRACT.md). Strip mode replaces them with whitespace, so lines and columns
// stay those of the source. A result is kept until the file's modification time or size changes;
// a file that does not strip throws (a 500), and nothing is kept, so the next request after the
// fix strips again.
function createTypeScriptStripper(clientRoot: string) {
  const stripped = new Map<string, { mtimeMs: number; size: number; content: Buffer }>();
  return async function readStripped(filePath: string, name: string) {
    const { mtimeMs, size } = await fs.stat(filePath);
    const cached = stripped.get(filePath);
    if (cached?.mtimeMs === mtimeMs && cached.size === size) {
      return cached.content;
    }
    const source = await fs.readFile(filePath, "utf8");
    const prepared = FIRST_PAINT_SCRIPTS.includes(name) ? await firstPaintScript(clientRoot, name, source) : undefined;
    const content = Buffer.from(prepared ?? stripTypeScriptTypes(source, { mode: "strip" }));
    stripped.set(filePath, { mtimeMs, size, content });
    return content;
  };
}

export const CLIENT_DIR = "dist/conlexicon";
const CLIENT_SCRIPT = /^client\/[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]{8}\.js$/;
const MAIN_SCRIPT = /^client\/main-[a-zA-Z0-9_-]{8}\.js$/;
class InvalidBuild extends Error {}

// Re-read for watch builds. Never resolve a URL or an arbitrary manifest
// path against the repository. Only direct children of client/ are scripts.
export async function clientScripts(rootDir: string) {
  return validateClientFiles(JSON.parse(await fs.readFile(path.join(rootDir, CLIENT_DIR, "client.json"), "utf8")));
}

export function validateClientFiles(files: unknown): string[] {
  if (!Array.isArray(files) || !files.every((file: unknown) => typeof file === "string" && CLIENT_SCRIPT.test(file))
    || files.filter(file => MAIN_SCRIPT.test(file)).length !== 1 || new Set(files).size !== files.length) {
    throw new InvalidBuild("Invalid client build. Run npm run build.");
  }
  return files;
}

function isClientScript(stat: Stats) {
  return stat.isFile() && stat.size > 0;
}

// Publishing an incomplete build should give a readable error on the first
// request, not an empty app with a broken import several requests later.
export async function readClientPage(directory: string, files: readonly string[]) {
  const [html, ...scripts] = await Promise.all([
    fs.readFile(path.join(directory, "index.html")),
    ...files.map(file => fs.lstat(path.join(directory, file))),
  ]);
  if (!scripts.every(isClientScript) || !html.includes(`src="${files.find(file => MAIN_SCRIPT.test(file))}"`)) {
    throw new InvalidBuild("Mismatched client files.");
  }
  // The build plugin writes one such link per eager import. Do not require
  // a preload for future lazy chunks, but never serve a stale preload.
  for (const [, href] of html.toString("utf8").matchAll(/<link rel="modulepreload" href="([^"]+)"/g)) {
    if (!files.includes(href)) throw new InvalidBuild("Missing preloaded client script.");
  }
  return html;
}

export function createStaticFileServer({ rootDir, files }: { rootDir: string; files: readonly string[] }) {
  const publicPaths = new Map(files.map((file) => [`/${file}`, path.join(rootDir, file)]));
  const clientRoot = path.join(rootDir, CLIENT_DIR);
  const readStripped = createTypeScriptStripper(clientRoot);
  return async function serveStatic(request: IncomingMessage, response: ServerResponse, url: URL) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendText(response, 405, "Method not allowed");
      return;
    }
    let filePath: string;
    const script = url.pathname.slice(1);
    const entry = url.pathname === "/" || url.pathname === "/index.html";
    const hashed = CLIENT_SCRIPT.test(script);
    let content: Buffer;
    if (entry || hashed) {
      try {
        const files = await clientScripts(rootDir);
        if (entry) {
          filePath = path.join(clientRoot, "index.html");
          content = await readClientPage(clientRoot, files);
        } else {
          if (!files.includes(script)) return sendText(response, 404, "Not found");
          filePath = path.join(clientRoot, script);
          if (!isClientScript(await fs.lstat(filePath))) throw new InvalidBuild("Expected a client script.");
          content = await fs.readFile(filePath);
        }
      } catch (error) {
        const missing = isPlainRecord(error) && (error.code === "ENOENT" || error.code === "EISDIR" || error.code === "ENOTDIR");
        if (!(missing || error instanceof InvalidBuild || error instanceof SyntaxError)) throw error;
        sendText(response, 503, "Conlexicon client missing or incomplete. Run npm ci and npm run build.");
        return;
      }
    } else {
      const file = publicPaths.get(url.pathname);
      if (!file) return sendText(response, 404, "Not found");
      filePath = file;
      content = TYPESCRIPT_EXTENSIONS.has(path.extname(filePath))
        ? await readStripped(filePath, script)
        : await fs.readFile(filePath);
    }
    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(filePath)],
      "Content-Length": content.length,
      "Cache-Control": hashed ? "private, max-age=31536000, immutable" : "no-cache",
    });
    response.end(request.method === "HEAD" ? undefined : content);
  };
}
