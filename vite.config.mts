import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { defineConfig, transformWithOxc } from "vite";
import vue from "@vitejs/plugin-vue";
import { CLIENT_DIR, PUBLIC_STATIC_FILES, validateClientFiles } from "./lib/static-server.mts";

// Keep the original script tags, including the parser-blocking first paint.
// Oxc rewrites relative ESM imports with the same .ts → .js and .mts → .mjs mapping.
const entry = "ui/main.ts";
function sourceName(file: string) {
  return file.startsWith("lib/vendor/") ? file : file.replace(/\.(m?)js$/, ".$1ts");
}

async function staticAsset(file: string) {
  const name = sourceName(file);
  if (file.endsWith(".html")) {
    return readFileSync(name, "utf8").replace(/(<script\b[^>]*\bsrc="[^"]+)\.ts"/g,
      (tag: string, prefix: string) => tag.includes(`src="${entry}"`) ? tag : prefix + '.js"');
  }
  if (name === file) return readFileSync(name);
  const { code } = await transformWithOxc(readFileSync(name, "utf8"), name, {
    target: "es2022", sourcemap: false, typescript: { rewriteImportExtensions: "rewrite" },
  });
  if (file === "boot.js" || file === "lib/layered-acrylic.js") new Script(code, { filename: file });
  return code;
}

export default defineConfig({
  publicDir: false,
  plugins: [
    vue(),
    {
      name: "conlexicon-client",
      buildStart() {
        for (const file of PUBLIC_STATIC_FILES) this.addWatchFile(sourceName(file));
      },
      async generateBundle(_, bundle) {
        const main = Object.values(bundle).filter(file => file.type === "chunk").find(chunk => chunk.isEntry);
        if (!main) this.error("Missing application entry");
        const files = validateClientFiles(Object.keys(bundle));
        // Fetch the eager dependencies in parallel. A future dynamic import
        // must not turn into a first-paint dependency.
        const eager = new Set<string>();
        const visit = (chunk: { imports: readonly string[] }) => {
          for (const name of chunk.imports) {
            if (eager.has(name)) continue;
            const dependency = bundle[name];
            if (dependency?.type !== "chunk") this.error("Missing local chunk " + name);
            eager.add(name);
            visit(dependency);
          }
        };
        visit(main);
        const dependencies = [...eager].sort()
          .map(name => `    <link rel="modulepreload" href="${name}">`).join("\n");
        this.emitFile({ type: "asset", fileName: "client.json", source: JSON.stringify(files) });
        for (const fileName of PUBLIC_STATIC_FILES) {
          let source = await staticAsset(fileName);
          if (fileName === "index.html") {
            const src = 'src="' + entry + '"';
            if (typeof source !== "string" || !source.includes(src)) this.error("Missing application entry");
            source = source.replace(src, 'src="' + main.fileName + '"').replace("  </head>", dependencies + "\n  </head>");
          }
          this.emitFile({ type: "asset", fileName, source });
        }
      },
    },
  ],
  build: {
    outDir: CLIENT_DIR,
    emptyOutDir: false,
    target: "es2022",
    rolldownOptions: {
      input: entry,
      output: {
        // Preserve diagnostic stack frames for failed refreshes in production.
        keepNames: true,
        // Preserve the graph direction: runtime, shared models, application
        // code, and the Vue UI. Every chunk is local and content-addressed.
        codeSplitting: {
          groups: [
            { name: "vue", test: /[\\/]node_modules[\\/]/, priority: 30 },
            { name: "models", test: /[\\/]lib[\\/]/, priority: 20 },
            { name: "workbench", test: /[\\/]workbench\.ts$/, priority: 10 },
          ],
        },
        entryFileNames: "client/[name]-[hash:8].js",
        chunkFileNames: "client/[name]-[hash:8].js",
      },
    },
  },
});
