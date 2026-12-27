import type { DictionaryFields, IpaBatch } from "./api-contract.mts";
import type { SqliteDictionaryRepository } from "./sqlite-dictionary-repository.mts";
import { createDictionaryConversionService } from "./dictionary-conversion-service.mts";
import { localDateStamp, REQUEST_BODY_LIMITS } from "./http-utils.mts";
import { routeRequests } from "./http-router.mts";
import { apiError as httpError } from "./api-error.mts";
import { invalidIpaField } from "./dictionary-write-input.mts";
import { isPlainRecord } from "./plain-record.mts";
import { createEntry, createSourceEntry, readEntry, updateEntry } from "./entry-http.mts";
import { createCorpusItem, saveCorpusItem, saveDocs, saveModules } from "./autosave-http.mts";
import { AnalysisFeatureService } from "./analysis-feature-service.mts";
import { QualityResultService } from "./quality-result-service.mts";
import { CorpusQualityService } from "./corpus-quality-service.mts";
import { UI_DENSITIES, UI_SKIN_IDS, assertValidSearchNormalizationRules } from "./dictionary-model.mts";
import { tagRegistryWithAmbiguity } from "./tag-model.mts";

// Other routes pass the raw value to a domain parser with its own error code.
function requestObject(body: unknown) {
  if (!isPlainRecord(body)) {
    throw httpError("Expected a JSON object", 400, "invalid_request_body");
  }
  return body;
}

function dictionaryFields(body: unknown): DictionaryFields {
  const columns = requestObject(body);
  const fields = { name: "", language: "", description: "" };
  for (const key of ["name", "language", "description"] as const) {
    const value = columns[key];
    if (value === undefined) continue;
    if (typeof value !== "string") {
      throw httpError(`Expected a string for ${key}`, 400, "invalid_request_body");
    }
    fields[key] = value;
  }
  return fields;
}

function preferences(body: unknown) {
  const fields = requestObject(body);
  if (Object.hasOwn(fields, "uiLanguage") && fields.uiLanguage !== "zh" && fields.uiLanguage !== "en") {
    throw httpError("Invalid UI language", 400, "invalid_ui_language");
  }
  if (Object.hasOwn(fields, "uiTheme") && fields.uiTheme !== "light" && fields.uiTheme !== "dark") {
    throw httpError("Invalid UI theme", 400, "invalid_ui_theme");
  }
  if (Object.hasOwn(fields, "uiSkin") && !UI_SKIN_IDS.some(skin => skin === fields.uiSkin)) {
    throw httpError("Invalid UI skin", 400, "invalid_ui_skin");
  }
  if (Object.hasOwn(fields, "uiDensity") && !UI_DENSITIES.some(density => density === fields.uiDensity)) {
    throw httpError("Invalid UI density", 400, "invalid_ui_density");
  }
  return fields;
}

function ipaBatch(body: unknown): IpaBatch {
  if (!isPlainRecord(body) || body.operation !== "generateIpa"
    || (body.mode !== "all" && body.mode !== "missing")
    || (body.dryRun !== undefined && typeof body.dryRun !== "boolean")) {
    throw httpError("Invalid entry batch payload", 400, "invalid_entry_batch_payload");
  }
  const { operation, mode, dryRun } = body;
  return { operation, mode, dryRun };
}

// A move names exactly one neighbour; whether it exists and shares the
// group is checked by the repository inside the move.
function corpusMoveFromBody(body: unknown) {
  const invalidMove = (reason: string) => httpError("Invalid corpus move", 400, "invalid_corpus_move", { reason });
  if (!isPlainRecord(body)) {
    throw invalidMove("missing_target");
  }
  const hasBefore = body.beforeItemId !== undefined;
  const hasAfter = body.afterItemId !== undefined;
  if (hasBefore === hasAfter) {
    throw invalidMove(hasBefore ? "both_targets" : "missing_target");
  }
  const target = hasBefore ? body.beforeItemId : body.afterItemId;
  if (typeof target !== "string" || !target) {
    throw invalidMove("invalid_target");
  }
  return hasBefore ? { beforeItemId: target } : { afterItemId: target };
}

