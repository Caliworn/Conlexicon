import { performance } from "node:perf_hooks";
import { AnalysisFeatureService } from "../lib/analysis-feature-service.mts";
import { normalizeDictionary } from "../lib/dictionary-model.mts";
import * as ipaModel from "../lib/ipa-model.mts";
import assert from "node:assert/strict";
import {
  createTempSqliteRepository,
  requireSqliteRuntime,
} from "./sqlite-check-utils.mts";

const SOURCE = {
  type: "ipaAutoCompare",
  version: 1,
  options: {},
};
const DISTRIBUTION_SOURCE = {
  type: "ipaDistribution",
  version: 1,
  options: {},
};

function benchmarkSizes() {
  const source = process.env.CONLEXICON_FEATURE_BENCHMARK_SIZES || "10000,30000";
  return [...new Set(source.split(",")
    .map((value) => Number.parseInt(value.trim(), 10))
    .filter((value) => Number.isSafeInteger(value) && value > 0))];
}

function request(category: string, searchText = "") {
  return {
    source: SOURCE,
    view: {
      category,
      search: {
        text: searchText,
        fields: ["lemma", "pronunciation"],
        fuzzyFields: [],
      },
      sort: "lemmaAsc",
    },
    page: { limit: 200 },
  };
}

function distributionRequest(category: string, value: string, searchText = "") {
  return {
    source: DISTRIBUTION_SOURCE,
    view: {
      category,
      value,
      search: {
        text: searchText,
        fields: ["lemma", "pronunciation"],
        fuzzyFields: [],
      },
      sort: "lemmaAsc",
    },
    page: { limit: 200 },
  };
}

function benchmarkDictionary(size: number) {
  return normalizeDictionary({
    id: `dict-feature-benchmark-${size}`,
    name: `Feature benchmark ${size}`,
    language: "Benchmark",
    entries: Array.from({ length: size }, (_, index) => {
      const lemma = `tata${String(index).padStart(6, "0")}`;
      const generated = ipaModel.generateIpaFromLemma(lemma);
      return {
        id: `entry-feature-benchmark-${index}`,
        lemma,
        pronunciation: index % 10 === 0 ? `${generated.slice(0, -1)}x/` : generated,
      };
    }),
  });
}

async function measure(label: string, callback: () => ReturnType<AnalysisFeatureService["query"]>) {
  const startedAt = performance.now();
  const result = await callback();
  assert.ok("pageInfo" in result);
  return {
    label,
    elapsedMs: Number((performance.now() - startedAt).toFixed(1)),
    total: result.pageInfo.total,
    cache: result.diagnostics.cache,
    viewCache: result.diagnostics.viewCache,
  };
}

async function benchmarkSize(size: number) {
  const { repository, cleanup } = await createTempSqliteRepository(`conlexicon-feature-benchmark-${size}-`);
  try {
    const dictionary = benchmarkDictionary(size);
    const importStartedAt = performance.now();
    await repository.importDictionarySnapshot(dictionary);
    const importMs = performance.now() - importStartedAt;
    const service = new AnalysisFeatureService({ repository });
    const rows = [
      await measure("cold strict", () => service.query(dictionary.id, request("strictMismatch"))),
      await measure("warm strict", () => service.query(dictionary.id, request("strictMismatch"))),
      await measure("category switch", () => service.query(dictionary.id, request("looseMismatch"))),
      await measure("search view", () => service.query(dictionary.id, request("strictMismatch", "999"))),
      await measure("distribution cold unit", () => service.query(
        dictionary.id,
        distributionRequest("unit", "t"),
      )),
      await measure("distribution warm unit", () => service.query(
        dictionary.id,
        distributionRequest("unit", "t"),
      )),
      await measure("distribution bucket switch", () => service.query(
        dictionary.id,
        distributionRequest("syllableCount", "2"),
      )),
    ];
    console.log(JSON.stringify({
      size,
      importMs: Number(importMs.toFixed(1)),
      rows,
      cache: service.sessionCache.stats(),
    }, null, 2));
  } finally {
    await cleanup();
  }
}

async function main() {
  requireSqliteRuntime("feature result session benchmark");
  for (const size of benchmarkSizes()) {
    await benchmarkSize(size);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
