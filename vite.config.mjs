import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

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
      },
      generateBundle(_, bundle) {
        const main = Object.values(bundle).find(chunk => chunk.type === "chunk" && chunk.isEntry);
        const html = readFileSync("index.html", "utf8");
        const src = 'src="' + entry + '"';
        if (!main || !html.includes(src)) this.error("Missing application entry");
        const files = Object.keys(bundle);
        this.emitFile({ type: "asset", fileName: "index.html",
          source: html.replace(src, 'src="' + main.fileName + '"') });
        this.emitFile({ type: "asset", fileName: "client.json", source: JSON.stringify(files) });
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
        entryFileNames: "client/[name]-[hash].js",
        chunkFileNames: "client/[name]-[hash].js",
      },
    },
  },
});
