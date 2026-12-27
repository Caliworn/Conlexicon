#!/usr/bin/env node
// Run the model and SQLite/API checks in a built copy without node_modules.
// check-all.js uses the same inventory and adds the development-only checks.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const CHECK_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.CONLEXICON_CHECK_TIMEOUT_MS) || 120000,
);
const BUSINESS = [
  {
    name: "models",
    scripts: [
      "check-models.js",
      "check-morphology-draft-model.js",
      "check-dictionary-data-model.js",
      "check-entry-edit.js",
      "check-entry-labels.js",
      "check-entry-row-layout.js",
      "check-entry-location.js",
      "check-entry-query.js",
      "check-corpus-query.js",
      "check-root-group-query.js",
      "check-entry-reads.js",
      "check-read-lifetimes.js",
      "check-dictionaries.js",
      "check-config-save.js",
      "check-template-save.js",
      "check-tag-usage.js",
      "check-exit-autosave.js",
      "check-overlay-stack.js",
      "check-prompts.js",
      "check-preferences.js",
      "check-inline-edits.js",
      "check-gloss-model.js",
      "check-quality-model.js",
      "check-quality-queries.js",
      "check-analysis-queries.js",
      "check-search-normalization.js",
      "check-source-candidate-ranking.js",
      "check-etymology-graph.js",
      "check-entry-query-model.js",
      "check-query-page-cache.js",
      "check-list-navigator.js",
      "check-list-overview.js",
      "check-virtual-list.js",
      "check-query-window-heights.js",
      "check-root-group-layout.js",
      "check-liquid-glass-geometry.js",
      "check-http-request-limits.js",
      "check-experiment.js",
    ],
  },
  {
    name: "sqlite-and-api",
    scripts: [
      "check-sqlite-schema.js",
      "check-sqlite-lifecycle.js",
      "check-index-consistency.js",
      "check-http-access.js",
      "check-source-references.js",
      "check-source-candidates.js",
      "check-sqlite-contract.js",
      "check-definition-tags.js",
      "check-corpus.js",
      "check-entry-overview.js",
      "check-tag-registry.js",
      "check-query-session-cache.js",
      "check-feature-result-session.js",
      "check-quality-result-session.js",
      "check-entry-search-consistency.js",
      "check-entry-incremental-save.js",
      "check-json-directory-conversion.js",
      "check-morphology-acceptance.js",
      "check-generated-dictionaries.js",
      "check-default-repository.js",
    ],
  },
];
const DEVELOPMENT = {
  name: "development",
  scripts: [
    "check-app-modules.js",    // TypeScript compiler
    "check-style-contract.js", // Vue compiler
    "check-demo.js",           // Playwright fixture helpers
    "check-offline.js",        // TypeScript compiler for packaging
  ],
};
const ALL = [...BUSINESS, DEVELOPMENT];
// npm run check:types runs these once, separately from the Node suite.
const TYPE_CHECKS = ["check-types.mts", "check-vue.mts"];

function assertCompleteCheckManifest() {
  const configured = [...ALL.flatMap(group => group.scripts), ...TYPE_CHECKS];
  const seen = new Set<string>();
  const duplicates = configured.filter(name => {
    if (seen.has(name)) return true;
    seen.add(name);
    return false;
  });
  const discovered = fs.readdirSync(import.meta.dirname)
    .filter(name => /^check-.*\.(?:[cm]?[jt]s)$/.test(name) && name !== "check-all.js")
    .sort();
  const missing = discovered.filter((scriptName) => !seen.has(scriptName));
  const stale = configured.filter((scriptName) => !discovered.includes(scriptName));
  if (duplicates.length || missing.length || stale.length) {
    throw new Error([
      "check-all manifest is incomplete.",
      duplicates.length ? `Duplicate entries: ${[...new Set(duplicates)].join(", ")}` : "",
      missing.length ? `Unregistered checks: ${missing.join(", ")}` : "",
      stale.length ? `Missing scripts: ${stale.join(", ")}` : "",
    ].filter(Boolean).join("\n"));
  }
}

function runCheck(groupName: string, scriptName: string) {
  return new Promise<void>((resolve, reject) => {
    console.log(`\n[check:${groupName}] ${scriptName}`);
    const child = spawn(process.execPath, [path.join("scripts", scriptName)], {
      cwd: ROOT_DIR,
      env: process.env,
      stdio: "inherit",
    });
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`${scriptName} exceeded ${CHECK_TIMEOUT_MS}ms`));
    }, CHECK_TIMEOUT_MS);
    child.once("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${scriptName} failed with ${signal ? `signal ${signal}` : `exit code ${code}`}`));
    });
  });
}

export async function runChecks(scope: "business" | "all") {
  assertCompleteCheckManifest();
  const groups = scope === "all" ? ALL : BUSINESS;
  for (const { name, scripts } of groups) {
    for (const script of scripts) await runCheck(name, script);
  }
  console.log(scope === "all" ? "\nAll Conlexicon checks passed." : "\nConlexicon business checks passed.");
}

if (import.meta.main) {
  runChecks("business").catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
