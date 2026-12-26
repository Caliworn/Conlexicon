#!/usr/bin/env node
// Run the production server with a disposable generated dictionary. This
// path deliberately ignores inherited data, port and LAN configuration.
const { parseArgs } = require("node:util");
const { startServer } = require("../e2e/support/server.js");

async function main() {
  const { values } = parseArgs({ options: {
    port: { type: "string", default: "0" },
    entries: { type: "string", default: "60" },
    help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("npm run demo -- [--entries 60] [--port 0]");
    return;
  }
  if (!/^\d+$/.test(values.port) || Number(values.port) > 65535) throw new Error("Expected --port 0 to 65535");
  if (!/^[1-9]\d*$/.test(values.entries)) throw new Error("Expected a positive --entries count");

  const stopped = Promise.withResolvers();
  for (const event of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(event, () => stopped.resolve("stop"));
  const server = await startServer({ entryCount: Number(values.entries), port: Number(values.port) });
  try {
    const response = await fetch(server.url);
    if (!response.ok) throw new Error(await response.text());
    await response.body?.cancel();
    console.log("Conlexicon Vue 3   " + server.url);
    console.log("Temporary SQLite demo (" + values.entries + " entries)   " + server.dataDir);
    console.log("Press Ctrl+C to stop and remove the temporary dictionary. Export any edits you want to keep first.");
    const reason = await Promise.race([stopped.promise, server.closed]);
    if (reason !== "stop" && reason) throw new Error("The demo server stopped with code " + reason);
  } finally {
    await server.stop();
  }
}

main().catch(error => {
  console.error(error.message || error);
  process.exitCode = 1;
});
