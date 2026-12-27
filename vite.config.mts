import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import {
  FIRST_PAINT_CACHE, FIRST_PAINT_SCRIPTS, prepareFirstPaintScript, validateClientFiles,
} from "./lib/static-server.mts";

// Leave the parser-blocking preferences and acrylic scripts in place. The labs and
// the product share the same explicitly served local CSS, fonts and worker.
const entry = "ui/main.ts";
export default defineConfig({
  publicDir: false,
  plugins: [
    vue(),
    {
      name: "conlexicon-client",
      buildStart() {
        this.addWatchFile("index.html");
        for (const name of FIRST_PAINT_SCRIPTS) this.addWatchFile(name);
      },
      generateBundle(_, bundle) {
        const main = Object.values(bundle).filter(file => file.type === "chunk").find(chunk => chunk.isEntry);
        const html = readFileSync("index.html", "utf8");
        const src = 'src="' + entry + '"';
        if (!main || !html.includes(src)) this.error("Missing application entry");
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
        this.emitFile({ type: "asset", fileName: "index.html",
          source: html.replace(src, 'src="' + main.fileName + '"').replace("  </head>", dependencies + "\n  </head>") });
        this.emitFile({ type: "asset", fileName: "client.json", source: JSON.stringify(files) });
        const firstPaint = Object.fromEntries(FIRST_PAINT_SCRIPTS.map(name => [
          name, prepareFirstPaintScript(readFileSync(name, "utf8")),
        ]));
        this.emitFile({ type: "asset", fileName: FIRST_PAINT_CACHE, source: JSON.stringify(firstPaint) });
      },
    },
  ],
  build: {
    outDir: "dist/conlexicon",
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
