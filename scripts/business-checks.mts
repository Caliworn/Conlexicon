#!/usr/bin/env node
// Run the model and SQLite/API checks in a built copy without node_modules.
// check-all.mts uses the same inventory and adds the development-only checks.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { requireCurrentBuild } from "./build-inputs.mts";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const CHECK_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.CONLEXICON_CHECK_TIMEOUT_MS) || 120000,
);
const BUSINESS = [
  { name: "build", scripts: ["check-build.mts"] },
  {
    name: "models",
    scripts: [
      "check-models.mts",
      "check-morphology-draft-model.mts",
      "check-dictionary-data-model.mts",
      "check-entry-edit.mts",
      "check-entry-labels.mts",
      "check-entry-row-layout.mts",
      "check-entry-location.mts",
      "check-entry-query.mts",
      "check-corpus-query.mts",
      "check-root-group-query.mts",
      "check-entry-reads.mts",
      "check-read-lifetimes.mts",
      "check-dictionaries.mts",
      "check-config-save.mts",
      "check-template-save.mts",
      "check-tag-usage.mts",
      "check-exit-autosave.mts",
      "check-overlay-stack.mts",
      "check-prompts.mts",
      "check-preferences.mts",
      "check-inline-edits.mts",
      "check-gloss-model.mts",
      "check-quality-model.mts",
      "check-quality-queries.mts",
      "check-analysis-queries.mts",
      "check-search-normalization.mts",
      "check-source-candidate-ranking.mts",
      "check-etymology-graph.mts",
      "check-entry-query-model.mts",
      "check-query-page-cache.mts",
      "check-list-navigator.mts",
      "check-list-overview.mts",
      "check-virtual-list.mts",
      "check-query-window-heights.mts",
      "check-root-group-layout.mts",
      "check-liquid-glass-geometry.mts",
      "check-http-request-limits.mts",
      "check-experiment.mts",
    ],
  },
  {
    name: "sqlite-and-api",
    scripts: [
      "check-sqlite-schema.mts",
      "check-sqlite-lifecycle.mts",
      "check-index-consistency.mts",
      "check-http-access.mts",
      "check-source-references.mts",
      "check-source-candidates.mts",
      "check-sqlite-contract.mts",
      "check-definition-tags.mts",
      "check-corpus.mts",
      "check-entry-overview.mts",
      "check-tag-registry.mts",
      "check-query-session-cache.mts",
      "check-feature-result-session.mts",
      "check-quality-result-session.mts",
      "check-entry-search-consistency.mts",
      "check-entry-incremental-save.mts",
      "check-json-directory-conversion.mts",
      "check-morphology-acceptance.mts",
      "check-generated-dictionaries.mts",
      "check-default-repository.mts",
    ],
  },
];
const DEVELOPMENT = {
  name: "development",
  scripts: [
    "check-app-modules.mts",    // TypeScript compiler
    "check-style-contract.mts", // Vue compiler
    "check-dev.mts",            // Real watcher and Vite builds in a temporary tree
    "check-demo.mts",           // Integration with the built client and temporary server
    "check-offline.mts",        // Isolated copy of the full JavaScript distribution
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
  const discovered = fs.readdirSync(import.meta.dirname, { withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => entry.name)
    .filter(name => /^check-.*\.(?:[cm]?[jt]s)$/.test(name) && name !== "check-all.mts")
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
  const source = await requireCurrentBuild();
  const groups = scope === "all" ? ALL : BUSINESS;
  for (const { name, scripts } of groups) {
    for (const script of scripts) await runCheck(name, script);
  }
  if (await requireCurrentBuild() !== source) throw new Error("Build changed while running Node checks.");
  console.log(scope === "all" ? "\nAll Conlexicon checks passed." : "\nConlexicon business checks passed.");
}

if (import.meta.main) {
  runChecks("business").catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
