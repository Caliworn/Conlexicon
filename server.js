const cache = require("node:module").enableCompileCache();

try {
  require("./dist/server/server.mjs").start(cache, process.env, __dirname);
} catch (cause) {
  throw new Error("Cannot load Conlexicon. Run npm ci and npm run build.", { cause });
}
