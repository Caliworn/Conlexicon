import * as fs from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import * as path from "node:path";
import { BUILD_HELP, CLIENT_DIR, InvalidBuild, digest, readBuild, serverVersion } from "./build-files.mts";
import { sendText } from "./http-utils.mts";
import { isPlainRecord } from "./plain-record.mts";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
};

export const PUBLIC_STATIC_FILES = Object.freeze([
  "index.html",
  "liquid-glass-lab.html",
  "control-gallery.html",
  "layered-acrylic-lab.html",
  "lib/layered-acrylic.js",
  "boot.js",
  "liquid-glass-lab.js",
  "control-gallery.js",
  "layered-acrylic-lab.js",
  "styles.css",
  "theme-classic.css",
  "theme-layered-glass.css",
  "theme-liquid-glass.css",
  "lib/liquid-glass-geometry.mjs",
  "lib/liquid-glass-engine.mjs",
  "lib/liquid-glass-map-worker.mjs",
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

export { CLIENT_DIR };
export const CLIENT_SCRIPT = /^client\/[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]{8}\.js$/;
const MAIN_SCRIPT = /^client\/main-[a-zA-Z0-9_-]{8}\.js$/;

// Re-read for watch builds. Never resolve a URL or an arbitrary manifest
// path against the repository. Only direct children of client/ are scripts.
export async function clientScripts(rootDir: string, expected?: string) {
  const content = await fs.readFile(path.join(rootDir, CLIENT_DIR, "client.json"));
  if (expected !== undefined && digest(content) !== expected) throw new InvalidBuild("Mismatched client manifest.");
  return validateClientFiles(JSON.parse(content.toString("utf8")));
}

export function validateClientFiles(files: unknown): string[] {
  if (!Array.isArray(files) || !files.every((file: unknown) => typeof file === "string" && CLIENT_SCRIPT.test(file))
    || files.filter(file => MAIN_SCRIPT.test(file)).length !== 1 || new Set(files).size !== files.length) {
    throw new InvalidBuild("Invalid client build. Run npm run build.");
  }
  return files;
}

async function checkFile(file: string) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || !stat.size) throw new InvalidBuild("Expected a non-empty client file.");
}

// Publishing an incomplete build should give a readable error on the first
// request, not an empty app with a broken import several requests later.
export async function readClientPage(directory: string, files: readonly string[], expected?: Record<string, string>) {
  await Promise.all([...PUBLIC_STATIC_FILES, ...files].map(async file => {
    const name = path.join(directory, file);
    await checkFile(name);
    // Catch corrupt startup code before sending HTML. Large fonts and
    // pictures are checked when requested, never read just for a page load.
    if (expected && file.endsWith(".js") && digest(await fs.readFile(name)) !== expected[file]) {
      throw new InvalidBuild("Mismatched client script.");
    }
  }));
  const html = await fs.readFile(path.join(directory, "index.html"));
  if (!html.includes(`src="${files.find(file => MAIN_SCRIPT.test(file))}"`)) {
    throw new InvalidBuild("Mismatched client files.");
  }
  // The build plugin writes one such link per eager import. Do not require
  // a preload for future lazy chunks, but never serve a stale preload.
  for (const [, href] of html.toString("utf8").matchAll(/<link rel="modulepreload" href="([^"]+)"/g)) {
    if (!files.includes(href)) throw new InvalidBuild("Missing preloaded client script.");
  }
  return html;
}

export function createStaticFileServer(rootDir: string, runningVersion: string) {
  const clientRoot = path.join(rootDir, CLIENT_DIR);
  return async function serveStatic(request: IncomingMessage, response: ServerResponse, url: URL) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendText(response, 405, "Method not allowed");
      return;
    }
    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const hashed = CLIENT_SCRIPT.test(file);
    if (!hashed && !PUBLIC_STATIC_FILES.includes(file)) return sendText(response, 404, "Not found");
    let content: Buffer;
    try {
      // A client-only rebuild can be picked up on refresh. A different
      // server entry (including its hashed imports) needs a manual restart.
      const build = await readBuild(rootDir);
      if (serverVersion(build) !== runningVersion) {
        return sendText(response, 503, "Conlexicon server changed. Restart the server before refreshing.");
      }
      if (file === "index.html") {
        content = await readClientPage(clientRoot, await clientScripts(rootDir, build.client["client.json"]), build.client);
      } else {
        if (hashed && !(await clientScripts(rootDir, build.client["client.json"])).includes(file)) {
          return sendText(response, 404, "Not found");
        }
        const filePath = path.join(clientRoot, file);
        await checkFile(filePath);
        content = await fs.readFile(filePath);
      }
      if (digest(content) !== build.client[file]) throw new InvalidBuild("Mismatched client asset.");
    } catch (error) {
      const missing = isPlainRecord(error) && (error.code === "ENOENT" || error.code === "EISDIR" || error.code === "ENOTDIR");
      if (!(missing || error instanceof InvalidBuild || error instanceof SyntaxError)) throw error;
      return sendText(response, 503, "Conlexicon client missing or incomplete. " + BUILD_HELP);
    }
    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(file)],
      "Content-Length": content.length,
      "Cache-Control": hashed ? "private, max-age=31536000, immutable" : "no-cache",
    });
    response.end(request.method === "HEAD" ? undefined : content);
  };
}
