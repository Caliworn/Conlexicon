import assert from "node:assert/strict";

// A LAN page served over plain HTTP has getRandomValues but no randomUUID.
// Set up the environment before loading either module in the fresh process.
const webCrypto = globalThis.crypto;
Object.defineProperty(globalThis, "crypto", {
  configurable: true,
  value: { getRandomValues: webCrypto.getRandomValues.bind(webCrypto) },
});
const dataModel = await import("../lib/dictionary-data-model.mts");
const { createTable } = await import("../lib/morphology-draft-model.mts");
const { normalizeMorphology } = await import("../lib/morphology-model.mts");
assert.match(dataModel.uid("entry"), /^entry-[0-9a-f-]{36}$/);
assert.match(dataModel.ensureEntityId("", "def"), /^def-[0-9a-f-]{36}$/);
const { tableId } = createTable(normalizeMorphology());
assert.match(tableId, /^mtable-[0-9a-f-]{36}$/, "morphology drafts create IDs without randomUUID()");
