// Configuration pages use different write scopes. Exercise the prepared
// browser requests through the real HTTP router and SQLite repository.
import { corrupt, record } from "./test-assertions.mts";
import { observeClient } from "./browser-api-contract.mts";
import type { IpaBatch } from "../lib/api-contract.mts";
import type { DictionarySettings } from "../lib/dictionary-data-model.mts";
import { saveTagPreference } from "../app/workspace/tag-api.ts";
import assert from "node:assert/strict";
import { request } from "../app/core/api.ts";
import {
  prepareDictionarySave, prepareFunctionsSave, prepareIpaBatch, prepareIpaSave, prepareSettingsSave,
} from "../app/workspace/config-api.ts";

async function checkConfigApi(port: number) {
  const { fetch } = observeClient(port);
  try {
    const fields = { name: "Forms", language: "Test", description: "original" };
    const creating = prepareDictionarySave("", fields);
    fields.name = "Renamed";
    const created = await creating.send();
    assert.equal(created.name, "Forms");
    const { id } = created;
    assert.equal((await request("GET /api/state", { params: {} })).activeDictionaryId, id);
    const base = `/api/dictionaries/${id}`;
    const read = () => request("GET /api/dictionaries/:id", { params: { id } });
    const before = await read();
    const metadata = await prepareDictionarySave(id, fields).send();
    assert.equal(metadata.id, id);
    assert.equal(metadata.name, fields.name);
    assert.equal(metadata.createdAt, created.createdAt);
    assert.equal(metadata.updatedAt, (await read()).updatedAt);

    const mappings = [{ from: "x", to: "χ", before: "", after: "" }];
    assert.ok(before.settings.ipa);
    const ipa = prepareIpaSave(id, { ...before.settings.ipa, mappings, ipaKeyboard: ["χ", "ɬ"] });
    assert.equal(ipa.path, base + "/settings/ipa");
    assert.deepEqual(record(JSON.parse(ipa.payload)).ipaKeyboard, ["χ", "ɬ"]);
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
    const workspace = await read();
    assert.deepEqual(workspace.morphology, updated.morphology);
    assert.deepEqual(workspace.morphology.functions, functions);
    assert.deepEqual(workspace.settings, saved.settings);
    assert.equal(workspace.name, fields.name);

    const { entry } = await request("POST /api/dictionaries/:id/entries", { params: { id }, body: { lemma: "x" } });
    const batch: IpaBatch = { operation: "generateIpa", mode: "missing" };
    const preview = await prepareIpaBatch(id, { ...batch, dryRun: true }).send();
    assert.deepEqual(preview, { operation: batch.operation, targetCount: 1, dryRun: true });
    const detail = () => request("GET /api/dictionaries/:id/entries/:entryId", { params: { id, entryId: entry.id } });
    assert.equal((await detail()).pronunciation, "");
    const result = await prepareIpaBatch(id, batch).send();
    assert.ok("id" in result);
    assert.equal(result.id, id);
    assert.equal(result.targetCount, 1);
    assert.deepEqual(result.summary, (await read()).summary);
    assert.match((await detail()).pronunciation, /χ/);
    const empty = await prepareIpaBatch(id, batch).send();
    assert.deepEqual(empty, { operation: batch.operation, targetCount: 0, dryRun: false });

    // Each of these writes replaces the whole settings snapshot on the
    // client, including values owned by the other two forms.
    const corruptions: [() => Promise<unknown>, (data: DictionarySettings) => void, RegExp][] = [
      [() => prepareSettingsSave(id, settings).send(), data => { Reflect.deleteProperty(data.search.fields, "lemma"); }, /configuration receipt/],
      [() => ipa.send(), data => { corrupt(data, "ipaKeyboard", null); }, /configuration receipt/],
      [() => ipa.send(), data => { data.ipa.mappings.pop(); }, /configuration receipt/],
      [() => ipa.send(), data => { data.ipa.mappings[0].to = "wrong"; }, /configuration receipt/],
      [() => other.send(), data => {
        data.search.normalization.customRules.push({ canonical: "x", variants: ["y"] });
      }, /configuration receipt/],
      [() => other.send(), data => { data.searchHighlight = true; }, /configuration receipt/],
      [() => other.send(), data => { Reflect.deleteProperty(data.ipa.mappings[0], "before"); }, /configuration receipt/],
      [() => other.send(), data => { corrupt(data.ipa.syllable, "vowels", [null]); }, /configuration receipt/],
      [() => ipa.send(), data => { data.ipaKeyboard = ["wrong"]; }, /configuration receipt/],
      [() => ipa.send(), data => { corrupt(data.search.normalization, "customRules", [{ canonical: "x", variants: [1] }]); }, /configuration receipt/],
      [() => saveTagPreference(id, { entryListTagDisplayLimit: 5 }), data => { data.entryListTagDisplayLimit = 3; }, /tag preference receipt/],
      [() => saveTagPreference(id, { entryListTagDisplayLimit: 5 }), data => { Reflect.deleteProperty(data, "searchHighlight"); }, /tag preference receipt/],
    ];
    for (const [send, damage, message] of corruptions) {
      const receipt = structuredClone(saved);
      damage(receipt.settings);
      globalThis.fetch = async () => Response.json(receipt);
      await assert.rejects(send(), message);
    }

    for (const wrong of [{ leftV: ["a"] }, { ...functions, rightV: [] }]) {
      globalThis.fetch = async () => Response.json({
        ...updated, morphology: { ...updated.morphology, functions: wrong },
      });
      const write = prepareFunctionsSave(id, { ...before.morphology, functions });
      await assert.rejects(write.send(), /configuration receipt/);
    }

    // Reuse the three distinct, real replies from above as corruptions
    // of each other without ever issuing another batch against the server.
    for (const [body, receipt] of [
      [{ ...batch, dryRun: true }, result], [{ ...batch, dryRun: true }, empty],
      [{ ...batch, dryRun: true }, { ...preview, targetCount: -1 }],
      [batch, preview], [batch, null], [batch, { ...result, id: "another" }],
      [batch, { ...result, operation: "other" }], [batch, { ...result, updatedAt: "" }],
      [batch, { ...result, summary: { entryCount: 1 } }], [batch, { ...result, targetCount: 0 }],
      [batch, { ...empty, targetCount: 3 }], [batch, { ...empty, dryRun: undefined }],
    ] satisfies [IpaBatch, unknown][]) {
      globalThis.fetch = async () => Response.json(receipt);
      const batchRequest = prepareIpaBatch(id, body);
      await assert.rejects(batchRequest.send(), body.dryRun ? /IPA batch preview/ : /IPA batch receipt/);
    }
  } finally {
    globalThis.fetch = fetch;
  }
}

export { checkConfigApi };