function corpusGroupRenameFromBody(body: unknown) {
  if (!isPlainRecord(body) || typeof body.from !== "string" || typeof body.to !== "string" || typeof body.merge !== "boolean") {
    throw httpError("Invalid corpus group rename", 400, "invalid_corpus_group_rename");
  }
  const from = body.from.trim();
  const to = body.to.trim();
  if (!from || from === to) {
    throw httpError("Invalid corpus group rename", 400, "invalid_corpus_group_rename");
  }
  return { from, to, merge: body.merge };
}

function corpusListQuery(searchParams: URLSearchParams) {
  const group = searchParams.get("group");
  const offset = searchParams.has("offset") ? Number(searchParams.get("offset")) : 0;
  const limit = searchParams.has("limit") ? Number(searchParams.get("limit")) : 100;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
    throw httpError("Invalid corpus query", 400, "invalid_corpus_query");
  }
  return {
    q: searchParams.get("q") || "",
    ...(group === null ? {} : { group }),
    offset,
    limit,
  };
}

function moduleValue(body: unknown, key: "settings" | "ipa" | "docs" | "morphology") {
  return isPlainRecord(body) && body[key] !== undefined ? body[key] : body;
}

interface Services {
  repository: SqliteDictionaryRepository;
  conversionService?: ReturnType<typeof createDictionaryConversionService>;
  analysisFeatureService?: AnalysisFeatureService;
  qualityResultService?: QualityResultService;
  corpusQualityService?: CorpusQualityService;
}

