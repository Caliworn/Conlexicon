#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { assertMigrationTarget } from "./data-directories.mts";

import {
  normalizeUiDensity,
  normalizeUiLanguage,
  normalizeUiSkin,
  normalizeUiTheme,
} from "../lib/dictionary-model.mts";
import { createDictionaryConversionService } from "../lib/dictionary-conversion-service.mts";
import { isDictionaryId } from "../lib/dictionary-conversion-input.mts";
import { isPlainRecord } from "../lib/plain-record.mts";
import { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";

function usage() {
  return [
    "Usage: node scripts/migrate-json-data-to-sqlite.mts --from <json-data-dir> --to <sqlite-data-dir>",
    "",
    "Migrates a legacy JSON data directory into a new SQLite data directory.",
    "The source directory is read-only; the target directory must be empty or not exist.",
  ].join("\n");
}

function parseArgs(argv: readonly string[]) {
  const args: { help?: boolean; from?: string; to?: string } = {};
  for (let index = 2; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === "--help" || item === "-h") {
      args.help = true;
      continue;
    }
    if (item === "--from" || item === "--to") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`${item} requires a path`);
      }
      args[item === "--from" ? "from" : "to"] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${item}`);
  }
  return args;
}

async function directoryExists(directoryPath: string) {
  try {
    const stat = await fs.stat(directoryPath);
    return stat.isDirectory();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

type ConversionService = ReturnType<typeof createDictionaryConversionService>;
type ImportReport = ReturnType<ConversionService["importDictionaryFromJsonPayload"]>["report"];

interface MigrationOptions {
  sourceDataDir: string;
  targetDataDir: string;
  conversionService?: Pick<ConversionService, "importDictionaryFromJsonPayload">;
}

interface DictionaryReport extends Pick<ImportReport, "warnings" | "repairs"> {
  id: string;
  name: string;
  status: "pending" | "migrated" | "failed";
  entryCount: number;
  error?: { code: string; message: string };
}

function dictionaryReportBase(id: string): DictionaryReport {
  return {
    id,
    name: "",
    status: "pending",
    entryCount: 0,
    warnings: [],
    repairs: [],
  };
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const raw = await fs.readFile(filePath, "utf8");
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in ${path.basename(filePath)}`, { cause: error });
  }
}

async function readLegacyDataIndex(sourceDataDir: string) {
  const source = await readJsonFile(path.join(sourceDataDir, "index.json"));
  if (!isPlainRecord(source) || !Array.isArray(source.dictionaryIds)) {
    throw new Error("Invalid source index.json: expected a dictionaryIds array");
  }
  const dictionaryIds: unknown[] = source.dictionaryIds;
  return {
    activeDictionaryId: typeof source.activeDictionaryId === "string" ? source.activeDictionaryId : "",
    dictionaryIds,
    uiLanguage: normalizeUiLanguage(source.uiLanguage),
    uiTheme: normalizeUiTheme(source.uiTheme),
    uiSkin: normalizeUiSkin(source.uiSkin),
    uiDensity: normalizeUiDensity(source.uiDensity),
  };
}

function legacyDictionaryPath(sourceDataDir: string, dictionaryId: unknown) {
  if (!isDictionaryId(dictionaryId)) {
    throw Object.assign(new Error("Invalid dictionary ID in source index.json"), { code: "invalid_dictionary_id" });
  }
  return path.join(sourceDataDir, "dictionaries", `${dictionaryId}.json`);
}

async function migrateJsonDataDirectoryToSqlite({
  sourceDataDir,
  targetDataDir,
  conversionService = createDictionaryConversionService(),
}: MigrationOptions) {
  if (!sourceDataDir || !targetDataDir) {
    throw new Error("Both sourceDataDir and targetDataDir are required");
  }
  if (!SqliteDictionaryRepository.isRuntimeAvailable()) {
    throw new Error("SQLite runtime is unavailable in this Node.js version");
  }

  const sourceResolved = path.resolve(sourceDataDir);
  const targetResolved = path.resolve(targetDataDir);
  if (!(await directoryExists(sourceResolved))) {
    throw new Error(`Source data directory does not exist: ${sourceResolved}`);
  }
  await assertMigrationTarget(sourceResolved, targetResolved);

  const targetRepository = new SqliteDictionaryRepository({ dataDir: targetResolved });
  const startedAt = new Date().toISOString();
  const dictionaries: DictionaryReport[] = [];
  const report = {
    kind: "conlexicon-json-to-sqlite-migration",
    startedAt,
    finishedAt: "",
    sourceDataDir: sourceResolved,
    targetDataDir: targetResolved,
    sourceActiveDictionaryId: "",
    targetActiveDictionaryId: "",
    migratedCount: 0,
    failedCount: 0,
    dictionaries,
  };

  try {
    const sourceIndex = await readLegacyDataIndex(sourceResolved);
    report.sourceActiveDictionaryId = sourceIndex.activeDictionaryId;
    await targetRepository.ensureDataStore();

    const migratedIds: string[] = [];
    let migratedActiveId = "";
    for (const [index, dictionaryId] of sourceIndex.dictionaryIds.entries()) {
      const itemReport = dictionaryReportBase(typeof dictionaryId === "string" ? dictionaryId : `dictionaryIds[${index}]`);
      report.dictionaries.push(itemReport);
      try {
        const rawPayload = await readJsonFile(legacyDictionaryPath(sourceResolved, dictionaryId));
        const { dictionary, report: importReport } = conversionService.importDictionaryFromJsonPayload(rawPayload, {
          profile: "legacy-json",
        });
        itemReport.name = dictionary.name || "";
        itemReport.entryCount = dictionary.entries.length;
        itemReport.warnings = importReport.warnings;
        itemReport.repairs = importReport.repairs;
        // Two source files can declare the same target. Keep the first
        // successful import, and keep the source ID for failed report rows.
        const saved = await targetRepository.importDictionary(dictionary, { overwrite: false });
        itemReport.id = saved.id;
        itemReport.status = "migrated";
        migratedIds.push(saved.id);
        if (dictionaryId === sourceIndex.activeDictionaryId) migratedActiveId = saved.id;
        report.migratedCount += 1;
      } catch (error) {
        itemReport.status = "failed";
        const fields = isPlainRecord(error) ? error : {};
        itemReport.error = {
          code: typeof fields.code === "string" && fields.code || "migration_error",
          message: typeof fields.message === "string" && fields.message || String(error),
        };
        report.failedCount += 1;
      }
    }

    const activeDictionaryId = migratedActiveId || migratedIds[0] || "";
    await targetRepository.updateIndex(() => ({
      activeDictionaryId,
      dictionaryIds: migratedIds,
      uiLanguage: sourceIndex.uiLanguage,
      uiTheme: sourceIndex.uiTheme,
      uiSkin: sourceIndex.uiSkin,
      uiDensity: sourceIndex.uiDensity,
    }));
    report.targetActiveDictionaryId = activeDictionaryId;
    report.finishedAt = new Date().toISOString();
    return report;
  } finally {
    targetRepository.close();
  }
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(usage());
    return;
  }
  if (!args.from || !args.to) {
    throw new Error(`${usage()}\n\nMissing --from or --to`);
  }
  const report = await migrateJsonDataDirectoryToSqlite({
    sourceDataDir: args.from,
    targetDataDir: args.to,
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.failedCount) {
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error && error.message || error);
    process.exitCode = 1;
  });
}

export {
  migrateJsonDataDirectoryToSqlite,
  parseArgs,
};
