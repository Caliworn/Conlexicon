import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { apiError } from "./api-error.mts";
import {
  DEFAULT_INDEX, normalizeUiDensity, normalizeUiLanguage, normalizeUiSkin, normalizeUiTheme, type DictionaryIndex,
} from "./dictionary-model.mts";
import { isDictionaryId } from "./dictionary-conversion-input.mts";
import { normalizedTextMatches } from "./entry-search-model.mts";
import { normalizedOrthographyMatches, type OrthographyFilter } from "./orthography-model.mts";
import { isPlainRecord } from "./plain-record.mts";
import { SQLITE_SCHEMA } from "./sqlite-schema.mts";

export const SQLITE_FUZZY_MATCH_FUNCTION = "conlexicon_fuzzy_match";
// Read the database through a memory map of the file instead of SQLite's page
// cache, which defaults to 2 MB. A search scans the search projections, and a
// large dictionary's are hundreds of megabytes, so the default cache reread
// every page on every search. The map is the operating system's file cache: it
// is not sized per connection and gives memory back under pressure. This is
// SQLite's largest default map; a larger file is mapped up to it and read
// normally beyond. Writes do not go through the map.
const SQLITE_MMAP_SIZE = 0x7fff0000;
export const SQLITE_ORTHOGRAPHY_MATCH_FUNCTION = "conlexicon_orthography_match";

let cachedSqliteModule: typeof import("node:sqlite") | undefined;
let sqliteLoadAttempted = false;

function loadSqliteModule() {
  if (cachedSqliteModule) return cachedSqliteModule;
  try {
    // The built-in can be disabled at startup even on Node versions that ship it.
    const sqlite = process.getBuiltinModule("node:sqlite");
    if (!sqlite) throw Object.assign(new Error("Missing node:sqlite"), { code: "ERR_UNKNOWN_BUILTIN_MODULE" });
    cachedSqliteModule = sqlite;
    return sqlite;
  } catch (error) {
    sqliteLoadAttempted = true;
    const cause = isPlainRecord(error) && (error.code || error.message) || "unknown";
    throw apiError("SQLite runtime is not available", 500, "sqlite_runtime_unavailable", { cause });
  }
}

function registerSqliteFunctions(db: DatabaseSync) {
  db.function(SQLITE_FUZZY_MATCH_FUNCTION, { deterministic: true }, (normalizedValue, normalizedQuery) => (
    normalizedTextMatches(
      String(normalizedValue || ""),
      String(normalizedQuery || ""),
      true,
    ) ? 1 : 0
  ));
  // The query parser validates this pair before binding the two parameters.
  db.function(SQLITE_ORTHOGRAPHY_MATCH_FUNCTION, { deterministic: true }, (lemma, category, value) => (
    normalizedOrthographyMatches(lemma, { category, value } as OrthographyFilter) ? 1 : 0
  ));
}

function isMissingFile(error: unknown) {
  return isPlainRecord(error) && error.code === "ENOENT";
}