export function createApiRouter({
  repository,
  conversionService = createDictionaryConversionService(),
  analysisFeatureService = new AnalysisFeatureService({ repository }),
  qualityResultService = new QualityResultService({ repository }),
  corpusQualityService = new CorpusQualityService({ repository }),
}: Services) {
  return routeRequests({
    "GET /api/state": () => repository.readState(),

    "PUT /api/preferences": async ({ read }) => repository.updatePreferences(preferences(await read())),

    "GET /api/export": async ({ query, reply }) => {
      const exported = conversionService.exportDictionarySnapshot(await repository.exportDictionary(query.get("dictionaryId")), {
        format: query.get("format") || "json",
        profile: query.get("profile") || "legacy-json",
      });
      const name = `conlexicon-${exported.payload.id}-${localDateStamp()}.${exported.extension}`;
      reply.headers["Content-Disposition"] = `attachment; filename="${name}"`;
      return exported.payload;
    },

    "POST /api/import": async ({ read, query }) => {
      const regenerateId = query.get("regenerateId") === "true";
      const { dictionary } = conversionService.importDictionaryFromJsonPayload(
        await read(REQUEST_BODY_LIMITS.import),
        { profile: query.get("profile") || "legacy-json", regenerateId },
      );
      // The conversion has already assigned the replacement ID. Never overwrite on regeneration.
      const overwrite = !regenerateId && query.get("overwrite") === "true";
      await repository.importDictionary(dictionary, { overwrite });
      return repository.readState();
    },

    "POST /api/dictionaries": async ({ read, reply }) => {
      const fields = dictionaryFields(await read());
      reply.status = 201;
      const dictionary = await repository.createDictionary({ ...fields, entries: [] });
      return { ...dictionary, tagRegistry: tagRegistryWithAmbiguity(dictionary.tagRegistry) };
    },

    "POST /api/dictionaries/:id/activate": async ({ params }) => {
      await repository.activateDictionary(params.id);
      return repository.readState();
    },

    "POST /api/dictionaries/:id/autosave": async ({ params, read }) => {
      const body = await read(REQUEST_BODY_LIMITS.module);
      const { docs, corpusItem } = isPlainRecord(body) ? body : {};
      return saveModules(repository, params.id, docs, corpusItem);
    },

    "GET /api/dictionaries/:id": ({ params }) => repository.getDictionaryWorkspace(params.id),

    "DELETE /api/dictionaries/:id": async ({ params }) => {
      await repository.deleteDictionary(params.id);
      return repository.readState();
    },

    "PUT /api/dictionaries/:id/meta": async ({ params, read }) =>
      repository.updateMetadata(params.id, dictionaryFields(await read())),

    "PUT /api/dictionaries/:id/docs": async ({ params, read }) =>
      saveDocs(repository, params.id, moduleValue(await read(REQUEST_BODY_LIMITS.module), "docs")),

    "PUT /api/dictionaries/:id/settings": async ({ params, read }) => {
      const value = moduleValue(await read(), "settings");
      if (!isPlainRecord(value)) throw httpError("Invalid settings payload", 400, "invalid_settings_payload");
      assertValidSearchNormalizationRules(value);
      return repository.updateSettings(params.id, value);
    },

    "PUT /api/dictionaries/:id/morphology": async ({ params, read }) => {
      const body = await read(REQUEST_BODY_LIMITS.module);
      const value = moduleValue(body, "morphology");
      if (!isPlainRecord(body) || !isPlainRecord(value)) {
        throw httpError("Invalid morphology payload", 400, "invalid_morphology_payload");
      }
      const { confirmReferenceRemoval, confirmedReferences, coordinateMappings } = body;
      return repository.saveMorphology(params.id, value, { confirmReferenceRemoval, confirmedReferences, coordinateMappings });
    },

    "PUT /api/dictionaries/:id/settings/ipa": async ({ params, read }) => {
      const body = await read();
      const ipa = moduleValue(body, "ipa");
      const keyboard = isPlainRecord(body) ? body.ipaKeyboard : undefined;
      if (invalidIpaField(ipa, keyboard)) {
        throw httpError("Invalid IPA settings payload", 400, "invalid_ipa_settings_payload");
      }
      return repository.updateIpaSettings(params.id, ipa, keyboard);
    },

    "POST /api/dictionaries/:id/morphology/assignment-preview": async ({ params, read }) =>
      repository.previewMorphologyAssignment(params.id, await read(REQUEST_BODY_LIMITS.module)),

    "POST /api/dictionaries/:id/entries/batch": async ({ params, read }) =>
      repository.batchUpdateEntries(params.id, ipaBatch(await read())),

    "POST /api/dictionaries/:id/entries/create-source": async ({ params, read, reply }) => {
      reply.status = 201;
      return createSourceEntry(repository, params.id, await read());
    },

    "GET /api/dictionaries/:id/entries": ({ params, query }) =>
      repository.queryEntries(params.id, Object.fromEntries(query)),

    "POST /api/dictionaries/:id/entries": async ({ params, read, reply }) => {
      reply.status = 201;
      return createEntry(repository, params.id, await read());
    },

    "PATCH /api/dictionaries/:id/entries": async ({ params, read }) => {
      const body = await read(REQUEST_BODY_LIMITS.module);
      if (!isPlainRecord(body) || !Array.isArray(body.updates)
        || (body.settings !== undefined && !isPlainRecord(body.settings))) {
        throw httpError("Invalid entry updates payload", 400, "invalid_entry_updates_payload");
      }
      const options = body.settings === undefined ? {} : { settings: body.settings };
      if (options.settings) {
        assertValidSearchNormalizationRules(options.settings);
      }
      return repository.patchEntries(params.id, body.updates, options);
    },

    "POST /api/dictionaries/:id/entries/filter-facts": async ({ params, read }) =>
      repository.getEntryFilterFacts(params.id, await read()),

    "POST /api/dictionaries/:id/source-candidates/query": async ({ params, read }) =>
      repository.querySourceCandidates(params.id, await read()),

    // Keep /entry-overview separate: imported entry IDs are free-form.
    "GET /api/dictionaries/:id/entry-overview": ({ params, query }) =>
      repository.getEntryQueryOverview(params.id, Object.fromEntries(query)),

    "GET /api/dictionaries/:id/entries/:entryId/location": ({ params, query }) =>
      repository.locateEntryQueryWindow(params.id, params.entryId, Object.fromEntries(query)),

    "GET /api/dictionaries/:id/tag-registry": ({ params }) => repository.getTagRegistry(params.id),

    "POST /api/dictionaries/:id/tag-registry/changes": async ({ params, read }) =>
      repository.changeTagRegistry(params.id, await read()),

    "POST /api/dictionaries/:id/analysis/query": async ({ params, read }) =>
      repository.queryAnalysis(params.id, await read()),

    "POST /api/dictionaries/:id/analysis/features/location": async ({ params, read }) =>
      analysisFeatureService.location(params.id, await read()),

    "POST /api/dictionaries/:id/analysis/features/query": async ({ params, read }) =>
      analysisFeatureService.query(params.id, await read()),

    "GET /api/dictionaries/:id/corpus/groups": ({ params }) => repository.getCorpusGroups(params.id),

    "GET /api/dictionaries/:id/corpus/items": ({ params, query }) =>
      repository.queryCorpusItems(params.id, corpusListQuery(query)),

    "POST /api/dictionaries/:id/corpus/items": async ({ params, read, reply }) => {
      const body = await read();
      const { item, afterItemId } = isPlainRecord(body) ? body : {};
      reply.status = 201;
      return createCorpusItem(repository, params.id, item, afterItemId);
    },

    "POST /api/dictionaries/:id/corpus/groups/rename": async ({ params, read }) =>
      repository.renameCorpusGroup(params.id, corpusGroupRenameFromBody(await read())),

    "GET /api/dictionaries/:id/corpus/expex": ({ params, query }) => {
      const group = query.get("group");
      if (group === null) throw httpError("Invalid corpus query", 400, "invalid_corpus_query");
      return repository.corpusGroupExpex(params.id, group);
    },

    "POST /api/dictionaries/:id/corpus/items/:itemId/move": async ({ params, read }) =>
      repository.moveCorpusItem(params.id, params.itemId, corpusMoveFromBody(await read())),

    "GET /api/dictionaries/:id/corpus/items/:itemId/links": ({ params }) =>
      repository.getCorpusItemLinks(params.id, params.itemId),

    "DELETE /api/dictionaries/:id/corpus/items/:itemId/links/:definitionId": ({ params }) =>
      repository.unlinkCorpusItem(params.id, params.itemId, params.definitionId),

    "GET /api/dictionaries/:id/corpus/items/:itemId": ({ params }) =>
      repository.getCorpusItem(params.id, params.itemId),

    "PUT /api/dictionaries/:id/corpus/items/:itemId": async ({ params, read }) => {
      const body = await read();
      return saveCorpusItem(repository, params.id, params.itemId, isPlainRecord(body) ? body.item : undefined);
    },

    "DELETE /api/dictionaries/:id/corpus/items/:itemId": ({ params, query }) =>
      repository.deleteCorpusItem(params.id, params.itemId, { unlink: query.get("unlink") === "true" }),

    "POST /api/dictionaries/:id/quality/location": async ({ params, read }) => {
      const body = await read();
      if (isCorpusQuality(body)) {
        throw httpError("Corpus quality has no entry location", 400, "invalid_quality_item_kind");
      }
      return qualityResultService.location(params.id, body);
    },

    "POST /api/dictionaries/:id/quality/query": async ({ params, read }) => {
      const body = await read();
      return isCorpusQuality(body)
        ? corpusQualityService.query(params.id, body)
        : qualityResultService.query(params.id, body);
    },

    "GET /api/dictionaries/:id/root-groups": ({ params, query }) =>
      repository.queryRootGroups(params.id, Object.fromEntries(query)),

    "GET /api/dictionaries/:id/root-group-overview": ({ params, query }) =>
      repository.getRootGroupQueryOverview(params.id, Object.fromEntries(query)),

    "GET /api/dictionaries/:id/root-groups/location": ({ params, query }) => {
      const options = Object.fromEntries(query);
      const entryId = options.entryId?.trim();
      if (!entryId) throw httpError("Entry location target is required", 400, "invalid_entry_location_target");
      return repository.locateRootGroupQueryWindow(params.id, entryId, options);
    },

    "GET /api/dictionaries/:id/root-groups/:rootId/entries": ({ params, query }) =>
      repository.queryRootGroupEntries(params.id, params.rootId, Object.fromEntries(query)),

    "GET /api/dictionaries/:id/entry-relations/:entryId": ({ params }) =>
      repository.getEntryRelations(params.id, params.entryId),

    "GET /api/dictionaries/:id/entries/:entryId": ({ params }) => readEntry(repository, params.id, params.entryId),

    "PUT /api/dictionaries/:id/entries/:entryId": async ({ params, read }) =>
      updateEntry(repository, params.id, params.entryId, await read()),

    "DELETE /api/dictionaries/:id/entries/:entryId": async ({ params }) => {
      const { updatedAt, summary } = await repository.deleteEntry(params.id, params.entryId);
      return { updatedAt, summary };
    },
  });
}

function isCorpusQuality(body: unknown) {
  return isPlainRecord(body) && isPlainRecord(body.source) && body.source.type === "corpusQuality";
}
