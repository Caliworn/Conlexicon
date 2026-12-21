// Configuration pages use different write scopes. Exercise the prepared
// browser requests through the real HTTP router and SQLite repository.
const assert = require("node:assert/strict");
const { api } = require("../app/core/api.ts");
const {
  prepareDictionarySave, prepareFunctionsSave, prepareIpaBatch, prepareIpaSave, prepareSettingsSave,
} = require("../app/workspace/config-api.ts");

async function checkConfigApi(port) {
  const fetch = globalThis.fetch;
  globalThis.fetch = (path, init) => fetch(new URL(path, `http://127.0.0.1:${port}`), init);
  try {
    const fields = { name: "Forms", language: "Test", description: "original" };
    const creating = prepareDictionarySave("", fields);
    fields.name = "Renamed";
    const created = await creating.send();
    assert.equal(created.name, "Forms");
    const { id } = created;
    assert.equal((await api("/api/state")).activeDictionaryId, id);
    const base = `/api/dictionaries/${id}`;
    const before = await api(base);
    const metadata = await prepareDictionarySave(id, fields).send();
    assert.equal(metadata.id, id);
    assert.equal(metadata.name, fields.name);
    assert.equal(metadata.createdAt, created.createdAt);
    assert.equal(metadata.updatedAt, (await api(base)).updatedAt);

    const mappings = [{ from: "x", to: "χ", before: "", after: "" }];
    const ipa = prepareIpaSave(id, { ...before.settings.ipa, mappings, ipaKeyboard: ["χ", "ɬ"] });
    assert.equal(ipa.path, base + "/settings/ipa");
    assert.deepEqual(JSON.parse(ipa.payload).ipaKeyboard, ["χ", "ɬ"]);
    const configured = await ipa.send();
    assert.deepEqual(configured.settings.ipa.mappings, mappings);
    const settings = { ...configured.settings, ipa: before.settings.ipa, searchHighlight: false, extraField: "kept" };
    const other = prepareSettingsSave(id, settings);
    settings.searchHighlight = true;
    const saved = await other.send();
    assert.equal(saved.settings.searchHighlight, false);
    assert.equal(saved.settings.extraField, "kept");
    assert.deepEqual(saved.settings.ipa, configured.settings.ipa, "other settings preserve the saved IPA rules");
    assert.deepEqual(saved.settings.ipaKeyboard, ["χ", "ɬ"]);

    const functions = { leftV: ["a"], rightV: ["o"] };
    const updated = await prepareFunctionsSave(id, { ...before.morphology, functions }).send();
    const workspace = await api(base);
    assert.deepEqual(workspace.morphology, updated.morphology);
    assert.deepEqual(workspace.morphology.functions, functions);
    assert.deepEqual(workspace.settings, saved.settings);
    assert.equal(workspace.name, fields.name);

    const { entry } = await api(base + "/entries", { method: "POST", body: JSON.stringify({ lemma: "x" }) });
    const batch = { operation: "generateIpa", mode: "missing" };
    const preview = await prepareIpaBatch(id, { ...batch, dryRun: true }).send();
    assert.deepEqual(preview, { operation: batch.operation, targetCount: 1, dryRun: true });
    const detail = () => api(base + "/entries/" + entry.id);
    assert.equal((await detail()).pronunciation, "");
    const result = await prepareIpaBatch(id, batch).send();
    assert.equal(result.id, id);
    assert.equal(result.targetCount, 1);
    assert.deepEqual(result.summary, (await api(base)).summary);
    assert.match((await detail()).pronunciation, /χ/);
    const empty = await prepareIpaBatch(id, batch).send();
    assert.deepEqual(empty, { operation: batch.operation, targetCount: 0, dryRun: false });
  } finally {
    globalThis.fetch = fetch;
  }
}

module.exports = { checkConfigApi };
