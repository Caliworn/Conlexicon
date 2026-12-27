#!/usr/bin/env node
import { record, required } from "./test-assertions.mts";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";

import { ENTRY_SEARCH_FIELD_KEYS } from "../lib/entry-search-model.mts";
import { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";

const ENTRY_PAGE_SIZE = 200;
const ROOT_GROUP_PAGE_SIZE = 100;
const STATIC_SEARCH_FIELDS = ENTRY_SEARCH_FIELD_KEYS.filter((field) => field !== "morphology");

function usage() {
  return [
    "Usage: node scripts/benchmark-query-session-cache.mts --data <sqlite-data-dir> [--id <dictionary-id>] [--query <text>] [--strict-query <text>] [--morphology-query <text>] [--lemma-query <text>] [--runs <count>]",
    "",
    "Measures cold session builds and repeated product-sized entry/root-group windows without modifying dictionary data.",
  ].join("\n");
}

function parseArgs(argv: string[]) {
  const options = {
    data: "", id: "", help: false,
    query: "bdy",
    strictQuery: "body",
    morphologyQuery: "qna",
    lemmaQuery: "ta",
    runs: 5,
  };
  for (let index = 2; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") {
      options.help = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(token + " requires a value");
    switch (token) {
      case "--data": options.data = value; break;
      case "--id": options.id = value; break;
      case "--query": options.query = value; break;
      case "--strict-query": options.strictQuery = value; break;
      case "--morphology-query": options.morphologyQuery = value; break;
      case "--lemma-query": options.lemmaQuery = value; break;
      case "--runs": options.runs = Math.max(1, Number.parseInt(value, 10) || 5); break;
      default: throw new Error("Unknown argument: " + token);
    }
    index++;
  }
  return options;
}

function percentile(values: number[], ratio: number) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ratio))];
}

function rounded(value: number) {
  return Number(value.toFixed(2));
}

type Stats = ReturnType<SqliteDictionaryRepository["querySessionCacheStats"]>;
interface Scenario {
  key: string;
  query?: string;
  fields?: readonly string[];
  fuzzyFields?: readonly string[];
  run(): ReturnType<SqliteDictionaryRepository["queryEntries" | "queryRootGroups"]>;
}

function metricDelta(after: Stats, before: Stats, key: "hits" | "misses" | "builds" | "buildMs") {
  return after[key] - before[key];
}

async function measureScenario(repository: SqliteDictionaryRepository, dictionaryId: string, scenario: Scenario, runs: number) {
  repository.invalidateQuerySessions(dictionaryId);
  const before = repository.querySessionCacheStats();
  const coldStart = performance.now();
  const coldResult = await scenario.run();
  const coldMs = performance.now() - coldStart;
  const hotSamples: number[] = [];
  let lastResult = coldResult;
  for (let run = 0; run < runs; run += 1) {
    const hotStart = performance.now();
    lastResult = await scenario.run();
    hotSamples.push(performance.now() - hotStart);
  }
  const after = repository.querySessionCacheStats();
  return {
    key: scenario.key,
    ...(scenario.fields ? {
      query: scenario.query,
      fields: scenario.fields,
      fuzzyFields: scenario.fuzzyFields,
    } : {}),
    coldMs: rounded(coldMs),
    hotMinMs: rounded(Math.min(...hotSamples)),
    hotMedianMs: rounded(percentile(hotSamples, 0.5)),
    hotMaxMs: rounded(Math.max(...hotSamples)),
    total: lastResult.pageInfo.total,
    returned: lastResult.items.length,
    cache: {
      hits: metricDelta(after, before, "hits"),
      misses: metricDelta(after, before, "misses"),
      builds: metricDelta(after, before, "builds"),
      buildMs: rounded(metricDelta(after, before, "buildMs")),
    },
  };
}

async function main() {
  const options = parseArgs(process.argv);
  if (options.help) {
    console.log(usage());
    return;
  }
  if (!options.data) {
    throw new Error(usage());
  }
  if (!SqliteDictionaryRepository.isRuntimeAvailable()) {
    throw new Error("SQLite runtime is unavailable");
  }

  const dataDir = path.resolve(options.data);
  const index = record(JSON.parse(await fs.readFile(path.join(dataDir, "index.json"), "utf8")));
  const dictionaryId = options.id || index.activeDictionaryId;
  if (typeof dictionaryId !== "string" || !dictionaryId) {
    throw new Error("No dictionary ID was supplied and the data index has no active dictionary.");
  }
  const repository = new SqliteDictionaryRepository({ dataDir });
  try {
    const entryScenario = (key: string, query: string, fields: readonly string[], fuzzyFields: readonly string[]): Scenario => ({
      key,
      query,
      fields,
      fuzzyFields,
      run: () => repository.queryEntries(dictionaryId, {
        q: query,
        fields: fields.join(","),
        fuzzyFields: fuzzyFields.join(","),
        limit: ENTRY_PAGE_SIZE,
      }),
    });
    const scenarios = [
      entryScenario("entries-all-fields-fuzzy", options.query, ENTRY_SEARCH_FIELD_KEYS, ENTRY_SEARCH_FIELD_KEYS),
      entryScenario("entries-static-fields-fuzzy", options.query, STATIC_SEARCH_FIELDS, STATIC_SEARCH_FIELDS),
      entryScenario("entries-morphology-fuzzy", options.morphologyQuery, ["morphology"], ["morphology"]),
      entryScenario("entries-static-fields-strict", options.strictQuery, STATIC_SEARCH_FIELDS, []),
      entryScenario("entries-lemma-strict", options.lemmaQuery, ["lemma"], []),
      {
        key: "root-groups-no-search",
        run: () => repository.queryRootGroups(dictionaryId, {
          limit: ROOT_GROUP_PAGE_SIZE,
        }),
      },
      {
        key: "root-groups-fuzzy-search",
        run: () => repository.queryRootGroups(dictionaryId, {
          q: options.query,
          fields: ENTRY_SEARCH_FIELD_KEYS.join(","),
          fuzzyFields: ENTRY_SEARCH_FIELD_KEYS.join(","),
          limit: ROOT_GROUP_PAGE_SIZE,
        }),
      },
    ];
    const results: Awaited<ReturnType<typeof measureScenario>>[] = [];
    for (const scenario of scenarios) {
      results.push(await measureScenario(repository, dictionaryId, scenario, options.runs));
    }
    console.log(JSON.stringify({
      dictionaryId,
      entryCount: required(await repository.getDictionaryMeta(dictionaryId)).summary.entryCount,
      queries: {
        fuzzy: options.query,
        strict: options.strictQuery,
        morphology: options.morphologyQuery,
        lemma: options.lemmaQuery,
      },
      hotRuns: options.runs,
      windows: {
        entries: ENTRY_PAGE_SIZE,
        rootGroups: ROOT_GROUP_PAGE_SIZE,
      },
      results,
    }, null, 2));
  } finally {
    repository.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
