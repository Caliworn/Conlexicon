import { apiError } from "./api-error.mts";
import type { DictionaryExport } from "./api-contract.mts";
import { normalizeImportedDictionary, type DictionarySnapshot } from "./dictionary-model.mts";
import { migrateLegacyDictionaryPayload } from "./legacy-dictionary-migration.mts";

const JSON_EXPORT_PROFILES = new Set(["legacy-json", "portable-json"]);

interface ImportOptions {
  profile?: string | null;
  sourceProfile?: string | null;
  regenerateId?: boolean;
}

interface ExportOptions {
  format?: string | null;
  profile?: string | null;
}

function normalizeExportFormat(value: unknown) {
  return String(value || "json").trim().toLowerCase();
}

function normalizeJsonExportProfile(value: unknown) {
  return String(value || "legacy-json").trim().toLowerCase();
}

export function parseLegacyJsonDictionary(payload: unknown, options: ImportOptions = {}) {
  const profile = normalizeJsonExportProfile(options.profile || options.sourceProfile);
  if (!JSON_EXPORT_PROFILES.has(profile)) {
    throw apiError("Unsupported import profile", 400, "unsupported_import_profile", { profile });
  }
  const migration = migrateLegacyDictionaryPayload(payload, { regenerateId: options.regenerateId });
  return {
    dictionary: normalizeImportedDictionary(migration.dictionary),
    report: {
      sourceProfile: profile,
      warnings: migration.report.warnings,
      repairs: migration.report.repairs,
    },
  };
}

export function importDictionaryFromJsonPayload(payload: unknown, options: ImportOptions = {}) {
  return parseLegacyJsonDictionary(payload, options);
}

export function exportDictionarySnapshot<T extends DictionaryExport | DictionarySnapshot>(dictionary: T, options: ExportOptions = {}) {
  const format = normalizeExportFormat(options.format);
  if (format !== "json") {
    throw apiError("Unsupported export format", 400, "unsupported_export_format", { format });
  }

  const profile = normalizeJsonExportProfile(options.profile);
  if (!JSON_EXPORT_PROFILES.has(profile)) {
    throw apiError("Unsupported export profile", 400, "unsupported_export_profile", { profile });
  }

  return {
    format,
    profile,
    extension: "json",
    mediaType: "application/json",
    payload: dictionary,
  };
}

export function createDictionaryConversionService() {
  return {
    parseLegacyJsonDictionary,
    importDictionaryFromJsonPayload,
    exportDictionarySnapshot,
  };
}
