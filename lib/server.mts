import { constants, flushCompileCache, type EnableCompileCacheResult } from "node:module";
import * as path from "node:path";
import { readBuild, serverVersion, verifyServer } from "./build-files.mts";
import { createHttpServer, listeningPort } from "./http-server.mts";
import { SqliteDictionaryRepository } from "./sqlite-dictionary-repository.mts";

// server.js enables the compile cache before loading the ESM graph and
// supplies its own directory. Neither the output layout nor cwd sets the default.
export async function start(cache: EnableCompileCacheResult, env: NodeJS.ProcessEnv, rootDir: string) {
  if (cache.status === constants.compileCacheStatus.FAILED) {
    console.warn(`Compile cache unavailable, starting without it: ${cache.message}`);
  }
  if (!SqliteDictionaryRepository.isRuntimeAvailable()) {
    throw new Error("SQLite repository requires a Node runtime with node:sqlite support");
  }

  const build = await readBuild(rootDir);
  await verifyServer(rootDir, build);
  const dataDir = env.CONLEXICON_DATA_DIR ? path.resolve(env.CONLEXICON_DATA_DIR) : path.join(rootDir, "data");
  const port = Number(env.PORT || 4173);
  const lanDebug = env.CONLEXICON_LAN_DEBUG;
  const repository = new SqliteDictionaryRepository({ dataDir });
  await repository.ensureDataStore();
  const { server, listenHost, lanAddresses } = createHttpServer({
    repository, rootDir, lanDebug, serverVersion: serverVersion(build),
  });
  server.listen(port, listenHost, () => {
    // Node normally writes the cache on exit. Ctrl+C can bypass that step.
    flushCompileCache();
    const actualPort = listeningPort(server);
    console.log(`Conlexicon running at http://localhost:${actualPort} (sqlite repository)`);
    if (lanDebug === "1") {
      const addresses = lanAddresses.map(address => `http://${address}:${actualPort}`).join(", ");
      console.warn(`LAN DEBUG: ${addresses || "(no non-internal IPv4 addresses)"}. `
        + "Any device on the LAN can read and write this data directory. Use a temporary CONLEXICON_DATA_DIR.");
    }
  });
}