// File ownership is per repository instance. The index queue serializes reads
// as well as mutations, including compensation after a database write fails.
export abstract class DictionaryFiles {
  readonly dataDir: string;
  readonly dictionariesDir: string;
  readonly indexPath: string;
  private indexQueue: Promise<unknown> = Promise.resolve();
  private readonly connections = new Map<string, DatabaseSync>();

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.dictionariesDir = path.join(dataDir, "dictionaries");
    this.indexPath = path.join(dataDir, "index.json");
  }

  static isRuntimeAvailable() {
    try {
      loadSqliteModule();
      return true;
    } catch (error) {
      if (isPlainRecord(error) && error.code === "sqlite_runtime_unavailable") return false;
      throw error;
    }
  }

  static runtimeLoadAttempted() {
    return sqliteLoadAttempted;
  }

  async ensureDataStore() {
    await fs.mkdir(this.dictionariesDir, { recursive: true });
    await this.withIndexLock(async () => {
      try {
        await fs.access(this.indexPath);
      } catch (error) {
        if (!isMissingFile(error)) {
          throw error;
        }
        await this.writeIndexFile(DEFAULT_INDEX);
      }
    });
  }

  async dictionaryFileExists(id: string) {
    const file = this.dictionaryPath(id);
    try {
      await fs.access(file);
      return true;
    } catch (error) {
      if (isMissingFile(error)) return false;
      throw error;
    }
  }

  async hasDictionary(id: string) {
    const index = await this.readIndex();
    return index.dictionaryIds.includes(id) && this.dictionaryFileExists(id);
  }

  async requireDictionary(id: string) {
    const index = await this.readIndex();
    return this.requireDictionaryInIndex(id, index);
  }

  async requireDictionaryInIndex(id: string, index: DictionaryIndex) {
    if (!index.dictionaryIds.includes(id) || !await this.dictionaryFileExists(id)) {
      throw apiError("Dictionary not found", 404, "dictionary_not_found");
    }
    return index;
  }

  dictionaryPath(id: string) {
    if (!isDictionaryId(id)) {
      throw apiError("Invalid dictionary id", 400, "invalid_dictionary_id");
    }
    return path.join(this.dictionariesDir, `${id}.sqlite`);
  }

  // A differently cased path may still name the same file. Check its
  // owner without initializing the schema or caching a second connection.
  protected assertImportTarget(id: string) {
    const { DatabaseSync } = loadSqliteModule();
    const db = new DatabaseSync(this.dictionaryPath(id), { readOnly: true });
    try {
      const metadata = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'dictionary_meta'").get();
      const owners = metadata ? db.prepare("SELECT id FROM dictionary_meta LIMIT 2").all() : [];
      if (owners.length !== 1 || owners[0].id !== id) {
        throw apiError("The existing file does not match the dictionary ID", 409, "dictionary_file_conflict");
      }
    } finally {
      db.close();
    }
  }

  openDictionaryDatabase(id: string): DatabaseSync {
    const current = this.connections.get(id);
    if (current) return current;
    const { DatabaseSync } = loadSqliteModule();
    const db = new DatabaseSync(this.dictionaryPath(id));
    try {
      registerSqliteFunctions(db);
      db.exec("PRAGMA foreign_keys = ON;");
      db.exec(`PRAGMA mmap_size = ${SQLITE_MMAP_SIZE};`);
      this.applySchema(db);
    } catch (error) {
      try {
        db.close();
      } catch (closeError) {
        throw new AggregateError([error, closeError], "Database initialization and close failed");
      }
      throw error;
    }
    this.connections.set(id, db);
    return db;
  }

  applySchema(db: DatabaseSync) {
    const columns = db.prepare("PRAGMA table_info(morphology_template_tables)").all();
    if (columns.length && !columns.some(({ name }) => name === "slot_id")) {
      throw apiError("Export this dictionary as JSON with the previous version, then import it into a new database", 409, "incompatible_sqlite_schema");
    }
    db.exec(SQLITE_SCHEMA);
  }

  readIndex() {
    return this.withIndexLock(() => this.readIndexFile());
  }

  // Call only while holding the index lock. Public readers use readIndex().
  async readIndexFile(): Promise<DictionaryIndex> {
    let index: unknown;
    try {
      index = JSON.parse(await fs.readFile(this.indexPath, "utf8"));
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      return { ...DEFAULT_INDEX, dictionaryIds: [] };
    }
    if (!isPlainRecord(index) || !Array.isArray(index.dictionaryIds) || !index.dictionaryIds.every(isDictionaryId)
      || (index.activeDictionaryId != null && typeof index.activeDictionaryId !== "string")) {
      throw apiError("Invalid dictionary index", 500, "system_json_parse");
    }
    return {
      activeDictionaryId: index.activeDictionaryId || "",
      dictionaryIds: index.dictionaryIds,
      uiLanguage: normalizeUiLanguage(index.uiLanguage),
      uiTheme: normalizeUiTheme(index.uiTheme),
      uiSkin: normalizeUiSkin(index.uiSkin),
      uiDensity: normalizeUiDensity(index.uiDensity),
    };
  }

  withIndexLock<T>(fn: () => Promise<T>) {
    const operation = this.indexQueue.then(() => fn(), () => fn());
    this.indexQueue = operation;
    return operation;
  }

  updateIndex(mutator: (index: DictionaryIndex) => DictionaryIndex) {
    return this.withIndexLock(async () => {
      const nextIndex = mutator(await this.readIndexFile());
      await this.writeIndexFile(nextIndex);
      return nextIndex;
    });
  }

  // Call only while holding the index lock, including compensation writes.
  async writeIndexFile(index: DictionaryIndex) {
    const temporaryPath = `${this.indexPath}.tmp`;
    const handle = await fs.open(temporaryPath, "w");
    try {
      await handle.writeFile(`${JSON.stringify(index, null, 2)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporaryPath, this.indexPath);
  }

  closeDictionary(id: string) {
    const db = this.connections.get(id);
    if (db) {
      db.close();
      this.connections.delete(id);
    }
  }

  close() {
    this.connections.forEach((db) => db.close());
    this.connections.clear();
  }
}
