import assert from "node:assert/strict";
import { Readable } from "node:stream";

import type { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";
import { createDictionaryConversionService } from "../lib/dictionary-conversion-service.mts";
import { DEFAULT_INDEX, normalizeDictionary } from "../lib/dictionary-model.mts";
import { createTempSqliteRepository } from "./sqlite-check-utils.mts";
import { routeIO } from "./http-test-utils.mts";
import { record } from "./test-assertions.mts";
import {
  readRequestBody,
  REQUEST_BODY_LIMITS,
} from "../lib/http-utils.mts";

function requestFrom(chunks: Buffer[], contentLength?: number) {
  const headers = contentLength === undefined ? {} : { "content-length": String(contentLength) };
  return Object.assign(Readable.from(chunks), { headers });
}

async function assertTooLarge(promise: Promise<unknown>, limitBytes: number) {
  await assert.rejects(promise, (reason) => {
    const error = record(reason);
    assert.equal(error.status, 413);
    assert.equal(error.code, "request_body_too_large");
    assert.deepEqual(error.details, { limitBytes });
    return true;
  });
}

async function callRoute(method: string, pathname: string, rawBody: string, {
  repository, conversionService,
}: {
  repository: Partial<SqliteDictionaryRepository>;
  conversionService?: Partial<ReturnType<typeof createDictionaryConversionService>>;
}) {
  const context = await createTempSqliteRepository("conlexicon-limits-");
  try {
    return await routeIO(method, rawBody).run({
      repository: Object.assign(context.repository, repository),
      conversionService: { ...createDictionaryConversionService(), ...conversionService },
    }, pathname);
  } finally {
    await context.cleanup();
  }
}

async function main() {
  assert.deepEqual(REQUEST_BODY_LIMITS, {
    default: 5 * 1024 * 1024,
    module: 32 * 1024 * 1024,
    import: 64 * 1024 * 1024,
  });

  assert.deepEqual(
    await readRequestBody(requestFrom([Buffer.from('{"ok":true}')]), { maxBytes: 16 }),
    { ok: true },
  );
  await assertTooLarge(
    readRequestBody(requestFrom([Buffer.from("{}")], 17), { maxBytes: 16 }),
    16,
  );
  await assertTooLarge(
    readRequestBody(requestFrom([Buffer.from('{"a":'), Buffer.from("1}")]), { maxBytes: 6 }),
    6,
  );
  await assertTooLarge(
    readRequestBody(requestFrom([Buffer.from('{"a":1}')], 2), { maxBytes: 6 }),
    6,
  );

  const padding = "x".repeat(REQUEST_BODY_LIMITS.default);
  const defaultBody = JSON.stringify({ padding });
  for (const [method, suffix] of [["POST", ""], ["PUT", "/existing"], ["POST", "/create-source"]]) {
    await assertTooLarge(
      callRoute(method, `/api/dictionaries/dict-test/entries${suffix}`, defaultBody, {
        repository: { saveEntry: async () => assert.fail("oversized entry reached repository") },
      }),
      REQUEST_BODY_LIMITS.default,
    );
  }
  await assertTooLarge(
    callRoute("PUT", "/api/preferences", defaultBody, {
      repository: { updatePreferences: async () => assert.fail("oversized preferences reached repository") },
    }),
    REQUEST_BODY_LIMITS.default,
  );

  const docsBody = JSON.stringify({ docs: { padding } });
  const docsResult = await callRoute("PUT", "/api/dictionaries/dict-test/docs", docsBody, {
    repository: {
      async saveDocs(id, docs) {
        return { id, updatedAt: "2026-07-19T00:00:00.000Z", docs: { markdown: "", ...docs } };
      },
    },
  });
  assert.equal(docsResult.handled, true);
  assert.equal(docsResult.statusCode, 200);

  // A preview carries the match rules of a morphology module, which saves under the module limit.
  const previewResult = await callRoute("POST", "/api/dictionaries/dict-test/morphology/assignment-preview", JSON.stringify({ slots: [], padding }), {
    repository: {
      async previewMorphologyAssignment() {
        return { changedEntryCount: 0, gainedByTable: [], lostByTable: [], sampleEntries: [] };
      },
    },
  });
  assert.equal(previewResult.statusCode, 200);

  let imported = false;
  const importResult = await callRoute("POST", "/api/import", defaultBody, {
    repository: {
      async importDictionary() {
        imported = true;
        return normalizeDictionary({ id: "dict-test" });
      },
      async readState() {
        return { ...DEFAULT_INDEX, activeDictionaryId: "dict-test", dictionaries: [] };
      },
    },
    conversionService: {
      importDictionaryFromJsonPayload() {
        return { dictionary: normalizeDictionary({ id: "dict-test" }), report: { sourceProfile: "legacy-json", warnings: [], repairs: [] } };
      },
    },
  });
  assert.equal(importResult.handled, true);
  assert.equal(importResult.statusCode, 200);
  assert.equal(imported, true);

  console.log("HTTP request limit checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
