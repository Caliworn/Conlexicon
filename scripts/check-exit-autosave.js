#!/usr/bin/env node
// The exit /autosave request (lib/exit-autosave.mts): one body for all the pages' fragments, and a
// keepalive fetch when the browser refuses the beacon. The pages' fragments and the exit events
// themselves are covered in the browser (e2e/saves.spec.js); a docs draft and a saved corpus item
// cannot both be unsaved there, because leaving either page saves it.
const assert = require("node:assert/strict");
const { sendExitAutosave } = require("../lib/exit-autosave.mts");
const { prepareAutosave } = require("../app/workspace/autosave-api.ts");

async function main() {
  assert.equal(prepareAutosave("one", [null, null], "now"), null, "Nothing to send makes no request");

  const docs = { docs: { markdown: "edited docs" } };
  const corpusItem = { corpusItem: { id: "existing", name: "", group: "story", content: "edited item" } };
  const request = prepareAutosave("dict one", [docs, null, corpusItem], "2026-12-12T00:00:00.000Z");
  assert.equal(request.path, "/api/dictionaries/dict%20one/autosave");
  assert.deepEqual(JSON.parse(request.payload), {
    updatedAt: "2026-12-12T00:00:00.000Z",
    docs: { markdown: "edited docs" },
    corpusItem: { id: "existing", name: "", group: "story", content: "edited item" },
  }, "Docs and a saved item share one body");

  const beacons = [];
  const fetches = [];
  const fetch = (url, options) => {
    fetches.push({ url, ...options });
    return Promise.resolve();
  };
  sendExitAutosave(request, { navigator: { sendBeacon: (url, blob) => beacons.push({ url, blob }) > 0 }, fetch });
  assert.equal(beacons.length, 1);
  assert.equal(fetches.length, 0, "An accepted beacon sends nothing else");
  assert.equal(beacons[0].url, request.path);
  assert.equal(beacons[0].blob.type, "application/json");
  assert.equal(await beacons[0].blob.text(), request.payload);

  sendExitAutosave(request, { navigator: { sendBeacon: () => false }, fetch });
  sendExitAutosave(request, { navigator: {}, fetch });
  assert.equal(fetches.length, 2, "A refused or missing beacon falls back to fetch");
  for (const sent of fetches) {
    assert.deepEqual(sent, {
      url: request.path,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: request.payload,
      keepalive: true,
    });
  }
  console.log("Exit autosave checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
